import ModalBackdrop from "./ModalBackdrop";
import { useMemo, useState } from "react";
import { Check, Sparkles, X } from "lucide-react";
import { api } from "./api";
import { useConfirm } from "./ConfirmDialog";
import { humanizeAiError } from "./errorHumanizer";
import type { Category, PaperSummary, Tag } from "./types";

/**
 * FEAT-AI-04: reviewable library-organising agent.
 *
 * `api.organizePlan` only *previews* a change set (no DB writes). The user
 * reviews the per-paper diff, unchecks anything they disagree with, and only
 * then do we call the existing transactional write APIs
 * (`bulkAssign` / `setShortNote` / `updatePaper`).
 */

export type OrganizeGoal = "categorize" | "tag" | "short_note";

export const GOALS: { value: OrganizeGoal; label: string }[] = [
  { value: "categorize", label: "自动归类到现有目录" },
  { value: "tag", label: "生成规范标签" },
  { value: "short_note", label: "一句话速记" },
];

export type PlanRow = { paper_id: string; title: string; before: unknown; after: unknown; reason: string; expected_updated_at?: number };

/** One failed apply group (AGENT-01: partial success must stay visible/retryable). */
type ApplyFailure = { ids: string[]; titles: string[]; message: string };

type Props = {
  paperIds: string[];
  papers?: PaperSummary[];
  categories: Category[];
  tags: Tag[];
  onApplied: () => Promise<void> | void;
  onClose: () => void;
  onToast?: (message: string) => void;
  onOpenSettings?: (tab: "ai" | "translation") => void;
};

/** A credential/API-Key/Codex problem that should link to the settings pane. */
const isCredentialError = (raw: unknown) => /credential|api[ _-]?key|codex|\b401\b|unauthori[sz]ed|登录|凭据|密钥|未配置/i.test(String(raw ?? ""));

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** Render an opaque `before`/`after` diff value as the taxonomy name users know. */
export function describePlanValue(value: unknown, categories: Category[], tags: Tag[]): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string") return value.trim() || "（空）";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    const parts = value.map((entry) => {
      if (typeof entry === "string") return entry;
      const record = asRecord(entry);
      if (record && typeof record.name === "string") return record.name;
      return JSON.stringify(entry);
    }).filter((entry) => entry.length > 0);
    return parts.length ? parts.join("、") : "—";
  }
  const record = asRecord(value);
  if (!record) return String(value);
  if (typeof record.category_id === "string") return categories.find((item) => item.id === record.category_id)?.name || record.category_id;
  if (Array.isArray(record.category_ids)) return record.category_ids.map((id) => categories.find((item) => item.id === String(id))?.name || String(id)).join("、");
  if (Array.isArray(record.categories)) {
    const names = record.categories.map((entry) => typeof entry === "string" ? entry : String(asRecord(entry)?.name ?? entry)).filter(Boolean);
    return names.length ? names.join("、") : "（未分类）";
  }
  if (Array.isArray(record.tags)) {
    const names = record.tags.map((tag) => typeof tag === "string" ? tag : String((asRecord(tag)?.name ?? tag)));
    return names.length ? names.map((name) => `#${name}`).join(" ") : "（无标签）";
  }
  if (typeof record.short_note === "string") return record.short_note.trim() || "（清空速记）";
  const keys = Object.keys(record);
  if (!keys.length) return "—";
  return keys.map((key) => `${key}: ${describePlanValue(record[key], categories, tags)}`).join("；");
}

/** Group selected rows so one backend write covers as many papers as possible. */
export function applyBatches(rows: PlanRow[], goal: OrganizeGoal): { kind: OrganizeGoal; ids: string[]; value: unknown }[] {
  const groups = new Map<string, { kind: OrganizeGoal; ids: string[]; value: unknown }>();
  for (const row of rows) {
    const after = asRecord(row.after) || {};
    let key = "";
    let value: unknown = null;
    if (goal === "categorize" && typeof after.category_id === "string") {
      key = `categorize:${after.category_id}`; value = after.category_id;
    } else if (goal === "tag" && Array.isArray(after.tags) && after.tags.length) {
      const tags = after.tags.map((tag) => String(typeof tag === "string" ? tag : asRecord(tag)?.name ?? tag)).sort();
      key = `tag:${tags.join("\u0001")}`; value = after.tags.map((tag) => String(typeof tag === "string" ? tag : asRecord(tag)?.name ?? tag));
    } else if (goal === "short_note" && typeof after.short_note === "string") {
      key = `short_note:${row.paper_id}`; value = after.short_note;
    } else {
      throw new Error(`《${row.title}》的计划缺少可应用的 ${goal} 字段`);
    }
    const existing = groups.get(key);
    if (existing) existing.ids.push(row.paper_id);
    else groups.set(key, { kind: goal, ids: [row.paper_id], value });
  }
  return [...groups.values()];
}

export default function LibraryAgentModal({ paperIds, papers, categories, tags, onApplied, onClose, onToast, onOpenSettings }: Props) {
  const [goal, setGoal] = useState<OrganizeGoal>("categorize");
  const [plan, setPlan] = useState<PlanRow[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState("");
  /** AGENT-01: ids already written by a previous (possibly partial) apply. */
  const [appliedIds, setAppliedIds] = useState<Set<string>>(new Set());
  const [failures, setFailures] = useState<ApplyFailure[]>([]);
  const askConfirm = useConfirm();
  const selectedRows = useMemo(() => (plan || []).filter((row) => selected.has(row.paper_id)), [plan, selected]);
  const pendingRows = useMemo(() => selectedRows.filter((row) => !appliedIds.has(row.paper_id)), [selectedRows, appliedIds]);
  const unappliedRows = useMemo(() => (plan || []).filter((row) => !appliedIds.has(row.paper_id)), [plan, appliedIds]);
  const failedIds = useMemo(() => new Set(failures.flatMap((failure) => failure.ids)), [failures]);
  const busy = loading || applying;

  /** Latest revision the caller knows about (may be newer than the preview). */
  const currentRevision = (paperId: string): number | undefined => {
    const paper = papers?.find((item) => item.id === paperId);
    const value = paper ? Number(paper.updated_at) : NaN;
    return Number.isFinite(value) ? value : undefined;
  };

  const requestPlan = async (nextGoal: OrganizeGoal = goal) => {
    setLoading(true); setError(""); setPlan(null); setSelected(new Set()); setAppliedIds(new Set()); setFailures([]);
    try {
      const result = await api.organizePlan(paperIds, nextGoal);
      const rows = result?.plan || [];
      setPlan(rows);
      setSelected(new Set(rows.map((row) => row.paper_id)));
      if (!rows.length) setError("模型没有给出任何整理建议，可换一个目标再试。");
    } catch (e) {
      setError(humanizeAiError(e));
    } finally {
      setLoading(false);
    }
  };

  const requestClose = async () => {
    if (plan?.length || failures.length) {
      const ok = await askConfirm({
        title: "放弃当前整理计划？",
        description: "未应用的变更预览将丢失。",
        confirmLabel: "放弃并关闭",
        danger: true,
      });
      if (!ok) return;
    }
    onClose();
  };

  const chooseGoal = async (next: OrganizeGoal) => {
    if (busy || next === goal) return;
    if (plan?.length) {
      const ok = await askConfirm({
        title: "切换整理目标？",
        description: "当前预览的计划将丢失，切换后需要重新生成计划。",
        confirmLabel: "切换并重新生成",
        danger: true,
      });
      if (!ok) return;
    }
    setGoal(next); setPlan(null); setSelected(new Set()); setError(""); setAppliedIds(new Set()); setFailures([]);
  };

  const toggle = (paperId: string, checked: boolean) => {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(paperId); else next.delete(paperId);
      return next;
    });
  };

  /**
   * AGENT-01: apply group by group and keep whatever succeeded.
   *
   * The old loop threw on the first error, so successful groups were silently
   * discarded, the modal reported total failure, the library was not refreshed
   * and a retry re-submitted already-applied rows.  Now every group is attempted
   * independently, applied rows are marked/disabled, failures are listed per
   * group, and the caller can retry just the failed groups.
   */
  const apply = async (rowsToApply?: PlanRow[]) => {
    const pending = (rowsToApply ?? pendingRows).filter((row) => !appliedIds.has(row.paper_id));
    if (!pending.length) return;
    setApplying(true); setError(""); setFailures([]);
    /**
     * WIDE-13: a row is only safe to write while the paper still sits at the
     * revision shown in the preview. If an external refresh bumped it, reject
     * that item as a conflict instead of sending the newer token (which would
     * overwrite unseen content).
     */
    const conflicts: ApplyFailure[] = [];
    // Resolve each row against the newest revision we can see. On-page rows
    // use the live library prop; off-page rows are re-read so a manual tag or
    // category edit after the preview cannot be overwritten by an AI plan.
    const revisions = await Promise.all(pending.map(async (row) => {
      const previewed = row.expected_updated_at;
      const known = currentRevision(row.paper_id);
      if (previewed === undefined || known !== undefined) return known;
      try {
        const latest = await api.getPaper(row.paper_id);
        const value = Number(latest?.updated_at);
        return Number.isFinite(value) ? value : undefined;
      } catch {
        return undefined;
      }
    }));
    const applicable = pending.filter((row, index) => {
      const previewed = row.expected_updated_at;
      const current = revisions[index];
      if (previewed !== undefined && current !== undefined && current > previewed) {
        conflicts.push({
          ids: [row.paper_id],
          titles: [row.title],
          message: `论文在预览后被更新（修订号 ${previewed} → ${current}），已保留当前的人工修改并跳过；可重新生成计划后应用`,
        });
        return false;
      }
      if (previewed !== undefined && current === undefined) {
        conflicts.push({
          ids: [row.paper_id],
          titles: [row.title],
          message: `无法确认论文的最新修订号（计划时为 ${previewed}），为避免覆盖人工修改已跳过，请重试`,
        });
        return false;
      }
      return true;
    });
    let applied = 0;
    const nextApplied = new Set<string>();
    const nextFailures: ApplyFailure[] = [...conflicts];
    try {
      const batches = applyBatches(applicable, goal);
      for (const batch of batches) {
        const rowsInBatch = applicable.filter((row) => batch.ids.includes(row.paper_id));
        try {
          if (goal === "short_note") {
            // WIDE-13: always pin the revision captured when the plan was
            // generated.  Never fall back to an unlocked write just because the
            // paper left the current page.
            const row = rowsInBatch[0]!;
            const expected = row.expected_updated_at;
            if (typeof expected !== "number" || !Number.isSafeInteger(expected)) {
              throw new Error(`《${row.title}》缺少预览时的修订号，为避免覆盖未见内容已跳过`);
            }
            await api.setShortNote(row.paper_id, String(batch.value), expected);
          } else if (goal === "categorize") {
            await api.bulkAssign({ paper_ids: batch.ids, category_id: String(batch.value), tags: [] });
          } else {
            await api.bulkAssign({ paper_ids: batch.ids, tags: batch.value as string[] });
          }
          for (const id of batch.ids) nextApplied.add(id);
          applied += batch.ids.length;
        } catch (e) {
          nextFailures.push({ ids: batch.ids, titles: rowsInBatch.map((row) => row.title), message: humanizeAiError(e) });
        }
      }
    } catch (e) {
      // Grouping itself failed (e.g. a plan row lacks the goal field): nothing
      // from this pending set was written.
      nextFailures.push({ ids: applicable.map((row) => row.paper_id), titles: applicable.map((row) => row.title), message: humanizeAiError(e) });
    }

    if (applied) {
      setAppliedIds((current) => new Set([...current, ...nextApplied]));
      setSelected((current) => {
        const next = new Set(current);
        for (const id of nextApplied) next.delete(id);
        return next;
      });
      // The library must reflect everything that was actually written, even if
      // another group failed afterwards.
      try { await onApplied(); } catch { /* the refresh is best-effort */ }
    }
    setFailures(nextFailures);
    const failed = nextFailures.reduce((total, failure) => total + failure.ids.length, 0);
    if (failed) {
      if (applied) setError(`部分应用失败：已成功 ${applied} 篇，失败 ${failed} 篇。可只重试失败的分组。`);
      else setError(`应用失败：${failed} 篇未应用。${nextFailures.map((failure) => failure.message).join("；")}`);
      onToast?.(`已应用 ${applied} 篇，${failed} 篇失败，可重试失败分组`);
    } else {
      onToast?.(`已应用 ${applied} 篇论文的整理变更`);
    }
    setApplying(false);
    if (!failed) onClose();
  };

  /** AGENT-01/WIDE-14: retry failed groups only while they are still checked. */
  const retryFailed = () => {
    if (!plan || !failures.length) return;
    const ids = new Set(failures.flatMap((failure) => failure.ids));
    // WIDE-14: the failed set is a *candidate* set, never an override of the
    // user's current checklist. Retrying with an unchecked row would re-submit
    // a change the user just withdrew.
    const rows = plan.filter((row) => ids.has(row.paper_id) && selected.has(row.paper_id));
    if (!rows.length) {
      setError("没有可重试的失败分组：请先勾选要重新应用的论文。");
      return;
    }
    void apply(rows);
  };

  const allSelected = unappliedRows.length > 0 && unappliedRows.every((row) => selected.has(row.paper_id));
  const toggleAll = (checked: boolean) => {
    setSelected((current) => {
      const next = new Set(current);
      for (const row of unappliedRows) {
        if (checked) next.add(row.paper_id);
        else next.delete(row.paper_id);
      }
      return next;
    });
  };

  return (
    <ModalBackdrop onClose={requestClose} busy={applying || loading}>
      <section className="modal library-agent-modal" role="dialog" aria-label="整理 Agent" onClick={(event) => event.stopPropagation()}>
        <header className="modal-head">
          <div>
            <h2>🤖 整理 Agent</h2>
            <p className="muted small">先预览变更（Plan），逐条勾选确认后再应用（Apply）；不会静默修改论文库。已选 {paperIds.length} 篇。</p>
          </div>
          <button className="icon-btn" aria-label="关闭整理 Agent" disabled={applying || loading} onClick={requestClose}><X size={18} /></button>
        </header>

        <div className="segmented agent-goals" role="group" aria-label="整理目标">
          {GOALS.map((item) => (
            <button type="button" key={item.value} className={goal === item.value ? "on" : ""} aria-pressed={goal === item.value}
              disabled={busy} onClick={() => void chooseGoal(item.value)}>{item.label}</button>
          ))}
        </div>

        <div className="synthesis-toolbar">
          <button className="btn primary" disabled={busy} onClick={() => void requestPlan()}>
            <Sparkles size={14} />{loading ? "正在生成计划…" : plan ? "重新生成计划" : "生成整理计划"}
          </button>
          {plan && plan.length > 0 && (
            <label className="agent-select-all">
              <input type="checkbox" aria-label="全选整理建议" checked={allSelected}
                onChange={(event) => toggleAll(event.target.checked)} />
              全选
            </label>
          )}
        </div>

        {loading && <p className="muted synthesis-loading" role="status">正在读取论文元数据、导读与现有分类…</p>}
        {error && <div className="error-box" role="alert">
          <p>{error}</p>
          {onOpenSettings && isCredentialError(error) && (
            <button type="button" className="btn tiny" onClick={() => onOpenSettings("ai")}>前往配置 API / 登录 Codex →</button>
          )}
          {failures.length > 0 && <>
            <ul className="agent-failure-list" aria-label="应用失败分组">
              {failures.map((failure) => <li key={failure.ids.join(',')}>{failure.titles.join('、')}：{failure.message}</li>)}
            </ul>
            <button type="button" className="btn tiny agent-retry-failed" disabled={applying} onClick={retryFailed}>
              重试失败分组（{failures.reduce((total, failure) => total + failure.ids.length, 0)} 篇）
            </button>
          </>}
        </div>}

        {plan && plan.length > 0 && (
          <ul className="agent-plan-list" aria-label="整理变更预览">
            {plan.map((row) => {
              const done = appliedIds.has(row.paper_id);
              const failed = failedIds.has(row.paper_id);
              return (
                <li key={row.paper_id} className={`agent-plan-row ${selected.has(row.paper_id) ? "on" : ""} ${done ? "applied" : ""} ${failed ? "failed" : ""}`}>
                  <input type="checkbox" aria-label={`应用 ${row.title} 的变更`} checked={done || selected.has(row.paper_id)}
                    disabled={applying || done} onChange={(event) => toggle(row.paper_id, event.target.checked)} />
                  <div className="agent-plan-body">
                    <div className="agent-plan-title">{row.title}{done && <span className="agent-applied" role="status">已应用</span>}</div>
                    <div className="agent-diff">
                      <span className="agent-before">当前：{describePlanValue(row.before, categories, tags)}</span>
                      <span className="agent-arrow" aria-hidden="true">→</span>
                      <span className="agent-after">计划：{describePlanValue(row.after, categories, tags)}</span>
                    </div>
                    {row.reason && <div className="agent-reason">理由：{row.reason}</div>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <div className="modal-actions">
          <span className="muted small agent-count">待应用 {pendingRows.length} 条{appliedIds.size ? ` · 已应用 ${appliedIds.size} 条` : ""}</span>
          <button type="button" className="btn" disabled={applying || loading} onClick={requestClose}>取消</button>
          <button type="button" className="btn primary" disabled={busy || !pendingRows.length} onClick={() => void apply()}>
            <Check size={14} />{applying ? "正在应用…" : "应用已选变更"}
          </button>
        </div>
      </section>
    </ModalBackdrop>
  );
}
