import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ExternalLink, FileText, Link2, Loader2, Tag, Wand2, X } from "lucide-react";
import { api } from "./api";
import { useConfirm } from "./ConfirmDialog";
import { folderRows } from "./folders";
import type { ReaderJump } from "./App";
import type { Category, Paper, Version } from "./types";
import { cleanIpcError } from "./errorHumanizer";

type Props = {
  paper: Paper | null;
  loading: boolean;
  error?: string;
  categories?: Category[];
  onClose: () => void;
  /** Explicit user close: bypasses implicit-navigation save guards even on conflict. */
  onForceClose?: () => void;
  onKeepDraft?: () => void;
  onOpen: (paper: Paper, jump?: ReaderJump) => void;
  registerFlush?: (flush: (() => Promise<boolean>) | null) => void;
  onSaved: (paper: Paper) => void;
  onToast: (message: string) => void;
  canRefreshMetadata?: boolean;
};

const FIELDS = ["title", "authors", "year", "venue", "doi", "arxiv"] as const;
const LABELS: Record<(typeof FIELDS)[number], string> = { title: "标题", authors: "作者", year: "年份", venue: "期刊 / 会议", doi: "DOI", arxiv: "arXiv" };
type Values = { fields: Record<string, string>; tags: string; categoryIds: string[] };
type Draft = { revision: number; base: Values; values: Values };
const draftKey = (id: string) => `moonlight-inspector-draft:${id}`;
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
const editFields = [...FIELDS, "short_note", "abstract", "notes", "read_status"] as const;

function paperValues(paper: Paper): Values {
  return {
    fields: Object.fromEntries(editFields.map((key) => [key, String(paper[key] ?? "")])),
    tags: paper.tags.map((tag) => tag.name).sort().join(", "),
    categoryIds: paper.categories.map((category) => category.id).sort(),
  };
}

function readDraft(id: string): Draft | null {
  try {
    const draft: Draft = JSON.parse(localStorage.getItem(draftKey(id)) ?? "null");
    const valid = (values: Values) => values && typeof values.tags === "string" &&
      Array.isArray(values.categoryIds) && values.categoryIds.every((id) => typeof id === "string") &&
      editFields.every((key) => typeof values.fields?.[key] === "string");
    return draft && Number.isFinite(draft.revision) && valid(draft.base) && valid(draft.values) ? draft : null;
  } catch { return null; }
}

function writeDraft(id: string, draft: Draft | null) {
  try {
    if (draft) localStorage.setItem(draftKey(id), JSON.stringify(draft));
    else localStorage.removeItem(draftKey(id));
    return true;
  } catch { return false; }
}

function mergeDraft(base: Values, mine: Values, latest: Values) {
  const conflicts: string[] = [];
  const take = <T,>(label: string, before: T, local: T, remote: T): T => {
    if (same(local, before)) return remote;
    if (!same(remote, before) && !same(remote, local)) conflicts.push(label);
    return local;
  };
  const labels: Record<string, string> = { ...LABELS, short_note: "一句话速记", abstract: "摘要", notes: "笔记", read_status: "阅读状态" };
  const values = {
    fields: Object.fromEntries(editFields.map((key) => [key, take(labels[key], base.fields[key], mine.fields[key], latest.fields[key])])),
    tags: take("标签", base.tags, mine.tags, latest.tags),
    categoryIds: take("目录", base.categoryIds, mine.categoryIds, latest.categoryIds),
  };
  return { values, conflicts };
}

function versionLabel(version: Version) {
  return version.kind === "translated" ? "译文" : "原文";
}

/** Single-click paper preview with autosaving in-place editing (no PDF reader required). */
export default function Inspector({ paper, loading, error, categories = [], onClose, onForceClose, onKeepDraft = onClose, onOpen, registerFlush, onSaved, onToast, canRefreshMetadata = true }: Props) {
  const askConfirm = useConfirm();
  const [fields, setFields] = useState<Record<string, string>>({});
  const [tags, setTags] = useState("");
  const [categoryIds, setCategoryIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [filling, setFilling] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saveState, setSaveState] = useState<"" | "saving" | "saved">("");
  const [conflicted, setConflicted] = useState(false);
  const [draftStored, setDraftStored] = useState(false);
  const [recovered, setRecovered] = useState(false);
  const base = useRef<Paper | null>(null);
  const draft = useRef<Draft | null>(null);
  const conflict = useRef(false);
  const visiblePaper = useRef(paper?.id);
  const selectionRevision = useRef(0);
  if (visiblePaper.current !== paper?.id) {
    visiblePaper.current = paper?.id;
    selectionRevision.current++;
  }
  const version = useRef(0);
  const savedVersion = useRef(0);
  const inFlight = useRef<Promise<boolean> | null>(null);
  const rows = useMemo(() => folderRows(categories), [categories]);

  const showValues = (values: Values) => {
    setFields(values.fields);
    setTags(values.tags);
    setCategoryIds(values.categoryIds);
  };

  const markConflict = (value: boolean) => {
    conflict.current = value;
    setConflicted(value);
  };

  useEffect(() => {
    setFilling(false);
  }, [paper?.id]);

  useEffect(() => {
    if (!paper) return;
    if (paper === base.current || (paper.id === base.current?.id && (version.current !== savedVersion.current || inFlight.current))) return;
    base.current = paper;
    const latest = paperValues(paper);
    const stored = readDraft(paper.id);
    const pending = stored && !same(stored.values, latest) ? stored : null;
    if (stored && !pending) writeDraft(paper.id, null);
    draft.current = pending;
    const stale = pending !== null && pending.revision !== paper.updated_at;
    markConflict(stale);
    showValues(pending?.values ?? latest);
    setSaveError(stale ? "库中资料已更新，已恢复本机草稿。请核对后再保存。" : "");
    setDirty(!!pending);
    setRecovered(!!pending);
    setDraftStored(!!pending);
    setSaveState("");
    savedVersion.current = ++version.current;
    if (pending) version.current++;
  }, [paper]);

  const versions = useMemo(() => [...(paper?.versions ?? [])].sort((a, b) => a.kind.localeCompare(b.kind) || a.created_at - b.created_at), [paper?.versions]);

  const changeValues = (transform: (values: Values) => Values) => {
    const paper = base.current;
    if (!paper) return;
    const original = draft.current?.base ?? paperValues(paper);
    const values = transform(draft.current?.values ?? original);
    const next = { revision: draft.current?.revision ?? paper.updated_at, base: original, values };
    draft.current = next;
    setDraftStored(writeDraft(paper.id, next));
    version.current++;
    showValues(values);
    setDirty(true);
    setSaveState("");
    if (!conflict.current) setSaveError("");
  };
  const change = (key: string, value: string) => changeValues((all) => ({ ...all, fields: { ...all.fields, [key]: value } }));
  const changeTags = (tags: string) => changeValues((all) => ({ ...all, tags }));
  const toggleCategory = (id: string) => changeValues((all) => ({ ...all,
    categoryIds: all.categoryIds.includes(id) ? all.categoryIds.filter((value) => value !== id) : [...all.categoryIds, id].sort(),
  }));

  const persist = useCallback((silent = false): Promise<boolean> => {
    if (inFlight.current) return inFlight.current;
    const current = base.current;
    const draftToSave = draft.current;
    const snapshot = version.current;
    if (!current || !draftToSave || snapshot === savedVersion.current) return Promise.resolve(true);
    if (conflict.current) return Promise.resolve(false);
    const values = draftToSave.values;
    setBusy(true); setSaveState("saving"); setSaveError("");
    const pending = Promise.resolve().then(() => api.savePaper({
        paper_id: current.id,
        expected_updated_at: draftToSave.revision,
        fields: values.fields,
        category_ids: values.categoryIds,
        tags: values.tags.split(/[,，\n]/).map((tag) => tag.trim()).filter(Boolean),
    })).then((saved) => {
      onSaved(saved);
      if (base.current?.id !== current.id) {
        if (same(readDraft(current.id), draftToSave)) writeDraft(current.id, null);
        return true;
      }
      base.current = saved;
      savedVersion.current = snapshot;
      if (snapshot === version.current) {
        draft.current = null;
        writeDraft(current.id, null);
        setRecovered(false); setDraftStored(false); setDirty(false); setSaveState("saved");
      } else if (draft.current) {
        const newBase = paperValues(saved);
        const newest = mergeDraft(values, draft.current.values, newBase).values;
        draft.current = { revision: saved.updated_at, base: newBase, values: newest };
        showValues(newest);
        setDraftStored(writeDraft(current.id, draft.current));
      }
      if (!silent) onToast("论文资料已保存");
      return true;
    }).catch((error) => {
      if (base.current?.id !== current.id) return false;
      const message = cleanIpcError(error, "保存失败，请稍后重试");
      if (/其他位置修改|别处更新|conflict/i.test(message)) markConflict(true);
      setSaveError(message);
      setSaveState("");
      return false;
    }).finally(() => {
      inFlight.current = null;
      setBusy(false);
    });
    inFlight.current = pending;
    return pending;
  }, [onSaved, onToast]);

  const persistLatest = useRef(persist);
  persistLatest.current = persist;
  const flush = useCallback(async () => {
    while (version.current !== savedVersion.current) {
      if (!await persistLatest.current(true)) return false;
    }
    return true;
  }, []);
  useEffect(() => {
    registerFlush?.(flush);
    return () => registerFlush?.(null);
  }, [flush, registerFlush]);
  useEffect(() => api.onFlushDrafts?.(async () => {
    const working = draft.current;
    const id = base.current?.id;
    const stored = !!working && !!id && writeDraft(id, working);
    return await flush() || stored;
  }), [flush]);

  useEffect(() => {
    if (!dirty || busy || saveError) return;
    const timer = setTimeout(() => { void persistLatest.current(true); }, 900);
    return () => clearTimeout(timer);
  }, [fields, tags, categoryIds, dirty, busy, saveError]);

  const reconcile = async () => {
    const id = base.current?.id;
    const existing = draft.current;
    if (!id || !existing) return;
    const request = selectionRevision.current;
    setFilling(true);
    try {
      const latest = await api.getPaper(id);
      if (selectionRevision.current !== request) return;
      const newBase = paperValues(latest);
      const { values, conflicts } = mergeDraft(existing.base, existing.values, newBase);
      if (conflicts.length && !await askConfirm({
        title: "用草稿覆盖这些字段？",
        description: `${conflicts.join("、")}在两处都被修改。取消可继续保留草稿，确认后将采用草稿中的值。`,
        confirmLabel: "采用草稿值", danger: true,
      })) return;
      if (selectionRevision.current !== request) return;
      base.current = latest;
      version.current++;
      draft.current = { revision: latest.updated_at, base: newBase, values };
      showValues(values);
      setDraftStored(writeDraft(id, draft.current));
      markConflict(false);
      setSaveError("");
      onSaved(latest);
    } catch (error) {
      if (selectionRevision.current === request) setSaveError(cleanIpcError(error));
    } finally {
      if (selectionRevision.current === request) setFilling(false);
    }
  };

  const fill = async () => {
    if (!paper) return;
    const request = selectionRevision.current;
    const currentSelection = () => request === selectionRevision.current && base.current?.id === paper.id;
    setFilling(true); setSaveError("");
    try {
      // refreshMetadata already writes to SQLite, so flush local edits first and
      // never mark the refreshed record dirty (that would trigger a second save
      // 900ms later and risk an expected_updated_at conflict).
      if (!await flush() || !currentSelection()) return;
      const fresh = await api.refreshMetadata(paper.id, false);
      if (!currentSelection()) {
        onSaved(fresh);
        return;
      }
      const keys = ["title", "authors", "year", "venue", "doi", "arxiv", "abstract"] as const;
      setFields((all) => ({ ...all, ...Object.fromEntries(keys.map((key) => [key, String((fresh as unknown as Record<string, unknown>)[key] ?? all[key] ?? "")])) }));
      base.current = fresh;
      savedVersion.current = ++version.current;
      setDirty(false);
      setSaveState("saved");
      onSaved(fresh);
      onToast(fresh.updated_fields?.length ? `已补全：${fresh.updated_fields.join("、")}` : "字段已是最新，没有可补全内容");
    } catch (e) {
      if (currentSelection()) setSaveError(cleanIpcError(e));
    } finally {
      if (currentSelection()) setFilling(false);
    }
  };

  const close = async () => {
    // Closing the panel must stay possible even when an optimistic-lock
    // conflict blocks saving; the local draft is retained for recovery.
    const saved = await flush().catch(() => false);
    if (!saved && onForceClose) onForceClose();
    else onClose();
  };
  const open = async (version?: Version) => {
    if (!paper || !await flush()) return;
    if (!version) { onOpen(paper); return; }
    onOpen(paper, { page: (version.page_map?.[0] ?? 0) + 1, versionId: version.id });
  };
  const discard = async () => {
    if (!await askConfirm({ title: "放弃未保存的资料修改？", confirmLabel: "放弃修改", danger: true })) return;
    savedVersion.current = version.current;
    if (base.current) writeDraft(base.current.id, null);
    draft.current = null;
    onClose();
  };

  return (
    <aside className="inspector" aria-label="论文详情">
      <header className="inspector-head">
        <div>
          <div className="inspector-eyebrow">论文详情</div>
          <strong title={paper?.title}>{paper?.title || "正在载入…"}</strong>
        </div>
        <button className="icon-btn" aria-label="关闭论文详情" onClick={() => void close()}><X size={17} /></button>
      </header>

      {loading && <div className="inspector-state"><Loader2 className="spin" size={18} />正在读取论文资料…</div>}
      {error && !loading && <div className="error-box" role="alert">读取详情失败：{error}</div>}

      {paper && !loading && (
        <div className="inspector-body">
          <div className="inspector-meta">
            <button className="btn primary small" disabled={filling} onClick={() => void open()}><FileText size={15} />打开阅读</button>
            <span className="reading-state-group" role="group" aria-label="阅读状态">
              {([["unread", "未读"], ["reading", "在读"], ["read", "已读"]] as const).map(([key, label]) => (
                <button key={key} className={`reading-state ${key} ${fields.read_status === key ? "on" : ""}`} aria-pressed={fields.read_status === key} disabled={filling} onClick={() => change("read_status", key)}>{label}</button>
              ))}
            </span>
          </div>

          <section className="inspector-section">
            <div className="inspector-grid">
              {FIELDS.map((key) => (
                <label key={key} className={key === "title" || key === "authors" || key === "doi" || key === "arxiv" ? "span-2" : ""}>{LABELS[key]}
                  <input aria-label={`详情${LABELS[key]}`} value={fields[key] ?? ""} readOnly={filling} onChange={(e) => change(key, e.target.value)} />
                </label>
              ))}
            </div>
            <div className="inspector-links">
              {paper.doi && <a href={`https://doi.org/${paper.doi}`} target="_blank" rel="noopener noreferrer"><Link2 size={13} />DOI</a>}
              {paper.arxiv && <a href={`https://arxiv.org/abs/${paper.arxiv}`} target="_blank" rel="noopener noreferrer"><ExternalLink size={13} />arXiv</a>}
              {canRefreshMetadata && <button className="link" disabled={filling || conflicted} onClick={() => void fill()}><Wand2 size={12} />{filling ? "查询中…" : "自动补全资料"}</button>}
              {paper.citation_count != null && <span className="muted small">被引 {paper.citation_count.toLocaleString()} 次{paper.citation_source ? ` · ${paper.citation_source}` : ""}</span>}
            </div>
          </section>

          <section className="inspector-section">
            <label>一句话速记<input aria-label="详情一句话速记" maxLength={300} value={fields.short_note ?? ""} readOnly={filling} placeholder="用一句话记住这篇论文" onChange={(e) => change("short_note", e.target.value)} /></label>
            <label>摘要<textarea aria-label="详情摘要" rows={4} value={fields.abstract ?? ""} readOnly={filling} onChange={(e) => change("abstract", e.target.value)} /></label>
            <label>笔记<textarea aria-label="详情笔记" rows={4} value={fields.notes ?? ""} readOnly={filling} onChange={(e) => change("notes", e.target.value)} /></label>
          </section>

          <section className="inspector-section">
            <div className="inspector-section-title"><Tag size={14} />分类（目录）</div>
            <div className="pill-list">
              {rows.length === 0 && <span className="muted small">还没有分类</span>}
              {rows.map((row) => <label key={row.id} className={`pill ${categoryIds.includes(row.id) ? "on" : ""}`} title={row.path}>
                <input type="checkbox" checked={categoryIds.includes(row.id)} disabled={filling} onChange={() => toggleCategory(row.id)} />
                {categoryIds.includes(row.id) && <Check size={12} />}
                <span>{row.path}</span>
              </label>)}
            </div>
            <label>标签（逗号分隔）<input aria-label="详情标签" value={tags} readOnly={filling} placeholder="没有标签" onChange={(e) => changeTags(e.target.value)} /></label>
          </section>

          <section className="inspector-section">
            <div className="inspector-section-title"><FileText size={14} />附件版本</div>
            {versions.length === 0 && <p className="muted small">没有可用的 PDF 附件。</p>}
            {versions.map((item) => (
              <div className="version-row" key={item.id}>
                <span className={`version-kind ${item.kind}`}>{versionLabel(item)}</span>
                <span className="small muted">{item.pages} 页 · {(item.bytes / 1024 / 1024).toFixed(1)} MB</span>
                <button className="link" disabled={filling || item.available === false} onClick={() => void open(item)}>{item.available === false ? "文件不可用" : "阅读"}</button>
              </div>
            ))}
          </section>

          {saveError && <div className="error-box" role="alert">{saveError}</div>}
          <div className="inspector-actions">
            <span className="muted small" role="status">{saveState === "saving" ? "自动保存中…" : saveState === "saved" ? "已自动保存" : recovered ? "已恢复本机草稿" : dirty ? (draftStored ? "有未保存修改 · 已保留草稿" : "有未保存修改 · 无法写入草稿") : ""}</span>
            {conflicted && <button className="btn tiny" disabled={busy || filling} onClick={() => void reconcile()}>核对最新资料</button>}
            {dirty && saveError && <button className="btn tiny ghost" disabled={busy} onClick={() => void discard()}>放弃修改</button>}
            {dirty && saveError && draftStored && <button className="btn tiny" disabled={busy || filling} onClick={onKeepDraft}>保留草稿并关闭</button>}
            <button className="btn" onClick={() => void close()}>关闭</button>
            <button className="btn primary" disabled={busy || filling || !dirty || conflicted} onClick={() => void persist()}>{busy ? "保存中…" : "保存修改"}</button>
          </div>
        </div>
      )}
    </aside>
  );
}
