import { hasOpenDialog } from "./ModalBackdrop";
import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { CheckCircle2, ChevronDown, Columns3, FileDown, FileUp, Inbox, LayoutGrid, Menu, MoreHorizontal, Search, Star, Table2, Trash2, Undo2, Upload, X } from "lucide-react";
import PaperTable, { COLUMN_LABELS, DEFAULT_COLUMN_VISIBILITY, HIDEABLE_COLUMNS, type JobProgress, type PaperTableActions } from "./PaperTable";
import type { ColumnSizingState, VisibilityState } from "@tanstack/react-table";
import FloatingLayer from "./FloatingLayer";
import { PaperMenuItems, type CitationFormat, type PaperMenuActions } from "./PaperMenu";
import IdentifierImport from "./IdentifierImport";
import { matchVenueTier } from "./venueTier";
import { setPaperDragData } from "./drag";
import Snippet, { matchSourceLabel } from "./Snippet";
import type { AppInfo, PaperSort, PaperSummary } from "./types";
import { useConfirm } from "./ConfirmDialog";
import { cleanIpcError } from "./errorHumanizer";

/** Batch G5: the one-click status/translation pills above the list. */
export type LibraryFilterKind = "all" | "unread" | "reading" | "read" | "has_translation" | "favorite";

export const QUICK_FILTERS: { key: LibraryFilterKind; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "unread", label: "未读" },
  { key: "reading", label: "在读" },
  { key: "read", label: "已读" },
  { key: "has_translation", label: "已有译文" },
  { key: "favorite", label: "星标" },
];

type Props = {
  active?: boolean;
  papers: PaperSummary[];
  total: number; loading: boolean; error?: string;
  sort: PaperSort; onSort: (sort: PaperSort) => void;
  offset: number; pageSize: number; onOffset: (offset: number) => void;
  query: string; onQuery: (q: string) => void;
  resultQuery?: string;
  title?: string;
  /** Batch G5: active quick-filter pill (undefined = a tree/trash filter is active). */
  filterKind?: LibraryFilterKind;
  onFilter?: (kind: LibraryFilterKind) => void;
  unfiltered?: boolean;
  /** Batch G5: onboarding step 1 reads the live credential status. */
  appInfo?: AppInfo | null;
  onConfigureApiKey?: () => void;
  /** Batch G6: per-paper translation progress (App job tracker). */
  jobProgress?: Record<string, JobProgress>;
  onOpen: (p: PaperSummary, jump?: { page: number; query?: string; versionId?: string }) => void;
  onToggleNav?: () => void;
  onInspect?: (p: PaperSummary) => void;
  inspectedId?: string;
  /** Closes the Inspector drawer from the table keyboard shortcuts (FEAT-UX-05). */
  onCloseInspect?: () => void;
  /** Retries the failed papers query (contextual empty state). */
  onRetry?: () => void;
  onImport: () => void;
  /** FEAT-UX-04: import a .bib/.ris citation list (metadata-only papers). */
  onImportBibliography?: (format: "bibtex" | "ris", text: string) => Promise<void> | void;
  onZotero: () => void;
  onToggleFavorite: (p: PaperSummary) => void;
  onTrash: (p: PaperSummary) => void;
  onRestore: (p: PaperSummary) => void;
  onPurge?: (p: PaperSummary) => void;
  onExport: (p: PaperSummary, fmt: "bibtex" | "ris") => void;
  onCopyCitation?: (p: PaperSummary, fmt: CitationFormat) => void;
  onBulkExport?: (ids: string[], fmt: "bibtex" | "ris") => void;
  onEdit?: (p: PaperSummary) => void;
  onOrganize?: (ids: string[]) => void;
  onOrganizeRemove?: (ids: string[]) => void;
  /** FEAT-AI-02: cross-paper question / comparison matrix for 2–20 papers. */
  onSynthesize?: (ids: string[], mode: "matrix" | "ask") => void;
  /** FEAT-AI-04: previewable library-organising agent (Plan → Apply). */
  onAgent?: (ids: string[]) => void;
  onAutoTag?: (paper: PaperSummary) => void;
  onAutoTagMany?: (ids: string[]) => void;
  onShortNote?: (paper: PaperSummary, text: string) => Promise<void>;
  onLoadShortNote?: (id: string) => Promise<{ short_note?: string | null; updated_at?: number }>;
  onRefreshCitations?: (id: string, force?: boolean) => Promise<boolean>;
  onTag?: (name: string) => void;
  onCycleStatus: (p: PaperSummary) => void;
  onMarkMany?: (ids: string[], status: "read" | "unread") => void;
  onTranslateMany?: (ids: string[]) => void;
  onTrashMany?: (ids: string[]) => void;
  onRestoreMany?: (ids: string[]) => void;
  onPurgeMany?: (ids: string[]) => void;
  onEmptyTrash?: () => void;
  trashed?: boolean;
  onImported?: (message: string) => void;
  importing: boolean;
  importProgress?: string;
  /** Batch G5: row/menu quick actions (translate, export translated PDF, reveal file). */
  onTranslateQuick?: (p: PaperSummary) => void;
  onExportTranslated?: (p: PaperSummary) => void;
  onReveal?: (p: PaperSummary) => void;
  /**
   * PAD-02: false in the browser/LAN (headless) client and on an unpaired view,
   * where the desktop file picker / Zotero directory chooser cannot work.
   * Default true so desktop and existing embeddings keep the import entry.
   */
  localImport?: boolean;
};

const columnsKey = "moonlight-library-columns-v1";
function initialPrefs(): { visibility: VisibilityState; sizing: ColumnSizingState; view: string } {
  try {
    const saved = JSON.parse(localStorage.getItem(columnsKey) || "{}");
    const visibility = { ...DEFAULT_COLUMN_VISIBILITY, ...Object.fromEntries(Object.entries(saved.visibility || {}).filter(([, value]) => typeof value === "boolean")) } as VisibilityState;
    const sizing = Object.fromEntries(Object.entries(saved.sizing || {}).filter(([, value]) => typeof value === "number" && Number.isFinite(value) && value >= 28 && value <= 800)) as ColumnSizingState;
    return { visibility, sizing, view: ["overview", "reading", "citations", "custom"].includes(saved.view) ? saved.view : "overview" };
  } catch {
    return { visibility: DEFAULT_COLUMN_VISIBILITY, sizing: {}, view: "overview" };
  }
}

/** Presets only *add* the specialist columns; the G5 default stays compact. */
const PRESETS: Record<string, Record<string, boolean>> = {
  overview: {},
  reading: { short_note: true },
  citations: { tags: true, venue: true },
};

export default function Library(props: Props) {
  const askConfirm = useConfirm();
  const { papers, total, loading, error, sort, onSort, offset, pageSize, onOffset, query, onQuery, onOpen, onInspect, inspectedId, onCloseInspect, onImport, onImportBibliography, onImported, onZotero, onToggleFavorite, onTrash, onRestore, onPurge, onExport, onCopyCitation, onBulkExport, onEdit, onOrganize, onOrganizeRemove, onSynthesize, onAgent, onAutoTag, onAutoTagMany, onShortNote, onRefreshCitations, onTag, onCycleStatus, onMarkMany, onTranslateMany, onTrashMany, onRestoreMany, onPurgeMany, onEmptyTrash, trashed, importing, importProgress } = props;
  const { filterKind, onFilter, appInfo, onConfigureApiKey, jobProgress, onRetry } = props;
  const resultQuery = props.resultQuery ?? query;
  /** PAD-02: browser/LAN/unpaired clients must not offer the desktop-only picker. */
  const localImport = props.localImport !== false;
  const [view, setView] = useState<"table" | "cards">(() => { try { return localStorage.getItem("moonlight-library-view-v1") === "cards" ? "cards" : "table"; } catch { return "table"; } });
  useEffect(() => { try { localStorage.setItem("moonlight-library-view-v1", view); } catch { /* ignore */ } }, [view]);
  const initial = useMemo(initialPrefs, []);
  const [visibility, setVisibility] = useState(initial.visibility);
  const [sizing, setSizing] = useState(initial.sizing);
  const [presetName, setPresetName] = useState(initial.view);
  useEffect(() => { try { localStorage.setItem(columnsKey, JSON.stringify({ visibility, sizing, view: presetName })); } catch { /* ignore */ } }, [visibility, sizing, presetName]);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [quick, setQuick] = useState<{ id: string; text: string; updatedAt: number } | null>(null);
  const [noteBusy, setNoteBusy] = useState(false);
  const [noteError, setNoteError] = useState("");
  const [noteConflict, setNoteConflict] = useState<{ id: string; text: string; remote: string; updatedAt: number } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [citationMessage, setCitationMessage] = useState("");
  const [menu, setMenu] = useState<{ paper: PaperSummary; x: number; y: number } | null>(null);
  const menuTrigger = useRef<HTMLElement | null>(null);
  const inspectTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(inspectTimer.current), []);
  const previewLater = (paper: PaperSummary) => {
    clearTimeout(inspectTimer.current);
    inspectTimer.current = setTimeout(() => onInspect?.(paper), 180);
  };
  const [importMenu, setImportMenu] = useState<{ x: number; y: number } | null>(null);
  const [identifierOpen, setIdentifierOpen] = useState(false);
  const [bibliographyBusy, setBibliographyBusy] = useState(false);
  const bibliographyInput = useRef<HTMLInputElement>(null);
  const [columnsMenu, setColumnsMenu] = useState<{ x: number; y: number } | null>(null);
  /** Batch G5: collapsed batch bar → 标记状态 dropdown + ⋯ 更多 overflow menu. */
  const [statusMenu, setStatusMenu] = useState<{ x: number; y: number } | null>(null);
  const [batchMore, setBatchMore] = useState<{ x: number; y: number } | null>(null);
  const statusButton = useRef<HTMLButtonElement>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  const importButton = useRef<HTMLButtonElement>(null);
  const columnsButton = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const stop = useRef(false);
  const alive = useRef(true);

  useEffect(() => {
    if (props.active !== false) return;
    clearTimeout(inspectTimer.current);
    setMenu(null);
    setImportMenu(null);
    setColumnsMenu(null);
    setStatusMenu(null);
    setBatchMore(null);
  }, [props.active]);

  useEffect(() => { alive.current = true; return () => { alive.current = false; stop.current = true; }; }, []);
  useEffect(() => { const present = new Set(papers.map((paper) => paper.id)); setSelected((old) => new Set([...old].filter((id) => present.has(id)))); }, [papers]);
  // A new selection or a closed bar must also close its pop-up menus.
  useEffect(() => { if (!selected.size) { setStatusMenu(null); setBatchMore(null); } }, [selected]);

  const refresh = async (ids: string[], force = false) => {
    if (refreshing || !onRefreshCitations) return;
    setRefreshing(true); stop.current = false;
    let success = 0, failed = 0, cached = 0, missing = 0, lastError = "";
    for (const id of ids) {
      if (stop.current) break;
      setCitationMessage(`更新引用量 ${success + failed + missing + 1}/${ids.length}`);
      try {
        const hit = await onRefreshCitations(id, force);
        success++;
        if (hit) cached++;
      } catch (e) {
        const message = cleanIpcError(e, "刷新引用量失败");
        if (/缺少\s*DOI\/arXiv\s*ID|缺少标识符/i.test(message)) missing++;
        else { failed++; lastError = message; }
      }
    }
    if (alive.current) {
      const parts = [`${success} 篇成功（${cached} 篇使用近期缓存）`];
      if (missing) parts.push(`${missing} 篇缺少 DOI/arXiv ID`);
      if (failed) parts.push(`${failed} 篇失败${lastError ? `：${lastError}` : ""}`);
      setRefreshing(false);
      setCitationMessage(`${stop.current ? "已停止：" : ""}${parts.join("，")}`);
    }
  };
  const saveNote = async (paper: PaperSummary) => {
    if (!quick || !onShortNote) return;
    setNoteBusy(true); setNoteError("");
    try {
      await onShortNote({ ...paper, updated_at: quick.updatedAt }, quick.text);
      setQuick(null);
      setNoteConflict(null);
    } catch (e) {
      const message = cleanIpcError(e);
      setNoteError(message);
      if (props.onLoadShortNote) {
        try {
          const latest = await props.onLoadShortNote(paper.id);
          if (latest) {
            setNoteConflict({
              id: paper.id,
              text: quick.text,
              remote: String(latest.short_note ?? ""),
              updatedAt: Number(latest.updated_at ?? quick.updatedAt),
            });
          }
        } catch { /* keep the raw save error when the reload also fails */ }
      }
    } finally { setNoteBusy(false); }
  };
  const overwriteShortNote = async (paper: PaperSummary) => {
    if (!quick || !noteConflict || !onShortNote) return;
    setNoteBusy(true); setNoteError("");
    try {
      await onShortNote({ ...paper, updated_at: noteConflict.updatedAt }, noteConflict.text);
      setQuick(null);
      setNoteConflict(null);
    } catch (e) { setNoteError(cleanIpcError(e)); }
    finally { setNoteBusy(false); }
  };

  /**
   * FEAT-UX-04: read a .bib/.ris file client-side (no Electron dialog needed)
   * and hand the raw text to the backend importer through App so the toast and
   * query invalidation stay in one place.
   */
  const importBibliographyFile = async (file: File | undefined) => {
    if (!file) return;
    const format = /\.bib$/i.test(file.name) ? "bibtex" : /\.ris$/i.test(file.name) ? "ris" : null;
    if (!format) { onImported?.("请选择 .bib 或 .ris 文献清单文件"); return; }
    if (!onImportBibliography) { onImported?.("当前客户端不支持 BibTeX / RIS 导入，请升级桌面客户端"); return; }
    setBibliographyBusy(true);
    try {
      const text = await readFileText(file);
      await onImportBibliography(format, text);
    } catch (e) {
      onImported?.(`导入文献清单失败：${cleanIpcError(e)}`);
    } finally {
      setBibliographyBusy(false);
    }
  };

  const scrollRef = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({ count: papers.length, getScrollElement: () => scrollRef.current, estimateSize: () => 130, getItemKey: (index) => papers[index].id, overscan: 4 });
  useEffect(() => { setQuick(null); setNoteConflict(null); }, [offset, sort]);
  useEffect(() => { scrollRef.current?.scrollTo({ top: 0 }); setSelected(new Set()); lastPicked.current = null; setMenu(null); }, [offset, sort, query]);

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable);
      if (search.current?.closest("[hidden]") || hasOpenDialog()) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") { event.preventDefault(); search.current?.focus(); search.current?.select(); return; }
      if (event.key === "/" && !typing) { event.preventDefault(); search.current?.focus(); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  const openMenu = (event: ReactMouseEvent, paper: PaperSummary) => {
    event.stopPropagation();
    menuTrigger.current = event.currentTarget as HTMLElement;
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu((open) => open?.paper.id === paper.id ? null : { paper, x: rect.left + rect.width / 2, y: rect.bottom });
  };
  const anchorOf = (element: HTMLElement | null) => { const rect = element?.getBoundingClientRect(); return rect ? { x: rect.left + rect.width / 2, y: rect.bottom } : { x: 12, y: 60 }; };

  const lastPicked = useRef<string | null>(null);
  const toggleAll = (checked: boolean) => {
    lastPicked.current = null;
    setSelected(checked ? new Set(papers.map((paper) => paper.id)) : new Set());
  };
  const toggleOne = (id: string, checked: boolean, shiftKey = false) => {
    const index = papers.findIndex((paper) => paper.id === id);
    // Capture the anchor before setState: its updater runs later, and updating
    // `lastPicked` first would make the range collapse to the current row.
    const anchor = papers.findIndex((paper) => paper.id === lastPicked.current);
    setSelected((old) => {
      const next = new Set(old);
      if (shiftKey && anchor >= 0 && index >= 0) {
        const [from, to] = [anchor, index].sort((a, b) => a - b);
        for (let i = from; i <= to; i++) {
          const paper = papers[i];
          if (!paper) continue;
          if (checked) next.add(paper.id); else next.delete(paper.id);
        }
      } else if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
    if (index >= 0) lastPicked.current = id;
  };

  const tableActions: PaperTableActions = {
    onOpen, onInspect: onInspect ?? (() => undefined), onToggleFavorite, onOrganize, onTag, onEdit, onTrash, onRestore, onPurge, onExport, onCopyCitation, onCycleStatus,
    onTranslateQuick: props.onTranslateQuick, onExportTranslated: props.onExportTranslated, onReveal: props.onReveal, onAutoTag,
  };
  const menuActions: PaperMenuActions = {
    onInspect, onOpen, onEdit, onOrganize, onExport, onCopyCitation,
    onTrash: (paper) => { void askConfirm({ title: `将《${paper.title}》移入回收站？`, description: "可以在回收站中恢复。", confirmLabel: "移到回收站", danger: true }).then((ok) => { if (ok) onTrash(paper); }); },
    onRestore, onPurge,
    onTranslateQuick: props.onTranslateQuick, onExportTranslated: props.onExportTranslated, onReveal: props.onReveal,
  };

  const preset = (value: string) => {
    setPresetName(value);
    setSizing({});
    setVisibility({ ...DEFAULT_COLUMN_VISIBILITY, ...(PRESETS[value] || {}) });
  };
  const changeVisibility = (next: typeof visibility) => { setPresetName("custom"); setVisibility(next); };

  /** Cross-paper AI calls cost real model tokens: enforce the 2–20 budget in the UI. */
  const crossPaperDisabled = selected.size < 2 || selected.size > 20;
  const markSelected = (status: "read" | "unread") => { onMarkMany?.([...selected], status); setStatusMenu(null); };
  const openNote = (paper: PaperSummary) => { setQuick({ id: paper.id, text: paper.short_note || "", updatedAt: paper.updated_at }); setNoteError(""); setNoteConflict(null); };
  /** Batch G5: onboarding only when the library is genuinely empty and unfiltered. */
  const showOnboarding = !loading && total === 0 && !query.trim() && !trashed && (props.unfiltered ?? (!filterKind || filterKind === "all")) && !error;

  const noteEditor = (paper: PaperSummary) => quick?.id === paper.id && (
    <form className="quick-note" onClick={(event) => event.stopPropagation()} onSubmit={(event) => { event.preventDefault(); void saveNote(paper); }}>
      <input aria-label={`一句话速记 ${paper.title}`} maxLength={300} autoFocus disabled={noteBusy} value={quick.text} onChange={(event) => setQuick({ ...quick, text: event.target.value })} onKeyDown={(event) => {
        if (event.key === "Escape" && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
          event.preventDefault();
          event.stopPropagation();
          setQuick(null); setNoteConflict(null); setNoteError("");
        }
      }} placeholder="一句话记住这篇论文的贡献或用途" />
      <button className="btn tiny" disabled={noteBusy}>保存速记</button>
      <button type="button" className="btn tiny ghost" disabled={noteBusy} onClick={() => { setQuick(null); setNoteConflict(null); setNoteError(""); }}>取消</button>
      {noteError && <span role="alert">{noteError}</span>}
      {noteConflict?.id === paper.id && <div className="note-conflict small">
        <span>当前已保存的速记：{noteConflict.remote || "（空）"}</span>
        <button type="button" className="btn tiny" disabled={noteBusy} onClick={() => void overwriteShortNote(paper)}>用草稿覆盖当前速记</button>
      </div>}
    </form>
  );

  return (
    <div className="library">
      <header className="library-head">
        {props.onToggleNav && <button className="icon-btn library-nav-toggle" aria-label="打开论文库导航" title="打开论文库导航" onClick={props.onToggleNav}><Menu size={18} /></button>}
        <div className="library-heading">
          <h1>{props.title || "论文库"}</h1>
          <span className="count-badge" title={`${total.toLocaleString()} 篇论文`}>{total.toLocaleString()}</span>
          {loading && <span className="loading-dot" aria-label="加载中" title="加载中" />}
        </div>
        <div className="search-box">
          <Search size={16} className="search-icon" />
          <input ref={search} className="search" aria-label="论文搜索" placeholder="搜索全文、标题、作者、DOI、笔记…（支持 tag: / is:）" value={query} onChange={(event) => onQuery(event.target.value)} onKeyDown={(event) => {
            if (event.key === "Escape" && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
              event.preventDefault();
              if (query) onQuery("");
              else event.currentTarget.blur();
            }
          }} />
          {query && <button className="icon-btn clear-search" aria-label="清除搜索" onClick={() => onQuery("")}><X size={14} /></button>}
        </div>
        <select aria-label="论文排序" value={sort} onChange={(event) => onSort(event.target.value as PaperSort)} className="select compact">
          <option value="recent">最近导入</option>
          <option value="title">标题</option>
          <option value="year">年份</option>
          <option value="citations">引用量（从高到低）</option>
        </select>
        <div className="library-actions">
          {trashed && total > 0 && onEmptyTrash && <button className="btn tiny danger" onClick={onEmptyTrash}>清空回收站</button>}
          {localImport && <button ref={importButton} className="btn primary import-button" aria-label="导入论文" aria-haspopup="menu" aria-expanded={!!importMenu} disabled={importing} onClick={() => setImportMenu(importMenu ? null : anchorOf(importButton.current))}>
            <Upload size={15} /><span>{importing ? `导入中${importProgress ? ` ${importProgress}` : "…"}` : "导入"}</span><ChevronDown size={14} />
          </button>}
          <div className="segmented" aria-label="论文展示方式">
            <button aria-label="表格" aria-pressed={view === "table"} className={view === "table" ? "on" : ""} onClick={() => setView("table")} title="表格视图"><Table2 size={16} /></button>
            <button aria-label="卡片" aria-pressed={view === "cards"} className={view === "cards" ? "on" : ""} onClick={() => setView("cards")} title="卡片视图"><LayoutGrid size={16} /></button>
          </div>
          {view === "table" && <button ref={columnsButton} className="btn icon-text" aria-label="显示列" aria-expanded={!!columnsMenu} onClick={() => setColumnsMenu(columnsMenu ? null : anchorOf(columnsButton.current))}><Columns3 size={15} /><span>显示列</span></button>}
        </div>
      </header>

      {/* Batch G5: Zotero/小绿鲸-style quick filter pills above the list. */}
      {!showOnboarding && (
        <div className="quick-filters" role="group" aria-label="快捷筛选">
          {QUICK_FILTERS.map((pill) => (
            <button key={pill.key} className={`filter-pill ${filterKind === pill.key ? "on" : ""}`} aria-pressed={filterKind === pill.key} onClick={() => onFilter?.(pill.key)}>{pill.label}</button>
          ))}
        </div>
      )}

      {localImport && importMenu && <FloatingLayer x={importMenu.x} y={importMenu.y} onClose={() => setImportMenu(null)} ignore={importButton} className="menu library-menu" label="导入方式">
        <button onClick={() => { setImportMenu(null); onImport(); }}><Upload size={15} />导入本地 PDF</button>
        <button onClick={() => { setImportMenu(null); onZotero(); }}>从 Zotero 导入</button>
        <button onClick={() => { setImportMenu(null); setIdentifierOpen(true); }}>通过 DOI / arXiv 导入</button>
        <button disabled={bibliographyBusy || !onImportBibliography} onClick={() => { setImportMenu(null); bibliographyInput.current?.click(); }}><FileUp size={15} />导入 BibTeX / RIS 文献清单</button>
      </FloatingLayer>}

      {/* FEAT-UX-04: hidden picker; the text is parsed by the Rust importer. */}
      {localImport && <input ref={bibliographyInput} type="file" accept=".bib,.ris" className="sr-only" tabIndex={-1}
        aria-label="导入 BibTeX / RIS 文献清单"
        onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; void importBibliographyFile(file); }} />}

      {columnsMenu && <FloatingLayer x={columnsMenu.x} y={columnsMenu.y} onClose={() => setColumnsMenu(null)} ignore={columnsButton} className="menu library-menu column-menu" label="显示列">
        <div className="menu-head">显示列</div>
        <label className="menu-field">列表预设
          <select aria-label="列表视图预设" value={presetName} onChange={(event) => preset(event.target.value)}>
            <option value="custom" disabled>自定义</option><option value="overview">研究概览</option><option value="reading">阅读与速记</option><option value="citations">引用量与标签</option>
          </select>
        </label>
        {HIDEABLE_COLUMNS.map((id) => <label key={id} className="menu-check"><input type="checkbox" checked={visibility[id] !== false} onChange={(event) => changeVisibility({ ...visibility, [id]: event.target.checked })} />{COLUMN_LABELS[id]}</label>)}
      </FloatingLayer>}

      {citationMessage && <div className="small citation-status" role="status">{citationMessage}{refreshing && !batchMore && <button type="button" className="btn tiny" onClick={() => { stop.current = true; }}>停止更新</button>}</div>}
      {error && papers.length > 0 && <div className="error-box" role="alert">加载失败：{error}</div>}

      {showOnboarding ? (
        <section className="onboarding" aria-label="新手引导">
          <header className="onboarding-head">
            <h2>欢迎使用 Moonlight</h2>
            <p>本地优先的论文库：PDF 存在你自己电脑上，翻译与问答用你自己的模型账户。三步就能开始。</p>
          </header>
          <ol className="onboarding-steps">
            <li className="onboarding-step">
              <span className="step-num" aria-hidden="true">1</span>
              <div className="step-body">
                <h3>配置 DeepSeek API Key</h3>
                <p>翻译、解释与问答都走你自己的 Key；加密保存在本机，不上传、不进日志。</p>
                {appInfo?.credentialConfigured
                  ? <span className="step-done" role="status"><CheckCircle2 size={15} />已完成</span>
                  : onConfigureApiKey ? <button className="btn primary tiny" onClick={onConfigureApiKey}>立即配置</button> : <span className="muted small">请在桌面端配置</span>}
              </div>
            </li>
            <li className="onboarding-step">
              <span className="step-num" aria-hidden="true">2</span>
              <div className="step-body">
                <h3>导入第一篇论文</h3>
                <p>PDF 拖进窗口即可导入，也可以粘贴 DOI / arXiv，或从 Zotero 迁移已有的分类与标签。</p>
                {localImport ? <div className="step-actions">
                  <button className="btn tiny" onClick={onImport}><Upload size={14} />拖入或选择 PDF</button>
                  <button className="btn tiny" onClick={() => setIdentifierOpen(true)}>粘贴 DOI 或 arXiv</button>
                  <button className="btn tiny" onClick={onZotero}>从 Zotero 迁移</button>
                </div> : <p className="remote-import-hint">伴读端不能打开本机文件选择器：请在桌面端导入 PDF，论文会自动出现在局域网论文库中。</p>}
              </div>
            </li>
            <li className="onboarding-step">
              <span className="step-num" aria-hidden="true">3</span>
              <div className="step-body">
                <h3>体验原位翻译与 AI 伴读</h3>
                <p>双语对照、划词即译、整篇导读与追问，都在同一个阅读器里完成。</p>
                <details className="onboarding-tips">
                  <summary>快捷键与使用技巧</summary>
                  <ul>
                    <li><kbd>双击</kbd> 论文行直接打开阅读器，<kbd>空格</kbd> 先预览右侧信息</li>
                    <li><kbd>/</kbd> 或 <kbd>Ctrl</kbd>+<kbd>K</kbd> 聚焦搜索，<kbd>Enter</kbd> 打开当前选中论文</li>
                    <li>把 PDF 直接拖进窗口即可导入，重复文件会自动跳过</li>
                  </ul>
                </details>
              </div>
            </li>
          </ol>
          {localImport && <button className="btn primary onboarding-cta" onClick={onImport}><Upload size={15} />导入 PDF</button>}
        </section>
      ) : papers.length === 0 ? (
        error ? (
          <div className="empty" role="alert">
            <div className="empty-icon"><Inbox size={44} /></div>
            <h2>加载失败：{error}</h2>
            <p>请检查论文库服务或网络连接后重试。</p>
            <button className="btn primary" onClick={() => onRetry?.()}>重试</button>
          </div>
        ) : trashed ? (
          <div className="empty">
            <div className="empty-icon"><Trash2 size={44} /></div>
            <h2>{loading ? "正在加载论文…" : "回收站是空的"}</h2>
            <p>移到回收站的论文会出现在这里，可随时恢复。</p>
          </div>
        ) : query.trim() ? (
          <div className="empty">
            <div className="empty-icon"><Search size={44} /></div>
            <h2>{loading ? "正在加载论文…" : "没有匹配的论文"}</h2>
            <p>没有找到与「{query.trim()}」匹配的论文。</p>
            <button className="btn primary" onClick={() => onQuery("")}>清空搜索</button>
          </div>
        ) : (
          <div className="empty">
            <div className="empty-icon"><Inbox size={44} /></div>
            <h2>{loading ? "正在加载论文…" : "当前分类没有论文"}</h2>
            <p>导入 PDF 后即可离线阅读；翻译、解释与问答按需调用已配置的模型。</p>
            {localImport
              ? <button className="btn primary" aria-label="导入 PDF" onClick={onImport}><Upload size={15} />导入 PDF</button>
              : <p className="remote-import-hint">伴读端不能打开本机文件选择器，请在桌面端导入 PDF。</p>}
          </div>
        )
      ) : view === "table" ? (
        <PaperTable {...tableActions} papers={papers} total={total} offset={offset} query={resultQuery} sort={sort} selected={selected} inspectedId={inspectedId}
          onCloseInspect={onCloseInspect} onTrashMany={onTrashMany} onPurgeMany={onPurgeMany} trashed={trashed} jobProgress={jobProgress}
          onSelect={toggleOne} onSelectAll={toggleAll} onSort={onSort} onNote={openNote} noteId={quick?.id} renderNote={noteEditor}
          refreshing={refreshing} onRefresh={onRefreshCitations ? (id) => void refresh([id], true) : undefined} visibility={visibility} onVisibilityChange={changeVisibility} sizing={sizing} onColumnSizingChange={setSizing} />
      ) : (
        <>
          <div className="cards-tools">
            <label><input type="checkbox" aria-label="选择当前页论文" checked={papers.length > 0 && papers.every((paper) => selected.has(paper.id))} onChange={(event) => toggleAll(event.target.checked)} />选择当前页</label>
          </div>
          <div className="paper-list" ref={scrollRef} aria-label="论文列表">
            <div style={{ height: virtual.getTotalSize(), width: "100%", position: "relative" }}>
              {virtual.getVirtualItems().map((item) => {
                const paper = papers[item.index];
                const tier = matchVenueTier(paper.venue);
                const job = jobProgress?.[paper.id];
                return (
                  <div key={item.key} data-index={item.index} ref={virtual.measureElement} style={{ position: "absolute", top: 0, left: 0, width: "100%", paddingBottom: 8, transform: `translateY(${item.start}px)` }}>
                    <div className={`paper-row card-row ${paper.deleted ? "deleted" : ""} ${inspectedId === paper.id ? "inspected" : ""} ${selected.has(paper.id) ? "selected" : ""}`} data-paper-id={paper.id}
                      draggable={!paper.deleted}
                      onDragStart={(event) => setPaperDragData(event.dataTransfer, selected.has(paper.id) ? [...selected] : [paper.id])}
                      onClick={(event) => { if (event.detail > 1) return; if ((event.target as HTMLElement).closest("button,input,form,a,select,textarea")) return; previewLater(paper); }}
                      onDoubleClick={(event) => { if ((event.target as HTMLElement).closest("button,input,form,a,select,textarea")) return; clearTimeout(inspectTimer.current); onOpen(paper); }}
                      onContextMenu={(event) => { event.preventDefault(); setMenu({ paper, x: event.clientX, y: event.clientY }); }}>
                      <input type="checkbox" aria-label={`选择论文 ${paper.title}`} checked={selected.has(paper.id)} readOnly
                        onClick={(event) => toggleOne(paper.id, !selected.has(paper.id), event.shiftKey)} />
                      <button className={`icon-btn star ${paper.favorite ? "on" : ""}`} aria-label={paper.favorite ? "取消星标" : "星标"} title="星标" onClick={() => onToggleFavorite(paper)}><Star size={16} fill={paper.favorite ? "currentColor" : "none"} /></button>
                      <div className="paper-main">
                        <div className="paper-title">{paper.title}</div>
                        <div className="paper-meta">
                          <span>{paper.authors || "未知作者"}</span>
                          {paper.year && <span>{paper.year}</span>}
                          {paper.venue && <span className="card-venue">{paper.venue}{tier && <span className={`venue-badge ${tier.tone}`} title={`${tier.name} · ${tier.label}`}>{tier.label}</span>}</span>}
                          {paper.doi && <span className="mono">DOI {paper.doi}</span>}
                          {paper.arxiv && <span className="mono">arXiv:{paper.arxiv}</span>}
                        </div>
                        {paper.match_snippet && <div className="card-match" title={paper.match_snippet.text}>
                          <span className="match-source">{matchSourceLabel(paper.match_snippet.source ?? paper.match_source)}</span>
                          <Snippet text={paper.match_snippet.text} query={resultQuery} />
                          {typeof paper.match_snippet.page === "number" && <button className="match-jump" onClick={(event) => { event.stopPropagation(); onOpen(paper, { page: paper.match_snippet!.page! + 1, query: resultQuery, versionId: paper.match_snippet!.version_id ?? undefined }); }}>p.{paper.match_snippet.page + 1} 直达</button>}
                        </div>}
                        {paper.short_note && quick?.id !== paper.id && <div className="paper-short-note" title={paper.short_note}>{paper.short_note}</div>}
                        {noteEditor(paper)}
                        <div className="paper-tags">
                          {paper.categories.map((category) => <span className="chip" key={category.id}>{category.name}</span>)}
                          {paper.tags.map((tag) => <button className="chip ghost tag-filter" key={tag.id} onClick={(event) => { event.stopPropagation(); onTag?.(tag.name); }} title={`筛选标签 ${tag.name}`}>#{tag.name}</button>)}
                          {paper.has_translation && <span className="chip accent">已有译文</span>}
                          {job && <span className={`job-progress-capsule ${job.status}`} role="status" aria-label={jobLabel(job, paper.id)} title={job.phase}>{jobPercentLabel(job)}</span>}
                          <button className={`reading-state ${paper.read_status}`} title="点击切换阅读状态" onClick={(event) => { event.stopPropagation(); onCycleStatus(paper); }}>{(STATUS_LABELS as Record<string, string>)[paper.read_status]}</button>
                        </div>
                      </div>
                      <div className="paper-side">
                        <span className="citation-count" title={paper.citation_count == null ? "尚未获取引用量" : `${paper.citation_source || ""} · ${paper.citation_updated_at ? new Date(paper.citation_updated_at).toLocaleString() : ""}`}>{paper.citation_count == null ? "引用量未知" : `引用 ${paper.citation_count.toLocaleString()}`}{paper.citation_source && <small>{paper.citation_source}</small>}</span>
                        {!paper.deleted && <div className="row-actions">
                          <button className="btn tiny" disabled={!onOrganize} onClick={() => onOrganize?.([paper.id])}>分类 / 标签</button>
                          {onAutoTag && <button className="btn tiny" onClick={() => onAutoTag(paper)}>AI 标签</button>}
                          <button className="btn tiny" disabled={!onShortNote} onClick={() => openNote(paper)}>速记</button>
                          <button className="btn tiny ghost" disabled={refreshing || !onRefreshCitations} onClick={() => void refresh([paper.id], true)}>刷新引用量</button>
                        </div>}
                        <div className="row-actions">
                          <button className="btn tiny" onClick={() => onOpen(paper)}>阅读</button>
                          <button className="icon-btn" aria-label={`更多操作 ${paper.title}`} title="更多操作" aria-haspopup="menu" onClick={(event) => openMenu(event, paper)}><MoreHorizontal size={17} /></button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}

      {selected.size > 0 && (
        <div className="batch-bar" role="toolbar" aria-label="批量操作">
          <span className="batch-count">已选 {selected.size} 篇</span>
          {trashed ? <>
            <button className="btn tiny" disabled={!onRestoreMany} onClick={() => onRestoreMany?.([...selected])}><Undo2 size={13} />恢复所选</button>
            {onPurgeMany && <button className="btn tiny danger" onClick={() => onPurgeMany([...selected])}><Trash2 size={13} />永久删除</button>}
          </> : <>
            {/* Batch G5: four高频 primary actions keep the floating bar one line tall. */}
            <button className="btn tiny primary" disabled={!onTranslateMany} onClick={() => onTranslateMany?.([...selected])}>批量翻译</button>
            <button className="btn tiny" disabled={!onOrganize} onClick={() => onOrganize?.([...selected])}>分类 / 标签</button>
            <button className="btn tiny" disabled={!onOrganizeRemove} onClick={() => onOrganizeRemove?.([...selected])}>移除分类 / 标签</button>
            {onAutoTagMany && <button className="btn tiny" onClick={() => onAutoTagMany([...selected])}>AI 全文打标签</button>}
            <button ref={statusButton} className="btn tiny icon-text" disabled={!onMarkMany} aria-haspopup="menu" aria-expanded={!!statusMenu} onClick={() => setStatusMenu(statusMenu ? null : anchorOf(statusButton.current))}>标记状态<ChevronDown size={12} /></button>
            <button className="btn tiny danger" disabled={!onTrashMany} onClick={() => {
              void askConfirm({
                title: `将所选的 ${selected.size} 篇论文移入回收站？`,
                description: "可以在回收站中恢复。",
                confirmLabel: "移到回收站",
                danger: true,
              }).then((ok) => { if (ok) onTrashMany?.([...selected]); });
            }}><Trash2 size={13} />移到回收站</button>
            <button ref={moreButton} className="btn tiny icon-text" aria-label="更多批量操作" aria-haspopup="menu" aria-expanded={!!batchMore} title="更多批量操作" onClick={() => setBatchMore(batchMore ? null : anchorOf(moreButton.current))}>⋯ 更多</button>
          </>}
          <button className="btn tiny ghost" onClick={() => toggleAll(false)}>取消选择</button>
        </div>
      )}

      {statusMenu && <FloatingLayer x={statusMenu.x} y={statusMenu.y} onClose={() => setStatusMenu(null)} ignore={statusButton} className="menu batch-menu" label="标记状态">
        <button onClick={() => markSelected("read")}>标记已读</button>
        <button onClick={() => markSelected("unread")}>标记未读</button>
      </FloatingLayer>}

      {batchMore && <FloatingLayer x={batchMore.x} y={batchMore.y} onClose={() => setBatchMore(null)} ignore={moreButton} className="menu batch-menu" label="更多批量操作">
        <button disabled={!onSynthesize || crossPaperDisabled}
          title={crossPaperDisabled ? "跨论文提问需选择 2–20 篇论文" : "跨论文提问"}
          onClick={() => { setBatchMore(null); onSynthesize?.([...selected], "ask"); }}>💬 跨论文提问</button>
        <button disabled={!onSynthesize || crossPaperDisabled}
          title={crossPaperDisabled ? "对比矩阵需选择 2–20 篇论文" : "生成对比矩阵"}
          onClick={() => { setBatchMore(null); onSynthesize?.([...selected], "matrix"); }}>📊 生成对比矩阵</button>
        <button disabled={!onAgent || selected.size > 50}
          title={selected.size > 50 ? "整理 Agent 一次最多处理 50 篇论文" : "先预览 AI 整理计划，再逐条确认应用"}
          onClick={() => { if (selected.size > 50) return; setBatchMore(null); onAgent?.([...selected]); }}>{selected.size > 50 ? "🤖 整理 Agent（最多 50 篇）" : "🤖 整理 Agent"}</button>
        <button disabled={refreshing || !onRefreshCitations} onClick={() => { setBatchMore(null); void refresh([...selected]); }}>更新引用量</button>
        {refreshing && <button onClick={() => { stop.current = true; }}>停止更新</button>}
        <div className="menu-sep" />
        <button disabled={!onBulkExport} onClick={() => { setBatchMore(null); onBulkExport?.([...selected], "bibtex"); }}><FileDown size={13} />导出 BibTeX</button>
        <button disabled={!onBulkExport} onClick={() => { setBatchMore(null); onBulkExport?.([...selected], "ris"); }}><FileDown size={13} />导出 RIS</button>
      </FloatingLayer>}

      <div className="pagination">
        <button className="btn tiny" disabled={loading || offset === 0} onClick={() => onOffset(Math.max(0, offset - pageSize))}>上一页</button>
        <span>{total ? `${offset + 1}–${Math.min(offset + pageSize, total)} / ${total.toLocaleString()}` : "0 篇"}</span>
        <button className="btn tiny" disabled={loading || offset + pageSize >= total} onClick={() => onOffset(offset + pageSize)}>下一页</button>
      </div>

      {identifierOpen && <IdentifierImport open={identifierOpen} onClose={() => setIdentifierOpen(false)} onImported={(message) => { props.onImported?.(message); }} onImportLocal={onImport} />}

      {menu && <FloatingLayer x={menu.x} y={menu.y} onClose={() => setMenu(null)} ignore={menuTrigger} className="menu context-menu" label="论文操作">
        <div className="menu-head" title={menu.paper.title}>{menu.paper.title}</div>
        <PaperMenuItems paper={menu.paper} actions={menuActions} close={() => setMenu(null)} />
      </FloatingLayer>}
    </div>
  );
}

const STATUS_LABELS = { unread: "未读", reading: "在读", read: "已读" };

const JOB_LABELS: Record<string, string> = { queued: "排队中", pending: "排队中", running: "翻译中", translating: "翻译中", indexing: "索引中" };

function jobPercent(job: JobProgress): number | null {
  if (typeof job.progress === "number" && Number.isFinite(job.progress)) return Math.max(0, Math.min(100, Math.round(job.progress)));
  return null;
}
function jobPercentLabel(job: JobProgress) { const percent = jobPercent(job); return percent == null ? (JOB_LABELS[job.status] || job.status) : `${percent}%`; }
function jobLabel(job: JobProgress, paperId: string) { return `论文 ${paperId} ${jobPercent(job) == null ? (JOB_LABELS[job.status] || job.status) : `翻译进度 ${jobPercent(job)}%`}`; }

/** File.text() fallback for engines (older jsdom/WebViews) without Blob.text. */
function readFileText(file: File): Promise<string> {
  if (typeof file.text === "function") return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error || new Error("读取文件失败"));
    reader.readAsText(file);
  });
}
