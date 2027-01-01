import { writeClipboard } from "./clipboard";
import ModalBackdrop, { hasOpenDialog } from "./ModalBackdrop";
import ShortcutsModal from "./ShortcutsModal";
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Circle, FileText, LibraryBig, ListChecks, Moon, Settings, Trash2, UploadCloud, X } from "lucide-react";
import Library, { type LibraryFilterKind } from "./Library";
import FolderTreeView from "./FolderTree";
import FolderManager from "./FolderManager";
import OrganizePapers from "./OrganizePapers";
import TaxonomyList from "./TaxonomyList";
import ZoteroCollections from "./ZoteroCollections";
import PaperEditor from "./PaperEditor";
import TaskCenter from "./TaskCenter";
import TagManager from "./TagManager";
import Inspector from "./Inspector";
import SettingsModal, { type TabKey } from "./SettingsModal";
import SynthesisModal from "./SynthesisModal";
import LibraryAgentModal from "./LibraryAgentModal";
import { useConfirm } from "./ConfirmDialog";
import { api } from "./api";
import { cleanIpcError, humanizeAiError } from "./errorHumanizer";
import type { CitationFormat } from "./PaperMenu";
import type { JobProgress } from "./PaperTable";
import { jobPercent } from "./PaperTable";
import type { AppInfo, Paper, PaperPage, PaperPageOptions, PaperSort, PaperSummary } from "./types";

import type { ReaderDraftStatus } from "./Reader";

const Reader = lazy(() => import("./Reader"));

/** Settings pane keys shared with SettingsModal's `initialTab` prop (FEAT-UX-01). */
type SettingsTab = TabKey;

type Filter =
  | { kind: "all" }
  | { kind: "favorite" }
  | { kind: "unread" }
  | { kind: "reading" }
  | { kind: "read" }
  | { kind: "has_translation" }
  | { kind: "trash" }
  | { kind: "category"; id: string; name: string }
  | { kind: "tag"; name: string };

/** Batch G5: pill key → filter object, shared by the sidebar and Library pills. */
const PILL_FILTERS: Record<LibraryFilterKind, Filter> = {
  all: { kind: "all" },
  favorite: { kind: "favorite" },
  unread: { kind: "unread" },
  reading: { kind: "reading" },
  read: { kind: "read" },
  has_translation: { kind: "has_translation" },
};

const ACTIVE_JOB_STATUSES = ["queued", "pending", "running", "preparing", "parsing", "translating", "typesetting", "validating", "indexing", "cancelling"];

type InspectState = { summary: PaperSummary; paper: Paper | null; loading: boolean; error?: string };

/** A lightweight deep-link used by search hits and the task centre. */
export type ReaderJump = { page: number; query?: string; versionId?: string };
type WorkspaceTab = { paper: Paper; jump?: ReaderJump & { id: number }; lastActive: number };

export default function App() {
  const client = useQueryClient();
  const askConfirm = useConfirm();
  const [filter, setFilter] = useState<Filter>({ kind: "all" });
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<PaperSort>("recent");
  const [offset, setOffset] = useState(0);
  // Multi-tab reading workspace: every opened reader stays mounted (up to 5,
  // LRU) so returning from the library is instant and keeps pdf.js/scroll/AI state.
  const [tabs, setTabs] = useState<WorkspaceTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string>("library");
  const activeTab = tabs.find((tab) => tab.paper.id === activeTabId);
  const reading = !!activeTab;
  const readerFlushers = useRef(new Map<string, () => Promise<ReaderDraftStatus>>());
  const registerReaderFlush = useCallback((id: string, flush: (() => Promise<ReaderDraftStatus>) | null) => {
    if (flush) readerFlushers.current.set(id, flush);
    else readerFlushers.current.delete(id);
  }, []);
  const tabsRef = useRef<WorkspaceTab[]>([]);
  tabsRef.current = tabs;
  const closingTabsRef = useRef(new Set<string>());
  const completedSync = useRef<string>();
  const openRequest = useRef(0);
  const readerJumpSequence = useRef(0);
  const inspectRequest = useRef(0);
  const inspectorFlush = useRef<(() => Promise<boolean>) | null>(null);
  const registerInspectorFlush = useCallback((flush: (() => Promise<boolean>) | null) => {
    inspectorFlush.current = flush;
  }, []);
  const [inspect, setInspect] = useState<InspectState | null>(null);
  const [navOpen, setNavOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<string>();
  const [toast, setToast] = useState<string | null>(null);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const desktopClient = info?.headless !== true && (api.isDesktop?.() ?? true);
  /** PAD-02: why `app_info` failed (e.g. browser opened without a pairing token). */
  const [appInfoError, setAppInfoError] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  const [libraryShortcuts, setLibraryShortcuts] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("general");
  const [editPaper, setEditPaper] = useState<Paper | null>(null);
  const [showFolders, setShowFolders] = useState(false);
  const [showTags, setShowTags] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [organizeIds, setOrganizeIds] = useState<string[] | null>(null);
  const [organizeMode, setOrganizeMode] = useState<"add" | "remove">("add");
  /** FEAT-AI-02: cross-paper question / comparison matrix over the batch selection. */
  const [synthesis, setSynthesis] = useState<{ ids: string[]; mode: "matrix" | "ask" } | null>(null);
  const [synthesisHidden, setSynthesisHidden] = useState(false);
  /** FEAT-AI-04: reviewable library-organising agent over the batch selection. */
  const [agentIds, setAgentIds] = useState<string[] | null>(null);
  const [showTasks, setShowTasks] = useState(false);
  const [zotero, setZotero] = useState<{ open: boolean; probe: any; busy: boolean; report: any; selected: string[]; copy: boolean; dataDir: string; linkedBase: string }>({
    open: false, probe: null, busy: false, report: null, selected: [], copy: true, dataDir: "", linkedBase: "",
  });
  const [zoteroAction, setZoteroAction] = useState<"probe" | "import" | null>(null);

  useEffect(() => {
    if (activeTabId !== "library" && !tabs.some((tab) => tab.paper.id === activeTabId)) setActiveTabId("library");
  }, [tabs, activeTabId]);

  const parsedSearch = parseLibrarySearch(search);
  const opts: PaperPageOptions = { query: parsedSearch.text, sort, offset, limit: 100 };
  if (filter.kind === "trash") opts.trashed = true;
  if (filter.kind === "favorite") opts.favorite = true;
  if (filter.kind === "unread") opts.status = "unread";
  if (filter.kind === "reading") opts.status = "reading";
  if (filter.kind === "read") opts.status = "read";
  if (filter.kind === "has_translation") opts.has_translation = true;
  if (filter.kind === "category") opts.category = filter.id;
  if (filter.kind === "tag") opts.tag = filter.name;
  if (parsedSearch.tag) opts.tag = parsedSearch.tag;
  if (parsedSearch.status) opts.status = parsedSearch.status;
  if (parsedSearch.favorite) opts.favorite = true;
  if (parsedSearch.trashed) opts.trashed = true;
  const pageQuery = useQuery({ queryKey: ["papers", opts], queryFn: () => api.paperPage(opts), enabled: activeTabId === "library" });
  const taxQuery = useQuery({ queryKey: ["taxonomy"], queryFn: api.taxonomy, staleTime: 300_000 });
  const syncQuery = useQuery({ queryKey: ["sync-status"], queryFn: api.syncStatus, enabled: desktopClient, refetchInterval: 5000, retry: false });
  const jobsQuery = useQuery({ queryKey: ["jobs"], queryFn: () => (api.listJobs ? api.listJobs() : Promise.resolve([])), refetchInterval: 5000, retry: false });
  const activeJobs = (jobsQuery.data || []).filter((job) => !["completed", "failed", "cancelled"].includes(job.status)).length;

  /**
   * Batch G6: one live progress map for the workspace tabs and every list row.
   * `list_jobs` gives the paper/job mapping (and progress when the sidecar
   * reports it); `job` events stream finer-grained progress percentages.
   */
  const [jobProgress, setJobProgress] = useState<Record<string, JobProgress>>({});
  const jobsById = useRef<Record<string, string>>({});
  const progressTouched = useRef<Record<string, number>>({});
  useEffect(() => {
    const rows = (jobsQuery.data || []) as { id?: string; paper_id?: string; status?: string; progress?: number; phase?: string }[];
    const active: Record<string, JobProgress> = {};
    const finished = new Set<string>();
    for (const row of rows) {
      const paperId = (row as { paper_id?: string }).paper_id;
      const jobId = (row as { id?: string }).id;
      const status = String((row as { status?: string }).status || "");
      const extra = row as { progress?: number; phase?: string };
      if (paperId && jobId) jobsById.current[jobId] = paperId;
      if (!paperId) continue;
      if (!ACTIVE_JOB_STATUSES.includes(status)) { finished.add(paperId); continue; }
      active[paperId] = { status, progress: typeof extra.progress === "number" ? extra.progress : undefined, phase: extra.phase };
    }
    setJobProgress((previous) => {
      // Keep locally-known percentages (events / optimistic starts) when the
      // 5s polling snapshot does not carry a progress number.
      const next: Record<string, JobProgress> = {};
      const now = Date.now();
      for (const [paperId, entry] of Object.entries(active)) {
        const last = previous[paperId];
        next[paperId] = {
          status: entry.status,
          progress: entry.progress ?? last?.progress,
          phase: entry.phase ?? last?.phase,
        };
      }
      for (const [paperId, entry] of Object.entries(previous)) {
        if (next[paperId] || finished.has(paperId) || !ACTIVE_JOB_STATUSES.includes(entry.status)) continue;
        // An optimistically started job may not be in list_jobs yet; prune it
        // after two minutes if the backend never acknowledges it.
        if (now - (progressTouched.current[paperId] || 0) < 120_000) next[paperId] = entry;
      }
      const same = Object.keys(previous).length === Object.keys(next).length
        && Object.entries(next).every(([id, entry]) => previous[id]?.status === entry.status && previous[id]?.progress === entry.progress && previous[id]?.phase === entry.phase);
      return same ? previous : next;
    });
  }, [jobsQuery.data]);

  const refreshCloud = useCallback(() => {
    void client.invalidateQueries({ queryKey: ["papers"] });
    void client.invalidateQueries({ queryKey: ["taxonomy"] });
    // Refresh every mounted tab, not just the active one: a background
    // translation finishing must make that tab's dual view available on return.
    const snapshot = tabsRef.current;
    if (!snapshot.length) return;
    void Promise.all(snapshot.map((tab) => api.getPaper(tab.paper.id)
      .then((fresh) => setTabs((current) => current.map((row) => row.paper.id === fresh.id ? { ...row, paper: fresh } : row)))
      .catch((error) => {
        if (!String(error).includes("paper not found")) return;
        setTabs((current) => current.filter((row) => row.paper.id !== tab.paper.id));
        setActiveTabId((current) => current === tab.paper.id ? "library" : current);
      })));
  }, [client]);
  const refreshSettings = useCallback(() => {
    void api.appInfo().then(setInfo).catch(() => undefined);
    refreshCloud();
  }, [refreshCloud]);
  useEffect(() => {
    const state = syncQuery.data;
    if (state?.id && !state.running && state.status === "completed" && completedSync.current !== state.id) {
      completedSync.current = state.id;
      refreshCloud();
      const reminders: string[] = [];
      if (state.report?.index_needs_ocr) reminders.push(`${state.report.index_needs_ocr} 份 PDF 可用 OCR 补建正文索引`);
      if (state.report?.index_failed) reminders.push(`${state.report.index_failed} 份 PDF 会在下次同步重试索引`);
      if (reminders.length) setToast(`同步完成 · ${reminders.join(" · ")}`);
    }
  }, [syncQuery.data, refreshCloud]);
  const papers = pageQuery.data?.items || [];
  const taxonomy = taxQuery.data || { categories: [], tags: [] };
  /**
   * PAD-02: the browser/LAN build reports `headless: true` from `app_info`; a
   * browser without a pairing token fails `app_info` (and the page query) with
   * 尚未配对.  Both clients cannot open a local file / directory chooser, so the
   * desktop-only import entry must not be rendered there.
   */
  const pairingError = [appInfoError, pageQuery.error?.message]
    .find((message): message is string => !!message && /尚未配对|配对已失效/.test(message));
  const unpaired = !!pairingError;
  const localImport = desktopClient && !unpaired;
  // Keep an active folder/tag view attached to the live taxonomy: follow
  // renames, and fall back to the full library when the entry is deleted.
  useEffect(() => {
    if (!taxQuery.data) return;
    setFilter((current) => {
      if (current.kind === "category") {
        const found = taxQuery.data.categories.find((category) => category.id === current.id);
        if (!found) return { kind: "all" };
        return found.name === current.name ? current : { ...current, name: found.name };
      }
      if (current.kind === "tag" && !taxQuery.data.tags.some((tag) => tag.name === current.name)) return { kind: "all" };
      return current;
    });
  }, [taxQuery.data]);
  useEffect(() => {
    if (pageQuery.data && offset >= pageQuery.data.total && offset > 0) setOffset(Math.max(0, Math.floor((pageQuery.data.total - 1) / 100) * 100));
  }, [pageQuery.data, offset]);
  const reload = async () => {
    // Imports and background writes must be visible before the caller updates
    // its success state.  Invalidating alone can leave an inactive paginated
    // query with its old snapshot, especially when the import modal was opened
    // from a folder or tag view.  Refetch every matching cache explicitly.
    await Promise.all([
      client.refetchQueries({ queryKey: ["papers"], type: "all" }),
      client.refetchQueries({ queryKey: ["taxonomy"], type: "all" }),
    ]);
    const inspectionId = inspect?.summary.id;
    if (inspectionId) {
      try {
        const fresh = await api.getPaper(inspectionId);
        setInspect((current) => current && current.summary.id === inspectionId
          ? { ...current, paper: fresh, loading: false, error: undefined }
          : current);
      } catch { /* Keep the open detail panel usable when a background refresh races deletion. */ }
    }
  };

  /** FEAT-UX-01: open settings directly on a specific pane (translation/AI CTA). */
  const openSettings = useCallback((tab: SettingsTab = "general") => {
    if (!desktopClient && tab !== "general") { setToast("请在桌面端配置模型与翻译引擎"); return; }
    setSettingsTab(tab);
    setShowSettings(true);
  }, [desktopClient]);

  /** FEAT-UX-04: copy a formatted citation for the focused / selected paper. */
  const copyCitation = async (paper: PaperSummary, format: CitationFormat) => {
    try {
      const { text } = await api.exportPapers([paper.id], format);
      await writeClipboard(text);
      setToast(format === "gbt7714" ? `已复制 GB/T 7714 引文：${paper.title.slice(0, 36)}` : `已复制 BibTeX：${paper.title.slice(0, 36)}`);
    } catch (e) {
      setToast(`复制引文失败：${cleanIpcError(e)}`);
    }
  };

  /** FEAT-UX-04: .bib/.ris metadata import; Library reads the file text. */
  const importBibliography = async (format: "bibtex" | "ris", text: string) => {
    try {
      const result = await api.importBibliography(format, text);
      await reload();
      setToast(`导入文献 ${result.imported} 篇${result.duplicates ? `，跳过重复 ${result.duplicates} 篇` : ""}${result.failed ? `，失败 ${result.failed} 篇` : ""}`);
    } catch (e) {
      setToast(`导入文献清单失败：${cleanIpcError(e)}`);
    }
  };

  useEffect(() => api.onEvent((event) => {
    if ((event.event as string) === "core_disconnected") setToast("论文库服务已断开");
    if ((event.event as string) === "core_reconnected") {
      setToast("论文库服务已恢复");
      refreshCloud();
      void client.invalidateQueries({ queryKey: ["jobs"] });
    }
    if (event.event === "job") {
      const payload = event as { jobId?: string; status?: string; progress?: number; phase?: string };
      const paperId = payload.jobId ? jobsById.current[payload.jobId] : undefined;
      const terminal = ["completed", "failed", "cancelled"].includes(String(payload.status));
      if (paperId) {
        progressTouched.current[paperId] = Date.now();
        setJobProgress((previous) => {
          const next = { ...previous };
          if (terminal) delete next[paperId];
          else next[paperId] = {
            status: String(payload.status || "running"),
            progress: typeof payload.progress === "number" ? payload.progress : previous[paperId]?.progress,
            phase: payload.phase ?? previous[paperId]?.phase,
          };
          return next;
        });
      }
      // A job event is the only place a fresh job id → paper mapping appears.
      if (terminal || !paperId) void client.invalidateQueries({ queryKey: ["jobs"] });
      if (terminal) refreshCloud();
    }
    if (event.event === "import_progress" && "completed" in event) {
      setImportProgress(`${event.completed.toLocaleString()} / ${event.total.toLocaleString()}`);
      void client.invalidateQueries({ queryKey: ["papers"] });
    }
  }), [client, refreshCloud]);

  useEffect(() => { const timer = setTimeout(() => { setSearch(query); setOffset(0); }, 200); return () => clearTimeout(timer); }, [query]);
  useEffect(() => { api.appInfo().then((value) => { setInfo(value); setAppInfoError(""); }).catch((e) => setAppInfoError(cleanIpcError(e))); }, []);
  useEffect(() => { const timer = setTimeout(() => setToast(null), 3200); return () => clearTimeout(timer); }, [toast]);
  useEffect(() => {
    if (!navOpen) return;
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") setNavOpen(false); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [navOpen]);

  const closeInspector = async () => {
    const request = ++inspectRequest.current;
    if (inspectorFlush.current && !await inspectorFlush.current()) return false;
    if (request !== inspectRequest.current) return false;
    setInspect(null);
    return true;
  };
  const changeFilter = async (next: Filter) => {
    const request = ++openRequest.current;
    if (!await closeInspector() || request !== openRequest.current) return;
    setFilter(next); setOffset(0); setActiveTabId("library"); setNavOpen(false);
  };
  const title = filter.kind === "category" ? filter.name : filter.kind === "tag" ? `#${filter.name}` : filter.kind === "favorite" ? "星标" : filter.kind === "unread" ? "未读" : filter.kind === "reading" ? "在读" : filter.kind === "read" ? "已读" : filter.kind === "has_translation" ? "已有译文" : filter.kind === "trash" ? "回收站" : "论文库";
  /** Batch G5: quick-filter pill state (undefined while a folder/tag/trash view is active). */
  const activePill: LibraryFilterKind | undefined = filter.kind === "category" || filter.kind === "tag" || filter.kind === "trash" ? undefined : filter.kind;

  useEffect(() => {
    if (activeTabId !== "library") return;
    const showShortcuts = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.key !== "?" || event.isComposing || target?.closest("input,textarea,select,[contenteditable]") ||
        hasOpenDialog()) return;
      event.preventDefault();
      setLibraryShortcuts(true);
    };
    window.addEventListener("keydown", showShortcuts);
    return () => window.removeEventListener("keydown", showShortcuts);
  }, [activeTabId]);
  const activateTab = async (id: string) => {
    const request = ++openRequest.current;
    if (id !== "library" && (inspectorFlush.current || inspect) && !await closeInspector()) return;
    if (request !== openRequest.current) return;
    setActiveTabId(id);
    setTabs((current) => current.map((tab) => tab.paper.id === id ? { ...tab, lastActive: Date.now() } : tab));
    if (id === "library") void client.invalidateQueries({ queryKey: ["papers"] });
  };
  const openTab = async (paper: Paper, jump?: ReaderJump) => {
    const request = openRequest.current;
    const current = tabsRef.current;
    let evict: string | undefined;
    if (current.length >= 5 && !current.some((tab) => tab.paper.id === paper.id)) {
      const ordered = [...current].sort((left, right) => left.lastActive - right.lastActive);
      let recoverable: WorkspaceTab | undefined;
      for (const candidate of ordered) {
        const status = await readerFlushers.current.get(candidate.paper.id)?.();
        if (request !== openRequest.current) return;
        if (!status || status === "saved") {
          evict = candidate.paper.id;
          break;
        }
        if (status === "draft") recoverable ??= candidate;
      }
      if (!evict && recoverable) {
        evict = recoverable.paper.id;
        setToast(`已在本机保留《${recoverable.paper.title}》的草稿，重新打开可继续编辑`);
      }
      if (!evict) {
        setActiveTabId(ordered[0].paper.id);
        setToast(`《${ordered[0].paper.title}》的草稿仍未保存。请处理冲突或关闭其他标签后重试。`);
        return;
      }
    }
    const now = Date.now();
    const readerJump = jump && { ...jump, id: ++readerJumpSequence.current };
    setTabs((current) => current.some((tab) => tab.paper.id === paper.id)
      ? current.map((tab) => tab.paper.id === paper.id ? { ...tab, paper, jump: readerJump ?? tab.jump, lastActive: now } : tab)
      : [...current.filter((tab) => tab.paper.id !== evict), { paper, jump: readerJump, lastActive: now }]);
    setActiveTabId(paper.id);
  };
  const removeTabs = (ids: readonly string[]) => {
    const current = tabsRef.current;
    const next = current.filter((tab) => !ids.includes(tab.paper.id));
    if (next.length === current.length) return;
    setTabs(next);
    setActiveTabId((active) => {
      if (!ids.includes(active)) return active;
      const index = current.findIndex((tab) => tab.paper.id === active);
      return next[Math.min(index, next.length - 1)]?.paper.id ?? "library";
    });
  };
  const closeTab = async (id: string) => {
    if (closingTabsRef.current.has(id)) return;
    closingTabsRef.current.add(id);
    try {
      const status = await readerFlushers.current.get(id)?.();
      const paper = tabsRef.current.find((tab) => tab.paper.id === id)?.paper;
      if (status === "blocked") {
        setActiveTabId(id);
        setToast(`《${paper?.title ?? "当前论文"}》的草稿未保存。请处理冲突或复制当前文本后再关闭。`);
        return;
      }
      if (status === "draft" && !await askConfirm({
        title: "保留草稿并关闭标签？",
        description: `《${paper?.title ?? "当前论文"}》的草稿已保存在本机，重开后可以继续编辑。`,
        confirmLabel: "保留草稿并关闭",
      })) return;
      removeTabs([id]);
      void client.invalidateQueries({ queryKey: ["papers"] });
    } finally {
      closingTabsRef.current.delete(id);
    }
  };
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "w") {
        event.preventDefault();
        if (!hasOpenDialog() && activeTabId !== "library") void closeTab(activeTabId);
        return;
      }
      if (hasOpenDialog()) return;
      if (event.ctrlKey && event.key === "Tab") {
        event.preventDefault();
        const ids = ["library", ...tabs.map((tab) => tab.paper.id)];
        const at = ids.indexOf(activeTabId);
        const next = ids[(at + (event.shiftKey ? -1 : 1) + ids.length) % ids.length];
        void activateTab(next);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [tabs, activeTabId]);
  const open = async (summary: Pick<PaperSummary, "id">, jump?: ReaderJump) => {
    const request = ++openRequest.current;
    if (!await closeInspector() || request !== openRequest.current) return;
    const inspection = inspectRequest.current;
    try {
      const paper = await api.getPaper(summary.id);
      if (request === openRequest.current && inspection === inspectRequest.current) { await openTab(paper, jump); setNavOpen(false); }
    } catch (e) { if (request === openRequest.current && inspection === inspectRequest.current) setToast(`打开失败：${cleanIpcError(e)}`); }
  };

  const inspectPaper = async (summary: PaperSummary) => {
    openRequest.current++;
    const request = ++inspectRequest.current;
    if (inspectorFlush.current && !await inspectorFlush.current()) return;
    if (request !== inspectRequest.current) return;
    setInspect((current) => current?.summary.id === summary.id && current.paper
      ? { ...current, summary, loading: false, error: undefined }
      : { summary, paper: null, loading: true });
    try {
      const paper = await api.getPaper(summary.id);
      if (request === inspectRequest.current) setInspect({ summary, paper, loading: false });
    } catch (e) {
      if (request === inspectRequest.current) setInspect((current) => current?.summary.id === summary.id && current.paper
        ? { ...current, loading: false, error: cleanIpcError(e) }
        : { summary, paper: null, loading: false, error: cleanIpcError(e) });
    }
  };

  /** After an import, quietly complete venue/year/abstract for verified DOI/arXiv papers. */
  const backfillMetadata = useCallback(async (ids: string[]) => {
    const missing: Array<{ id: string; arxivOnly: boolean }> = [];
    for (const id of ids) {
      try {
        const paper = await api.getPaper(id);
        const hasDoi = typeof paper.doi === "string" && paper.doi.trim().length > 0;
        const hasArxiv = typeof paper.arxiv === "string" && paper.arxiv.trim().length > 0;
        // LOCAL-03: a DOI scraped from the references section is not this
        // paper's identifier. Never send an unverified DOI to the online
        // registry (the backend must mark it verified, or say it came from
        // metadata rather than references).
        const trustedDoi = hasDoi && doiIsTrusted(paper);
        if ((trustedDoi || hasArxiv) && (!paper.venue || !paper.year || !paper.abstract)) {
          missing.push({ id, arxivOnly: hasDoi && !trustedDoi });
        }
      } catch { /* a deleted/unreadable row must not break the import */ }
    }
    if (!missing.length) return;
    let filled = 0, cursor = 0;
    const worker = async () => {
      while (cursor < missing.length) {
        const { id, arxivOnly } = missing[cursor++];
        try {
          const fresh = arxivOnly ? await api.refreshMetadata(id, false, true) : await api.refreshMetadata(id, false);
          if (fresh?.metadata_source) filled++;
        } catch { /* offline / registry miss stays silent */ }
      }
    };
    await Promise.all([worker(), worker()]);
    if (filled) { setToast(`已自动补全 ${filled} 篇论文的期刊 / 年份 / 摘要`); await reload(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const doImport = async () => {
    setImporting(true); setImportProgress(undefined);
    try {
      const results = (await api.pickPdfs()) as { status: string; paper_id?: string; title?: string; error?: string }[];
      const imported = results.filter((result) => result.status === "imported").length;
      const dup = results.filter((result) => result.status === "duplicate").length;
      const failed = results.filter((result) => result.status === "failed");
      const importedIds = results.filter((result) => result.status === "imported" && result.paper_id).map((result) => result.paper_id!);
      await reload();
      setToast(results.length === 0 ? "未选择文件" : `导入 ${imported} 篇${dup ? `，跳过重复 ${dup} 篇` : ""}${failed.length ? `，失败 ${failed.length} 篇` : ""}`);
      if (importedIds.length) void backfillMetadata(importedIds);
    } catch (e) {
      setToast(`导入失败：${cleanIpcError(e)}`);
    } finally {
      setImporting(false);
    }
  };

  const importDropped = async (fileList: FileList | null) => {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const paths = files.map((file) => {
      try { return window.moonlight?.getPathForFile?.(file) || (file as File & { path?: string }).path || ""; }
      catch { return ""; }
    }).filter((path) => path && /\.pdf$/i.test(path));
    if (!paths.length) { setToast("请拖入 PDF 文件"); return; }
    setImporting(true); setImportProgress(undefined);
    try {
      const results = (await api.importPaths(paths)) as { status: string; paper_id?: string }[];
      await reload();
      const imported = results.filter((row) => row.status === "imported").length;
      const duplicate = results.filter((row) => row.status === "duplicate").length;
      const failed = results.filter((row) => row.status === "failed").length;
      const importedIds = results.filter((row) => row.status === "imported" && row.paper_id).map((row) => row.paper_id!);
      setToast(`拖入导入 ${imported} 篇${duplicate ? `，跳过重复 ${duplicate} 篇` : ""}${failed ? `，失败 ${failed} 篇` : ""}`);
      if (importedIds.length) void backfillMetadata(importedIds);
    } catch (e) {
      setToast(`导入失败：${cleanIpcError(e)}`);
    } finally {
      setImporting(false);
    }
  };

  const markMany = async (ids: string[], read_status: "read" | "unread") => {
    try {
      const result = await api.bulkSetStatus(ids, read_status);
      void client.invalidateQueries({ queryKey: ["papers"] });
      if (inspect && ids.includes(inspect.summary.id)) {
        try {
          const fresh = await api.getPaper(inspect.summary.id);
          updatePaper(fresh);
        } catch { /* keep the open panel usable if the refresh races deletion */ }
      }
      setToast(`已将 ${result.updated} 篇标记为${read_status === "read" ? "已读" : "未读"}`);
    } catch (e) { setToast(`批量更新失败：${cleanIpcError(e)}`); }
  };
  const trashMany = async (ids: string[], skipConfirm = false) => {
    if (!skipConfirm) {
      const ok = await askConfirm({
        title: `将所选的 ${ids.length} 篇论文移入回收站？`,
        description: "可以在回收站中恢复。",
        confirmLabel: "移到回收站",
        danger: true,
      });
      if (!ok) return;
    }
    if (inspect && ids.includes(inspect.summary.id) && !await closeInspector()) return;
    try { const result = await api.bulkTrash(ids); removeTabs(ids); setToast(`已移入回收站 ${result.updated} 篇`); await reload(); }
    catch (e) { setToast(`批量移入回收站失败：${cleanIpcError(e)}`); }
  };
  const restoreMany = async (ids: string[]) => {
    if (inspect && ids.includes(inspect.summary.id) && !await closeInspector()) return;
    try { const result = await api.bulkRestore(ids); setToast(`已恢复 ${result.updated} 篇`); await reload(); }
    catch (e) { setToast(`批量恢复失败：${cleanIpcError(e)}`); }
  };
  const purgeMany = async (ids: string[]) => {
    const ok = await askConfirm({
      title: `永久删除所选的 ${ids.length} 篇论文？`,
      description: "只删除本应用管理的文件，原始 PDF 若在库外不受影响。此操作不可撤销。",
      confirmLabel: "永久删除",
      danger: true,
    });
    if (!ok) return;
    if (inspect && ids.includes(inspect.summary.id) && !await closeInspector()) return;
    try {
      const result = await api.bulkPurge(ids);
      removeTabs(ids.filter((id) => !result.failed.some((failure) => failure.paper_id === id)));
      await reload();
      const failed = result.failed.length ? `，失败 ${result.failed.length} 篇。 ${cleanIpcError(result.failed[0].error)}` : "";
      const retained = result.retained_files ? `。仍有 ${result.retained_files} 个附件未能清理` : "";
      setToast(`已永久删除 ${result.purged} 篇${failed}${retained}`);
    }
    catch (e) { setToast(`批量删除失败：${cleanIpcError(e)}`); }
  };
  const emptyTrash = async () => {
    const ok = await askConfirm({
      title: "清空回收站？",
      description: "回收站中的全部论文将被永久删除，只删除本应用管理的文件。此操作不可撤销。",
      confirmLabel: "清空回收站",
      danger: true,
    });
    if (!ok) return;
    if (inspect && !await closeInspector()) return;
    try {
      const result = await api.emptyTrash();
      const checked = await Promise.all(tabsRef.current.map(async ({ paper }) => {
        try { await api.getPaper(paper.id); return null; }
        catch (error) { return /paper not found|论文不存在|paper missing/i.test(String(error)) ? paper.id : null; }
      }));
      removeTabs(checked.filter((id): id is string => id !== null));
      await reload();
      const removed = result.failed.length ? `删除 ${result.purged} 篇，仍有 ${result.failed.length} 篇留在回收站。 ${cleanIpcError(result.failed[0].error)}` : `回收站已清空，删除 ${result.purged} 篇`;
      setToast(result.retained_files ? `${removed}。仍有 ${result.retained_files} 个附件未能清理` : removed);
    }
    catch (e) { setToast(`清空回收站失败：${cleanIpcError(e)}`); }
  };
  const trackJob = (paperId: string, jobId: string) => {
    jobsById.current[jobId] = paperId;
    progressTouched.current[paperId] = Date.now();
    setJobProgress((previous) => ({ ...previous, [paperId]: { status: "queued" } }));
    void client.invalidateQueries({ queryKey: ["jobs"] });
  };
  const translateMany = async (ids: string[]) => {
    const ok = await askConfirm({
      title: `为所选 ${ids.length} 篇论文启动整篇翻译？`,
      description: "翻译任务会在后台依次排队，可随时在任务中心查看进度或取消。",
      confirmLabel: "开始翻译",
    });
    if (!ok) return;
    let started = 0;
    try {
      for (const id of ids) {
        const { job_id } = await api.startTranslate(id);
        trackJob(id, job_id);
        started++;
      }
      setToast(`已加入翻译队列：${started} 篇`);
    } catch (e) { setToast(`批量翻译失败（已加入 ${started} 篇）：${humanizeAiError(e)}`); }
  };

  const autoTagPaper = async (paper: Pick<PaperSummary, "id" | "title">) => {
    if (!desktopClient) { setToast("AI 全文标签需要在桌面端运行"); return; }
    setToast(`AI 正在阅读全文并整理标签：${paper.title.slice(0, 32)}…`);
    try {
      const result = await api.aiTagPaper(paper.id);
      await reload();
      setToast(`已读完全文，新增标签：${result.tags.map((tag) => `#${tag}`).join("、")}`);
    } catch (e) {
      setToast(`AI 全文标签失败：${humanizeAiError(e)}`);
    }
  };
  const autoTagMany = async (ids: string[]) => {
    if (!ids.length) return;
    if (!desktopClient) { setToast("AI 全文标签需要在桌面端运行"); return; }
    let completed = 0;
    try {
      for (const id of ids) {
        const result = await api.aiTagPaper(id);
        completed += 1;
        setToast(`AI 全文标签 ${completed}/${ids.length}：${result.tags.map((tag) => `#${tag}`).join("、")}`);
      }
      await reload();
      setToast(`已读完 ${completed} 篇论文并更新筛选标签`);
    } catch (e) {
      await reload();
      setToast(`AI 全文标签完成 ${completed}/${ids.length} 篇：${humanizeAiError(e)}`);
    }
  };

  /** Batch G5: menu 翻译全文（快速）— thinking stays off for a fast first pass. */
  const translateQuick = async (paper: PaperSummary) => {
    try {
      const { job_id } = await api.startTranslate(paper.id, undefined, undefined, false);
      trackJob(paper.id, job_id);
      setToast(`已开始快速翻译：${paper.title.slice(0, 40)}`);
    } catch (e) { setToast(`启动翻译失败：${humanizeAiError(e)}`); }
  };

  /** Batch G5: menu 导出译文 PDF (only offered for papers with a translation). */
  const exportTranslated = async (paper: PaperSummary) => {
    try {
      const result = await api.exportPdf({ paperId: paper.id, kind: "translated" });
      if (result.download) setToast("已开始下载译文 PDF");
      else if (result.saved) setToast(`已导出译文 PDF${result.path ? `：${result.path}` : ""}`);
    } catch (e) { setToast(`导出译文失败：${cleanIpcError(e)}`); }
  };

  /** Batch G5: menu 打开文件位置 — resolve the primary version first. */
  const revealPaper = async (paper: PaperSummary) => {
    try {
      const full = await api.getPaper(paper.id);
      const versions = full.versions || [];
      const version = versions.find((row) => row.kind === "source") ?? versions[0];
      if (!version) { setToast("这篇论文还没有可定位的 PDF 文件"); return; }
      const result = await api.revealVersion({ paperId: paper.id, kind: version.kind, versionId: version.id });
      if (!result.ok) setToast(result.error || "当前环境无法打开文件管理器，请在桌面端操作");
    } catch (e) { setToast(`打开文件位置失败：${cleanIpcError(e)}`); }
  };

  const updatePaper = (paper: Paper) => {
    client.setQueriesData<PaperPage>({ queryKey: ["papers"] }, (data) => {
      if (!data) return data;
      return {
        ...data,
        items: data.items.map((item) => item.id === paper.id
          ? { ...item, ...paper, has_translation: item.has_translation, total_pages: item.total_pages }
          : item),
      };
    });
    void client.invalidateQueries({ queryKey: ["papers"] });
    setTabs((current) => current.map((tab) => tab.paper.id === paper.id ? { ...tab, paper } : tab));
    setInspect((current) => current && current.summary.id === paper.id ? { ...current, paper, loading: false, error: undefined } : current);
  };

  const toggleFavorite = async (paper: PaperSummary) => {
    try { updatePaper(await api.updatePaper(paper.id, { favorite: !paper.favorite })); }
    catch (error) { setToast(`更新星标失败：${cleanIpcError(error)}`); }
  };
  const cycleStatus = async (paper: PaperSummary) => {
    const next = paper.read_status === "unread" ? "reading" : paper.read_status === "reading" ? "read" : "unread";
    try { updatePaper(await api.updatePaper(paper.id, { read_status: next })); }
    catch (e) { setToast(`更新阅读状态失败：${cleanIpcError(e)}`); }
  };
  const trash = async (paper: PaperSummary, skipConfirm = false) => {
    if (!skipConfirm) {
      const ok = await askConfirm({
        title: `将《${paper.title}》移入回收站？`,
        description: "可以在回收站中恢复。",
        confirmLabel: "移到回收站",
        danger: true,
      });
      if (!ok) return;
    }
    if (inspect?.summary.id === paper.id && !await closeInspector()) return;
    try { await api.trash(paper.id); removeTabs([paper.id]); setToast(`已移到回收站：${paper.title.slice(0, 40)}`); await reload(); }
    catch (e) { setToast(`移入回收站失败：${cleanIpcError(e)}`); }
  };
  const restore = async (paper: PaperSummary) => {
    if (inspect?.summary.id === paper.id && !await closeInspector()) return;
    try { await api.restore(paper.id); setToast(`已恢复：${paper.title.slice(0, 40)}`); await reload(); }
    catch (e) { setToast(`恢复失败：${cleanIpcError(e)}`); }
  };
  const purge = async (paper: PaperSummary) => {
    const ok = await askConfirm({
      title: `永久删除《${paper.title}》？`,
      description: "只删除本应用管理的文件，此操作不可撤销。",
      confirmLabel: "永久删除",
      danger: true,
    });
    if (!ok) return;
    if (inspect?.summary.id === paper.id && !await closeInspector()) return;
    try {
      const result = await api.purge(paper.id);
      removeTabs([paper.id]);
      await reload();
      const retained = result.retained_files?.length;
      setToast(retained ? `题录已删除，仍有 ${retained} 个附件未能清理` : `已永久删除：${paper.title.slice(0, 40)}`);
    }
    catch (e) { setToast(`永久删除失败：${cleanIpcError(e)}`); }
  };

  const exportPaper = async (paper: PaperSummary, format: "bibtex" | "ris") => {
    try {
      const { text } = await api.exportPapers([paper.id], format);
      const result = await api.saveText(`${paper.title.replace(/[\\/:*?"<>|]/g, "_").slice(0, 60)}.${format === "bibtex" ? "bib" : "ris"}`, text);
      if (result.saved) setToast(`已导出 ${format.toUpperCase()}`);
    } catch (error) { setToast(`导出失败：${cleanIpcError(error)}`); }
  };
  const exportMany = async (ids: string[], format: "bibtex" | "ris") => {
    try {
      const { text } = await api.exportPapers(ids, format);
      const result = await api.saveText(`论文库导出-${new Date().toISOString().slice(0, 10)}.${format === "bibtex" ? "bib" : "ris"}`, text);
      if (result.saved) setToast(`已导出 ${ids.length} 篇（${format.toUpperCase()}）`);
    } catch (e) { setToast(`导出失败：${cleanIpcError(e)}`); }
  };

  const inspectZotero = async (dataDir?: string) => {
    setZoteroAction("probe");
    setZotero((state) => ({ ...state, open: true, busy: true, report: null, selected: [] }));
    try {
      const probe = await api.zoteroProbe(dataDir);
      setZotero((state) => ({ ...state, probe, dataDir: probe.data_dir || dataDir || "", busy: false }));
    } catch (e) {
      setZotero((state) => ({ ...state, busy: false, probe: { found: false, error: cleanIpcError(e) } }));
    } finally {
      setZoteroAction(null);
    }
  };
  const openZotero = () => inspectZotero();
  const chooseZoteroDirectory = async () => { const directory = await api.pickDirectory(); if (directory) await inspectZotero(directory); };
  const runZoteroImport = async () => {
    setZoteroAction("import");
    setZotero((state) => ({ ...state, busy: true, report: null }));
    try {
      const report = await api.zoteroImport({ data_dir: zotero.probe?.data_dir || undefined, collections: zotero.selected.length ? zotero.selected : undefined, copy_attachments: zotero.copy, linked_base_dir: zotero.linkedBase || undefined });
      setZotero((state) => ({ ...state, busy: false, report }));
      // A Zotero collection is allowed to be imported while the library is
      // filtered to another folder.  Switch to the library root so the newly
      // imported rows and their taxonomy are immediately visible instead of
      // making the user guess why the count did not change.
      setFilter({ kind: "all" });
      setOffset(0);
      setActiveTabId("library");
      await reload();
      setToast(`Zotero 导入完成：新增 ${report.imported || 0} 篇${report.updated ? `，更新 ${report.updated} 篇` : ""}${report.duplicates ? `，跳过重复 ${report.duplicates} 篇` : ""}`);
    } catch (e) {
      setZotero((state) => ({ ...state, busy: false, report: { error: cleanIpcError(e) } }));
    } finally {
      setZoteroAction(null);
    }
  };

  const assignToCategory = async (ids: string[], categoryId: string) => {
    try { await api.bulkAssign({ paper_ids: ids, category_id: categoryId, tags: [] }); await reload(); setToast(`已归类 ${ids.length} 篇论文`); }
    catch (e) { setToast(`归类失败：${cleanIpcError(e)}`); }
  };
  const assignToTag = async (ids: string[], tagName: string) => {
    try { await api.bulkAssign({ paper_ids: ids, tags: [tagName] }); await reload(); setToast(`已为 ${ids.length} 篇论文添加标签 #${tagName}`); }
    catch (e) { setToast(`添加标签失败：${cleanIpcError(e)}`); }
  };

  const navItems: { key: string; label: string; filter: Filter; icon: ReactNode }[] = [
    { key: "all", label: "全部论文", filter: { kind: "all" }, icon: <Circle size={15} /> },
    { key: "trash", label: "回收站", filter: { kind: "trash" }, icon: <Trash2 size={15} /> },
  ];

  return (
    <div className={`app ${reading ? "is-reading" : ""} ${dragActive ? "dragging" : ""}`}
      onDragOver={(event) => {
        if (!localImport || !event.dataTransfer?.types?.includes("Files")) return;
        event.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={(event) => {
        const next = event.relatedTarget;
        if (next instanceof Node && event.currentTarget.contains(next)) return;
        const { clientX: x, clientY: y } = event;
        if (next || x <= 0 || y <= 0 || x >= window.innerWidth || y >= window.innerHeight) setDragActive(false);
      }}
      onDragEnd={() => setDragActive(false)}
      onDrop={(event) => {
        if (!event.dataTransfer?.types?.includes("Files")) { setDragActive(false); return; }
        event.preventDefault();
        setDragActive(false);
        if (localImport) void importDropped(event.dataTransfer?.files ?? null);
      }}>
      <aside className={`sidebar ${reading ? "reader-mode" : ""} ${navOpen ? "open" : ""}`} aria-label="论文库导航">
        <div className="brand">
          <span className="brand-mark"><Moon size={22} /></span>
          <div>
            <div className="brand-name">Moonlight</div>
            <div className="brand-sub">论文库 · 原位翻译</div>
          </div>
        </div>
        <nav>
          {navItems.map((item) => (
            <button key={item.key} className={`nav-item ${sameFilter(item.filter, filter) && activeTabId === "library" ? "on" : ""}`} onClick={() => changeFilter(item.filter)}>
              <span className="nav-label">{item.icon}{item.label}</span>
              {item.key === "all" && filter.kind === "all" && !search && <span className="nav-count">{pageQuery.data?.total ?? "…"}</span>}
            </button>
          ))}
        </nav>
        <div className="nav-section">
          <div className="nav-title folder-heading"><span>目录</span>{desktopClient && <button className="btn tiny ghost" onClick={() => setShowFolders(true)}>新建 / 管理</button>}</div>
          <FolderTreeView items={taxonomy.categories} selected={filter.kind === "category" ? filter.id : undefined} onSelect={(id, name) => changeFilter({ kind: "category", id, name })} onDropPapers={assignToCategory} onChanged={reload} onError={setToast} canManage={desktopClient} />
        </div>
        <div className="nav-section">
          <div className="nav-title folder-heading"><span>标签</span>{desktopClient && <button className="btn tiny ghost" onClick={() => setShowTags(true)}>管理</button>}</div>
          {taxonomy.tags.length > 0 && <TaxonomyList items={taxonomy.tags} label="论文标签" selected={filter.kind === "tag" ? taxonomy.tags.find((tag) => tag.name === filter.name)?.id : undefined} onSelect={(_id, name) => changeFilter({ kind: "tag", name })} onDropPapers={assignToTag} onChanged={reload} onError={setToast} canManage={desktopClient} />}
        </div>
        <div className="sidebar-foot">
          <button className="nav-item small" onClick={() => setShowTasks(true)}>
            <span className="nav-label"><ListChecks size={15} />任务中心</span>
            {activeJobs > 0 && <span className="badge">{activeJobs}</span>}
          </button>
          <button className="nav-item small" onClick={() => openSettings("general")}>
            <span className="nav-label"><Settings size={15} />设置与状态</span>
          </button>
        </div>
      </aside>
      {navOpen && <div className="drawer-backdrop" onClick={() => setNavOpen(false)} />}

      <main className="main">
        {tabs.length > 0 && (
          <div className="workspace-tabs" role="tablist" aria-label="阅读工作区">
            <button className={`workspace-tab ${activeTabId === "library" ? "on" : ""}`} role="tab" aria-selected={activeTabId === "library"} onClick={() => void activateTab("library")}><LibraryBig size={14} /><span>论文库</span></button>
            {tabs.map((tab) => (
              <div key={tab.paper.id} className={`workspace-tab ${activeTabId === tab.paper.id ? "on" : ""}`}
                onAuxClick={(event) => { if (event.button === 1) { event.preventDefault(); closeTab(tab.paper.id); } }}>
                <button role="tab" aria-selected={activeTabId === tab.paper.id} className="workspace-tab-label" title={tab.paper.title} onClick={() => activateTab(tab.paper.id)}><FileText size={13} /><span>{tab.paper.title}</span>
                  {/* Batch G6: background translation progress badge on the reader tab. */}
                  {(() => {
                    const job = jobProgress[tab.paper.id];
                    if (!job) return null;
                    const percent = jobPercent(job);
                    return <span className="workspace-tab-progress" role="status" aria-label={`${tab.paper.title} ${percent == null ? "翻译中" : `翻译进度 ${percent}%`}`} data-progress={percent ?? ""} title={job.phase || "后台翻译进行中"}>{percent == null ? "…" : `${percent}%`}</span>;
                  })()}
                </button>
                <button className="workspace-tab-close" aria-label={`关闭 ${tab.paper.title}`} title="关闭标签（Ctrl+W）" onClick={(event) => { event.stopPropagation(); closeTab(tab.paper.id); }}><X size={12} /></button>
                {jobProgress[tab.paper.id] && <span className="workspace-tab-progress-line" aria-hidden="true" style={{ width: `${jobPercent(jobProgress[tab.paper.id]) ?? 12}%` }} />}
              </div>
            ))}
          </div>
        )}
        <div className="workspace-body">
            <div className="main-content" hidden={activeTabId !== "library"}>
              <Library
                active={activeTabId === "library"}
                papers={papers} total={pageQuery.data?.total ?? 0} loading={pageQuery.isFetching} error={pageQuery.error ? cleanIpcError(pageQuery.error, "加载论文失败") : undefined}
                sort={sort} onSort={(next) => { setSort(next); setOffset(0); }} offset={offset} pageSize={100} onOffset={setOffset}
                query={query} resultQuery={parsedSearch.text} onQuery={setQuery} title={title}
                unfiltered={filter.kind === "all"} filterKind={activePill} onFilter={(kind) => changeFilter(PILL_FILTERS[kind])}
                appInfo={info} onConfigureApiKey={desktopClient ? () => openSettings("translation") : undefined}
                jobProgress={jobProgress}
                onTranslateQuick={(paper) => void translateQuick(paper)}
                onAutoTag={desktopClient ? (paper) => void autoTagPaper(paper) : undefined}
                onAutoTagMany={desktopClient ? (ids) => void autoTagMany(ids) : undefined}
                onExportTranslated={(paper) => void exportTranslated(paper)}
                onReveal={desktopClient ? (paper) => void revealPaper(paper) : undefined}
                onOpen={open} onInspect={inspectPaper} inspectedId={inspect?.summary.id}
                onToggleNav={() => setNavOpen((value) => !value)}
                onCloseInspect={() => { void closeInspector(); }}
                onRetry={() => { void pageQuery.refetch(); }}
                onImport={doImport} onImportBibliography={importBibliography} onZotero={openZotero}
                onToggleFavorite={toggleFavorite} onTrash={(paper) => void trash(paper, true)} onRestore={restore} onPurge={localImport ? purge : undefined}
                onExport={exportPaper} onCopyCitation={(paper, format) => void copyCitation(paper, format)} onBulkExport={exportMany}
                onEdit={(paper) => { void api.getPaper(paper.id).then(setEditPaper).catch((e) => setToast(cleanIpcError(e))); }}
                onOrganize={(ids) => { setOrganizeMode("add"); setOrganizeIds(ids); }}
                onOrganizeRemove={(ids) => { setOrganizeMode("remove"); setOrganizeIds(ids); }}
                onSynthesize={(ids, mode) => { setSynthesisHidden(false); setSynthesis({ ids, mode }); }}
                onAgent={(ids) => setAgentIds(ids)}
                onShortNote={async (paper, text) => { await api.setShortNote(paper.id, text, paper.updated_at); await reload(); }}
                onLoadShortNote={async (id) => { const latest = await api.getPaper(id); return { short_note: latest.short_note ?? "", updated_at: latest.updated_at }; }}
                onRefreshCitations={desktopClient ? async (id, force) => { const result = await api.refreshCitations(id, force); await client.invalidateQueries({ queryKey: ["papers"] }); return result.cached; } : undefined}
                onTag={(name) => changeFilter({ kind: "tag", name })}
                onCycleStatus={cycleStatus}
                onMarkMany={markMany}
                onTranslateMany={translateMany}
                onTrashMany={(ids) => void trashMany(ids, true)}
                onRestoreMany={restoreMany}
                onPurgeMany={localImport ? purgeMany : undefined}
                onEmptyTrash={localImport ? emptyTrash : undefined}
                trashed={filter.kind === "trash" || !!parsedSearch.trashed}
                onImported={(message) => { setToast(message); void reload(); }}
                importing={importing} importProgress={importProgress}
                localImport={localImport}
              />
              {inspect && <Inspector paper={inspect.paper} loading={inspect.loading} error={inspect.error} categories={taxonomy.categories}
                onClose={() => { void closeInspector(); }} onForceClose={() => setInspect(null)} registerFlush={registerInspectorFlush}
                onKeepDraft={() => { inspectRequest.current++; setInspect(null); }} canRefreshMetadata={localImport}
                onOpen={(paper, jump) => void open(paper, jump)} onSaved={updatePaper} onToast={setToast} />}
            </div>
          {tabs.map((tab) => (
            <div key={tab.paper.id} className="workspace-pane" hidden={activeTabId !== tab.paper.id}>
              <Suspense fallback={<div className="reader loading">正在载入阅读器…</div>}>
                <Reader key={tab.paper.id} paper={tab.paper} active={activeTabId === tab.paper.id} initialPage={tab.jump?.page} initialSearch={tab.jump?.query} initialVersionId={tab.jump?.versionId} jumpId={tab.jump?.id}
                  onBack={() => { setActiveTabId("library"); void reload(); }} onChanged={updatePaper} onToast={setToast} onToggleNav={() => setNavOpen((value) => !value)}
                  onOpenSettings={desktopClient ? openSettings : undefined} onAutoTag={desktopClient ? (paper) => void autoTagPaper(paper) : undefined}
                  desktopActions={desktopClient} registerNoteFlush={registerReaderFlush} />
              </Suspense>
            </div>
          ))}
        </div>
      </main>

      <ShortcutsModal open={libraryShortcuts && activeTabId === "library"} onClose={() => setLibraryShortcuts(false)} />
      {showTasks && <TaskCenter onClose={() => setShowTasks(false)}
        onOpen={(id) => { setShowTasks(false); void open({ id }); }}
        onOpenSettings={(tab) => { setShowTasks(false); openSettings(tab); }}
        onPickBabeldoc={() => { setShowTasks(false); openSettings("translation"); }} />}
      {showFolders && <FolderManager items={taxonomy.categories} onChanged={reload} onClose={() => setShowFolders(false)} />}
      {showTags && <TagManager tags={taxonomy.tags} onChanged={reload} onClose={() => setShowTags(false)} onSelectTag={(name) => { setShowTags(false); void changeFilter({ kind: "tag", name }); }} />}
      {organizeIds && <OrganizePapers ids={organizeIds} categories={taxonomy.categories} tags={taxonomy.tags} initialMode={organizeMode} onSaved={reload} onClose={() => setOrganizeIds(null)} />}
      {synthesis && synthesisHidden && <button className="btn synthesis-reopen" onClick={() => setSynthesisHidden(false)}>查看跨论文分析</button>}
      {synthesis && <SynthesisModal key={`${synthesis.mode}:${synthesis.ids.join(",")}`} paperIds={synthesis.ids} mode={synthesis.mode}
        visible={!synthesisHidden}
        onMinimize={() => setSynthesisHidden(true)}
        onOpenSettings={(tab) => openSettings(tab)}
        onClose={() => setSynthesis(null)}
        onOpenPaper={(paperId, page, versionId) => {
          // A cell citation opens the paper as a reader tab and jumps to the page.
          setSynthesisHidden(true);
          void open({ id: paperId }, { page, versionId });
        }} />}
      {agentIds && <LibraryAgentModal paperIds={agentIds} papers={papers} categories={taxonomy.categories} tags={taxonomy.tags}
        onOpenSettings={(tab) => openSettings(tab)}
        onApplied={reload} onToast={setToast} onClose={() => setAgentIds(null)} />}
      {editPaper && <PaperEditor paper={editPaper} desktopActions={desktopClient} onClose={() => setEditPaper(null)} onSaved={(paper) => { setEditPaper(null); updatePaper(paper); void reload(); }} />}
      {dragActive && <div className="drop-overlay" aria-hidden="true"><div className="drop-card"><UploadCloud size={34} /><strong>松开即可导入 PDF</strong><span className="muted small">支持一次拖入多篇；重复文件会自动跳过</span></div></div>}
      {toast && <div className="toast">{toast}</div>}

      {zotero.open && (
        <ModalBackdrop busy={zotero.busy} onClose={() => setZotero((state) => ({ ...state, open: false }))}>
          <div className="modal zotero-modal" onClick={(event) => event.stopPropagation()}>
            <header className="modal-head">
              <div><h2>从 Zotero 导入</h2><p className="muted small">迁入论文、分类、标签、笔记和附件，由本地论文库管理。原 Zotero 数据保留。</p></div>
              <button className="icon-btn" aria-label="关闭 Zotero 导入" disabled={zotero.busy} onClick={() => setZotero((state) => ({ ...state, open: false }))}>×</button>
            </header>
            <label>数据目录<input aria-label="Zotero 数据目录" value={zotero.dataDir} disabled={zotero.busy} onChange={(event) => setZotero((state) => ({ ...state, dataDir: event.target.value, probe: null }))} /></label>
            <div className="row-actions">
              <button className="btn" disabled={zotero.busy} onClick={chooseZoteroDirectory}>选择 Zotero 目录</button>
              <button className="btn" disabled={zotero.busy || !zotero.dataDir} onClick={() => inspectZotero(zotero.dataDir)}>读取目录</button>
            </div>
            {zotero.busy && <p className="muted">{zoteroAction === "import" ? "正在导入 Zotero 文献…" : "正在读取 Zotero 数据…"}</p>}
            {!zotero.busy && zotero.probe && !zotero.probe.found && <div className="error-box">未找到 Zotero 数据目录。{zotero.probe.error ? cleanIpcError(zotero.probe.error) : "请选择包含 zotero.sqlite 的目录。"}</div>}
            {!zotero.busy && zotero.probe?.found && (
              <>
                <dl>
                  <dt>数据源</dt><dd>{zotero.probe.source === "sqlite" ? "本地数据库（只读快照）" : "Zotero 本地 API"}</dd>
                  <dt>目录</dt><dd className="mono small">{zotero.probe.data_dir}</dd>
                  <dt>条目</dt><dd>{zotero.probe.items} 条 · {zotero.probe.collections?.length || 0} 个分类</dd>
                </dl>
                {zotero.probe.collections?.length > 0 && (
                  <div className="zotero-collections">
                    <div className="nav-title">选择分类，包含子分类（不选=全部）</div>
                    <ZoteroCollections items={zotero.probe.collections} selected={zotero.selected} onChange={(selected) => setZotero((state) => ({ ...state, selected }))} />
                  </div>
                )}
                <label className="zotero-collection">
                  <input type="checkbox" checked={zotero.copy} onChange={(event) => setZotero((state) => ({ ...state, copy: event.target.checked }))} />
                  <span>复制所有本地附件（PDF、网页快照等），迁移后可独立使用</span>
                </label>
                <label>外链附件基础目录（可选）<input aria-label="外链附件基础目录" value={zotero.linkedBase} onChange={(event) => setZotero((state) => ({ ...state, linkedBase: event.target.value }))} /></label>
                <button className="btn tiny" disabled={zotero.busy} onClick={async () => { const directory = await api.pickDirectory(); if (directory) setZotero((state) => ({ ...state, linkedBase: directory })); }}>选择外链目录</button>
                {zotero.report && (
                  <div className={zotero.report.error ? "error-box" : "report-box"}>
                    {zotero.report.error ? cleanIpcError(zotero.report.error) : <>
                      <p>新增 {zotero.report.imported} 条，已有关联 {zotero.report.updated} 条，合并重复 {zotero.report.duplicates} 条；附件 {zotero.report.attachments} 个，批注 {zotero.report.annotations} 条。</p>
                      <p>无 PDF 条目 {zotero.report.without_pdf} 条，缺失附件 {zotero.report.missing_attachments?.length || 0} 个，失败 {zotero.report.errors?.length || 0} 条，兼容提示 {zotero.report.warnings?.length || 0} 条。</p>
                      {(zotero.report.missing_attachments || []).slice(0, 10).map((file: any) => <p key={`${file.item}:${file.attachment}`} className="small">{file.path || file.attachment}：{file.reason === "linked_base_directory_required" ? "需指定外链基础目录" : "本机缺少文件，可下载后再次迁移补齐"}</p>)}
                      {(zotero.report.errors || []).slice(0, 10).map((error: any) => <p key={`${error.library}:${error.item}`} role="alert">{error.item}：{error.error}</p>)}
                      <button className="btn tiny" onClick={() => api.saveText("zotero-migration-report.json", JSON.stringify(zotero.report, null, 2))}>保存完整迁移报告</button>
                    </>}
                  </div>
                )}
                <div className="modal-actions">
                  <button className="btn" disabled={zotero.busy} onClick={() => setZotero((state) => ({ ...state, open: false }))}>关闭</button>
                  <button className="btn primary" onClick={runZoteroImport} disabled={zotero.busy}>开始导入</button>
                </div>
              </>
            )}
            {(!zotero.probe?.found || zotero.busy) && <button className="btn" disabled={zotero.busy} onClick={() => setZotero((state) => ({ ...state, open: false }))}>关闭</button>}
          </div>
        </ModalBackdrop>
      )}

      {showSettings && <SettingsModal info={info} initialTab={settingsTab} desktopActions={desktopClient} onClose={() => setShowSettings(false)} onChanged={refreshSettings} onOpenPaper={(paper) => { setShowSettings(false); void open(paper); }} />}
    </div>
  );
}

/**
 * LOCAL-03: may this DOI be used for an online metadata lookup?
 *
 * The backend is expected to expose either a boolean verification flag or the
 * provenance of the identifier.  A DOI extracted only from the references
 * section must never reach Crossref, so absent provenance means "unverified".
 */
function doiIsTrusted(paper: Paper): boolean {
  const record = paper as Paper & {
    is_doi_verified?: boolean;
    doi_verified?: boolean;
    doi_source?: string;
    identifier_source?: string;
  };
  if (typeof record.is_doi_verified === "boolean") return record.is_doi_verified;
  if (typeof record.doi_verified === "boolean") return record.doi_verified;
  const source = String(record.doi_source ?? record.identifier_source ?? "").toLowerCase();
  if (!source) return false;
  return !/reference|bibliograph|citation/.test(source);
}

function sameFilter(a: Filter, b: Filter) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Small local query language for fast library triage.  It keeps the existing
 * full-text query intact while letting a researcher combine it with the
 * filters they already use in the sidebar, for example `tag:MoE is:unread`.
 */
function parseLibrarySearch(raw: string): { text: string; tag?: string; status?: "unread" | "reading" | "read"; favorite?: boolean; trashed?: boolean } {
  const tokens = raw.trim().split(/\s+/).filter(Boolean);
  const text: string[] = [];
  let tag: string | undefined;
  let status: "unread" | "reading" | "read" | undefined;
  let favorite = false;
  let trashed = false;
  for (const token of tokens) {
    const tagMatch = token.match(/^tag:(.+)$/i);
    const stateMatch = token.match(/^is:(unread|reading|read|favorite|trash|trashed|deleted)$/i);
    const deletedMatch = token.match(/^(?:trashed|deleted):true$/i);
    if (tagMatch) { tag = tagMatch[1]; continue; }
    if (token === "回收站") { trashed = true; continue; }
    if (deletedMatch) { trashed = true; continue; }
    if (stateMatch) {
      const state = stateMatch[1].toLowerCase();
      if (state === "favorite") favorite = true;
      else if (["trash", "trashed", "deleted"].includes(state)) trashed = true;
      else status = state as "unread" | "reading" | "read";
      continue;
    }
    text.push(token);
  }
  return { text: text.join(" "), tag, status, favorite: favorite || undefined, trashed: trashed || undefined };
}
