import { useEffect, useRef, useState, type RefObject } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, Loader2, ScanText, Square } from "lucide-react";
import { api } from "./api";
import type { PaneApi } from "./PdfPane";
import FloatingLayer from "./FloatingLayer";
import { cancelParseJob, getParseJob, startParseJob, subscribeParseJob, type ParseJobState } from "./backgroundParsing";

type Props = {
  paperId: string; versionId: string; pages: number; page: number; pane: RefObject<PaneApi | null>;
  onIndexed: () => void;
  /** Thread-safe source descriptor for background parsing after the Reader closes. */
  source?: { url?: string; bytes?: Uint8Array };
  /** false when the visible page has no native text layer (scanned page). */
  hasText?: boolean;
};

function hasPdfHeader(bytes?: Uint8Array): boolean {
  return !!bytes && bytes.length >= 5
    && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d;
}

/**
 * Compact indexing status capsule. The full parsing toolbar only appears on demand,
 * keeping the reader header clean for native-text PDFs.
 */
export default function DocumentParsing({ paperId, versionId, pages, page, pane, onIndexed, source, hasText = true }: Props) {
  const key = `${paperId}:${versionId}`;
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [indexed, setIndexed] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState({ x: 0, y: 0 });
  const [jobState, setJobState] = useState<ParseJobState | null>(() => getParseJob(key));
  const pill = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const controller = useRef<AbortController | null>(null);
  const alive = useRef(true);
  const lastDone = useRef(getParseJob(key)?.done ?? 0);
  const onIndexedRef = useRef(onIndexed);
  onIndexedRef.current = onIndexed;

  const refresh = () => (api.textStatus ? api.textStatus(paperId, versionId) : Promise.resolve({ indexed_pages: 0 })).then((status) => { if (alive.current) setIndexed(status.indexed_pages); }).catch(() => undefined);
  useEffect(() => {
    alive.current = true;
    lastDone.current = getParseJob(key)?.done ?? 0;
    setJobState(getParseJob(key));
    void refresh();
    // Drop only this component's subscription on unmount. The module-level job
    // keeps parsing and persisting pages; it is stopped only by an explicit
    // user cancel or process exit.
    const unsubscribe = subscribeParseJob(key, (state) => {
      if (!alive.current) return;
      setJobState(state);
      if (state.progress) setProgress(state.progress);
      if (state.error) setError(state.error);
      if (state.done !== lastDone.current) {
        lastDone.current = state.done;
        onIndexedRef.current();
        void refresh();
      }
    });
    return () => { alive.current = false; unsubscribe(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paperId, versionId, key]);

  const canUseBackground = Boolean(source?.url) || hasPdfHeader(source?.bytes);
  const jobRunning = !!jobState?.running;
  const activeBusy = busy || jobRunning;
  const shownProgress = (jobState?.running || jobState?.progress) ? jobState.progress : progress;
  const shownError = jobState?.error || error;

  const run = async (all: boolean, forceOcr = false) => {
    if (controller.current || getParseJob(key)?.running) return;
    const targets = all ? Array.from({ length: pages }, (_, index) => index + 1) : [page];
    setError(""); setProgress("");
    // Real desktop / LAN documents have a range-capable URL. Parse in a
    // module-level job with its own PDF.js document so closing the Reader tab
    // does not cancel OCR or lose already completed pages.
    if (canUseBackground) {
      setJobState(startParseJob({ key, paperId, versionId, targets, forceOcr, source }));
      return;
    }
    if (!pane.current) { setError("原文 PDF 尚未加载"); return; }
    const control = new AbortController();
    controller.current = control;
    setBusy(true);
    try {
      let failures = 0;
      let firstFailedPage = 0;
      let firstFailure = "";
      for (const target of targets) {
        if (control.signal.aborted) break;
        setProgress(`解析第 ${target}/${pages} 页`);
        try {
          const blocks = await pane.current!.parsePage(target, { forceOcr, signal: control.signal, progress: (message) => { if (alive.current) setProgress(`第 ${target}/${pages} 页：${message}`); } });
          if (control.signal.aborted) break;
          if (blocks.length) await api.setBlocks(paperId, versionId, target - 1, blocks);
          if (alive.current) {
            const visible = pane.current?.getPosition().page || page;
            if (Math.abs(target - visible) <= 2 || target === targets.at(-1)) onIndexed();
            if (Math.abs(target - visible) <= 2 || target % 10 === 0 || target === targets.at(-1)) await refresh();
          }
        } catch (error) {
          if (control.signal.aborted) break;
          failures += 1;
          if (!firstFailure) { firstFailedPage = target; firstFailure = String((error as Error)?.message || error); }
        }
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      if (alive.current) {
        if (failures) setError(`${failures} 页解析失败。首个错误在第 ${firstFailedPage} 页：${firstFailure}`);
        setProgress(control.signal.aborted ? "解析已停止，已完成页面已保留" : "解析完成；空白页或无法识别的页面可能没有正文");
      }
    } catch (e) {
      if (alive.current) { if (control.signal.aborted) setProgress("解析已停止，已完成页面已保留"); else setError((e as Error).message); }
    } finally {
      controller.current = null;
      if (alive.current) setBusy(false);
    }
  };

  const stop = () => {
    if (!cancelParseJob(key)) controller.current?.abort();
  };

  const scan = hasText === false;
  const openMenu = () => {
    const rect = pill.current?.getBoundingClientRect();
    if (rect) setAnchor({ x: rect.left + rect.width / 2, y: rect.bottom });
    setOpen((value) => !value);
  };

  return (
    <div className="parse-status" ref={box}>
      {scan ? (
        <button ref={pill} className="status-pill warn" disabled={activeBusy} onClick={() => void run(false, true)} title="当前页没有原生文字层，可离线 OCR">
          {activeBusy ? <Loader2 className="spin" size={14} /> : <AlertTriangle size={14} />}
          <span>{activeBusy ? "正在 OCR…" : "扫描页 · 一键 OCR"}</span>
        </button>
      ) : (
        <button ref={pill} className="status-pill ok" onClick={openMenu} aria-expanded={open} title="正文索引状态">
          {activeBusy ? <Loader2 className="spin" size={14} /> : <CheckCircle2 size={14} />}
          <span>{indexed === null ? "检查索引…" : `已索引 ${indexed}/${pages}`}</span>
        </button>
      )}
      <button className="status-chevron" aria-label="更多解析选项" aria-expanded={open} onClick={openMenu}><ChevronDown size={14} /></button>
      {open && (
        <FloatingLayer x={anchor.x} y={anchor.y} onClose={() => setOpen(false)} ignore={box} className="menu parse-menu" label="文档解析选项">
          <button onClick={() => { void run(false); }}><ScanText size={15} />解析当前页</button>
          <button onClick={() => { void run(false, true); }}><ScanText size={15} />OCR 当前页</button>
          <button onClick={() => { void run(true); }}><ScanText size={15} />解析全文（{pages} 页）</button>
          {activeBusy && <button className="danger" onClick={stop}><Square size={14} />停止解析</button>}
          {shownProgress && <p className="menu-status" role="status">{shownProgress}</p>}
          {shownError && <p className="menu-status error" role="alert">{shownError}</p>}
        </FloatingLayer>
      )}
    </div>
  );
}
