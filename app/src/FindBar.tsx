import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { CaseSensitive, ChevronDown, ChevronUp, Loader2, Search, X } from "lucide-react";
import { cleanIpcError } from "./errorHumanizer";
import type { FindMatch, PaneApi } from "./PdfPane";

type Props = {
  pane: RefObject<PaneApi | null>;
  onJump: (page: number, bbox?: number[]) => void;
  onResults: (matches: FindMatch[], index: number) => void;
  onClose: () => void;
  query: string;
  onQueryChange: (query: string) => void;
  focusRequest: number;
  /** Prefer a hit on this one-based page (the page the user clicked in the library). */
  preferredPage?: number;
  pages?: ReadonlySet<number>;
  /** Which pane the find runs against (source vs translated). */
  side?: "source" | "translated";
  onSideChange?: (side: "source" | "translated") => void;
};

/** In-document find bar: debounced search, case option, all-hit highlights. */
export default function FindBar({ pane, onJump, onResults, onClose, query, onQueryChange, focusRequest, preferredPage, pages, side = "source", onSideChange }: Props) {
  const [matches, setMatches] = useState<FindMatch[] | null>(null);
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const lastFocus = useRef<number | undefined>(undefined);
  const token = useRef(0);
  const attempts = useRef(0);
  const debounceTimer = useRef(0);
  const retryTimer = useRef(0);
  const scan = useRef<AbortController>();
  const runRef = useRef<(needle: string) => Promise<void>>(async () => undefined);
  const cancelPending = useCallback(() => {
    token.current++;
    scan.current?.abort();
    window.clearTimeout(debounceTimer.current);
    window.clearTimeout(retryTimer.current);
  }, []);

  useEffect(() => {
    // Auto-focus only on first mount or when a fresh focus request arrives; a
    // rerender from unrelated props must not steal the user's current focus.
    if (lastFocus.current === undefined || focusRequest > lastFocus.current) {
      input.current?.focus();
      input.current?.select();
    }
    lastFocus.current = focusRequest;
  }, [focusRequest]);

  const land = useCallback((rows: FindMatch[], next: number) => {
    const match = rows[next];
    if (match) onJump(match.page, match.bbox);
    onResults(rows, next);
  }, [onJump, onResults]);

  const run = useCallback(async (needle: string) => {
    window.clearTimeout(debounceTimer.current);
    window.clearTimeout(retryTimer.current);
    if (!needle) return;
    const current = ++token.current;
    scan.current?.abort();
    setBusy(true); setError("");
    // The find bar can mount a few frames before pdf.js registers PaneApi.
    // Retry briefly instead of reporting a false "no match".
    if (!pane.current) {
      if (attempts.current < 20) {
        attempts.current += 1;
        retryTimer.current = window.setTimeout(() => { if (current === token.current) void runRef.current(needle); }, 120);
        return;
      }
      setBusy(false); setError("PDF 尚未加载完成，请稍后再试");
      return;
    }
    attempts.current = 0;
    const controller = new AbortController();
    scan.current = controller;
    try {
      const rows = (await pane.current.find(needle, { caseSensitive, signal: controller.signal, ...(pages && { pages }) })) || [];
      if (current !== token.current) return;
      // A search opened from `p.X 直达` must land on that page's hit, not on the
      // first occurrence (which is often the abstract on page 1).
      const preferred = preferredPage
        ? rows.findIndex((row) => row.page === preferredPage)
        : -1;
      const next = preferred >= 0 ? preferred : 0;
      setMatches(rows); setIndex(next); land(rows, next);
    } catch (e) {
      if (current !== token.current) return;
      setError(cleanIpcError(e, "查找失败，请稍后重试")); setMatches([]); onResults([], 0);
    } finally {
      if (scan.current === controller) scan.current = undefined;
      if (current === token.current) setBusy(false);
    }
  }, [caseSensitive, pane, land, onResults, preferredPage, pages]);
  runRef.current = run;

  useEffect(() => {
    const needle = query.trim();
    setMatches(null);
    setIndex(0);
    setBusy(false);
    setError("");
    onResults([], 0);
    attempts.current = 0;
    if (needle) debounceTimer.current = window.setTimeout(() => { void runRef.current(needle); }, 300);
    return cancelPending;
  }, [query, caseSensitive, onResults, preferredPage, pages, cancelPending]);

  const step = (delta: number) => {
    const rows = matches || [];
    if (!rows.length) return;
    const next = (index + delta + rows.length) % rows.length;
    setIndex(next); land(rows, next);
  };

  return <div className="find-bar" role="search" aria-label="文内查找">
    <Search size={14} className="find-icon" />
    <input ref={input} aria-label="文内查找关键词" placeholder="在本文中查找…" value={query}
      onChange={(event) => { cancelPending(); onQueryChange(event.target.value); }}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
          event.preventDefault();
          if (busy) return;
          if (matches && matches.length) step(event.shiftKey ? -1 : 1);
          else void run(query.trim());
        }
        if (event.key === "Escape" && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) { event.stopPropagation(); onClose(); }
      }} />
    {onSideChange && <div className="segmented find-side-toggle" role="group" aria-label="查找原文或译文">
      <button type="button" className={side === "source" ? "on" : ""} aria-pressed={side === "source"} onClick={() => onSideChange("source")}>原文</button>
      <button type="button" className={side === "translated" ? "on" : ""} aria-pressed={side === "translated"} onClick={() => onSideChange("translated")}>译文</button>
    </div>}
    <button className={caseSensitive ? "icon-btn on" : "icon-btn"} aria-label="区分大小写" aria-pressed={caseSensitive} title="区分大小写" onClick={() => { cancelPending(); setCaseSensitive((value) => !value); }}><CaseSensitive size={15} /></button>
    <span className="find-count" role="status">
      {busy ? <Loader2 className="spin" size={13} /> : matches === null ? "" : matches.length ? `${index + 1}/${matches.length}` : "无匹配"}
    </span>
    <button className="icon-btn" aria-label="上一个匹配" disabled={!matches?.length} onClick={() => step(-1)}><ChevronUp size={15} /></button>
    <button className="icon-btn" aria-label="下一个匹配" disabled={!matches?.length} onClick={() => step(1)}><ChevronDown size={15} /></button>
    <button className="icon-btn" aria-label="关闭查找" onClick={onClose}><X size={14} /></button>
    {error && <span className="find-error" role="alert">{error}</span>}
  </div>;
}
