import ModalBackdrop from "./ModalBackdrop";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Clock, ExternalLink, RotateCcw, Settings, Square, Zap } from "lucide-react";
import { api } from "./api";
import { ERROR_ACTION_LABELS, humanizeAiError, humanizeError, type HumanizedError } from "./errorHumanizer";
import type { JobEvent, LibraryJob } from "./types";

const labels: Record<string, string> = { queued: "排队中", preparing: "准备中", parsing: "解析中", translating: "翻译中", typesetting: "排版中", validating: "校验中", cancelling: "正在停止", cancelled: "已停止", completed: "已完成", failed: "失败" };
const activeStatuses = (status: string) => !["completed", "failed", "cancelled"].includes(status);
type JobWithThinking = LibraryJob & { thinking?: boolean };
type LiveProgress = { status?: string; phase?: string; progress?: number; detail?: string };

function ActionIcon({ action }: { action: NonNullable<HumanizedError["action"]> }) {
  if (action === "open-settings") return <Settings size={12} />;
  if (action === "pick-babeldoc") return <Settings size={12} />;
  if (action === "retry-no-thinking") return <Zap size={12} />;
  return <RotateCcw size={12} />;
}

/**
 * Batch G6: translation task center with humanised failures.
 *
 * `onOpenSettings` / `onPickBabeldoc` are optional so the component stays
 * source-compatible with the existing `<TaskCenter onClose onOpen />` usage;
 * App can wire them to open the AI / translation settings panes.
 */
export default function TaskCenter({ onClose, onOpen, onOpenSettings, onPickBabeldoc }: {
  onClose: () => void;
  onOpen: (id: string) => void;
  onOpenSettings?: (tab: "translation") => void;
  /** G6: human-error action "检查翻译引擎" opens the BabelDOC settings. */
  onPickBabeldoc?: () => void;
}) {
  const [jobs, setJobs] = useState<LibraryJob[] | null>(null);
  const [actionError, setActionError] = useState("");
  const [listError, setListError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [liveById, setLiveById] = useState<Record<string, LiveProgress>>({});
  const listRequest = useRef(0);
  const knownJobs = useRef<LibraryJob[]>([]);
  const refreshing = useRef(0);
  const pendingStatusRefresh = useRef(false);
  const lastApplied = useRef(0);
  const listRef = useRef<HTMLDivElement>(null);
  const retryGuard = useRef<Set<string>>(new Set());
  const refresh = useCallback(async (statusChanged = false) => {
    if (refreshing.current >= (statusChanged ? 2 : 1)) return;
    refreshing.current++;
    const request = ++listRequest.current;
    try {
      const rows = await api.listJobs();
      if (request <= lastApplied.current) return;
      lastApplied.current = request;
      knownJobs.current = rows;
      setJobs(rows);
      setListError("");
    } catch (error) {
      if (request <= lastApplied.current) return;
      lastApplied.current = request;
      setListError(humanizeAiError(error));
    } finally {
      refreshing.current--;
      if (pendingStatusRefresh.current && refreshing.current === 0) {
        pendingStatusRefresh.current = false;
        void refresh();
      }
    }
  }, []);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (knownJobs.current.some((job) => activeStatuses(job.status))) void refresh();
    }, 2000);
    const off = api.onEvent((msg) => {
      if (msg.event === "job" && "jobId" in msg) {
        const jobEvent = msg as JobEvent;
        setLiveById((current) => ({
          ...current,
          [jobEvent.jobId]: {
            status: jobEvent.status ?? current[jobEvent.jobId]?.status,
            phase: jobEvent.phase ?? current[jobEvent.jobId]?.phase,
            progress: jobEvent.progress ?? current[jobEvent.jobId]?.progress,
            detail: jobEvent.detail ?? current[jobEvent.jobId]?.detail,
          },
        }));
        const known = knownJobs.current.find((job) => job.id === jobEvent.jobId);
        if (jobEvent.status && (!known || jobEvent.status !== known.status)) {
          if (refreshing.current >= 2) pendingStatusRefresh.current = true;
          else void refresh(true);
        }
      }
    });
    return () => { clearInterval(timer); off(); };
  }, [refresh]);
  const act = async (job: JobWithThinking, retry: boolean, thinking?: boolean) => {
    if (busy) return;
    // Briefly guard against a double-click re-queuing the same failed job.
    if (retry) {
      if (retryGuard.current.has(job.id)) return;
      retryGuard.current.add(job.id);
    }
    setBusy(true); setActionError("");
    if (retry) setNotice("已重新加入翻译队列");
    try {
      if (retry) await api.startTranslate(job.paper_id, job.pages || undefined, job.source_version_id || undefined, typeof thinking === "boolean" ? thinking : job.thinking);
      else await api.cancelJob(job.id);
      await refresh();
      const list = listRef.current;
      if (list) {
        list.scrollTop = 0;
        try { list.scrollTo?.({ top: 0 }); } catch { /* jsdom does not implement scrolling */ }
      }
    } catch (e) {
      setActionError(humanizeAiError(e));
      if (retry) setNotice("");
    } finally {
      setBusy(false);
      if (retry) setTimeout(() => retryGuard.current.delete(job.id), 1500);
    }
  };
  const runHumanAction = (job: JobWithThinking, human: HumanizedError) => {
    switch (human.action) {
      case "open-settings": onOpenSettings?.("translation"); break;
      case "pick-babeldoc": if (onPickBabeldoc) onPickBabeldoc(); else onOpenSettings?.("translation"); break;
      case "retry-no-thinking": void act(job, true, false); break;
      case "retry": void act(job, true); break;
    }
  };
  const active = useMemo(() => jobs?.filter((job) => activeStatuses(job.status)).length ?? 0, [jobs]);
  return <ModalBackdrop onClose={onClose} busy={busy}>
    <section className="modal task-center" onClick={(event) => event.stopPropagation()} aria-label="任务中心">
      <header className="modal-head">
        <div><h2>任务中心</h2><p className="muted small">最近 100 条翻译任务{active ? ` · ${active} 个进行中` : ""}。异常退出的任务会标记失败，可在此重试。</p></div>
        <button className="icon-btn" aria-label="关闭任务中心" disabled={!!busy} onClick={onClose}>×</button>
      </header>
      {(actionError || listError) && <div className="error-box" role="alert">
        <p>{actionError || listError}</p>
        {listError && <button className="btn tiny" onClick={() => void refresh()}>重新加载</button>}
      </div>}
      {notice && <p className="report-box" role="status">{notice}</p>}
      {jobs === null && !listError && <p className="muted" role="status">正在读取翻译任务…</p>}
      {jobs?.length === 0 && !listError && <div className="tag-empty"><Clock size={22} /><p>暂无翻译任务</p></div>}
      <div className="task-list" ref={listRef}>
        {jobs?.map((job) => {
          const running = activeStatuses(job.status);
          const end = running ? Date.now() : job.updated_at ?? job.created_at;
          const elapsed = Math.max(0, Math.round((end - job.created_at) / 1000));
          const thinking = (job as JobWithThinking).thinking === true;
          const live = liveById[job.id];
          // Fall back to the fields carried by `listJobs` before any live tick
          // arrives (a freshly queued job already reports progress/phase).
          const jobProgress = (job as { progress?: number }).progress;
          const jobPhase = (job as { phase?: string }).phase;
          const liveProgress = typeof live?.progress === "number" ? live.progress : jobProgress;
          const progress = running && typeof liveProgress === "number" ? Math.max(0, Math.min(100, Math.round(liveProgress))) : null;
          const livePhase = live?.phase || jobPhase;
          const phase = livePhase && livePhase !== job.status ? labels[livePhase] || livePhase : "";
          const human = job.status === "failed" && job.error ? humanizeError(job.error) : null;
          return <article className={`task-row ${job.status}${human ? " has-human-error" : ""}`} key={job.id}>
            <div className="task-main">
              <div className="task-title" title={job.title || job.paper_id}>{job.title || `论文 ${job.paper_id}`}</div>
              <div className="task-meta">
                <span className={`task-status ${job.status}`}>{labels[job.status] || job.status}</span>
                {progress !== null && <span className="task-progress-badge" aria-label={`进度 ${progress}%`}>{progress}%</span>}
                {running && phase && <span className="task-phase">{phase}</span>}
                <span>{job.pages ? `页码 ${job.pages}` : "全文"}</span>
                <span>{new Date(job.created_at).toLocaleString()}</span>
                {elapsed > 0 && <span>{running ? "已用时" : "耗时"} {elapsed < 60 ? `${elapsed} 秒` : `${Math.floor(elapsed / 60)} 分钟`}</span>}
              </div>
              {running && progress !== null && <div className="task-progress" role="progressbar" aria-label="翻译进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><span style={{ width: `${progress}%` }} /></div>}
              {running && live?.detail && <div className="task-live-detail" title={live.detail}>{live.detail}</div>}
            </div>
            <div className="task-actions">
              <button className="btn tiny" onClick={() => onOpen(job.paper_id)}><ExternalLink size={13} />打开论文</button>
              {["failed", "cancelled"].includes(job.status)
                ? <>
                    <button className="btn tiny" disabled={busy} onClick={() => void act(job, true)}><RotateCcw size={13} />重试</button>
                    {job.status === "failed" && thinking && job.error && <button className="btn tiny" disabled={busy} onClick={() => void act(job, true, false)}><Zap size={13} />关闭思考快速重试</button>}
                  </>
                : running && <button className="btn tiny" disabled={busy || job.status === "cancelling"} onClick={() => void act(job, false)}><Square size={12} />停止</button>}
            </div>
            {human && <div className="task-human-error" role="alert">
              <div className="task-human-head"><AlertTriangle size={14} aria-hidden /> <strong>{human.title}</strong></div>
              <p className="task-human-hint">{human.hint}</p>
              {human.action && <button className="btn tiny human-action" disabled={busy} onClick={() => runHumanAction(job, human)}><ActionIcon action={human.action} />{ERROR_ACTION_LABELS[human.action]}</button>}
              <details className="task-error"><summary>查看原始技术日志</summary><pre>{job.error}</pre></details>
            </div>}
            {!human && job.error && <details className="task-error"><summary>查看原始技术日志</summary><pre>{job.error}</pre></details>}
          </article>;
        })}
      </div>
      <div className="modal-actions"><button className="btn" disabled={!!busy} onClick={onClose}>关闭任务中心</button></div>
    </section>
  </ModalBackdrop>;
}
