import { useEffect, useState } from "react";
import { CheckCircle2, ChevronDown, ExternalLink, Loader2, PlugZap, Plus, RefreshCw, ScanSearch, Sparkles, Trash2 } from "lucide-react";
import { api, type ModelPresetSetting, type TranslationSettings as Settings } from "./api";
import type { ProviderPreset } from "./types";
import { cleanIpcError, humanizeAiError } from "./errorHumanizer";
import GlossaryEditor from "./GlossaryEditor";

type Diagnostic = { ok?: boolean; error?: string; model?: string; latency_ms?: number; version?: string; path?: string } | null;

const PRESETS: { key: ProviderPreset; label: string }[] = [
  { key: "deepseek", label: "DeepSeek 官方（推荐）" },
  { key: "opencode_go", label: "OpenCode Go" },
  { key: "openai", label: "OpenAI 兼容接口" },
  { key: "custom", label: "自定义中转 / 本地模型" },
];

type ProviderProfile = { base_url?: string; model?: string; qps?: number; key_configured?: boolean };

/** 预设只负责「一键填好地址与模型」，所有字段之后仍可自由修改。 */
const PRESET_DEFAULTS: Record<"deepseek" | "opencode_go" | "openai", { base_url: string; model: string }> = {
  deepseek: { base_url: "https://api.deepseek.com/v1", model: "deepseek-flash" },
  opencode_go: { base_url: "https://opencode.ai/inference/go/openai/v1", model: "gpt-5-mini" },
  openai: { base_url: "https://api.openai.com/v1", model: "gpt-4.1-mini" },
};

/** 内置推荐模型：模型 ID 既可下拉选择，也可直接手填任意值。 */
const RECOMMENDED_MODELS = ["deepseek-flash", "deepseek-v4-pro", "gpt-4.1-mini", "qwen3-max"];

const isPreset = (value: unknown): value is ProviderPreset => value === "deepseek" || value === "opencode_go" || value === "openai" || value === "custom";

/**
 * 旧配置没有 `provider_preset` / `chat_thinking`：按 Base URL 推断预设，绝不
 * 改写老用户已保存的地址与模型；只有「从未配置过」才按 DeepSeek 预填，
 * 保证首次安装只填 1 个 API Key 就能全功能运行。
 */
function withDefaults(value: Settings, prefillEmpty: boolean): Settings {
  const base_url = String(value.base_url || "").trim();
  const preset: ProviderPreset = isPreset(value.provider_preset)
    ? value.provider_preset
    : /deepseek\.com/i.test(base_url)
      ? "deepseek"
      : base_url
        ? "custom"
        : "deepseek";
  const next: Settings = { ...value, provider_preset: preset, chat_thinking: value.chat_thinking !== false };
  if (prefillEmpty && !base_url) {
    next.base_url = PRESET_DEFAULTS.deepseek.base_url;
    next.model = next.model || PRESET_DEFAULTS.deepseek.model;
    next.provider_preset = "deepseek";
  }
  return next;
}

export default function TranslationSettings({ onChanged, onDirtyChange, onBusyChange }: { onChanged?: () => void; onDirtyChange?: (dirty: boolean) => void; onBusyChange?: (busy: boolean) => void } = {}) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [glossaryDirty, setGlossaryDirty] = useState(false);
  const [glossaryBusy, setGlossaryBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [checking, setChecking] = useState<string>("");
  const [presetNote, setPresetNote] = useState<Record<string, string>>({});
  const [presetModels, setPresetModels] = useState<Record<string, string[]>>({});
  const [diagnostic, setDiagnostic] = useState<Diagnostic>(null);
  const [models, setModels] = useState<string[]>([]);
  const [fetching, setFetching] = useState(false);
  const [fetchNote, setFetchNote] = useState("");
  // QPS is edited as a string so backspacing never snaps the field to 0; it is
  // clamped to 1–20 on blur/save.
  const [qpsDraft, setQpsDraft] = useState("");

  useEffect(() => { onDirtyChange?.(dirty || glossaryDirty); }, [dirty, glossaryDirty, onDirtyChange]);
  useEffect(() => { onBusyChange?.(busy || glossaryBusy); }, [busy, glossaryBusy, onBusyChange]);
  /** Any edit clears stale feedback and flags the modal as dirty. */
  const markDirty = () => {
    setDirty(true);
    setSaved("");
    setDiagnostic(null);
  };

  useEffect(() => {
    void api.translationAction("status")
      .then((value) => {
        const next = withDefaults(value as Settings, true);
        setSettings(next);
        setQpsDraft(String(next.qps ?? ""));
        setDirty(false);
      })
      .catch((e) => setError(cleanIpcError(e, "读取翻译配置失败")));
  }, []);
  const change = (field: string, value: string | number | boolean) => {
    markDirty();
    setSettings((current) => current ? { ...current, [field]: value } : current);
  };
  const preset = isPreset(settings?.provider_preset) ? settings!.provider_preset! : "custom";
  const chatThinking = settings?.chat_thinking !== false;
  const modelOptions = [...new Set([...RECOMMENDED_MODELS, ...(settings?.model ? [settings.model] : []), ...models])];
  const commitQps = (): number => {
    const raw = qpsDraft.trim();
    const num = Number(raw);
    if (raw && Number.isFinite(num)) return Math.min(20, Math.max(1, Math.round(num)));
    return 1;
  };
  const applyPreset = (next: ProviderPreset) => {
    setFetchNote("");
    setModels([]);
    setSaved("");
    setDiagnostic(null);
    setDirty(true);
    const profile = (settings as (Settings & { profiles?: Record<string, ProviderProfile> }) | null)?.profiles?.[next];
    const defaults = next === "custom" ? null : PRESET_DEFAULTS[next];
    if (next !== preset || (defaults && defaults.base_url !== settings?.base_url)) setKey("");
    const profileQps = profile && typeof profile.qps === "number" ? profile.qps : settings?.qps;
    setQpsDraft(String(profileQps ?? ""));
    setSettings((current) => {
      if (!current) return current;
      if (next === "custom") {
        if (profile && profile.base_url && profile.model) {
          return {
            ...current,
            provider_preset: "custom",
            base_url: profile.base_url,
            model: profile.model,
            ...(typeof profile.qps === "number" ? { qps: profile.qps } : {}),
            key_configured: profile.key_configured === true,
          };
        }
        return { ...current, provider_preset: "custom", key_configured: false };
      }
      if (profile && profile.base_url && profile.model) {
        return {
          ...current,
          provider_preset: next,
          base_url: profile.base_url,
          model: profile.model,
          ...(typeof profile.qps === "number" ? { qps: profile.qps } : {}),
          key_configured: profile.key_configured === true,
        };
      }
      // No saved profile: switching only prefills the defaults and marks the
      // key as unconfigured (never silently reuses another service's key).
      const target = PRESET_DEFAULTS[next];
      return { ...current, provider_preset: next, base_url: target.base_url, model: target.model, key_configured: false };
    });
  };
  const save = async () => {
    setBusy(true); setError(""); setSaved("");
    const qpsValue = commitQps();
    setQpsDraft(String(qpsValue));
    try {
      const next = await api.translationAction("save", { ...settings, qps: qpsValue, api_key: key }) as Settings;
      setSettings(withDefaults(next, false));
      setKey("");
      setQpsDraft(String(withDefaults(next, false).qps ?? ""));
      setSaved(next.pending_restart ? "配置已保存，重启软件后生效" : "配置已保存并即时生效（无需重启）");
      setDirty(false);
      // 让「通用与论文库」页签即时刷新模型与凭据状态（C03）。
      onChanged?.();
    } catch (e) { setError(humanizeAiError(e, "保存翻译配置失败")); }
    finally { setBusy(false); }
  };
  const testApi = async () => {
    setChecking("api"); setDiagnostic(null); setError("");
    try {
      const result = await api.translationAction("test", { base_url: settings?.base_url, model: settings?.model, api_key: key, provider_preset: preset }) as Diagnostic;
      setDiagnostic(result);
    } catch (e) { setDiagnostic({ ok: false, error: cleanIpcError(e, "连接失败") }); }
    finally { setChecking(""); }
  };
  const checkBabeldoc = async () => {
    setChecking("babeldoc"); setDiagnostic(null); setError("");
    try {
      const result = await api.translationAction("checkBabeldoc", { path: settings?.babeldoc }) as Diagnostic;
      setDiagnostic(result);
    } catch (e) { setDiagnostic({ ok: false, error: cleanIpcError(e, "检查失败") }); }
    finally { setChecking(""); }
  };
  // `/v1/models` 探测由主进程（sidecar）发起，Key 不会进入渲染进程的错误信息。
  const fetchModels = async () => {
    setFetching(true); setFetchNote(""); setError("");
    try {
      const result = await api.translationAction("fetchModels", { base_url: settings?.base_url, api_key: key, provider_preset: preset }) as { ok?: boolean; models?: string[]; error?: string };
      const list = result && Array.isArray(result.models) ? result.models.filter((entry) => typeof entry === "string" && entry.trim()) : [];
      if (result?.ok && list.length) {
        setModels(list);
        setFetchNote(`已拉取 ${list.length} 个可用模型，可从下拉列表选择或继续手动输入`);
      } else {
        setFetchNote(`拉取模型失败：${result?.error ? cleanIpcError(result.error, "接口没有返回可用模型，请手动填写模型 ID") : "接口没有返回可用模型，请手动填写模型 ID"}`);
      }
    } catch (e) { setFetchNote(`拉取模型失败：${cleanIpcError(e, "接口没有返回可用模型")}`); }
    finally { setFetching(false); }
  };

  const presets = settings?.presets ?? [];
  const updatePreset = (id: string, field: keyof ModelPresetSetting, value: string | boolean) => {
    markDirty();
    setSettings((current) => current ? {
      ...current,
      presets: (current.presets || []).map((preset) => preset.id === id ? { ...preset, [field]: value, auto: false } : preset),
    } : current);
  };
  const addPreset = () => {
    markDirty();
    setSettings((current) => {
      if (!current) return current;
      const id = `preset-${Date.now().toString(36)}`;
      const preset: ModelPresetSetting = {
        id,
        name: "新模型预设",
        provider_preset: "custom",
        base_url: current.base_url,
        model: current.model,
        supports_thinking: true,
      };
      return { ...current, presets: [...(current.presets || []), preset], translation_preset_id: current.translation_preset_id || id, qa_preset_id: current.qa_preset_id || id };
    });
  };
  const removePreset = (id: string) => {
    markDirty();
    setSettings((current) => {
      if (!current) return current;
      const remaining = (current.presets || []).filter((preset) => preset.id !== id);
      const fallback = remaining[0]?.id;
      return {
        ...current,
        presets: remaining,
        translation_preset_id: current.translation_preset_id === id ? fallback : current.translation_preset_id,
        qa_preset_id: current.qa_preset_id === id ? fallback : current.qa_preset_id,
      };
    });
  };
  const testPreset = async (preset: ModelPresetSetting) => {
    setChecking(`preset:${preset.id}`);
    setPresetNote((current) => ({ ...current, [preset.id]: "正在连接…" }));
    try {
      const result = await api.translationAction("test", {
        base_url: preset.base_url, model: preset.model, api_key: preset.api_key ?? "", provider_preset: preset.provider_preset, preset_id: preset.id,
      }) as Diagnostic;
      setPresetNote((current) => ({ ...current, [preset.id]: result?.ok ? `连接成功${result.model ? ` · ${result.model}` : ""}` : `失败：${result?.error ? cleanIpcError(result.error, "未知错误") : "未知错误"}` }));
    } catch (e) {
      setPresetNote((current) => ({ ...current, [preset.id]: `失败：${cleanIpcError(e, "连接失败")}` }));
    } finally { setChecking(""); }
  };
  /**
   * 每行独立的 `/v1/models` 探测：同源预设继承主 Key，独立中转站保存后
   * 复用该预设自己的 Key；Key 只在主进程使用，绝不回传渲染进程。
   */
  const fetchPresetModels = async (preset: ModelPresetSetting) => {
    setChecking(`models:${preset.id}`);
    setPresetNote((current) => ({ ...current, [preset.id]: "正在拉取模型列表…" }));
    try {
      const result = await api.translationAction("fetchModels", { base_url: preset.base_url, api_key: preset.api_key ?? "", preset_id: preset.id }) as { ok?: boolean; models?: string[]; error?: string };
      const list = result && Array.isArray(result.models) ? result.models.filter((entry) => typeof entry === "string" && entry.trim()) : [];
      if (result?.ok && list.length) {
        setPresetModels((current) => ({ ...current, [preset.id]: list }));
        setPresetNote((current) => ({ ...current, [preset.id]: `已拉取 ${list.length} 个模型，可从模型输入框下拉选择` }));
      } else {
        setPresetNote((current) => ({ ...current, [preset.id]: `拉取模型失败：${result?.error ? cleanIpcError(result.error, "接口没有返回可用模型，请手动填写模型 ID") : "接口没有返回可用模型，请手动填写模型 ID"}` }));
      }
    } catch (e) {
      setPresetNote((current) => ({ ...current, [preset.id]: `拉取模型失败：${cleanIpcError(e, "接口没有返回可用模型")}` }));
    } finally { setChecking(""); }
  };
  /** 每行诊断信息：成功的连接/列表是 status，失败是 alert。 */
  const presetNoteOk = (note: string) => /^(连接成功|已拉取)/.test(note);

  return <section className="ai-settings translation-settings"><h3>模型与 API（DeepSeek）</h3>
    <p className="small muted">支持 DeepSeek 官方与任意 OpenAI 兼容的 Chat Completions 接口，用于选区翻译和 API 问答；整篇 PDF 原位翻译另外需要 BabelDOC。首次使用只需填写 1 个 API Key。</p>
    {settings && <>
      <div className="pill-list" role="group" aria-label="服务商预设">
        {PRESETS.map((item) => <button
          key={item.key}
          type="button"
          className={`pill ${preset === item.key ? "on" : ""}`}
          aria-pressed={preset === item.key}
          onClick={() => applyPreset(item.key)}
        >{item.key === "deepseek" && <Sparkles size={12} />}{item.label}</button>)}
      </div>
      {preset === "deepseek" && <p className="small muted">
        在 <a href="https://platform.deepseek.com/api_keys" target="_blank" rel="noreferrer">platform.deepseek.com <ExternalLink size={11} /></a> 获取 API Key；<span className="mono">deepseek-flash</span> 自带多模态识图且翻译速度最快（可选 <span className="mono">deepseek-v4-pro</span> 做深度推理）。
      </p>}
      {preset === "opencode_go" && <p className="small muted">OpenCode Go 预设会恢复该服务的已保存配置；切换服务时请重新确认模型与 Key。</p>}
      {preset === "openai" && <p className="small muted">OpenAI 官方地址默认填好，可改为任何兼容 OpenAI 协议的中转站；模型 ID 以服务商文档为准。</p>}
      {preset === "custom" && <p className="small muted">适合 Ollama / vLLM / 第三方代理：填写完整 Base URL（通常以 <span className="mono">/v1</span> 结尾）与模型 ID，本地服务可填 <span className="mono">http://127.0.0.1:11434/v1</span>。</p>}
      <label>API Base URL<input aria-label="翻译 API 地址" type="url" placeholder="https://api.deepseek.com/v1" value={settings.base_url} onChange={(e) => change("base_url", e.target.value)} /></label>
      <label>API Key<input aria-label="翻译 API Key" type="password" autoComplete="off" value={key} placeholder={settings.key_configured ? "已配置；留空保留当前 Key" : "请输入 API Key"} onChange={(e) => { setKey(e.target.value); markDirty(); }} /></label>
      <label>模型 ID<input aria-label="翻译模型 ID" list="translation-model-options" placeholder="填写服务提供的准确模型 ID，例如 deepseek-flash" value={settings.model} onChange={(e) => change("model", e.target.value)} /></label>
      <datalist id="translation-model-options">{modelOptions.map((id) => <option key={id} value={id} />)}</datalist>
      <div className="row-actions">
        <button className="btn tiny" aria-label="拉取模型列表" disabled={fetching} onClick={() => void fetchModels()}>{fetching ? <Loader2 className="spin" size={13} /> : <RefreshCw size={13} />}拉取模型列表</button>
        <span className="small muted">从服务商 <span className="mono">/v1/models</span> 拉取可用模型，也可自由输入任意模型 ID</span>
      </div>
      {fetchNote && <p className="small muted" role="status">{fetchNote}</p>}
      <label>翻译 QPS<input aria-label="翻译 QPS" type="text" inputMode="numeric" value={qpsDraft} onChange={(e) => { setQpsDraft(e.target.value); markDirty(); }} onBlur={() => { const next = commitQps(); setQpsDraft(String(next)); if (next !== settings.qps) change("qps", next); }} /></label>
      <label>BabelDOC 可执行文件（可选）<input aria-label="BabelDOC 路径" value={settings.babeldoc} placeholder="留空则从系统 PATH 查找 babeldoc" onChange={(e) => change("babeldoc", e.target.value)} /></label>
      <p className="small muted">Windows 便携包已内置 BabelDOC（含 Python 运行时），无需另行安装；首次翻译会自动下载版式模型与字体（约 100–200MB，之后离线可复用）。仅在需要自定义版本/排障时，才填写外部 <code>babeldoc.exe</code> 路径。</p>
      <div className="actions">
        <button className="btn" disabled={busy} onClick={() => void api.translationAction("pickBabeldoc").then((p) => { if (p) change("babeldoc", String(p)); }).catch((e) => setError(cleanIpcError(e)))}>选择 BabelDOC</button>
        <button className="btn" disabled={busy || checking === "api"} onClick={() => void testApi()}>{checking === "api" ? <Loader2 className="spin" size={14} /> : <PlugZap size={14} />}测试 API 连接</button>
        <button className="btn" disabled={busy || checking === "babeldoc"} onClick={() => void checkBabeldoc()}>{checking === "babeldoc" ? <Loader2 className="spin" size={14} /> : <ScanSearch size={14} />}检查 BabelDOC</button>
      </div>
      {diagnostic && <p className={diagnostic.ok ? "report-box" : "error-box"} role={diagnostic.ok ? "status" : "alert"}>
        {diagnostic.ok
          ? <><CheckCircle2 size={13} /> {diagnostic.model ? `连接成功 · 模型 ${diagnostic.model}` : "检查通过"}{diagnostic.latency_ms != null ? ` · ${diagnostic.latency_ms} ms` : ""}{diagnostic.path ? ` · ${diagnostic.path}` : ""}{diagnostic.version ? ` · ${diagnostic.version}` : ""}</>
          : `检查失败：${diagnostic.error ? cleanIpcError(diagnostic.error, "未知错误") : "未知错误"}`}
      </p>}
      {/* Batch G8 · C10: multi-model presets while the 1-Key first screen stays minimal. */}
      <details className="settings-section preset-manager" aria-label="多模型预设与分角色绑定（高级）">
        <summary><span>多模型预设与分角色绑定（高级）</span><ChevronDown size={14} /></summary>
        <p className="small muted" style={{ margin: "6px 0 8px" }}>同源预设自动继承主 API Key，无需重复输入；可让文档翻译与 AI 伴读各自使用不同服务或模型。</p>
        {presets.map((preset) => (
          <div className="preset-row" key={preset.id} data-preset-id={preset.id}>
            <div className="preset-row-fields">
              <label className="preset-field"><span>名称</span><input aria-label={`预设名称 ${preset.name}`} value={preset.name} onChange={(event) => updatePreset(preset.id, "name", event.target.value)} /></label>
              <label className="preset-field"><span>服务商</span><select aria-label={`预设服务商 ${preset.name}`} value={preset.provider_preset || "custom"} onChange={(event) => updatePreset(preset.id, "provider_preset", event.target.value)}>
                <option value="deepseek">DeepSeek</option><option value="opencode_go">OpenCode Go</option><option value="openai">OpenAI</option><option value="custom">自定义</option>
              </select></label>
              <label className="preset-field model"><span>模型</span><input aria-label={`预设模型 ${preset.name}`} list={`preset-model-options-${preset.id}`} value={preset.model} placeholder="模型 ID" onChange={(event) => updatePreset(preset.id, "model", event.target.value)} /></label>
              <label className="preset-field base-url"><span>地址</span><input aria-label={`预设地址 ${preset.name}`} value={preset.base_url || ""} placeholder="https://…/v1" onChange={(event) => updatePreset(preset.id, "base_url", event.target.value)} /></label>
              <label className="preset-field api-key"><span>API Key</span><input type="password" autoComplete="off" aria-label={`预设 API Key ${preset.name}`} placeholder={preset.key_configured ? "已配置，留空保留" : "独立地址的 API Key"} value={preset.api_key ?? ""} onChange={(event) => updatePreset(preset.id, "api_key", event.target.value)} /></label>
              <datalist id={`preset-model-options-${preset.id}`}>{(presetModels[preset.id] || []).map((id) => <option key={id} value={id} />)}</datalist>
            </div>
            <div className="preset-row-actions">
              <label className="preset-check"><input type="checkbox" checked={preset.supports_thinking !== false} onChange={(event) => updatePreset(preset.id, "supports_thinking", event.target.checked)} />支持思考</label>
              <button type="button" className="btn tiny" aria-label={`测试连接 ${preset.name}`} disabled={busy || checking === `preset:${preset.id}`} onClick={() => void testPreset(preset)}>{checking === `preset:${preset.id}` ? <Loader2 className="spin" size={12} /> : <PlugZap size={12} />}测试连接</button>
              <button type="button" className="btn tiny" aria-label={`拉取模型列表 ${preset.name}`} disabled={busy || fetching || checking === `models:${preset.id}`} onClick={() => void fetchPresetModels(preset)}>{checking === `models:${preset.id}` ? <Loader2 className="spin" size={12} /> : <RefreshCw size={12} />}拉取模型列表</button>
              <button type="button" className="btn tiny danger" aria-label={`删除预设 ${preset.name}`} disabled={busy || presets.length <= 1} onClick={() => removePreset(preset.id)}><Trash2 size={12} />删除</button>
            </div>
            {presetNote[preset.id] && <p className={presetNoteOk(presetNote[preset.id]) ? "small report-box" : "small error-box"} role={presetNoteOk(presetNote[preset.id]) ? "status" : "alert"}>{presetNote[preset.id]}</p>}
          </div>
        ))}
        <div className="preset-roles">
          <label>文档翻译使用<select aria-label="文档翻译使用预设" value={settings.translation_preset_id || presets[0]?.id || ""} onChange={(event) => change("translation_preset_id", event.target.value)}>
            {presets.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
          </select></label>
          <label>AI 伴读问答默认使用<select aria-label="AI 伴读问答默认使用预设" value={settings.qa_preset_id || presets[0]?.id || ""} onChange={(event) => change("qa_preset_id", event.target.value)}>
            {presets.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
          </select></label>
          <button type="button" className="btn tiny" aria-label="新增模型预设" disabled={busy} onClick={addPreset}><Plus size={12} />新增预设</button>
        </div>
      </details>
      <section className="settings-section thinking-policy" aria-label="思考模式路由策略">
        <h3>思考模式路由策略</h3>
        <p className="small muted" style={{ margin: 0 }}>DeepSeek 上游默认开启思考；Moonlight 按场景逐请求路由，既保证速度也保证深度。</p>
        <ul className="small muted" style={{ margin: "4px 0 0", paddingLeft: 18, display: "flex", flexDirection: "column", gap: 4 }}>
          <li>翻译场景（划词翻译 / 划词即译）：<span className="chip accent">默认关闭思考（极速响应）</span></li>
          <li>全文翻译（BabelDOC）：<span className="chip">默认关闭思考</span>，可在阅读器「翻译 ▾」下拉菜单中按次开启（更准但约慢 3~5 倍）</li>
          <li>论文问答 / 图表解读：见下方开关（推荐开启，逻辑与公式推导更准）</li>
        </ul>
        <label style={{ flexDirection: "row", alignItems: "center", gap: 8, margin: "8px 0 0" }} title="开启后问答会先输出思考过程再给出结论，首次响应约多等几秒">
          <input type="checkbox" aria-label="论文问答深度思考" checked={chatThinking} disabled={busy} onChange={(e) => change("chat_thinking", e.target.checked)} />
          <span>开启深度思考（论文问答 / 图表解读推荐，逻辑与公式推导更准）</span>
        </label>
      </section>
      <div className="actions">
        <button className="btn primary" disabled={busy} onClick={() => void save()}>{busy ? "保存中…" : "保存翻译配置"}</button>
        {settings.pending_restart && <button className="btn" disabled={busy} onClick={() => void api.translationAction("restart").catch((e) => setError(cleanIpcError(e)))}>重启并应用配置</button>}
      </div>
      {saved && <p className="report-box" role="status">{saved}</p>}
      {settings.pending_restart && <p className="small muted" role="status">配置已保存，重启软件后生效；请先完成正在进行的导入和任务。</p>}
      <p className="small muted">Key 由系统凭据存储加密，保存在本机应用设置中，不随论文库同步。OCR 在本机进行，无需 API Key。</p>
    </>}
    {(error || settings?.error) && <p className="error-box" role="alert">{error || settings?.error}</p>}
    <GlossaryEditor onDirtyChange={setGlossaryDirty} onBusyChange={setGlossaryBusy} />
  </section>;
}
