const fs = require('node:fs/promises');
const path = require('node:path');

// Actions this module answers.  `pickBabeldoc` needs a native dialog and
// `restart` needs the app lifecycle, so both stay in main.cjs.  Batch G8 adds
// `setRolePreset` (bind 文档翻译 / AI 伴读问答 to a saved model preset); main.cjs
// imports this same list, so extending it is all the IPC whitelist needs.
const TRANSLATION_SETTINGS_ACTIONS = ['status', 'save', 'test', 'checkBabeldoc', 'fetchModels', 'setRolePreset'];
const RELOAD_TIMEOUT_MS = 20_000;
const PROBE_TIMEOUT_MS = 25_000;
const BABELDOC_TIMEOUT_MS = 15_000;
const FETCH_MODELS_TIMEOUT_MS = 15_000;

// DeepSeek is the product's out-of-the-box provider: a fresh install only needs
// one API Key (Base URL + model are pre-filled).  The other two presets are
// conveniences, not requirements — every field stays editable.
const PROVIDER_PRESETS = ['deepseek', 'openai', 'opencode_go', 'custom'];
const PROVIDER_DEFAULTS = {
  deepseek: {base_url: 'https://api.deepseek.com/v1', model: 'deepseek-flash'},
  openai: {base_url: 'https://api.openai.com/v1', model: 'gpt-4.1-mini'},
  opencode_go: {base_url: 'https://opencode.ai/inference/go/openai/v1', model: 'gpt-5-mini'},
};
const DEFAULT_PROVIDER_PRESET = 'deepseek';

/** DeepSeek 2026 defaults, also used when another provider is selected. */
const DEEPSEEK_DEFAULTS = PROVIDER_DEFAULTS.deepseek;
const DEEPSEEK_QA_MODEL = 'deepseek-v4-pro';

/**
 * Batch G8 role binding: each role is persisted as a preset id.  The two
 * `*-default` ids are generated from the 1-Key configuration, so a fresh
 * install (or a G2 upgrade) always has a valid binding without the user
 * touching the advanced section.
 */
const PRESET_ROLES = {translation: 'translation_preset_id', qa: 'qa_preset_id'};
const DEFAULT_TRANSLATION_PRESET_ID = 'translation-default';
const DEFAULT_QA_PRESET_ID = 'qa-default';
const MAX_PRESETS = 20;
const PRESET_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const MAX_NAME_LENGTH = 80;

/**
 * Legacy files (before Batch G2) have neither `provider_preset` nor
 * `chat_thinking`.  The preset is inferred from the saved URL, and the saved
 * `base_url`/`model` are never rewritten: upgrading must not break a working
 * third-party endpoint.
 */
function inferPreset(preset, base_url) {
  if (PROVIDER_PRESETS.includes(preset)) return preset;
  const url = String(base_url || '');
  if (/deepseek\.com/i.test(url)) return 'deepseek';
  if (/opencode\.ai/i.test(url)) return 'opencode_go';
  return 'custom';
}

/**
 * One validator for the main endpoint and every model preset.  Passing a label
 * prefixes the message with the offending preset; the main form keeps the
 * historical wording because existing tests and users know it.
 */
function validateHttpUrl(raw, label) {
  const value = String(raw == null ? '' : raw).trim().replace(/\/+$/, '');
  const prefix = label ? `${label}：` : '';
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${prefix}请输入完整的 API Base URL`);
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error(`${prefix}API 地址必须是 HTTP(S) 地址，不能含账号、查询参数或片段`);
  }
  if (/\/chat\/completions$/i.test(url.pathname)) {
    throw new Error(`${prefix}请填写 Base URL（通常以 /v1 结尾），不要包含 /chat/completions`);
  }
  return value;
}

function isLoopback(baseUrl) {
  try { return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(baseUrl).hostname); }
  catch { return false; }
}

function roleLabel(field) {
  return field === PRESET_ROLES.translation ? '文档翻译' : 'AI 伴读问答';
}

function presetName(model, suffix) {
  return `${model}（${suffix}）`.slice(0, MAX_NAME_LENGTH);
}

/**
 * The two presets every 1-Key configuration owns.  The translation preset
 * mirrors the main form verbatim (so saving the simple form keeps translating
 * exactly as before); the QA preset upgrades a DeepSeek install to the deep
 * thinking model but mirrors the main endpoint for relays/Ollama, where
 * `deepseek-v4-pro` would be an unknown model (HTTP 400) and the main key would
 * not be valid across origins anyway.
 */
function buildDefaultPresets(cfg) {
  const base_url = cfg.base_url;
  const provider_preset = inferPreset(cfg.provider_preset, base_url);
  const deepseek = provider_preset === 'deepseek' || /deepseek\.com/i.test(String(base_url || ''));
  const translation = {
    id: DEFAULT_TRANSLATION_PRESET_ID,
    name: deepseek && cfg.model === DEEPSEEK_DEFAULTS.model ? 'DeepSeek Flash（极速翻译）' : presetName(cfg.model, '文档翻译'),
    provider_preset,
    base_url,
    model: cfg.model,
    supports_thinking: true,
    auto: true,
  };
  const qa = {
    id: DEFAULT_QA_PRESET_ID,
    name: deepseek ? 'DeepSeek V4 Pro（深度思考问答）' : presetName(cfg.model, 'AI 伴读问答'),
    provider_preset: deepseek ? 'deepseek' : provider_preset,
    base_url,
    model: deepseek ? DEEPSEEK_QA_MODEL : cfg.model,
    supports_thinking: true,
    auto: true,
  };
  return [translation, qa];
}

/** A preset never duplicates the main key: it stores one only when it owns it. */
function presetOwnKey(preset) {
  return String((preset && preset.api_key) || '').trim();
}

/** Same-origin presets inherit the main key — the user types it exactly once. */
function resolvedPresetKey(preset, cfg) {
  if (!preset) return '';
  const own = presetOwnKey(preset);
  if (own) return own;
  return String((preset.base_url || '') === String(cfg.base_url || '') ? cfg.api_key || '' : '');
}

/** A hidden credential profile per provider preset (never exposed verbatim). */
function normalizeProfileMap(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const profiles = {};
  for (const [rawId, entry] of Object.entries(raw)) {
    if (!entry || typeof entry !== 'object') continue;
    const id = String(rawId || entry.provider_preset || '').trim();
    if (!id) continue;
    let base_url;
    try {
      base_url = validateHttpUrl(entry.base_url, '模型预设');
    } catch {
      continue;
    }
    const model = String(entry.model || '').trim();
    if (!model) continue;
    const qpsValue = Number(entry.qps);
    const qps = Number.isInteger(qpsValue) && qpsValue >= 1 && qpsValue <= 20 ? qpsValue : 6;
    const api_key = String(entry.api_key || '').trim();
    profiles[id] = {
      base_url,
      model,
      qps,
      ...(api_key ? {api_key} : {}),
    };
  }
  return profiles;
}

function profilesView(cfg) {
  const view = {};
  for (const [id, entry] of Object.entries(cfg && cfg.profiles && typeof cfg.profiles === 'object' ? cfg.profiles : {})) {
    if (!entry || typeof entry !== 'object') continue;
    view[id] = {
      base_url: entry.base_url,
      model: entry.model,
      qps: entry.qps,
      key_configured: !!String(entry.api_key || '').trim(),
    };
  }
  return view;
}

function settingsHasSecrets(cfg) {
  if (!cfg || typeof cfg !== 'object') return false;
  if (String(cfg.api_key || '').trim()) return true;
  for (const preset of Array.isArray(cfg.presets) ? cfg.presets : []) {
    if (preset && String(preset.api_key || '').trim()) return true;
  }
  for (const profile of Object.values(cfg.profiles && typeof cfg.profiles === 'object' ? cfg.profiles : {})) {
    if (profile && String(profile.api_key || '').trim()) return true;
  }
  return false;
}

function normalizeEndpoint(url) {
  return String(url == null ? '' : url).trim().replace(/\/+$/, '');
}

/** Renderer-facing preset list: ids/models/booleans only, never a credential. */
function presetsView(cfg) {
  return (Array.isArray(cfg.presets) ? cfg.presets : []).map((preset) => ({
    id: preset.id,
    name: preset.name,
    provider_preset: preset.provider_preset,
    base_url: preset.base_url,
    model: preset.model,
    supports_thinking: preset.supports_thinking !== false,
    key_configured: !!resolvedPresetKey(preset, cfg),
    auto: preset.auto === true,
  }));
}

function initialSettings(env) {
  const base_url = env.MOONLIGHT_UPSTREAM || DEEPSEEK_DEFAULTS.base_url;
  const settings = {
    // 环境变量注入的地址同样参与预设推断：中转站不会被误标成 DeepSeek 官方。
    provider_preset: inferPreset(undefined, base_url),
    base_url,
    model: env.MOONLIGHT_MODEL || DEEPSEEK_DEFAULTS.model,
    api_key: env.MOONLIGHT_UPSTREAM_KEY || '',
    babeldoc: env.MOONLIGHT_BABELDOC_BIN || '',
    qps: Number(env.MOONLIGHT_QPS) || 6,
    chat_thinking: true,
    profiles: {},
  };
  settings.profiles[settings.provider_preset] = {
    base_url: settings.base_url,
    model: settings.model,
    qps: settings.qps,
    ...(settings.api_key ? {api_key: settings.api_key} : {}),
  };
  return withDefaultPresets(settings);
}

function withDefaultPresets(cfg) {
  const presets = buildDefaultPresets(cfg);
  return {
    ...cfg,
    presets,
    translation_preset_id: DEFAULT_TRANSLATION_PRESET_ID,
    qa_preset_id: DEFAULT_QA_PRESET_ID,
  };
}

/**
 * Never let a dropped/corrupt preset invalidate the whole configuration:
 * unusable entries are skipped and the caller falls back to the generated
 * defaults, which keeps every saved API Key intact.
 */
function sanitizeStoredPresets(raw, cfg) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const list = [];
  for (const entry of raw.slice(0, MAX_PRESETS * 2)) {
    if (!entry || typeof entry !== 'object') continue;
    const id = String(entry.id || '').trim();
    if (!PRESET_ID_PATTERN.test(id) || seen.has(id)) continue;
    let base_url;
    try {
      base_url = validateHttpUrl(entry.base_url, '模型预设');
    } catch {
      continue;
    }
    const model = String(entry.model || '').trim();
    if (!model) continue;
    seen.add(id);
    const api_key = String(entry.api_key || '').trim();
    list.push({
      id,
      name: String(entry.name || '').trim().slice(0, MAX_NAME_LENGTH) || model,
      provider_preset: inferPreset(entry.provider_preset, base_url),
      base_url,
      model,
      supports_thinking: typeof entry.supports_thinking === 'boolean' ? entry.supports_thinking : true,
      auto: entry.auto === true,
      ...(api_key ? {api_key} : {}),
    });
    if (list.length >= MAX_PRESETS) break;
  }
  return list;
}

function pickRoleId(parsedValue, ids, fallback, first) {
  const wanted = String(parsedValue == null ? '' : parsedValue).trim();
  if (wanted && ids.has(wanted)) return wanted;
  if (ids.has(fallback)) return fallback;
  return first;
}

/** Keep every stored field, only back-filling the G2/G8 ones. */
function normalizeLoaded(parsed) {
  const cfg = {
    provider_preset: inferPreset(parsed.provider_preset, parsed.base_url),
    base_url: parsed.base_url,
    model: parsed.model,
    api_key: parsed.api_key,
    babeldoc: parsed.babeldoc,
    qps: parsed.qps,
    chat_thinking: typeof parsed.chat_thinking === 'boolean' ? parsed.chat_thinking : true,
    profiles: normalizeProfileMap(parsed.profiles),
  };
  // Batch G2 files carry no `presets`; synthesize the two defaults from the
  // saved endpoint/model so translation keeps using exactly what the user
  // already had, and the saved key stays in the (encrypted) main field.
  const stored = sanitizeStoredPresets(parsed.presets, cfg);
  cfg.presets = stored.length ? stored : buildDefaultPresets(cfg);
  const ids = new Set(cfg.presets.map((preset) => preset.id));
  const first = cfg.presets.length ? cfg.presets[0].id : '';
  cfg.translation_preset_id = pickRoleId(parsed.translation_preset_id, ids, DEFAULT_TRANSLATION_PRESET_ID, first);
  cfg.qa_preset_id = pickRoleId(parsed.qa_preset_id, ids, DEFAULT_QA_PRESET_ID, cfg.translation_preset_id);
  if (!Object.keys(cfg.profiles).length) {
    cfg.profiles[cfg.provider_preset] = {
      base_url: cfg.base_url,
      model: cfg.model,
      qps: cfg.qps,
      ...(cfg.api_key ? {api_key: cfg.api_key} : {}),
    };
  }
  return cfg;
}

/** Migrate the company v2 `{version, provider, profiles}` credential file. */
function migrateLegacySettings(parsed) {
  if (!parsed || typeof parsed !== 'object') return null;
  const profiles = normalizeProfileMap(parsed.profiles);
  if (!Object.keys(profiles).length) return null;
  const provider = String(parsed.provider || '').trim();
  const active = profiles[provider] || profiles[Object.keys(profiles)[0]];
  const provider_preset = PROVIDER_PRESETS.includes(provider)
    ? provider
    : inferPreset(provider, active.base_url);
  return normalizeLoaded({
    provider_preset,
    base_url: active.base_url,
    model: active.model,
    api_key: active.api_key || '',
    babeldoc: typeof parsed.babeldoc === 'string' ? parsed.babeldoc : '',
    qps: active.qps,
    chat_thinking: typeof parsed.chat_thinking === 'boolean' ? parsed.chat_thinking : true,
    profiles,
  });
}

/** Never let a credential reach a log line, an error box or a stack trace. */
function redact(text, secrets) {
  let out = String(text == null ? '' : text);
  for (const secret of secrets) {
    const value = String(secret || '').trim();
    if (value.length >= 4) out = out.split(value).join('***');
  }
  return out.replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, 'Bearer ***');
}

/**
 * `app:info` payload fields (C03).  The whole point of this helper is that a
 * saved configuration wins over the boot-time environment: before Batch G2 the
 * renderer kept showing the model/key state captured at launch.  Environment
 * values are only a fallback for the window between process start and the
 * encrypted settings being loaded.
 */
function appInfoSummary(summary, env = process.env) {
  const live = summary && typeof summary === 'object' ? summary : null;
  const base_url = String((live && live.base_url) || (live ? '' : (env.MOONLIGHT_UPSTREAM || '')));
  return {
    model: (live && live.model) || env.MOONLIGHT_MODEL || DEEPSEEK_DEFAULTS.model,
    credentialConfigured: live ? !!live.key_configured : !!env.MOONLIGHT_UPSTREAM_KEY,
    providerPreset: (live && live.provider_preset) || (base_url ? inferPreset(undefined, base_url) : DEFAULT_PROVIDER_PRESET),
    chatThinking: live ? live.chat_thinking !== false : true,
  };
}

function createTranslationSettings({file, safeStorage, env = process.env, call}) {
  let current = initialSettings(env);
  let pendingRestart=false, loadError='', protectedOnDisk=false;
  async function available() {
    if(process.platform==='linux' && !['gnome_libsecret','kwallet','kwallet5','kwallet6'].includes(safeStorage.getSelectedStorageBackend?.())) return false;
    return safeStorage.isAsyncEncryptionAvailable ? safeStorage.isAsyncEncryptionAvailable() : safeStorage.isEncryptionAvailable();
  }
  function summary(){const {api_key,presets,profiles,...visible}=current;return {...visible,presets:presetsView(current),profiles:profilesView(current),key_configured:!!api_key || isLoopback(visible.base_url),pending_restart:pendingRestart,error:loadError};}
  /**
   * Exact `reload_gateway` payload (Batch G8): the QA preset is resolved into
   * `chat_upstream` / `chat_model` / `chat_api_key` / `chat_preset` so a single
   * loopback gateway can route翻译与问答到不同上游，且并发安全。  Also exposed as
   * `gatewayParams()` so main.cjs can replay the same payload on a cold start
   * (the sidecar then knows the QA override before the user opens settings).
   */
  function gatewayParams(source) {
    const cfg = source || current;
    // AI-01: the primary endpoint of the sidecar gateway is ALWAYS the resolved
    // 文档翻译 preset — never the 1-Key form and never the QA preset.  The chat
    // override travels separately in `chat_*`, so a two-endpoint configuration
    // cannot swap translation and Q&A after startup or a hot reload.
    const translation = translationEndpoint(cfg);
    const qa = (Array.isArray(cfg.presets) ? cfg.presets : []).find((preset) => preset.id === cfg.qa_preset_id) || null;
    return {
      base_url: translation.base_url,
      model: translation.model,
      api_key: translation.api_key,
      qps: cfg.qps,
      babeldoc: cfg.babeldoc,
      provider_preset: translation.provider_preset,
      chat_thinking: cfg.chat_thinking,
      translation_preset_id: cfg.translation_preset_id,
      qa_preset_id: cfg.qa_preset_id,
      chat_upstream: qa ? qa.base_url : translation.base_url,
      chat_model: qa ? qa.model : translation.model,
      chat_api_key: qa ? resolvedPresetKey(qa, cfg) : translation.api_key,
      chat_preset: qa ? qa.provider_preset : translation.provider_preset,
    };
  }
  /** The resolved 文档翻译 endpoint used by `reload_gateway` and the env. */
  function translationEndpoint(cfg) {
    const preset = (Array.isArray(cfg.presets) ? cfg.presets : []).find((entry) => entry.id === cfg.translation_preset_id) || null;
    if (!preset) {
      return {base_url: cfg.base_url, model: cfg.model, api_key: cfg.api_key, provider_preset: cfg.provider_preset};
    }
    return {
      base_url: preset.base_url,
      model: preset.model,
      // Same-origin presets inherit the main key; a preset with its own key
      // keeps it, and the main key is only a fallback for legacy files.
      api_key: resolvedPresetKey(preset, cfg),
      provider_preset: preset.provider_preset,
    };
  }
  // Push a freshly saved configuration into the running sidecar so the very
  // next translation/chat request uses it.  A failure is surfaced, never
  // hidden: the settings then keep the old "restart to apply" contract.
  async function applyHotReload(next) {
    if (typeof call !== 'function') return {applied: false, error: ''};
    try {
      const result = await call('reload_gateway', gatewayParams(next), RELOAD_TIMEOUT_MS);
      const applied = !!(result && result.ok);
      return applied ? {applied, error: ''} : {applied, error: String((result && result.error) || 'sidecar 未确认热更新结果')};
    } catch (error) {
      return {applied: false, error: error && error.message ? error.message : String(error)};
    }
  }
  /**
   * Atomic encrypted write.  `safeStorage` failures happen before any file is
   * touched, and `current` is only replaced afterwards, so a rejected save can
   * never leave a half-written credential file behind.
   */
  async function persist(next) {
    const canEncrypt = await available();
    const hasSecrets = settingsHasSecrets(next);
    if (hasSecrets || protectedOnDisk) {
      if (!canEncrypt) throw new Error('系统凭据存储不可用，未保存 API Key');
      const bytes = safeStorage.encryptStringAsync ? await safeStorage.encryptStringAsync(JSON.stringify(next)) : safeStorage.encryptString(JSON.stringify(next));
      await fs.mkdir(path.dirname(file), {recursive: true});
      await fs.writeFile(file+'.tmp', JSON.stringify({encrypted: bytes.toString('base64')}), {mode: 0o600});
      await fs.rename(file+'.tmp', file);
      protectedOnDisk = false;
      return;
    }
    // Keyless local endpoints (e.g. Ollama on localhost) may still be saved
    // when the OS keyring is unavailable; no credential is ever written in
    // plaintext.
    await fs.mkdir(path.dirname(file), {recursive: true});
    await fs.writeFile(file+'.tmp', JSON.stringify({plaintext: next}), {mode: 0o600});
    await fs.rename(file+'.tmp', file);
  }
  async function persistAndReload(next) {
    await persist(next);
    current = next;
    pendingRestart = true;
    loadError = '';
    const reload = await applyHotReload(next);
    if (reload.applied) pendingRestart = false;
    else if (reload.error) loadError = `翻译配置已保存，但立即生效失败：${reload.error}；请重启软件后生效`;
  }
  /**
   * Advanced editor input wins over the 1-Key sync: every entry is validated
   * (unique ids, HTTP(S) URLs, model ids) and a preset that points at a
   * different origin must own a key — otherwise it would silently fail at
   * request time.  Same-origin presets inherit the main key instead.
   */
  function normalizePresets(entries, cfg, existing) {
    const previousById = new Map((Array.isArray(existing) ? existing : []).filter(Boolean).map((preset) => [preset.id, preset]));
    const seen = new Set();
    const list = [];
    entries.forEach((entry, index) => {
      if (!entry || typeof entry !== 'object') throw new Error(`第 ${index + 1} 个模型预设格式无效`);
      let id = String(entry.id == null ? '' : entry.id).trim();
      if (!id) id = `preset-${index + 1}`;
      if (!PRESET_ID_PATTERN.test(id)) throw new Error('模型预设 ID 只能包含字母、数字、点、下划线和连字符');
      if (seen.has(id)) throw new Error('模型预设 ID 不能重复');
      seen.add(id);
      const mentioned = String(entry.name || id).trim().slice(0, 40);
      const label = `预设「${mentioned}」`;
      const generated = entry.auto === true && buildDefaultPresets(cfg).find((preset) => preset.id === id);
      if (generated) { list.push(generated); return; }
      const model = String(entry.model || '').trim();
      if (!model) throw new Error(`${label}：请输入模型 ID`);
      const base_url = validateHttpUrl(entry.base_url, label);
      const provider_preset = inferPreset(entry.provider_preset, base_url);
      const name = String(entry.name || '').trim().slice(0, MAX_NAME_LENGTH) || model;
      const supports_thinking = typeof entry.supports_thinking === 'boolean' ? entry.supports_thinking : true;
      const own_key = String(entry.api_key || '').trim();
      const previous = previousById.get(id);
      const inherited = previous && previous.base_url === base_url ? presetOwnKey(previous) : '';
      if (!own_key && !inherited && base_url !== cfg.base_url && !isLoopback(base_url)) {
        throw new Error(`${label}：使用独立地址时需要填写它自己的 API Key`);
      }
      // A preset that still mirrors the 1-Key form stays "auto": a later save
      // of the simple form keeps it in sync instead of freezing a stale copy.
      const mirrorsMain = !own_key && base_url === cfg.base_url && model === cfg.model && provider_preset === cfg.provider_preset;
      const auto = entry.auto === false ? false : (entry.auto === true ? true : mirrorsMain);
      list.push({id, name, provider_preset, base_url, model, supports_thinking, auto, ...(own_key || inherited ? {api_key: own_key || inherited} : {})});
    });
    if (!list.length) throw new Error('至少保留一个模型预设');
    return list;
  }
  /**
   * 1-Key save: regenerate the two default presets from the main form and keep
   * every preset the user customised (auto === false) untouched.  A customised
   * preset that already owns a default id wins, so ids stay unique.
   */
  function mergeAutoPresets(existing, main) {
    const generated = buildDefaultPresets(main);
    const preserved = (Array.isArray(existing) ? existing : []).filter((preset) => preset && preset.auto !== true).map((preset) => ({...preset}));
    const used = new Set(preserved.map((preset) => preset.id));
    return [...generated.filter((preset) => !used.has(preset.id)), ...preserved];
  }
  function resolveRoleIds(input, presets, previous) {
    const ids = new Set(presets.map((preset) => preset.id));
    const first = presets.length ? presets[0].id : '';
    const pick = (field, fallback) => {
      if (input && Object.prototype.hasOwnProperty.call(input, field) && input[field] != null) {
        const wanted = String(input[field]).trim();
        if (wanted) {
          if (!ids.has(wanted)) throw new Error(`请选择有效的${roleLabel(field)}预设`);
          return wanted;
        }
      }
      const prior = previous && previous[field];
      if (prior && ids.has(prior)) return prior;
      return ids.has(fallback) ? fallback : first;
    };
    return {
      translation_preset_id: pick(PRESET_ROLES.translation, DEFAULT_TRANSLATION_PRESET_ID),
      qa_preset_id: pick(PRESET_ROLES.qa, DEFAULT_QA_PRESET_ID),
    };
  }
  function storedKeyFor(baseUrl) {
    const endpoint = normalizeEndpoint(baseUrl);
    if (!endpoint) return '';
    const match = (url, key) => (normalizeEndpoint(url) === endpoint && String(key || '').trim() ? String(key).trim() : '');
    const direct = match(current.base_url, current.api_key);
    if (direct) return direct;
    for (const profile of Object.values(current.profiles && typeof current.profiles === 'object' ? current.profiles : {})) {
      if (!profile) continue;
      const found = match(profile.base_url, profile.api_key);
      if (found) return found;
    }
    for (const preset of Array.isArray(current.presets) ? current.presets : []) {
      if (!preset) continue;
      const found = match(preset.base_url, preset.api_key);
      if (found) return found;
    }
    return '';
  }
  function probeCredential(input, baseUrl) {
    const explicit = String(input?.api_key || '').trim();
    if (explicit) return explicit;
    const preset = current.presets?.find((entry) => entry.id === input?.preset_id && normalizeEndpoint(entry.base_url) === normalizeEndpoint(baseUrl));
    if (preset) {
      const presetKey = resolvedPresetKey(preset, current);
      if (presetKey) return presetKey;
    }
    return storedKeyFor(baseUrl);
  }
  async function runProbe(input){
    if (typeof call !== 'function') throw new Error('sidecar 未连接，无法测试 API 连接');
    const typed = (key) => (input && typeof input[key] === 'string' ? input[key].trim() : '');
    const params = {};
    if (typed('model')) params.model = typed('model');
    params.base_url = validateHttpUrl(typed('base_url') || current.base_url);
    params.api_key = probeCredential(input, params.base_url);
    if (!params.api_key && !isLoopback(params.base_url)) {
      return {ok: false, error: '更换地址后请重新填写 API Key'};
    }
    if (!params.model && current.model) params.model = current.model;
    // A probe must not inherit the previously saved DeepSeek preset when the
    // dialog is testing a different endpoint: that would inject DeepSeek-only
    // `thinking` fields into an OpenAI/relay/Ollama request (HTTP 400).  The
    // renderer passes the preset it is showing — including a preset row — so
    // the preset of the row being tested wins; otherwise infer it from the URL.
    const requestedPreset = typed('provider_preset');
    if (PROVIDER_PRESETS.includes(requestedPreset)) params.provider_preset = requestedPreset;
    else if (params.base_url && params.base_url !== current.base_url) params.provider_preset = inferPreset(undefined, params.base_url);
    if (input && Number.isFinite(Number(input.timeout_ms)) && Number(input.timeout_ms) > 0) params.timeout_ms = Number(input.timeout_ms);
    try {
      const result = await call('translation_probe', params, PROBE_TIMEOUT_MS);
      if (!result || typeof result !== 'object') return {ok: false, error: 'sidecar 返回了无法识别的测试结果'};
      return result.error ? {...result, error: redact(result.error, [params.api_key, current.api_key])} : result;
    } catch (error) {
      return {ok: false, error: redact(error && error.message ? error.message : error, [params.api_key, current.api_key])};
    }
  }
  /**
   * `GET {base_url}/models` through the sidecar (Rust owns the HTTP client, so
   * the key never crosses into a renderer-visible error message).  Failures are
   * values — the settings pane renders them inline instead of throwing.
   */
  async function runFetchModels(input){
    const typed = (key) => (input && typeof input[key] === 'string' ? input[key].trim() : '');
    const requested = typed('base_url').replace(/\/+$/, '');
    const base_url = validateHttpUrl(requested || current.base_url);
    // A draft key typed in the pane wins; otherwise reuse the saved presets'
    // (same-origin) key, then the main key.
    const api_key = probeCredential(input, base_url);
    if (!base_url) return {ok: false, error: '请先填写 API Base URL 再拉取模型列表'};
    if (!api_key && !isLoopback(base_url)) return {ok: false, error: '请先填写该地址的 API Key 再拉取模型列表'};
    if (typeof call !== 'function') return {ok: false, error: 'sidecar 未连接，无法拉取模型列表'};
    try {
      const result = await call('fetch_models', {base_url, api_key}, FETCH_MODELS_TIMEOUT_MS);
      if (!result || typeof result !== 'object') return {ok: false, error: 'sidecar 返回了无法识别的模型列表'};
      if (result.ok === false) return {ok: false, error: redact(result.error || '无法拉取模型列表', [api_key])};
      const models = Array.isArray(result.models)
        ? [...new Set(result.models.filter((entry) => typeof entry === 'string' && entry.trim()).map((entry) => entry.trim()))]
        : [];
      if (!models.length) return {ok: false, error: '该接口没有返回可用模型，请手动填写模型 ID'};
      return {ok: true, models};
    } catch (error) {
      return {ok: false, error: redact(error && error.message ? error.message : error, [api_key])};
    }
  }
  async function runBabeldocCheck(input){
    if (typeof call !== 'function') throw new Error('sidecar 未连接，无法检查 BabelDOC');
    const requested = input && typeof input.path === 'string' ? input.path.trim() : '';
    const target = requested || String(current.babeldoc || '').trim();
    const result = await call('check_babeldoc', target ? {path: target} : {}, BABELDOC_TIMEOUT_MS);
    return result && typeof result === 'object' ? result : {ok: false, error: 'sidecar 返回了无法识别的检查结果'};
  }
  async function saveConfig(input) {
    const source = input && typeof input === 'object' ? input : {};
    const base_url = validateHttpUrl(source.base_url);
    const model = String(source.model || '').trim(); if (!model) throw new Error('请输入模型 ID');
    const api_key = String(source.api_key || '').trim() || storedKeyFor(base_url);
    if (!api_key && !isLoopback(base_url)) throw new Error('请输入 API Key；更换地址时需要重新填写');
    const qps = Number(source.qps); if (!Number.isInteger(qps) || qps < 1 || qps > 20) throw new Error('翻译 QPS 应为 1–20 的整数');
    const babeldoc = String(source.babeldoc || '').trim();
    if (babeldoc) { if (!path.isAbsolute(babeldoc)) throw new Error('BabelDOC 路径必须是完整路径'); await fs.access(babeldoc); }
    const provider_preset = PROVIDER_PRESETS.includes(source.provider_preset)
      ? source.provider_preset
      : (base_url === current.base_url && PROVIDER_PRESETS.includes(current.provider_preset)
        ? current.provider_preset
        : inferPreset(undefined, base_url));
    const chat_thinking = typeof source.chat_thinking === 'boolean' ? source.chat_thinking : current.chat_thinking;
    const previous = current;
    const profiles = normalizeProfileMap(previous.profiles);
    profiles[provider_preset] = {base_url, model, qps, ...(api_key ? {api_key} : {})};
    const main = {provider_preset, base_url, model, api_key, babeldoc, qps, chat_thinking, profiles};
    const presets = Array.isArray(source.presets)
      ? normalizePresets(source.presets, main, previous.presets)
      : mergeAutoPresets(previous.presets, main);
    const roles = resolveRoleIds(source, presets, previous);
    const next = {...main, presets, ...roles};
    await persistAndReload(next);
    return summary();
  }
  /** Raw main-process snapshot for portable config export (never sent to renderer). */
  function exportRaw() {
    const copy = JSON.parse(JSON.stringify(current));
    // Accept both historical (`babeldoc`) and portable (`babeldoc_path`) keys.
    if (copy.babeldoc_path === undefined) copy.babeldoc_path = copy.babeldoc || '';
    return copy;
  }
  /**
   * Import a portable snapshot, preserving every profile/preset/API key and
   * re-encrypting it with this machine's safeStorage before hot-reloading the
   * sidecar gateway.  `babeldoc`/`babeldoc_path` is kept only as a string and
   * never validated against the local filesystem (paths differ across OSes).
   */
  async function importRaw(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('无效的翻译与模型配置');
    const rawProfiles = raw.profiles && typeof raw.profiles === 'object' && !Array.isArray(raw.profiles) ? raw.profiles : {};
    const profiles = normalizeProfileMap(rawProfiles);
    const requestedProvider = PROVIDER_PRESETS.includes(raw.provider_preset) ? raw.provider_preset : '';
    const profileKeys = Object.keys(profiles);
    const activeProfileId = requestedProvider && profiles[requestedProvider]
      ? requestedProvider
      : (requestedProvider && !profileKeys.length ? requestedProvider : (profileKeys[0] || requestedProvider));
    const activeProfile = activeProfileId ? profiles[activeProfileId] : null;
    let base_url = '';
    try { base_url = validateHttpUrl(raw.base_url); } catch { base_url = activeProfile ? activeProfile.base_url : ''; }
    if (!base_url) base_url = DEEPSEEK_DEFAULTS.base_url;
    const provider_preset = requestedProvider || inferPreset(undefined, base_url);
    const model = (typeof raw.model === 'string' && raw.model.trim())
      || (activeProfile && activeProfile.model)
      || DEEPSEEK_DEFAULTS.model;
    const api_key = (typeof raw.api_key === 'string' && raw.api_key.trim())
      || (activeProfile && activeProfile.api_key)
      || '';
    const qpsValue = Number(raw.qps);
    const qps = Number.isInteger(qpsValue) && qpsValue >= 1 && qpsValue <= 20
      ? qpsValue
      : (activeProfile && activeProfile.qps) || 6;
    const babeldoc = typeof raw.babeldoc === 'string'
      ? raw.babeldoc.trim()
      : (typeof raw.babeldoc_path === 'string' ? raw.babeldoc_path.trim() : '');
    const chat_thinking = typeof raw.chat_thinking === 'boolean' ? raw.chat_thinking : true;
    if (!Object.keys(profiles).length || !profiles[provider_preset]) {
      profiles[provider_preset] = { base_url, model, qps, ...(api_key ? {api_key} : {}) };
    }
    const main = { provider_preset, base_url, model, api_key, babeldoc, qps, chat_thinking, profiles };
    const stored = sanitizeStoredPresets(raw.presets, main);
    const presets = stored.length ? stored : buildDefaultPresets(main);
    const ids = new Set(presets.map((preset) => preset.id));
    const first = presets.length ? presets[0].id : '';
    const translation_preset_id = pickRoleId(raw.translation_preset_id, ids, DEFAULT_TRANSLATION_PRESET_ID, first);
    const next = {
      ...main,
      presets,
      translation_preset_id,
      qa_preset_id: pickRoleId(raw.qa_preset_id, ids, DEFAULT_QA_PRESET_ID, translation_preset_id),
    };
    await persistAndReload(next);
    return summary();
  }
  /**
   * Bind one role to an already-saved preset (Batch G8).  The sidecar is
   * reloaded so the next question/translation uses the new model immediately.
   */
  async function setRolePreset(input) {
    const source = input && typeof input === 'object' ? input : {};
    const role = String(source.role || '').trim();
    if (!Object.prototype.hasOwnProperty.call(PRESET_ROLES, role)) throw new Error('未知的角色绑定');
    const field = PRESET_ROLES[role];
    const preset_id = String(source.preset_id || '').trim();
    if (!preset_id) throw new Error('请选择要绑定的模型预设');
    const presets = Array.isArray(current.presets) ? current.presets : [];
    if (!presets.some((preset) => preset.id === preset_id)) throw new Error('该模型预设不存在，请刷新设置后重试');
    if (current[field] === preset_id) return summary();
    const next = {...current, presets: presets.map((preset) => ({...preset})), [field]: preset_id};
    await persistAndReload(next);
    return summary();
  }
  const settings = {
    summary,
    gatewayParams: () => gatewayParams(current),
    environment(){
      // AI-01 config half: the child-process environment is ONLY the resolved
      // 文档翻译 endpoint.  A chat override must never leak into
      // MOONLIGHT_UPSTREAM (that is exactly how划词翻译 was sent to the Q&A
      // endpoint, and how a restart sent Q&A to the translation endpoint): the
      // override is delivered exclusively through `gatewayParams().chat_*` and
      // `reload_gateway`.
      const translation=translationEndpoint(current);
      return {
        ...(translation.base_url?{MOONLIGHT_UPSTREAM:translation.base_url}:{}),
        ...(translation.model?{MOONLIGHT_MODEL:translation.model}:{}),
        MOONLIGHT_UPSTREAM_KEY: translation.api_key || '',
        ...(current.babeldoc?{MOONLIGHT_BABELDOC_BIN:current.babeldoc}:{}),
        // The sidecar resolves the wire dialect from this preset.  Without it a
        // restarted app fell back to "deepseek" and injected `thinking` into
        // saved OpenAI/relay/Ollama endpoints (G1 regression, Batch G4 fix).
        ...(translation.provider_preset?{MOONLIGHT_PRESET:translation.provider_preset}:{}),
        MOONLIGHT_QPS:String(current.qps),
      };
    },
    async load(){
      loadError='';
      try {
        const saved=JSON.parse(await fs.readFile(file,'utf8'));
        if(saved&&saved.plaintext!==undefined){
          if(settingsHasSecrets(saved.plaintext))throw new Error('invalid plaintext credential storage');
          const parsed=saved.plaintext;
          if(!parsed||typeof parsed.base_url!=='string'||typeof parsed.model!=='string'||typeof parsed.api_key!=='string'||typeof parsed.babeldoc!=='string'||!Number.isInteger(parsed.qps))throw new Error('invalid configuration');
          protectedOnDisk=false;
          current=normalizeLoaded(parsed);
        }else if(saved&&typeof saved.encrypted==='string'){
          protectedOnDisk=true;
          if(!await available())throw new Error('系统凭据存储不可用，无法读取翻译 API 配置');
          const bytes=Buffer.from(saved.encrypted,'base64');
          const text=safeStorage.decryptStringAsync?(await safeStorage.decryptStringAsync(bytes)).result:safeStorage.decryptString(bytes);
          const parsed=JSON.parse(text);
          const legacy=(parsed&&parsed.profiles&&(parsed.version===2||typeof parsed.base_url!=='string'))?migrateLegacySettings(parsed):null;
          if(legacy){current=legacy;protectedOnDisk=false;}
          else {
            if(!parsed||typeof parsed.base_url!=='string'||typeof parsed.model!=='string'||typeof parsed.api_key!=='string'||typeof parsed.babeldoc!=='string'||!Number.isInteger(parsed.qps))throw new Error('invalid configuration');
            current=normalizeLoaded(parsed);
            protectedOnDisk=false;
          }
        }else throw new Error('invalid configuration');
      }catch(e){if(e.code!=='ENOENT')loadError='无法读取翻译 API 配置，请重新保存';}
      return summary();
    },
    save: (input) => saveConfig(input),
    exportRaw,
    importRaw,
    // Renderer facing diagnostics: a broken connection is a value, not a throw.
    test(input){return runProbe(input);},
    checkBabeldoc(input){return runBabeldocCheck(input);},
    fetchModels(input){return runFetchModels(input);},
    setRolePreset(input){return setRolePreset(input);},
    // Single entry point for `translation:action`, so the IPC whitelist and the
    // implementation cannot drift apart.
    async handle(action,input){
      if(!TRANSLATION_SETTINGS_ACTIONS.includes(action))throw new Error('未知翻译配置操作');
      if(action==='status')return summary();
      if(action==='save')return saveConfig(input);
      if(action==='test')return runProbe(input);
      if(action==='fetchModels')return runFetchModels(input);
      if(action==='setRolePreset')return setRolePreset(input);
      return runBabeldocCheck(input);
    },
    actions:()=>[...TRANSLATION_SETTINGS_ACTIONS],
  };
  return settings;
}
module.exports={createTranslationSettings,TRANSLATION_SETTINGS_ACTIONS,PROVIDER_PRESETS,PROVIDER_DEFAULTS,DEEPSEEK_DEFAULTS,DEFAULT_PROVIDER_PRESET,DEFAULT_TRANSLATION_PRESET_ID,DEFAULT_QA_PRESET_ID,appInfoSummary};
