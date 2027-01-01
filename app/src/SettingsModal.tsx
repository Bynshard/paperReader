import ModalBackdrop from "./ModalBackdrop";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Cloud, Copy, CopyCheck, DatabaseBackup, Languages, LibraryBig, Sparkles, Tablet, X } from "lucide-react";
import AiSettings from "./AiSettings";
import BackupSettings from "./BackupSettings";
import CloudSync from "./CloudSync";
import DuplicateFinder from "./DuplicateFinder";
import LanPairing from "./LanPairing";
import TranslationSettings from "./TranslationSettings";
import BrowserConnectorSettings from "./BrowserConnectorSettings";
import { PDF_PAPER_ORDER, PDF_PAPER_PRESETS, THEME_CYCLE, THEME_MODE_HINTS, THEME_MODE_LABELS, useTheme } from "./theme";
import { api } from "./api";
import { useConfirm } from "./ConfirmDialog";
import type { AppInfo, Paper, ProviderPreset } from "./types";

export type TabKey = "general" | "translation" | "ai" | "cloud" | "backup" | "tablet";

/**
 * FEAT-AI-03: JSON snippet users paste into Cursor / Claude Desktop / VS Code.
 * The backend serves MCP over stdio (`moonlight-core --root <library> --mcp`);
 * this helper only builds the client-side configuration.
 */
export function mcpConfigText(library?: string | null): string {
  return JSON.stringify({
    mcpServers: {
      moonlight: { command: "moonlight-core", args: ["--root", library || "<library>", "--mcp"] },
    },
  }, null, 2);
}

/** Clipboard write with the same legacy fallback used by App (LAN / PWA). */
async function copyText(text: string) {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  let copied = false;
  try { copied = document.execCommand?.("copy") === true; } finally { area.remove(); }
  if (!copied) throw new Error("当前环境不支持剪贴板");
}

const TABS: { key: TabKey; label: string; icon: ReactNode }[] = [
  { key: "general", label: "通用与论文库", icon: <LibraryBig size={16} /> },
  // 第二个页签升级为「模型与 API（DeepSeek）」：1-Key 快速接入 + 预设 + 思考策略。
  // 内部 key 仍为 "translation"，兼容 App 的 openSettings("translation") 调用。
  { key: "translation", label: "模型与 API（DeepSeek）", icon: <Languages size={16} /> },
  { key: "ai", label: "AI 阅读助手", icon: <Sparkles size={16} /> },
  { key: "cloud", label: "云同步", icon: <Cloud size={16} /> },
  { key: "backup", label: "备份与恢复", icon: <DatabaseBackup size={16} /> },
  { key: "tablet", label: "平板伴读", icon: <Tablet size={16} /> },
];

const PRESET_LABELS: Record<ProviderPreset, string> = {
  deepseek: "DeepSeek 官方（推荐）",
  opencode_go: "OpenCode Go",
  openai: "OpenAI 兼容接口",
  custom: "自定义中转 / 本地模型",
};

function presetLabel(preset?: string): string {
  if (preset === "deepseek" || preset === "opencode_go" || preset === "openai" || preset === "custom") return PRESET_LABELS[preset];
  return "—";
}

export default function SettingsModal({ info, onClose, onChanged, onOpenPaper, initialTab, desktopActions = true }: { info: AppInfo | null; onClose: () => void; onChanged: () => void; onOpenPaper?: (paper: Paper) => void; initialTab?: TabKey; desktopActions?: boolean }) {
  const askConfirm = useConfirm();
  const [desktopTab, setTab] = useState<TabKey>(initialTab ?? "general");
  const tab = desktopActions ? desktopTab : "general";
  const [dirty, setDirty] = useState(false);
  const [childBusy, setChildBusy] = useState(false);
  const [academicStatus, setAcademicStatus] = useState<{ openalex_configured: boolean; semanticscholar_configured: boolean } | null>(null);
  const [openalexKey, setOpenalexKey] = useState("");
  const [semanticscholarKey, setSemanticscholarKey] = useState("");
  const [academicBusy, setAcademicBusy] = useState(false);
  const [academicNotice, setAcademicNotice] = useState("");
  const loadAcademicStatus = useCallback(() => {
    api.academicAction("status").then((status) => setAcademicStatus(status)).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (tab === "general") loadAcademicStatus();
  }, [tab, loadAcademicStatus]);
  const saveAcademic = async () => {
    if (academicBusy) return;
    setAcademicBusy(true);
    setAcademicNotice("");
    try {
      const input: Record<string, string> = {};
      if (openalexKey.trim()) input.openalex_api_key = openalexKey.trim();
      if (semanticscholarKey.trim()) input.semanticscholar_api_key = semanticscholarKey.trim();
      const status = await api.academicAction("save", input);
      setAcademicStatus(status);
      setOpenalexKey("");
      setSemanticscholarKey("");
      setAcademicNotice("已保存学术检索 API 设置");
    } catch (error) {
      setAcademicNotice(error instanceof Error && error.message ? error.message : "保存失败");
    } finally {
      setAcademicBusy(false);
    }
  };
  const clearAcademic = async (provider: "openalex" | "semanticscholar") => {
    if (academicBusy) return;
    setAcademicBusy(true);
    setAcademicNotice("");
    try {
      const input = provider === "openalex" ? { clear_openalex: true } : { clear_semanticscholar: true };
      const status = await api.academicAction("save", input);
      setAcademicStatus(status);
      if (provider === "openalex") setOpenalexKey("");
      else setSemanticscholarKey("");
      setAcademicNotice(provider === "openalex" ? "已清除 OpenAlex API Key" : "已清除 Semantic Scholar API Key");
    } catch (error) {
      setAcademicNotice(error instanceof Error && error.message ? error.message : "清除失败");
    } finally {
      setAcademicBusy(false);
    }
  };
  const lastInitialTab = useRef<TabKey | undefined>(initialTab);
  const [duplicates, setDuplicates] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const handleDirtyChange = useCallback((value: boolean) => setDirty(value), []);
  const handleBusyChange = useCallback((value: boolean) => setChildBusy(value), []);
  // Keep the active tab in sync when App requests another settings pane, but
  // never discard an in-progress edit silently.
  useEffect(() => {
    if (initialTab === lastInitialTab.current) return;
    lastInitialTab.current = initialTab;
    if (initialTab && !dirty) setTab(initialTab);
  }, [initialTab, dirty]);
  const requestClose = async () => {
    if (childBusy) return;
    if (dirty) {
      const ok = await askConfirm({
        title: "放弃未保存的修改？",
        description: "当前设置页有尚未保存的修改，关闭后将丢失。",
        confirmLabel: "放弃修改",
        cancelLabel: "继续编辑",
        danger: true,
      });
      if (!ok) return;
    }
    onClose();
  };
  const switchTab = async (next: TabKey) => {
    if (next === tab || childBusy) return;
    if (dirty) {
      const ok = await askConfirm({
        title: "切换设置页并放弃修改？",
        description: "当前设置页有尚未保存的修改，切换后这些修改将丢失。",
        confirmLabel: "切换并放弃",
        cancelLabel: "继续编辑",
        danger: true,
      });
      if (!ok) return;
    }
    setDirty(false);
    setChildBusy(false);
    setTab(next);
  };
  // 「通用与论文库」要显示刚保存的模型/凭据：保存后立刻重新拉一次 app_info，
  // 而不是等下一次打开弹窗（C03 实时摘要）。
  const [liveInfo, setLiveInfo] = useState<AppInfo | null>(info);
  useEffect(() => { setLiveInfo(info); }, [info]);
  const refreshInfo = () => {
    onChanged();
    api.appInfo().then(setLiveInfo).catch(() => undefined);
  };
  const shown = liveInfo ?? info;
  const theme = useTheme();
  const mcpJson = mcpConfigText(info?.library);
  const copyMcp = async () => {
    try { await copyText(mcpJson); setCopyState("copied"); }
    catch { setCopyState("failed"); }
  };
  return (
    <ModalBackdrop onClose={() => void requestClose()} busy={childBusy}>
      <section className="modal settings-modal" role="dialog" aria-modal="true" onClick={(event) => event.stopPropagation()} aria-label="设置与状态">
        <header className="modal-head">
          <h2>设置与状态</h2>
          <button className="icon-btn" aria-label="关闭设置" disabled={childBusy} onClick={() => void requestClose()}><X size={18} /></button>
        </header>
        <div className="settings-body">
          <nav className="settings-nav" aria-label="设置分类">
            {TABS.filter((item) => desktopActions || item.key === "general").map((item) => (
              <button key={item.key} className={tab === item.key ? "on" : ""} aria-current={tab === item.key ? "page" : undefined} onClick={() => void switchTab(item.key)}>
                {item.icon}<span>{item.label}</span>
              </button>
            ))}
          </nav>
          <div className="settings-pane">
            {tab === "general" && (
              <section className="settings-section">
                <h3>通用与论文库</h3>
                <dl>
                  <dt>版本</dt><dd>{shown?.version || "—"}</dd>
                  <dt>论文库目录</dt><dd className="mono small">{shown?.library || "—"}</dd>
                  <dt>服务商预设</dt><dd>{presetLabel(shown?.providerPreset)}</dd>
                  <dt>PDF 翻译模型</dt><dd>{shown?.model || "—"}</dd>
                  <dt>论文问答深度思考</dt><dd>{shown?.chatThinking === false ? "已关闭（响应更快）" : "已开启（默认，逻辑与公式推导更准）"}</dd>
                  <dt>凭据</dt><dd>{shown?.credentialConfigured ? "已配置（仅主进程 / 服务进程可见）" : "未配置 API：可在「模型与 API（DeepSeek）」中填写 Key，或登录 Codex 使用论文问答"}</dd>
                  <dt>离线能力</dt><dd>导入、分类、检索、原文阅读、批注与导出不依赖网络</dd>
                  <dt>升级快照</dt><dd className="mono small">{shown?.library ? `${shown.library}/backups` : "—"}（结构升级前自动生成，保留最近 5 份）</dd>
                </dl>
                <section className="settings-section" aria-label="外观主题">
                  <h3>外观主题</h3>
                  <div className="pill-list" role="group" aria-label="配色主题">
                    {THEME_CYCLE.map((mode) => <button key={mode} type="button"
                      className={`pill ${theme.mode === mode ? "on" : ""}`}
                      aria-pressed={theme.mode === mode}
                      title={THEME_MODE_HINTS[mode]}
                      onClick={() => theme.setMode(mode)}>{THEME_MODE_LABELS[mode]}</button>)}
                  </div>
                  <label style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 8 }} title="Zotero 7 同款 PDF 柔光反色，只在深色主题下生效；高亮颜色不受影响">
                    <input type="checkbox" aria-label="PDF 夜间反色" checked={theme.pdfNight} onChange={(event) => theme.setPdfNight(event.target.checked)} />
                    <span>PDF 夜间柔光反色（深色主题下仅反转纸面，保留高亮颜色）</span>
                  </label>
                  <div style={{ marginTop: 12 }}>
                    <p className="small" style={{ margin: "0 0 6px", fontWeight: 600 }}>PDF 护眼纸面底色</p>
                    <div className="pdf-paper-swatches" role="group" aria-label="PDF 护眼纸面底色">
                      {PDF_PAPER_ORDER.map((mode) => {
                        const preset = PDF_PAPER_PRESETS[mode];
                        const active = theme.pdfPaper === mode;
                        return <button key={mode} type="button" className={`pdf-paper-swatch${active ? " on" : ""}`}
                          aria-pressed={active} title={preset.hint} onClick={() => theme.setPdfPaper(mode)}>
                          <span className="pdf-paper-swatch-dot" style={{ background: preset.color }} aria-hidden="true" />
                          <span>{preset.label}</span>
                        </button>;
                      })}
                      <label className={`pdf-paper-swatch${theme.pdfPaper === "custom" ? " on" : ""}`} title={PDF_PAPER_PRESETS.custom.hint} style={{ flexDirection: "row", margin: 0 }}>
                        <input type="color" aria-label="自定义 PDF 护眼背景色" value={theme.pdfPaperColor}
                          onChange={(event) => theme.setPdfPaperColor(event.target.value)}
                          style={{ width: 18, height: 18, padding: 0, border: 0, background: "transparent", cursor: "pointer" }} />
                        <span>自定义 {theme.pdfPaperColor.toUpperCase()}</span>
                      </label>
                    </div>
                    <p className="pdf-paper-note" style={{ marginTop: 6 }}>
                      {theme.effectivePdfNight
                        ? "深色夜间反色开启时优先使用反色渲染；关闭后即可应用护眼纸色。"
                        : "通过正片叠底直接为 PDF 纸面着色（含留白与扫描页），保留彩图与批注原色。"}
                    </p>
                  </div>
                </section>
                <section className="settings-section" aria-label="学术检索与引用量 API">
                  <h3>学术检索与引用量 API（可选）</h3>
                  <div className="pill-list" role="group" aria-label="学术检索 API 状态">
                    <span className={`pill${academicStatus?.openalex_configured ? " on" : ""}`}>
                      OpenAlex {academicStatus?.openalex_configured ? "已配置" : "未配置"}
                    </span>
                    <span className={`pill${academicStatus?.semanticscholar_configured ? " on" : ""}`}>
                      Semantic Scholar {academicStatus?.semanticscholar_configured ? "已配置" : "未配置"}
                    </span>
                  </div>
                  <label className="field">OpenAlex API Key
                    <input type="password" autoComplete="off" aria-label="OpenAlex API Key" value={openalexKey}
                      placeholder="留空则保持现有 Key 不变" onChange={(event) => setOpenalexKey(event.target.value)} disabled={academicBusy} />
                  </label>
                  <label className="field">Semantic Scholar API Key
                    <input type="password" autoComplete="off" aria-label="Semantic Scholar API Key" value={semanticscholarKey}
                      placeholder="留空则保持现有 Key 不变" onChange={(event) => setSemanticscholarKey(event.target.value)} disabled={academicBusy} />
                  </label>
                  <p className="muted small">填入免费 OpenAlex API Key 可解锁按标题检索并显著提高会议论文引用量命中率。</p>
                  <div className="row-actions">
                    <button className="btn tiny" type="button" disabled={academicBusy} onClick={() => void saveAcademic()}>保存学术 API Key</button>
                    <button className="btn tiny" type="button" disabled={academicBusy} onClick={() => void clearAcademic("openalex")}>清除 OpenAlex Key</button>
                    <button className="btn tiny" type="button" disabled={academicBusy} onClick={() => void clearAcademic("semanticscholar")}>清除 Semantic Scholar Key</button>
                    {academicNotice && <span className="small" role="status">{academicNotice}</span>}
                  </div>
                </section>
                {desktopActions ? <><section className="settings-section">
                  <div className="row-actions">
                    <button className="btn tiny" type="button" onClick={() => void switchTab("backup")}>导出 / 导入全部配置 →</button>
                  </div>
                </section>
                <section className="settings-section">
                  <h3>论文库维护</h3>
                  <p className="muted small">检查同一篇论文的重复下载（按 DOI、arXiv ID 与归一化标题）。</p>
                  <div><button className="btn" onClick={() => setDuplicates(true)}><CopyCheck size={14} />查找重复论文</button></div>
                </section>
                <section className="settings-section" aria-label="浏览器采集设置">
                  <BrowserConnectorSettings onChanged={onChanged} />
                </section>
                {/* FEAT-AI-03: local MCP server card (backend --mcp is built separately). */}
                <section className="settings-section mcp-card" aria-label="MCP Server">
                  <h3>MCP Server（外部 IDE 联动）</h3>
                  <p className="muted small">在 Cursor / Claude Desktop / VS Code 的 MCP 配置中加入以下片段，即可让外部编程 Agent 通过只读工具检索本地论文库的元数据、笔记与原文证据（需要支持 <span className="mono">--mcp</span> 的 moonlight-core）。</p>
                  <pre className="mcp-json mono small" aria-label="MCP 配置 JSON">{mcpJson}</pre>
                  <div className="row-actions">
                    <button className="btn tiny" aria-label="复制 MCP 配置" onClick={() => void copyMcp()}><Copy size={13} />复制 MCP 配置</button>
                    {copyState === "copied" && <span className="small" role="status">已复制到剪贴板</span>}
                    {copyState === "failed" && <span className="small error-inline" role="alert">复制失败，请手动选择上方文本</span>}
                  </div>
                </section></> : <p className="muted small">目录和标签管理、模型配置、云同步与备份可在桌面端使用。</p>}
              </section>
            )}
            {tab === "translation" && <TranslationSettings onChanged={refreshInfo} onDirtyChange={handleDirtyChange} onBusyChange={handleBusyChange} />}
            {tab === "ai" && <AiSettings onConfigure={() => void switchTab("translation")} />}
            {tab === "cloud" && <CloudSync onChanged={onChanged} onDirtyChange={handleDirtyChange} onBusyChange={handleBusyChange} />}
            {tab === "backup" && <BackupSettings onBusyChange={handleBusyChange} onChanged={refreshInfo} />}
            {tab === "tablet" && <LanPairing onDirtyChange={handleDirtyChange} onBusyChange={handleBusyChange} />}
          </div>
        </div>
        {duplicates && <DuplicateFinder onChanged={onChanged} onClose={() => setDuplicates(false)} onOpen={(paper) => { setDuplicates(false); onOpenPaper?.(paper); }} />}
      </section>
    </ModalBackdrop>
  );
}
