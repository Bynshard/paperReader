import ModalBackdrop from "./ModalBackdrop";
import { useEffect, useRef, useState } from "react";
import { ArrowDownToLine, FileUp, Link2, Loader2, X } from "lucide-react";
import { api, newRequestId } from "./api";
import { cleanIpcError } from "./errorHumanizer";
import { writeClipboard } from "./clipboard";

type Destination = { id: string; name: string };
type Result = {
  status?: string;
  title?: string;
  paper_id?: string;
  source?: string;
  error?: string;
  code?: string;
  metadata_only?: boolean;
  warning?: string;
  metadata_filled?: boolean;
  category_assigned?: boolean;
  citation_count?: number | null;
  citation_source?: string;
  diagnostics?: string[];
};

type Props = {
  open?: boolean;
  onClose: () => void;
  onImported: (message: string, paper?: unknown) => void;
  destination?: Destination;
  onImportLocal?: () => void;
};

/** Import a paper straight from an arXiv ID / URL, DOI, or academic web page. */
export default function IdentifierImport({ open = true, onClose, onImported, destination, onImportLocal }: Props) {
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [runDestination, setRunDestination] = useState<Destination | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [copied, setCopied] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const [attached, setAttached] = useState(false);
  const requestIdRef = useRef("");
  const stopTraceRef = useRef<(() => void) | null>(null);
  const mounted = useRef(true);
  const wasOpen = useRef(open);
  const sessionRef = useRef(0);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stopTraceRef.current?.();
      stopTraceRef.current = null;
    };
  }, []);

  // A fresh import session whenever the dialog is (re)opened: clear any stale
  // form input, result, error, diagnostics and attachment state.
  useEffect(() => {
    if (open && !wasOpen.current) {
      stopTrace();
      sessionRef.current += 1;
      requestIdRef.current = "";
      setInput("");
      setBusy(false);
      setError("");
      setResult(null);
      setRunDestination(null);
      setLogs([]);
      setShowDiagnostics(false);
      setCopied(false);
      setAttaching(false);
      setAttached(false);
    }
    wasOpen.current = open;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const stopTrace = () => {
    stopTraceRef.current?.();
    stopTraceRef.current = null;
  };

  const submit = async () => {
    const value = input.trim();
    if (!value) { setError("请输入论文链接、DOI 或 arXiv ID"); return; }
    if (busy) return;
    const session = sessionRef.current;
    const requestId = newRequestId();
    const destinationSnapshot = destination ? { ...destination } : null;
    requestIdRef.current = requestId;
    setRunDestination(destinationSnapshot);
    setBusy(true); setError(""); setResult(null); setLogs([]); setCopied(false); setAttached(false); setShowDiagnostics(false);
    stopTrace();
    stopTraceRef.current = api.onIdentifierImportTrace?.((id, line) => {
      if (id !== requestIdRef.current) return;
      setLogs((current) => [...current, line]);
    }) ?? null;
    try {
      const response = (await (destinationSnapshot
        ? api.importIdentifier(value, requestId, destinationSnapshot.id)
        : api.importIdentifier(value, requestId))) as Result & { status?: string };
      if (!mounted.current || session !== sessionRef.current) return;
      setResult(response);
      if (Array.isArray(response?.diagnostics)) setLogs(response.diagnostics);
      if (response?.status === "imported") {
        const title = response.title || value;
        onImported(`已导入：${title}`);
      } else if (response?.status === "duplicate") {
        const title = response.title || value;
        const joined = response.category_assigned && destinationSnapshot;
        onImported(`已存在这篇论文：${title}${joined ? `，已加入「${destinationSnapshot.name}」` : ""}`);
      } else if (response?.status === "error") {
        setError(cleanIpcError(response.error || "导入失败"));
      } else if (response?.error) {
        setError(cleanIpcError(response.error));
      }
    } catch (e) {
      if (mounted.current && session === sessionRef.current) setError(cleanIpcError(e));
    } finally {
      stopTrace();
      if (mounted.current && session === sessionRef.current) setBusy(false);
    }
  };

  const attachLocal = async () => {
    if (attaching || !result?.paper_id) return;
    setAttaching(true); setError("");
    try {
      const picker = () => (api as unknown as { pickPdfs?: () => Promise<unknown[]> }).pickPdfs?.();
      const paper = await api.attachPdf(result.paper_id, picker as unknown as () => Promise<unknown>);
      setAttached(true);
      setResult((current) => current ? { ...current, metadata_only: false, warning: undefined } : current);
      const title = result.title || (paper as { title?: string } | undefined)?.title || "论文";
      onImported(`已将 PDF 添加到《${title}》`, paper);
    } catch (e) {
      // A user dismissing the file picker is not an error — stay quiet.
      const message = cleanIpcError(e, "");
      if (/已取消|cancel/i.test(message)) { setAttaching(false); return; }
      setError(message);
    } finally {
      setAttaching(false);
    }
  };

  const copyDiagnostics = async () => {
    const text = logs.join("\n");
    try {
      if (api.copyIdentifierDiagnostics) await api.copyIdentifierDiagnostics(text);
      else await writeClipboard(text);
      setCopied(true);
    } catch {
      try {
        // Legacy clipboard fallback when the desktop bridge is unavailable.
        await writeClipboard(text);
        setCopied(true);
      } catch (fallbackError) {
        setError(cleanIpcError(fallbackError, "复制日志失败"));
      }
    }
  };

  if (!open) return null;
  const activeDestination = runDestination ?? destination;
  const joined = result?.status === "duplicate" && result.category_assigned && activeDestination;
  return <ModalBackdrop onClose={onClose} busy={busy || attaching}>
    <form className="modal identifier-import" onClick={(event) => event.stopPropagation()} onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <header className="modal-head">
        <div><h2>通过链接 / DOI / arXiv 导入</h2><p className="muted small">支持 USENIX/OSDI、NeurIPS、ICML、ACL、CVF、ACM、IEEE、OpenReview 等学术网站，自动提取摘要、引用量并下载 PDF。</p></div>
        <button type="button" className="icon-btn" aria-label="关闭标识符导入" disabled={busy || attaching} onClick={onClose}><X size={18} /></button>
      </header>
      <label className="field">论文网页链接、DOI 或 arXiv ID
        <input aria-label="DOI 或 arXiv ID" autoFocus value={input} placeholder="粘贴论文网页链接、arXiv ID、DOI 或 PDF 直链" onChange={(event) => setInput(event.target.value)} disabled={busy} />
      </label>
      <div className="identifier-examples">
        <Link2 size={13} /><span>支持 arXiv v1/v2、doi.org、OpenReview 与常见论文页面链接；需要网络连接。</span>
      </div>
      {activeDestination && <p className="muted small">导入到「{activeDestination.name}」</p>}
      {error && <p className="error-box" role="alert">{error}</p>}
      {result && result.status === "imported" && <p className="report-box" role="status">已导入《{result.title || "论文"}》{result.source ? `（${result.source} 元数据）` : ""}{result.citation_count != null ? ` · 引用量 ${result.citation_count.toLocaleString()}` : ""}。</p>}
      {result && result.status === "duplicate" && <p className="report-box" role="status">
        论文库中已存在《{result.title || "这篇论文"}》，已跳过。
      </p>}
      {joined && <p className="report-box" role="status">已加入「{activeDestination?.name}」</p>}
      {result?.warning && <p className="error-box" role="status">{result.warning}</p>}
      {result?.metadata_only && result.status !== "imported" && <p className="muted small">这篇论文目前只有题录，尚未关联 PDF。</p>}
      {result?.metadata_only && result.paper_id && !attached && <button type="button" className="btn tiny" disabled={attaching} onClick={() => void attachLocal()}><FileUp size={13} />{attaching ? "正在添加…" : "选择本地 PDF"}</button>}
      {attached && <p className="report-box" role="status">已添加本地 PDF。</p>}
      {(error || result?.status === "error") && onImportLocal && <button type="button" className="btn tiny" onClick={() => { onClose(); onImportLocal(); }}><FileUp size={13} />从本地导入 PDF</button>}
      {busy && <p className="muted small" role="status"><Loader2 className="spin" size={13} /> 正在解析标识符、下载 PDF 并入库…</p>}
      <div className="identifier-diagnostics">
        <button type="button" className="link" onClick={() => setShowDiagnostics((value) => !value)}>诊断日志</button>
        {showDiagnostics && <pre aria-label="导入诊断日志">{logs.join("\n")}</pre>}
        {logs.length > 0 && <button type="button" className="btn tiny" onClick={() => void copyDiagnostics()}>复制日志</button>}
        {copied && <span className="muted small" role="status">已复制日志</span>}
      </div>
      <div className="modal-actions">
        <button type="button" className="btn" disabled={busy || attaching} onClick={onClose}>关闭</button>
        <button className="btn primary" disabled={busy || attaching || !input.trim()}><ArrowDownToLine size={15} />{busy ? "导入中…" : "开始导入"}</button>
      </div>
    </form>
  </ModalBackdrop>;
}
