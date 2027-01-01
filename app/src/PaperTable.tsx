import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { flexRender, getCoreRowModel, useReactTable, type ColumnDef, type VisibilityState, type ColumnSizingState } from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import { BookOpen, MoreHorizontal, PencilLine, RefreshCw, Sparkles, Star } from "lucide-react";
import FloatingLayer from "./FloatingLayer";
import { PaperMenuItems, type CitationFormat, type PaperMenuActions } from "./PaperMenu";
import { useConfirm } from "./ConfirmDialog";
import { matchVenueTier } from "./venueTier";
import { setPaperDragData } from "./drag";
import Snippet, { matchSourceLabel } from "./Snippet";
import type { PaperSort, PaperSummary, Tag } from "./types";

/**
 * Batch G6: live translation progress for one paper, derived by `App` from the
 * jobs query + `job` events. Keyed by paper id, passed down to every row.
 */
export type JobProgress = { status: string; progress?: number; phase?: string };

export type PaperTableActions = {
  onOpen: (paper: PaperSummary, jump?: { page: number; query?: string; versionId?: string }) => void;
  onInspect: (paper: PaperSummary) => void;
  onToggleFavorite: (paper: PaperSummary) => void;
  onOrganize?: (ids: string[]) => void;
  onTag?: (name: string) => void;
  onEdit?: (paper: PaperSummary) => void;
  onTrash: (paper: PaperSummary) => void;
  onRestore: (paper: PaperSummary) => void;
  onPurge?: (paper: PaperSummary) => void;
  onExport: (paper: PaperSummary, format: "bibtex" | "ris") => void;
  onCopyCitation?: (paper: PaperSummary, format: CitationFormat) => void;
  onCycleStatus: (paper: PaperSummary) => void;
  /** Batch G5: right-click / row menu quick actions. */
  onTranslateQuick?: (paper: PaperSummary) => void;
  onExportTranslated?: (paper: PaperSummary) => void;
  onReveal?: (paper: PaperSummary) => void;
  /** Read the indexed source end to end and append AI-generated taxonomy tags. */
  onAutoTag?: (paper: PaperSummary) => void;
};

type Props = PaperTableActions & {
  papers: PaperSummary[]; total: number; offset: number; query: string; sort: PaperSort; selected: Set<string>;
  inspectedId?: string;
  onSelect: (id: string, checked: boolean, shiftKey?: boolean) => void; onSelectAll: (checked: boolean) => void; onSort: (sort: PaperSort) => void;
  onNote: (paper: PaperSummary) => void; renderNote: (paper: PaperSummary) => ReactNode; noteId?: string;
  onRefresh?: (id: string) => void; refreshing: boolean;
  visibility: VisibilityState; onVisibilityChange: (next: VisibilityState) => void;
  sizing: ColumnSizingState; onColumnSizingChange: (next: ColumnSizingState) => void;
  /** Closes the Inspector drawer (keyboard Space/Escape, FEAT-UX-05). */
  onCloseInspect?: () => void;
  /** Bulk trash selected rows (keyboard Delete, FEAT-UX-05). */
  onTrashMany?: (ids: string[]) => void;
  onPurgeMany?: (ids: string[]) => void;
  trashed?: boolean;
  /** Batch G6: per-paper translation progress from the App job tracker. */
  jobProgress?: Record<string, JobProgress>;
};

export const COLUMN_LABELS: Record<string, string> = { select: "选择", title: "标题", venue: "期刊 / 会议", year: "年份", categories: "目录", tags: "标签", short_note: "一句话速记", citations: "引用量", status: "阅读状态", actions: "操作" };
export const HIDEABLE_COLUMNS = ["venue", "year", "categories", "tags", "short_note", "citations", "status"];
/**
 * Batch G5: the default table only shows the core columns so the total width
 * stays inside ~704px (fits next to the 320px Inspector at 1440px, no clipped
 * “操作” column). Venue / tags / note / categories stay one click away in
 * 「显示列」 or the Inspector.
 */
export const DEFAULT_COLUMN_VISIBILITY: VisibilityState = { venue: false, tags: false, short_note: false, categories: false };

const palette = ["#36665a", "#8158a0", "#366ca0", "#97601f", "#9a4d63", "#4d6b34"];
const STATUS_LABEL = { unread: "未读", reading: "在读", read: "已读" } as const;
const JOB_LABEL: Record<string, string> = { queued: "排队中", pending: "排队中", running: "翻译中", translating: "翻译中", indexing: "索引中" };

export function tagColor(tag: Tag) {
  if (/^#[\da-f]{6}$/i.test(tag.color || "")) return tag.color!;
  let hash = 0;
  for (const char of tag.name) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  return palette[hash % palette.length];
}

/** Clamp the 0-based `last_read_page` into the user-facing 1..total range. */
export function readingProgress(paper: PaperSummary): { current: number; total: number; percent: number } | null {
  const total = paper.total_pages ?? 0;
  if (!total || total < 1 || paper.last_read_page == null) return null;
  const current = Math.min(Math.max(1, paper.last_read_page + 1), total);
  return { current, total, percent: Math.max(3, Math.round((current / total) * 100)) };
}

/** Percent badge for a paper with an in-flight translation job (null = unknown). */
export function jobPercent(job: JobProgress | undefined): number | null {
  if (job && typeof job.progress === "number" && Number.isFinite(job.progress)) {
    return Math.max(0, Math.min(100, Math.round(job.progress)));
  }
  return null;
}

export default function PaperTable(props: Props) {
  const askConfirm = useConfirm();
  const [menu, setMenu] = useState<{ paper: PaperSummary; x: number; y: number } | null>(null);
  const menuTrigger = useRef<HTMLElement | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const inspectTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(inspectTimer.current), []);
  const previewLater = (paper: PaperSummary) => {
    clearTimeout(inspectTimer.current);
    inspectTimer.current = setTimeout(() => latest.current.onInspect(paper), 180);
  };
  useEffect(() => { scroll.current?.scrollTo({ top: 0 }); setMenu(null); }, [props.sort, props.offset, props.query]);

  const actions: PaperMenuActions = {
    onInspect: (paper) => latest.current.onInspect(paper),
    onOpen: (paper) => latest.current.onOpen(paper),
    onEdit: (paper) => latest.current.onEdit?.(paper),
    onOrganize: (ids) => latest.current.onOrganize?.(ids),
    onExport: (paper, format) => latest.current.onExport(paper, format),
    // Keep the menu item disabled when the host cannot copy (older desktop build).
    onCopyCitation: latest.current.onCopyCitation ? (paper, format) => latest.current.onCopyCitation?.(paper, format) : undefined,
    onTrash: (paper) => {
      void askConfirm({
        title: `将《${paper.title}》移入回收站？`,
        description: "可以在回收站中恢复。",
        confirmLabel: "移到回收站",
        danger: true,
      }).then((ok) => { if (ok) latest.current.onTrash(paper); });
    },
    onRestore: (paper) => latest.current.onRestore(paper),
    onPurge: props.onPurge ? (paper) => latest.current.onPurge?.(paper) : undefined,
    onTranslateQuick: latest.current.onTranslateQuick ? (paper) => latest.current.onTranslateQuick?.(paper) : undefined,
    onExportTranslated: latest.current.onExportTranslated ? (paper) => latest.current.onExportTranslated?.(paper) : undefined,
    onReveal: latest.current.onReveal ? (paper) => latest.current.onReveal?.(paper) : undefined,
  };

  const columns = useMemo<ColumnDef<PaperSummary>[]>(() => [
    {
      id: "select", header: () => {
        const selectable = latest.current.papers;
        const checked = selectable.length > 0 && selectable.every((paper) => latest.current.selected.has(paper.id));
        return <input type="checkbox" aria-label="选择当前页论文" checked={checked} onChange={(event) => latest.current.onSelectAll(event.target.checked)} onClick={(event) => event.stopPropagation()} />;
      },
      size: 58, minSize: 52, maxSize: 90, enableHiding: false, enableResizing: false,
      cell: ({ row }) => { const paper = row.original; return <div className="table-select">{<input type="checkbox" aria-label={`选择论文 ${paper.title}`} checked={latest.current.selected.has(paper.id)} readOnly onClick={(event) => { event.stopPropagation(); latest.current.onSelect(paper.id, !latest.current.selected.has(paper.id), event.shiftKey); }} />}<button className={`icon-btn star ${paper.favorite ? "on" : ""}`} aria-label={paper.favorite ? "取消星标" : "星标"} title="星标" onClick={(event) => { event.stopPropagation(); latest.current.onToggleFavorite(paper); }}><Star size={15} fill={paper.favorite ? "currentColor" : "none"} /></button></div>; },
    },
    {
      id: "title", accessorKey: "title", header: "标题", size: 320, minSize: 220, maxSize: 800, enableHiding: false,
      cell: ({ row }) => {
        const paper = row.original;
        // Batch G5: keep the subtitle light — 译 badge + at most two chips so
        // the 320px title column never wraps into a three-line block.
        const chips = [
          ...paper.categories.map((category) => ({ id: `c-${category.id}`, label: category.name, tag: false })),
          ...paper.tags.map((tag) => ({ id: `t-${tag.id}`, label: `#${tag.name}`, tag: true })),
        ].slice(0, 2);
        const job = latest.current.jobProgress?.[paper.id];
        const percent = jobPercent(job);
        return <div className="table-title-cell">
          <button className={`paper-title ${paper.read_status === "unread" ? "unread" : ""}`} title={paper.title}
            onClick={(event) => { if (event.detail > 1) return; previewLater(paper); }}
            onDoubleClick={(event) => { event.stopPropagation(); clearTimeout(inspectTimer.current); latest.current.onOpen(paper); }}>{paper.title}</button>
          <div className="small muted table-title-sub">
            <span className="table-authors" title={paper.authors}>{paper.authors || "未知作者"}</span>
            {paper.has_translation && <span className="title-translated" title="已有译文" aria-label="已有译文">译</span>}
            {chips.map((chip) => chip.tag
              ? <button key={chip.id} className="title-chip tag" title={`筛选标签 ${chip.label.replace(/^#/, "")}`} onClick={(event) => { event.stopPropagation(); latest.current.onTag?.(chip.label.replace(/^#/, "")); }}>{chip.label}</button>
              : <span key={chip.id} className="title-chip" title={chip.label}>{chip.label}</span>)}
            {job && <span className={`job-progress-capsule ${job.status}`} role="status" title={job.phase || "后台翻译进度"}
              aria-label={percent == null ? `翻译状态 ${JOB_LABEL[job.status] || job.status}` : `翻译进度 ${percent}%`}>
              <span className="job-progress-fill" style={percent == null ? undefined : { width: `${percent}%` }} aria-hidden="true" />
              <span className="job-progress-text">{percent == null ? (JOB_LABEL[job.status] || job.status) : `${percent}%`}</span>
            </span>}
          </div>
          {paper.short_note?.trim() && <button type="button" className="table-short-note-inline filled" disabled={paper.deleted} title={paper.short_note} onClick={(event) => { event.stopPropagation(); latest.current.onNote(paper); }}>
            {paper.short_note}
          </button>}
          {paper.match_snippet && <div className="table-match" title={paper.match_snippet.text}>
            <span className="match-source">{matchSourceLabel(paper.match_snippet.source ?? paper.match_source)}</span>
            <Snippet text={paper.match_snippet.text} query={latest.current.query} />
            {typeof paper.match_snippet.page === "number" && <button className="match-jump" onClick={(event) => { event.stopPropagation(); latest.current.onOpen(paper, { page: paper.match_snippet!.page! + 1, query: latest.current.query, versionId: paper.match_snippet!.version_id ?? undefined }); }}>p.{paper.match_snippet.page + 1} 直达</button>}
          </div>}
        </div>;
      },
    },
    { id: "venue", accessorKey: "venue", header: "期刊 / 会议", size: 156, minSize: 96, maxSize: 320,
      cell: ({ row }) => { const venue = row.original.venue; const tier = matchVenueTier(venue); return <div className="table-venue-cell" title={venue || "未补全期刊 / 会议"}>
        <span className="table-venue-name">{venue || "—"}</span>
        {tier && <span className={`venue-badge ${tier.tone}`} title={`${tier.name} · ${tier.label}`}>{tier.label}</span>}
      </div>; } },
    { id: "year", accessorKey: "year", header: "年份", size: 58, minSize: 52, maxSize: 120, cell: ({ getValue }) => getValue<string>() || "—" },
    { id: "citations", header: "引用量", size: 84, minSize: 76, maxSize: 200, cell: ({ row }) => { const paper = row.original; return <div className="table-citations single-line" title={paper.citation_count == null ? "尚未获取引用量" : `${paper.citation_source || "未知来源"}${paper.citation_updated_at ? ` · 更新于 ${new Date(paper.citation_updated_at).toLocaleString()}` : ""}`}>
      <span className="citation-value">{paper.citation_count == null ? "—" : paper.citation_count.toLocaleString()}</span>
      {!paper.deleted && latest.current.onRefresh && <button className="citation-refresh" aria-label={`刷新引用量 ${paper.title}`} title="刷新引用量" disabled={latest.current.refreshing} onClick={(event) => { event.stopPropagation(); latest.current.onRefresh?.(paper.id); }}><RefreshCw size={12} /></button>}
    </div>; } },
    { id: "tags", header: "标签", size: 170, minSize: 90, maxSize: 450, cell: ({ row }) => <div className="table-tags">{row.original.tags.slice(0, 4).map((tag) => { const color = tagColor(tag); return <button key={tag.id} className="chip" style={{ color, background: color + "18", border: `1px solid ${color}44` }} onClick={(event) => { event.stopPropagation(); latest.current.onTag?.(tag.name); }} title={`筛选标签 ${tag.name}`}>{tag.name}</button>; })}{row.original.tags.length > 4 && <span title={row.original.tags.map((tag) => tag.name).join("、")}>+{row.original.tags.length - 4}</span>}<button className="btn tiny ghost" disabled={row.original.deleted} aria-label={`编辑标签 ${row.original.title}`} onClick={(event) => { event.stopPropagation(); latest.current.onOrganize?.([row.original.id]); }}>+</button></div> },
    { id: "short_note", header: "一句话速记", size: 200, minSize: 130, maxSize: 600, cell: ({ row }) => latest.current.noteId === row.id ? latest.current.renderNote(row.original) : <button disabled={row.original.deleted} className="table-inline-edit table-short-note" title={row.original.short_note || "填写这篇论文的一句话总结"} onClick={(event) => { event.stopPropagation(); latest.current.onNote(row.original); }}>{row.original.short_note || "＋ 添加速记"}</button> },
    { id: "categories", header: "目录", size: 150, minSize: 90, maxSize: 400, cell: ({ row }) => <button className="table-inline-edit" disabled={row.original.deleted} onClick={(event) => { event.stopPropagation(); latest.current.onOrganize?.([row.original.id]); }} title={row.original.categories.map((category) => category.name).join("、")}>{row.original.categories.map((category) => category.name).join(" / ") || "添加目录"}</button> },
    {
      id: "status", header: "阅读状态", size: 96, minSize: 88, maxSize: 150,
      cell: ({ row }) => {
        const paper = row.original;
        const progress = readingProgress(paper);
        return <div className="reading-status-cell">
          <button className={`reading-state ${paper.read_status}`} title="点击切换：未读 → 在读 → 已读" aria-label={`切换阅读状态 ${paper.title}（当前${STATUS_LABEL[paper.read_status]}）`} onClick={(event) => { event.stopPropagation(); latest.current.onCycleStatus(paper); }}>{STATUS_LABEL[paper.read_status]}</button>
          {progress && <span className="reading-progress" title={`阅读进度 p.${progress.current}/${progress.total}`}>
            <span className="reading-progress-text">{paper.read_status === "read" ? "已读" : "在读"} p.{progress.current}/{progress.total}</span>
            <span className="reading-progress-bar" role="progressbar" aria-label={`阅读进度 ${progress.current}/${progress.total}`} aria-valuemin={1} aria-valuemax={progress.total} aria-valuenow={progress.current}>
              <span className="reading-progress-fill" style={{ width: `${progress.percent}%` }} />
            </span>
          </span>}
        </div>;
      },
    },
    {
      id: "actions", header: "操作", size: latest.current.onAutoTag ? 152 : 120, minSize: latest.current.onAutoTag ? 144 : 112, maxSize: 190, enableHiding: false, enableResizing: false,
      cell: ({ row }) => { const paper = row.original; return <div className="table-actions">
        <button className="icon-btn" aria-label={`阅读 ${paper.title}`} title="打开阅读器" onClick={(event) => { event.stopPropagation(); latest.current.onOpen(paper); }}><BookOpen size={16} /></button>
        <button className="icon-btn" aria-label={`${paper.short_note ? "编辑" : "添加"}速记 ${paper.title}`} title={paper.short_note ? "编辑速记" : "添加速记"} disabled={paper.deleted} onClick={(event) => { event.stopPropagation(); latest.current.onNote(paper); }}><PencilLine size={15} /></button>
        {latest.current.onAutoTag && <button className="icon-btn" aria-label={`AI 生成标签 ${paper.title}`} title="AI 读完整篇论文并生成标签" disabled={paper.deleted} onClick={(event) => { event.stopPropagation(); latest.current.onAutoTag?.(paper); }}><Sparkles size={15} /></button>}
        <button className="icon-btn" aria-label={`更多操作 ${paper.title}`} title="更多操作" aria-haspopup="menu" onClick={(event) => { event.stopPropagation(); menuTrigger.current = event.currentTarget; const rect = event.currentTarget.getBoundingClientRect(); setMenu((open) => open?.paper.id === paper.id ? null : { paper, x: rect.left + rect.width / 2, y: rect.bottom }); }}><MoreHorizontal size={17} /></button>
      </div>; },
    },
  ], []);

  const virtual = useVirtualizer({ count: props.papers.length, getScrollElement: () => scroll.current, estimateSize: () => 66, overscan: 5, getItemKey: (index) => props.papers[index].id });
  const visible = virtual.getVirtualItems();
  const data = useMemo(() => visible.map((item) => props.papers[item.index]), [visible, props.papers]);
  const table = useReactTable({
    data, columns, getCoreRowModel: getCoreRowModel(), getRowId: (row) => row.id, manualSorting: true, manualPagination: true,
    state: { columnVisibility: props.noteId ? { ...props.visibility, short_note: true } : props.visibility, columnSizing: props.sizing, columnOrder: ["select", "title", "venue", "year", "citations", "tags", "short_note", "categories", "status", "actions"] },
    onColumnVisibilityChange: (update) => { const next = typeof update === "function" ? update(props.visibility) : update; props.onVisibilityChange(next); },
    onColumnSizingChange: (update) => { const next = typeof update === "function" ? update(props.sizing) : update; props.onColumnSizingChange(next); },
    columnResizeMode: "onEnd", defaultColumn: { minSize: 60, maxSize: 800 },
  });
  const rows = table.getRowModel().rows;
  const sortFor = (id: string): PaperSort | undefined => id === "title" ? "title" : id === "year" ? "year" : id === "citations" ? "citations" : undefined;
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented) return;
    const target = event.target as HTMLElement;
    // Global shortcuts must never hijack typing in the search box, inline note
    // editor or checkbox/select elements.
    if (target.closest("input,textarea,select,[contenteditable='true']")) return;
    // Space activates focused buttons/links, so let those keep their behaviour.
    if ((event.key === " " || event.key === "Spacebar") && target.closest("button,a,[role='button'],[role='menuitem']")) return;
    const mod = event.ctrlKey || event.metaKey;
    const index = props.inspectedId ? props.papers.findIndex((paper) => paper.id === props.inspectedId) : -1;
    const inspected = index >= 0 ? props.papers[index] : undefined;

    // FEAT-UX-05: Ctrl/Cmd+A selects every row on the current page.
    if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "a") {
      event.preventDefault();
      props.onSelectAll(true);
      return;
    }
    // FEAT-UX-05: Ctrl/Cmd+Shift+C copies the GB/T 7714 citation of the
    // focused row (or the first selected row when nothing is inspected).
    if (mod && event.shiftKey && event.key.toLowerCase() === "c") {
      const paper = inspected ?? props.papers.find((row) => props.selected.has(row.id));
      if (!paper || !latest.current.onCopyCitation) return;
      event.preventDefault();
      latest.current.onCopyCitation(paper, "gbt7714");
      return;
    }
    // FEAT-UX-05: Space toggles the Inspector for the focused row.
    if (event.key === " " || event.key === "Spacebar") {
      if (!inspected && !props.papers.length) return;
      event.preventDefault();
      if (inspected) latest.current.onCloseInspect?.();
      else latest.current.onInspect(props.papers[0]!);
      return;
    }
    // FEAT-UX-05: Delete/Backspace moves the selection (or focused row) to trash.
    // LIB-01: when rows are checked they are the only targets — an inspected row
    // that is not part of the selection must never leak into the dialog or trash.
    if (event.key === "Delete" || event.key === "Backspace") {
      const rows = props.selected.size ? props.papers.filter((paper) => props.selected.has(paper.id)) : inspected ? [inspected] : [];
      if (!rows.length) return;
      if (props.trashed && !(rows.length === 1 ? props.onPurge : props.onPurgeMany)) return;
      event.preventDefault();
      const row = rows[0];
      const ids = rows.map((paper) => paper.id);
      if (props.trashed) {
        if (rows.length === 1) latest.current.onPurge?.(row);
        else latest.current.onPurgeMany?.(ids);
        return;
      }
      const question = ids.length > 1
        ? `将所选的 ${ids.length} 篇论文移入回收站？`
        : `将《${row?.title || ids[0]}》移入回收站？`;
      void askConfirm({ title: question, description: "可以在回收站中恢复。", confirmLabel: "移到回收站", danger: true }).then((ok) => {
        if (!ok) return;
        if (ids.length > 1) latest.current.onTrashMany?.(ids);
        else latest.current.onTrash(row);
      });
      return;
    }
    // FEAT-UX-05: Escape clears the multi-selection first, then the Inspector.
    if (event.key === "Escape") {
      if (props.selected.size) {
        event.preventDefault();
        props.onSelectAll(false);
        return;
      }
      if (inspected && props.onCloseInspect) {
        event.preventDefault();
        latest.current.onCloseInspect?.();
      }
      return;
    }
    // Enter activates the focused row/title; every other focused control keeps
    // its native activation. It must never fall through to arrow navigation.
    if (event.key === "Enter") {
      if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
      if (event.target === event.currentTarget || target.closest?.(".paper-title")) {
        const rowId = target.closest?.("[data-paper-id]")?.getAttribute("data-paper-id");
        const paper = (rowId ? props.papers.find((row) => row.id === rowId) : undefined) ?? inspected ?? props.papers[0];
        if (paper) { event.preventDefault(); latest.current.onOpen(paper); }
      }
      return;
    }
    if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    const next = Math.max(0, Math.min(props.papers.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)));
    const paper = props.papers[next];
    if (!paper) return;
    latest.current.onInspect(paper);
    virtual.scrollToIndex(next, { align: "auto" });
  };

  return <div className="paper-table-wrap">
    <div className="paper-data-table" role="table" aria-label="论文增强列表" aria-rowcount={props.total + 1} aria-colcount={table.getVisibleLeafColumns().length} tabIndex={0} onKeyDown={onKeyDown}>
      <div className="paper-table-header-scroll" ref={header}>
        <div className="paper-table-header" role="row" style={{ width: table.getTotalSize() }}>
          {table.getHeaderGroups()[0].headers.map((headerCell) => { const sorting = sortFor(headerCell.id); return <div key={headerCell.id} role="columnheader" aria-label={COLUMN_LABELS[headerCell.id]} aria-sort={sorting && props.sort === sorting ? (sorting === "title" ? "ascending" : "descending") : undefined} className={`paper-table-th col-${headerCell.id}`} style={{ width: headerCell.getSize() }}>
            {sorting ? <button className="table-sort" onClick={() => props.onSort(sorting)}>{COLUMN_LABELS[headerCell.id]}{props.sort === sorting ? (sorting === "title" ? " ↑" : " ↓") : ""}</button> : flexRender(headerCell.column.columnDef.header, headerCell.getContext())}
            {headerCell.column.getCanResize() && <div role="separator" aria-label={`调整${COLUMN_LABELS[headerCell.id]}列宽`} aria-orientation="vertical" className="table-resizer" onMouseDown={headerCell.getResizeHandler()} onTouchStart={headerCell.getResizeHandler()} onDoubleClick={() => headerCell.column.resetSize()} />}
          </div>; })}
        </div>
      </div>
      <div className="paper-table-scroll paper-list" ref={scroll} onScroll={() => { if (header.current && scroll.current) header.current.scrollLeft = scroll.current.scrollLeft; }}>
        <div role="rowgroup" style={{ height: virtual.getTotalSize(), width: table.getTotalSize(), position: "relative" }}>
          {visible.map((item, index) => {
            const row = rows[index];
            if (!row) return null;
            const paper = row.original;
            return <div role="row" aria-rowindex={props.offset + item.index + 2} aria-selected={props.selected.has(row.id)} key={row.id} data-index={item.index} data-paper-id={row.id} data-read-status={paper.read_status} ref={virtual.measureElement}
              draggable={!paper.deleted}
              onDragStart={(event) => { const ids = props.selected.has(paper.id) ? [...props.selected] : [paper.id]; setPaperDragData(event.dataTransfer, ids); }}
              className={`paper-row paper-table-row ${props.selected.has(row.id) ? "selected" : ""} ${props.inspectedId === row.id ? "inspected" : ""} ${paper.deleted ? "deleted" : ""}`}
              style={{ position: "absolute", top: 0, left: 0, width: "100%", transform: `translateY(${item.start}px)` }}
              onClick={(event) => { if (event.detail > 1) return; if ((event.target as HTMLElement).closest("button,input,form,a,select,textarea")) return; previewLater(paper); }}
              onDoubleClick={(event) => { if ((event.target as HTMLElement).closest("button,input,form,a,select,textarea")) return; clearTimeout(inspectTimer.current); latest.current.onOpen(paper); }}
              onContextMenu={(event) => { event.preventDefault(); setMenu({ paper, x: event.clientX, y: event.clientY }); }}>
              {row.getVisibleCells().map((cell) => <div role="cell" className={`paper-table-cell col-${cell.column.id}`} key={cell.id} style={{ width: cell.column.getSize() }}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</div>)}
            </div>;
          })}
        </div>
      </div>
    </div>
    {menu && <FloatingLayer x={menu.x} y={menu.y} onClose={() => setMenu(null)} ignore={menuTrigger} className="menu context-menu" label="论文操作">
      <div className="menu-head" title={menu.paper.title}>{menu.paper.title}</div>
      <PaperMenuItems paper={menu.paper} actions={actions} close={() => setMenu(null)} />
    </FloatingLayer>}
  </div>;
}
