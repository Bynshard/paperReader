const fs = require('node:fs/promises');
const path = require('node:path');

// Actions this module answers.  `pickBabeldoc` needs a native dialog and
// `restart` needs the app lifecycle, so both stay in main.cjs.
const TRANSLATION_SETTINGS_ACTIONS = ['status', 'save', 'test', 'checkBabeldoc', 'fetchModels'];
const RELOAD_TIMEOUT_MS = 20_000;
const PROBE_TIMEOUT_MS = 25_000;
const BABELDOC_TIMEOUT_MS = 15_000;
const FETCH_MODELS_TIMEOUT_MS = 15_000;

// DeepSeek is the product's out-of-the-box provider: a fresh install only needs
// one API Key (Base URL + model are pre-filled).  The other two presets are
// conveniences, not requirements — every field stays editable.
const PROVIDER_PRESETS = ['deepseek', 'openai', 'custom'];
const PROVIDER_DEFAULTS = {
  deepseek: {base_url: 'https://api.deepseek.com/v1', model: 'deepseek-flash'},
  openai: {base_url: 'https://api.openai.com/v1', model: 'gpt-4.1-mini'},
};
const DEFAULT_PROVIDER_PRESET = 'deepseek';

/** DeepSeek 2026 defaults, also used when another provider is selected. */
const DEEPSEEK_DEFAULTS = PROVIDER_DEFAULTS.deepseek;

/**
 * Legacy files (before Batch G2) have neither `provider_preset` nor
 * `chat_thinking`.  The preset is inferred from the saved URL, and the saved
 * `base_url`/`model` are never rewritten: upgrading must not break a working
 * third-party endpoint.
 */
function inferPreset(preset, base_url) {
  if (PROVIDER_PRESETS.includes(preset)) return preset;
  return /deepseek\.com/i.test(String(base_url || '')) ? 'deepseek' : 'custom';
}

function initialSettings(env) {
  const base_url = env.MOONLIGHT_UPSTREAM || DEEPSEEK_DEFAULTS.base_url;
  return {
    // 环境变量注入的地址同样参与预设推断：中转站不会被误标成 DeepSeek 官方。
    provider_preset: inferPreset(undefined, base_url),
    base_url,
    model: env.MOONLIGHT_MODEL || DEEPSEEK_DEFAULTS.model,
    api_key: env.MOONLIGHT_UPSTREAM_KEY || '',
    babeldoc: env.MOONLIGHT_BABELDOC_BIN || '',
    qps: Number(env.MOONLIGHT_QPS) || 6,
    chat_thinking: true,
  };
}

/** Keep every stored field, only back-filling the two new ones. */
function normalizeLoaded(parsed) {
  return {
    provider_preset: inferPreset(parsed.provider_preset, parsed.base_url),
    base_url: parsed.base_url,
    model: parsed.model,
    api_key: parsed.api_key,
    babeldoc: parsed.babeldoc,
    qps: parsed.qps,
    chat_thinking: typeof parsed.chat_thinking === 'boolean' ? parsed.chat_thinking : true,
  };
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
    providerPreset: (live && live.provider_preset) || (base_url ? (/deepseek\.com/i.test(base_url) ? 'deepseek' : 'custom') : DEFAULT_PROVIDER_PRESET),
    chatThinking: live ? live.chat_thinking !== false : true,
  };
}

function createTranslationSettings({file, safeStorage, env = process.env, call}) {
  let current = initialSettings(env);
  let pendingRestart=false, loadError='';
  async function available() {
    if(process.platform==='linux' && !['gnome_libsecret','kwallet','kwallet5','kwallet6'].includes(safeStorage.getSelectedStorageBackend?.())) return false;
    return safeStorage.isAsyncEncryptionAvailable ? safeStorage.isAsyncEncryptionAvailable() : safeStorage.isEncryptionAvailable();
  }
  function summary(){const {api_key,...visible}=current;return {...visible,key_configured:!!api_key,pending_restart:pendingRestart,error:loadError};}
  // Push a freshly saved configuration into the running sidecar so the very
  // next translation/chat request uses it.  A failure is surfaced, never
  // hidden: the settings then keep the old "restart to apply" contract.
  async function applyHotReload(next) {
    if (typeof call !== 'function') return {applied: false, error: ''};
    try {
      const result = await call('reload_gateway', {
        base_url: next.base_url,
        model: next.model,
        api_key: next.api_key,
        qps: next.qps,
        babeldoc: next.babeldoc,
        provider_preset: next.provider_preset,
        chat_thinking: next.chat_thinking,
      }, RELOAD_TIMEOUT_MS);
      const applied = !!(result && result.ok);
      return applied ? {applied, error: ''} : {applied, error: String((result && result.error) || 'sidecar 未确认热更新结果')};
    } catch (error) {
      return {applied: false, error: error && error.message ? error.message : String(error)};
    }
  }
  async function runProbe(input){
    if (typeof call !== 'function') throw new Error('sidecar 未连接，无法测试 API 连接');
    const typed = (key) => (input && typeof input[key] === 'string' ? input[key].trim() : '');
    const params = {};
    if (typed('base_url')) params.base_url = typed('base_url');
    if (typed('model')) params.model = typed('model');
    // The saved key never leaves the main process, so an untouched key field
    // simply reuses it for the probe.
    if (typed('api_key')) params.api_key = typed('api_key');
    else if (current.api_key) params.api_key = current.api_key;
    if (!params.base_url && current.base_url) params.base_url = current.base_url;
    if (!params.model && current.model) params.model = current.model;
    // A probe must not inherit the previously saved DeepSeek preset when the
    // dialog is testing a different endpoint: that would inject DeepSeek-only
    // `thinking` fields into an OpenAI/relay/Ollama request (HTTP 400).  The
    // renderer passes the preset it is showing; otherwise infer it from the URL.
    const requestedPreset = typed('provider_preset');
    if (PROVIDER_PRESETS.includes(requestedPreset)) params.provider_preset = requestedPreset;
    else if (params.base_url && params.base_url !== current.base_url) params.provider_preset = inferPreset(undefined, params.base_url);
    if (input && Number.isFinite(Number(input.timeout_ms)) && Number(input.timeout_ms) > 0) params.timeout_ms = Number(input.timeout_ms);
    const result = await call('translation_probe', params, PROBE_TIMEOUT_MS);
    return result && typeof result === 'object' ? result : {ok: false, error: 'sidecar 返回了无法识别的测试结果'};
  }
  /**
   * `GET {base_url}/models` through the sidecar (Rust owns the HTTP client, so
   * the key never crosses into a renderer-visible error message).  Failures are
   * values — the settings pane renders them inline instead of throwing.
   */
  async function runFetchModels(input){
    const typed = (key) => (input && typeof input[key] === 'string' ? input[key].trim() : '');
    const base_url = (typed('base_url') || current.base_url || '').replace(/\/+$/, '');
    // A draft key typed in the pane wins; otherwise reuse the saved one.
    const api_key = typed('api_key') || current.api_key || '';
    if (!base_url) return {ok: false, error: '请先填写 API Base URL 再拉取模型列表'};
    if (!api_key) return {ok: false, error: '请先填写 API Key 再拉取模型列表'};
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
  const settings = {
    summary,
    environment(){return {
      ...(current.base_url?{MOONLIGHT_UPSTREAM:current.base_url}:{}),
      ...(current.model?{MOONLIGHT_MODEL:current.model}:{}),
      ...(current.api_key?{MOONLIGHT_UPSTREAM_KEY:current.api_key}:{}),
      ...(current.babeldoc?{MOONLIGHT_BABELDOC_BIN:current.babeldoc}:{}),
      // The sidecar resolves the wire dialect from this preset.  Without it a
      // restarted app fell back to "deepseek" and injected `thinking` into
      // saved OpenAI/relay/Ollama endpoints (G1 regression, Batch G4 fix).
      ...(current.provider_preset?{MOONLIGHT_PRESET:current.provider_preset}:{}),
      MOONLIGHT_QPS:String(current.qps),
    };},
    async load(){
      try {
        const saved=JSON.parse(await fs.readFile(file,'utf8'));
        if(!await available())throw new Error('系统凭据存储不可用，无法读取翻译 API 配置');
        const bytes=Buffer.from(saved.encrypted,'base64');
        const text=safeStorage.decryptStringAsync?(await safeStorage.decryptStringAsync(bytes)).result:safeStorage.decryptString(bytes);
        const parsed=JSON.parse(text);
        if(!parsed||typeof parsed.base_url!=='string'||typeof parsed.model!=='string'||typeof parsed.api_key!=='string'||typeof parsed.babeldoc!=='string'||!Number.isInteger(parsed.qps))throw new Error('invalid configuration');
        current=normalizeLoaded(parsed);
      }catch(e){if(e.code!=='ENOENT')loadError='无法读取翻译 API 配置，请重新保存';}
      return summary();
    },
    async save(input){
      const base_url=String(input.base_url||'').trim().replace(/\/+$/,'');
      let url;try{url=new URL(base_url);}catch{throw new Error('请输入完整的 API Base URL');}
      if(!['https:','http:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)throw new Error('API 地址必须是 HTTP(S) 地址，不能含账号、查询参数或片段');
      if(/\/chat\/completions$/i.test(url.pathname))throw new Error('请填写 Base URL（通常以 /v1 结尾），不要包含 /chat/completions');
      const model=String(input.model||'').trim();if(!model)throw new Error('请输入模型 ID');
      const api_key=String(input.api_key||'').trim()||(base_url===current.base_url?current.api_key:'');
      if(!api_key)throw new Error('请输入 API Key；更换地址时需要重新填写');
      const qps=Number(input.qps);if(!Number.isInteger(qps)||qps<1||qps>20)throw new Error('翻译 QPS 应为 1–20 的整数');
      const babeldoc=String(input.babeldoc||'').trim();
      if(babeldoc){if(!path.isAbsolute(babeldoc))throw new Error('BabelDOC 路径必须是完整路径');await fs.access(babeldoc);}
      const provider_preset=PROVIDER_PRESETS.includes(input.provider_preset)
        ? input.provider_preset
        : (base_url===current.base_url&&PROVIDER_PRESETS.includes(current.provider_preset)
          ? current.provider_preset
          : inferPreset(undefined, base_url));
      const chat_thinking=typeof input.chat_thinking==='boolean'?input.chat_thinking:current.chat_thinking;
      const next={provider_preset,base_url,model,api_key,babeldoc,qps,chat_thinking};
      if(!await available())throw new Error('系统凭据存储不可用，未保存 API Key');
      const bytes=safeStorage.encryptStringAsync?await safeStorage.encryptStringAsync(JSON.stringify(next)):safeStorage.encryptString(JSON.stringify(next));
      await fs.mkdir(path.dirname(file),{recursive:true});
      await fs.writeFile(file+'.tmp',JSON.stringify({encrypted:bytes.toString('base64')}),{mode:0o600});
      await fs.rename(file+'.tmp',file);
      current=next;pendingRestart=true;loadError='';
      const reload=await applyHotReload(next);
      if(reload.applied)pendingRestart=false;
      else if(reload.error)loadError=`翻译配置已保存，但立即生效失败：${reload.error}；请重启软件后生效`;
      return summary();
    },
    // Renderer facing diagnostics: a broken connection is a value, not a throw.
    test(input){return runProbe(input);},
    checkBabeldoc(input){return runBabeldocCheck(input);},
    fetchModels(input){return runFetchModels(input);},
    // Single entry point for `translation:action`, so the IPC whitelist and the
    // implementation cannot drift apart.
    async handle(action,input){
      if(!TRANSLATION_SETTINGS_ACTIONS.includes(action))throw new Error('未知翻译配置操作');
      if(action==='status')return summary();
      if(action==='save')return settings.save(input);
      if(action==='test')return runProbe(input);
      if(action==='fetchModels')return runFetchModels(input);
      return runBabeldocCheck(input);
    },
    actions:()=>[...TRANSLATION_SETTINGS_ACTIONS],
  };
  return settings;
}
module.exports={createTranslationSettings,TRANSLATION_SETTINGS_ACTIONS,PROVIDER_PRESETS,PROVIDER_DEFAULTS,DEEPSEEK_DEFAULTS,DEFAULT_PROVIDER_PRESET,appInfoSummary};
