import { useEffect, useState } from "react";
import { CheckCircle2, ExternalLink, Loader2, PlugZap, RefreshCw, ScanSearch, Sparkles } from "lucide-react";
import { api, type TranslationSettings as Settings } from "./api";
import type { ProviderPreset } from "./types";
import GlossaryEditor from "./GlossaryEditor";

type Diagnostic = { ok?: boolean; error?: string; model?: string; latency_ms?: number; version?: string; path?: string } | null;

const PRESETS: { key: ProviderPreset; label: string }[] = [
  { key: "deepseek", label: "DeepSeek 官方（推荐）" },
  { key: "openai", label: "OpenAI 兼容接口" },
  { key: "custom", label: "自定义中转 / 本地模型" },
];

/** 预设只负责「一键填好地址与模型」，所有字段之后仍可自由修改。 */
const PRESET_DEFAULTS: Record<"deepseek" | "openai", { base_url: string; model: string }> = {
  deepseek: { base_url: "https://api.deepseek.com/v1", model: "deepseek-flash" },
  openai: { base_url: "https://api.openai.com/v1", model: "gpt-4.1-mini" },
};

/** 内置推荐模型：模型 ID 既可下拉选择，也可直接手填任意值。 */
const RECOMMENDED_MODELS = ["deepseek-flash", "deepseek-v4-pro", "gpt-4.1-mini", "qwen3-max"];

const isPreset = (value: unknown): value is ProviderPreset => value === "deepseek" || value === "openai" || value === "custom";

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

export default function TranslationSettings({ onChanged }: { onChanged?: () => void } = {}) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [checking, setChecking] = useState<"" | "api" | "babeldoc">("");
  const [diagnostic, setDiagnostic] = useState<Diagnostic>(null);
  const [models, setModels] = useState<string[]>([]);
  const [fetching, setFetching] = useState(false);
  const [fetchNote, setFetchNote] = useState("");

  useEffect(() => { void api.translationAction("status").then((value) => setSettings(withDefaults(value as Settings, true))).catch((e) => setError(e.message)); }, []);
  const change = (field: string, value: string | number | boolean) => setSettings((current) => current ? { ...current, [field]: value } : current);
  const preset = isPreset(settings?.provider_preset) ? settings!.provider_preset! : "custom";
  const chatThinking = settings?.chat_thinking !== false;
  const modelOptions = [...new Set([...RECOMMENDED_MODELS, ...(settings?.model ? [settings.model] : []), ...models])];
  const applyPreset = (next: ProviderPreset) => {
    setFetchNote("");
    setModels([]);
    setSettings((current) => {
      if (!current) return current;
      if (next === "custom") return { ...current, provider_preset: "custom" };
      const defaults = PRESET_DEFAULTS[next];
      return { ...current, provider_preset: next, base_url: defaults.base_url, model: defaults.model };
    });
  };
  const save = async () => {
    setBusy(true); setError(""); setSaved("");
    try {
      const next = await api.translationAction("save", { ...settings, api_key: key }) as Settings;
      setSettings(withDefaults(next, false));
      setKey("");
      setSaved(next.pending_restart ? "配置已保存，重启软件后生效" : "配置已保存并即时生效（无需重启）");
      // 让「通用与论文库」页签即时刷新模型与凭据状态（C03）。
      onChanged?.();
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  const testApi = async () => {
    setChecking("api"); setDiagnostic(null); setError("");
    try {
      const result = await api.translationAction("test", { base_url: settings?.base_url, model: settings?.model, api_key: key, provider_preset: preset }) as Diagnostic;
      setDiagnostic(result);
    } catch (e) { setDiagnostic({ ok: false, error: (e as Error).message }); }
    finally { setChecking(""); }
  };
  const checkBabeldoc = async () => {
    setChecking("babeldoc"); setDiagnostic(null); setError("");
    try {
      const result = await api.translationAction("checkBabeldoc", { path: settings?.babeldoc }) as Diagnostic;
      setDiagnostic(result);
    } catch (e) { setDiagnostic({ ok: false, error: (e as Error).message }); }
    finally { setChecking(""); }
  };
  // `/v1/models` 探测由主进程（sidecar）发起，Key 不会进入渲染进程的错误信息。
  const fetchModels = async () => {
    setFetching(true); setFetchNote(""); setError("");
    try {
      const result = await api.translationAction("fetchModels", { base_url: settings?.base_url, api_key: key }) as { ok?: boolean; models?: string[]; error?: string };
      const list = result && Array.isArray(result.models) ? result.models.filter((entry) => typeof entry === "string" && entry.trim()) : [];
      if (result?.ok && list.length) {
        setModels(list);
        setFetchNote(`已拉取 ${list.length} 个可用模型，可从下拉列表选择或继续手动输入`);
      } else {
        setFetchNote(`拉取模型失败：${result?.error || "接口没有返回可用模型，请手动填写模型 ID"}`);
      }
    } catch (e) { setFetchNote(`拉取模型失败：${(e as Error).message}`); }
    finally { setFetching(false); }
  };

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
      {preset === "openai" && <p className="small muted">OpenAI 官方地址默认填好，可改为任何兼容 OpenAI 协议的中转站；模型 ID 以服务商文档为准。</p>}
      {preset === "custom" && <p className="small muted">适合 Ollama / vLLM / 第三方代理：填写完整 Base URL（通常以 <span className="mono">/v1</span> 结尾）与模型 ID，本地服务可填 <span className="mono">http://127.0.0.1:11434/v1</span>。</p>}
      <label>API Base URL<input aria-label="翻译 API 地址" type="url" placeholder="https://api.deepseek.com/v1" value={settings.base_url} onChange={(e) => change("base_url", e.target.value)} /></label>
      <label>API Key<input aria-label="翻译 API Key" type="password" autoComplete="off" value={key} placeholder={settings.key_configured ? "已配置；留空保留当前 Key" : "请输入 API Key"} onChange={(e) => setKey(e.target.value)} /></label>
      <label>模型 ID<input aria-label="翻译模型 ID" list="translation-model-options" placeholder="填写服务提供的准确模型 ID，例如 deepseek-flash" value={settings.model} onChange={(e) => change("model", e.target.value)} /></label>
      <datalist id="translation-model-options">{modelOptions.map((id) => <option key={id} value={id} />)}</datalist>
      <div className="row-actions">
        <button className="btn tiny" aria-label="拉取模型列表" disabled={fetching} onClick={() => void fetchModels()}>{fetching ? <Loader2 className="spin" size={13} /> : <RefreshCw size={13} />}拉取模型列表</button>
        <span className="small muted">从服务商 <span className="mono">/v1/models</span> 拉取可用模型，也可自由输入任意模型 ID</span>
      </div>
      {fetchNote && <p className="small muted" role="status">{fetchNote}</p>}
      <label>翻译 QPS<input aria-label="翻译 QPS" type="number" min="1" max="20" value={settings.qps} onChange={(e) => change("qps", Number(e.target.value))} /></label>
      <label>BabelDOC 可执行文件（可选）<input aria-label="BabelDOC 路径" value={settings.babeldoc} placeholder="留空则从系统 PATH 查找 babeldoc" onChange={(e) => change("babeldoc", e.target.value)} /></label>
      <p className="small muted">Windows 便携包已内置 BabelDOC（含 Python 运行时），无需另行安装；首次翻译会自动下载版式模型与字体（约 100–200MB，之后离线可复用）。仅在需要自定义版本/排障时，才填写外部 <code>babeldoc.exe</code> 路径。</p>
      <div className="actions">
        <button className="btn" disabled={busy} onClick={() => void api.translationAction("pickBabeldoc").then((p) => { if (p) change("babeldoc", String(p)); }).catch((e) => setError(e.message))}>选择 BabelDOC</button>
        <button className="btn" disabled={busy || checking === "api"} onClick={() => void testApi()}>{checking === "api" ? <Loader2 className="spin" size={14} /> : <PlugZap size={14} />}测试 API 连接</button>
        <button className="btn" disabled={busy || checking === "babeldoc"} onClick={() => void checkBabeldoc()}>{checking === "babeldoc" ? <Loader2 className="spin" size={14} /> : <ScanSearch size={14} />}检查 BabelDOC</button>
        <button className="btn primary" disabled={busy} onClick={() => void save()}>{busy ? "保存中…" : "保存翻译配置"}</button>
        {settings.pending_restart && <button className="btn" disabled={busy} onClick={() => void api.translationAction("restart").catch((e) => setError(e.message))}>重启并应用配置</button>}
      </div>
      {saved && <p className="report-box" role="status">{saved}</p>}
      {diagnostic && <p className={diagnostic.ok ? "report-box" : "error-box"} role={diagnostic.ok ? "status" : "alert"}>
        {diagnostic.ok
          ? <><CheckCircle2 size={13} /> {diagnostic.model ? `连接成功 · 模型 ${diagnostic.model}` : "检查通过"}{diagnostic.latency_ms != null ? ` · ${diagnostic.latency_ms} ms` : ""}{diagnostic.path ? ` · ${diagnostic.path}` : ""}{diagnostic.version ? ` · ${diagnostic.version}` : ""}</>
          : `检查失败：${diagnostic.error || "未知错误"}`}
      </p>}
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
      {settings.pending_restart && <p className="small muted" role="status">配置已保存，重启软件后生效；请先完成正在进行的导入和任务。</p>}
      <p className="small muted">Key 由系统凭据存储加密，保存在本机应用设置中，不随论文库同步。OCR 在本机进行，无需 API Key。</p>
    </>}
    {(error || settings?.error) && <p className="error-box" role="alert">{error || settings?.error}</p>}
    <GlossaryEditor />
  </section>;
}
