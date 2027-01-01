import { useEffect, useRef, useState, type RefObject } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ChevronDown, ChevronRight, FileText, Images, LayoutGrid, ListTree, Loader2, NotebookPen, X } from "lucide-react";
import type { FigureItem, OutlineItem, PaneApi } from "./PdfPane";
import type { Annotation } from "./types";
import { cleanIpcError } from "./errorHumanizer";
import "./reader-gallery.css";

export type ReaderNavTab = "outline" | "pages" | "figures" | "annotations";

/** Batch G8: human labels for the three Zotero-style annotation styles. */
export const ANNOTATION_STYLE_LABELS: Record<NonNullable<Annotation["style"]>, string> = {
  highlight: "高亮",
  underline: "下划线",
  strikeout: "删除线",
};

type Props = {
  pane: RefObject<PaneApi | null>;
  pages: number;
  current: number;
  versionKey?: string;
  onJump: (page: number, fraction: number) => void;
  pageLabel?: (page: number) => number;
  onJumpAnnotation?: (annotation: Annotation) => void;
  /** Turns a figure card into the reader's pinned corner portal (FEAT-UX-06). */
  onPin?: (page: number, fraction: number, src: string) => void;
  onClose: () => void;
  /** Batch G8: annotations rendered with their style chip + 「插入精读笔记」. */
  annotations?: Annotation[];
  onInsertNote?: (annotation: Annotation) => void;
  /** Controlled active tab; when omitted the nav manages its own selection. */
  activeTab?: ReaderNavTab;
  onTabChange?: (tab: ReaderNavTab) => void;
};

/** Left-hand reader navigation: PDF outline, page thumbnails, figures and annotations. */
export default function ReaderNav({ pane, pages, current, versionKey, onJump, pageLabel, onJumpAnnotation, onPin, onClose, annotations, onInsertNote, activeTab, onTabChange }: Props) {
  const [internalTab, setInternalTab] = useState<ReaderNavTab>("outline");
  const tab = activeTab ?? internalTab;
  const selectTab = (next: ReaderNavTab) => {
    if (activeTab === undefined) setInternalTab(next);
    onTabChange?.(next);
  };
  const [outline, setOutline] = useState<OutlineItem[] | null>(null);
  const [error, setError] = useState("");
  const [outlineAttempt, setOutlineAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    let tries = 0;
    let timer: number | undefined;
    const load = () => {
      const api = pane.current;
      if (!api) {
        if (++tries < 40) { timer = window.setTimeout(load, 150); return; }
        if (alive) { setOutline([]); setError("目录读取超时，请重试"); }
        return;
      }
      api.getOutline().then((rows) => { if (alive) { setOutline(rows); setError(""); } }).catch((e) => {
        if (alive) { setOutline([]); setError(cleanIpcError(e, "目录读取失败")); }
      });
    };
    setOutline(null);
    setError("");
    load();
    return () => { alive = false; if (timer !== undefined) window.clearTimeout(timer); };
  }, [pane, pages, versionKey, outlineAttempt]);

  return (
    <aside className="reader-nav" aria-label="阅读导航">
      <div className="reader-nav-tabs">
        <button className={tab === "outline" ? "on" : ""} onClick={() => selectTab("outline")}><ListTree size={14} />目录</button>
        <button className={tab === "pages" ? "on" : ""} onClick={() => selectTab("pages")}><Images size={14} />页面</button>
        <button className={tab === "figures" ? "on" : ""} onClick={() => selectTab("figures")} title="全文图表画廊"><LayoutGrid size={14} />图表</button>
        <button className={tab === "annotations" ? "on" : ""} onClick={() => selectTab("annotations")} title="全文划线、批注与精读笔记">
          <NotebookPen size={14} />批注{annotations && annotations.length > 0 ? <span className="badge">{annotations.length}</span> : null}
        </button>
        <button className="icon-btn reader-nav-close" aria-label="收起阅读导航" onClick={onClose}><X size={14} /></button>
      </div>
      {tab === "outline" && (
        <div className="outline" role="tree" aria-label="PDF 目录">
          {outline === null && <p className="reader-nav-empty"><Loader2 className="spin" size={14} /> 正在读取目录…</p>}
          {outline !== null && outline.length === 0 && <div className="reader-nav-empty">
            <span>{error ? `目录不可用：${error}` : "这份 PDF 没有内嵌书签目录。"}</span>
            {error && <button type="button" className="btn tiny" onClick={() => setOutlineAttempt((value) => value + 1)}>重试</button>}
          </div>}
          {outline && outline.length > 0 && <OutlineRows items={outline} depth={0} activePath={activeOutlinePath(outline, current)} onJump={onJump} />}
        </div>
      )}
      {tab === "pages" && <PageStrip key={`${versionKey ?? ""}:${pages}`} pane={pane} pages={pages} current={current} versionKey={versionKey} onJump={onJump} pageLabel={pageLabel} />}
      {tab === "figures" && <FigureGallery pane={pane} versionKey={versionKey} onJump={onJump} onPin={onPin} />}
      {tab === "annotations" && <AnnotationList annotations={annotations ?? []} onJump={onJumpAnnotation ?? ((annotation) => onJump((annotation.source_page ?? annotation.page) + 1, annotation.rects[0]?.y ?? 0))} onInsertNote={onInsertNote} />}
    </aside>
  );
}

/** Batch G8: annotation cards with a style chip and one-click note insertion. */
function AnnotationList({ annotations, onJump, onInsertNote }: {
  annotations: Annotation[];
  onJump: (annotation: Annotation) => void;
  onInsertNote?: (annotation: Annotation) => void;
}) {
  if (annotations.length === 0) return <p className="reader-nav-empty">还没有划线或批注。在 PDF 中选中文字即可标注。</p>;
  return <div className="nav-annotations" aria-label="批注列表">
    {annotations.map((annotation) => {
      const style = annotation.style ?? "highlight";
      const page = (annotation.source_page ?? annotation.page) + 1;
      return <div className={`nav-annotation style-${style}`} key={annotation.id}>
        <div className="nav-annotation-head">
          <span className={`color-dot small ${annotation.color}`} />
          <span className={`style-chip ${style}`}>{ANNOTATION_STYLE_LABELS[style]}</span>
          <span className="muted small">第 {page} 页</span>
        </div>
        <p className="nav-annotation-quote" role="button" tabIndex={0} title={`${annotation.quote}（点击跳转）`}
          onClick={() => onJump(annotation)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            onJump(annotation);
          }}>“{annotation.quote.slice(0, 140)}{annotation.quote.length > 140 ? "…" : ""}”</p>
        {annotation.comment.trim() && <p className="nav-annotation-comment">{annotation.comment}</p>}
        <div className="nav-annotation-actions">
          <button className="link" onClick={() => onJump(annotation)}>跳转</button>
          {onInsertNote && <button className="link" onClick={() => onInsertNote(annotation)}>插入精读笔记</button>}
        </div>
      </div>;
    })}
  </div>;
}

/** Path of the last outline node whose page is at or before the current page. */
function activeOutlinePath(items: OutlineItem[], current: number, prefix = ""): string {
  let active = "";
  items.forEach((item, index) => {
    const path = prefix ? `${prefix}.${index}` : String(index);
    if (item.page <= current) active = path;
    if (item.children.length) {
      const child = activeOutlinePath(item.children, current, path);
      if (child) active = child;
    }
  });
  return active;
}

function OutlineRows({ items, depth, activePath, onJump, parentPath = "" }: { items: OutlineItem[]; depth: number; activePath: string; onJump: (page: number, fraction: number) => void; parentPath?: string }) {
  const [closed, setClosed] = useState<Set<string>>(new Set());
  return <>{items.map((item, index) => {
    const key = parentPath ? `${parentPath}.${index}` : String(index);
    const hasChildren = item.children.length > 0;
    return <div key={key} className="outline-branch">
      <div className={`outline-row ${key === activePath ? "on" : ""}`} style={{ paddingLeft: 8 + Math.min(depth, 6) * 12 }}>
        {hasChildren
          ? <button className="outline-toggle" aria-label={`${closed.has(key) ? "展开" : "折叠"} ${item.title}`} onClick={() => setClosed((old) => { const next = new Set(old); if (next.has(key)) next.delete(key); else next.add(key); return next; })}>{closed.has(key) ? <ChevronRight size={13} /> : <ChevronDown size={13} />}</button>
          : <span className="outline-toggle" />}
        <button className="outline-title" title={`${item.title} · 第 ${item.page} 页`} onClick={() => onJump(item.page, item.fraction)}>{item.title}</button>
        <span className="outline-page">{item.page}</span>
      </div>
      {hasChildren && !closed.has(key) && <OutlineRows items={item.children} depth={depth + 1} activePath={activePath} onJump={onJump} parentPath={key} />}
    </div>;
  })}</>;
}

/** READ-06: `versionKey` participates in both the React key and the effect deps,
 * so switching the source attachment remounts/reloads every visible thumbnail
 * instead of keeping the previous version's bitmap. */
export function PageStrip({ pane, pages, current, versionKey, onJump, pageLabel }: { pane: RefObject<PaneApi | null>; pages: number; current: number; versionKey?: string; onJump: (page: number, fraction: number) => void; pageLabel?: (page: number) => number }) {
  const scroll = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({ count: pages, getScrollElement: () => scroll.current, estimateSize: () => 178, overscan: 2 });
  useEffect(() => { if (current >= 1) virtual.scrollToIndex(current - 1, { align: "start" }); }, [current, virtual]);
  return <div className="page-strip" ref={scroll} aria-label="页面缩略图">
    <div style={{ height: virtual.getTotalSize(), position: "relative" }}>
      {virtual.getVirtualItems().map((row) => <div key={`${versionKey ?? ""}:${row.key}`} style={{ position: "absolute", top: 0, left: 0, width: "100%", transform: `translateY(${row.start}px)` }}>
        <Thumbnail pane={pane} page={row.index + 1} label={pageLabel?.(row.index + 1)} active={row.index + 1 === current} versionKey={versionKey} onClick={() => onJump(row.index + 1, 0)} />
      </div>)}
    </div>
  </div>;
}

export function Thumbnail({ pane, page, label = page, active, versionKey, onClick }: { pane: RefObject<PaneApi | null>; page: number; label?: number; active: boolean; versionKey?: string; onClick: () => void }) {
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    let tries = 0;
    let timer: number | undefined;
    setSrc(""); setFailed(false); setTimedOut(false);
    const load = () => {
      const api = pane.current;
      if (!api) {
        if (++tries < 30) { timer = window.setTimeout(load, 150); return; }
        if (alive) { setFailed(true); setTimedOut(true); }
        return;
      }
      api.thumbnail(page, 136).then((url) => { if (alive) { if (url) setSrc(url); else setFailed(true); } }).catch(() => { if (alive) setFailed(true); });
    };
    load();
    return () => { alive = false; if (timer !== undefined) window.clearTimeout(timer); };
  }, [pane, page, versionKey, attempt]);
  if (timedOut && !src) return <button className="thumb failed" onClick={() => setAttempt((value) => value + 1)} aria-label={`重试加载第 ${label} 页缩略图`}>
    <span className="thumb-placeholder"><FileText size={18} /></span>
    <span className="thumb-page">重试</span>
  </button>;
  return <button className={`thumb ${active ? "on" : ""}`} onClick={onClick} aria-label={`跳转到第 ${label} 页`}>
    {src ? <img src={src} alt={`第 ${label} 页缩略图`} loading="lazy" /> : <span className="thumb-placeholder">{failed ? <FileText size={18} /> : <Loader2 className="spin" size={16} />}</span>}
    <span className="thumb-page">{label}</span>
  </button>;
}

/** Full-text figures & tables gallery (FEAT-UX-06). */
function FigureGallery({ pane, versionKey, onJump, onPin }: {
  pane: RefObject<PaneApi | null>;
  versionKey?: string;
  onJump: (page: number, fraction: number) => void;
  onPin?: (page: number, fraction: number, src: string) => void;
}) {
  const [figures, setFigures] = useState<FigureItem[] | null>(null);
  const [error, setError] = useState("");
  // Render a few cards at a time so a 200-caption scan never blocks the UI.
  const [visible, setVisible] = useState(24);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    let tries = 0;
    let timer: number | undefined;
    const load = () => {
      const api = pane.current;
      if (!api) {
        if (++tries < 40) { timer = window.setTimeout(load, 150); return; }
        if (alive) { setFigures([]); setError("图表扫描超时，请重试"); }
        return;
      }
      if (typeof api.extractFigures !== "function") { if (alive) setFigures([]); return; }
      api.extractFigures().then((rows) => { if (alive) { setFigures(rows); setError(""); } }).catch((e) => {
        if (alive) { setFigures([]); setError(cleanIpcError(e, "图表提取失败")); }
      });
    };
    setFigures(null);
    setError("");
    setVisible(24);
    load();
    return () => { alive = false; if (timer !== undefined) window.clearTimeout(timer); };
  }, [pane, versionKey, attempt]);

  if (figures === null) return <p className="reader-nav-empty"><Loader2 className="spin" size={14} /> 正在扫描全文图表…</p>;
  if (figures.length === 0) return <div className="reader-nav-empty">
    <span>{error ? `图表提取失败：${error}` : "这份 PDF 没有识别到 Figure / Table / Algorithm 图注。"}</span>
    {error && <button type="button" className="btn tiny" onClick={() => setAttempt((value) => value + 1)}>重试</button>}
  </div>;
  return <div className="figure-gallery" aria-label="图表画廊">
    <p className="figure-gallery-count">全文共 {figures.length} 个图表 / 算法</p>
    {figures.slice(0, visible).map((figure) => <FigureCard key={`${figure.page}:${figure.label}`} pane={pane} figure={figure} onJump={onJump} onPin={onPin} />)}
    {figures.length > visible && <button className="btn tiny figure-more" onClick={() => setVisible((value) => value + 24)}>加载更多（{figures.length - visible}）</button>}
  </div>;
}

function FigureCard({ pane, figure, onJump, onPin }: {
  pane: RefObject<PaneApi | null>;
  figure: FigureItem;
  onJump: (page: number, fraction: number) => void;
  onPin?: (page: number, fraction: number, src: string) => void;
}) {
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    let tries = 0;
    let timer: number | undefined;
    setSrc(""); setFailed(false);
    const load = () => {
      const api = pane.current;
      if (!api) {
        if (++tries < 30) { timer = window.setTimeout(load, 150); return; }
        if (alive) setFailed(true);
        return;
      }
      api.renderRegion(figure.page, figure.fraction, 240).then((url) => { if (alive) { if (url) setSrc(url); else setFailed(true); } }).catch(() => { if (alive) setFailed(true); });
    };
    load();
    return () => { alive = false; if (timer !== undefined) window.clearTimeout(timer); };
  }, [pane, figure.page, figure.fraction, attempt]);
  const caption = figure.caption.replace(/^(?:Figure|Fig\.|Table|Algorithm)\s+\d+[.:：]\s*/i, "").trim();
  const pin = async () => {
    if (!onPin) return;
    let url = src;
    if (!url) { try { url = (await pane.current?.renderRegion(figure.page, figure.fraction, 240)) || ""; } catch { url = ""; } }
    onPin(figure.page, figure.fraction, url);
  };
  return <div className="figure-card">
    <button className="figure-open" onClick={() => onJump(figure.page, figure.fraction)} aria-label={`跳转到 ${figure.label}（第 ${figure.page} 页）`}>
      <span className="figure-thumb">
        {src ? <img src={src} alt={`${figure.label} 预览`} loading="lazy" /> : <span className="figure-thumb-empty">{failed ? <FileText size={18} /> : <Loader2 className="spin" size={16} />}</span>}
      </span>
      <span className="figure-meta">
        <strong>{figure.label}</strong>
        <span className="figure-caption" title={figure.caption}>{caption || figure.caption}</span>
        <span className="figure-page">第 {figure.page} 页</span>
      </span>
    </button>
    {failed && !src && <button type="button" className="btn tiny figure-retry" onClick={() => setAttempt((value) => value + 1)}>重试</button>}
    {onPin && <button className="figure-pin" aria-label={`钉选 ${figure.label}`} title="钉选到角落对照" onClick={() => void pin()}>📌</button>}
  </div>;
}
