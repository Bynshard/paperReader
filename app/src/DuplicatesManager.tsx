import { useEffect, useMemo, useState } from "react";
import { CopyCheck, Loader2, X } from "lucide-react";
import ModalBackdrop from "./ModalBackdrop";
import { api } from "./api";

export type DuplicatePaperPreview = {
  id: string;
  title?: string;
  authors?: string;
  year?: string | null;
  venue?: string | null;
  tags?: number | string[] | null;
  abstract?: string | null;
  notes?: string | null;
};

export type DuplicateGroupPreview = {
  key: string;
  identity?: string;
  reason?: string;
  papers: DuplicatePaperPreview[];
};

type DuplicateApi = {
  findDuplicates?: () => Promise<DuplicateGroupPreview[] | { groups?: DuplicateGroupPreview[] }>;
  mergeDuplicateRecords?: (input: {
    primary_id: string;
    merge_ids: string[];
    fields: Record<string, string>;
  }) => Promise<{ merged?: number } | unknown>;
  trash?: (id: string) => Promise<unknown>;
};

const apiBridge = api as unknown as DuplicateApi;
const PAGE_SIZE = 50;
const FIELDS = [
  { key: "notes", label: "笔记", combineLabel: "合并全部笔记" },
  { key: "abstract", label: "摘要", combineLabel: "合并全部摘要" },
] as const;

type FieldKey = (typeof FIELDS)[number]["key"];

function fieldValue(paper: DuplicatePaperPreview, field: FieldKey): string {
  const value = paper[field];
  return typeof value === "string" ? value : "";
}

function displaySnippet(value: string): string {
  const compact = value.replace(/\s+/g, " ").trim();
  if (!compact) return "（空）";
  return compact.length > 110 ? `${compact.slice(0, 107)}…` : compact;
}

export default function DuplicatesManager({
  onMerged,
  onClose,
}: {
  onMerged?: (result?: unknown) => void;
  onClose?: () => void;
} = {}) {
  const [groups, setGroups] = useState<DuplicateGroupPreview[] | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState("");
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [preview, setPreview] = useState<Record<string, boolean>>({});
  const [selections, setSelections] = useState<Record<string, Partial<Record<FieldKey, string>>>>({});

  useEffect(() => {
    let alive = true;
    const load = async () => {
      if (typeof apiBridge.findDuplicates !== "function") throw new Error("当前客户端不支持查找重复论文");
      const result = await apiBridge.findDuplicates();
      const list = Array.isArray(result) ? result : Array.isArray(result?.groups) ? result.groups : [];
      if (!alive) return;
      setGroups(list);
      setSelections((current) => {
        const next = { ...current };
        for (const group of list) {
          const first = group.papers?.[0]?.id ?? "";
          const existing = next[group.key] ?? {};
          const init: Partial<Record<FieldKey, string>> = {};
          for (const field of FIELDS) init[field.key] = existing[field.key] ?? first;
          next[group.key] = init;
        }
        return next;
      });
    };
    void load().catch((reason: unknown) => {
      if (!alive) return;
      setGroups([]);
      setError((reason as Error)?.message || "查找重复论文失败");
    });
    return () => { alive = false; };
  }, []);

  const totalRecords = useMemo(
    () => (groups ?? []).reduce((sum, group) => sum + (group.papers?.length || 0), 0),
    [groups],
  );
  const visibleGroups = useMemo(() => (groups ?? []).slice(0, visibleCount), [groups, visibleCount]);

  const togglePreview = (group: DuplicateGroupPreview) => {
    setPreview((current) => ({ ...current, [group.key]: !current[group.key] }));
  };

  const setField = (key: string, field: FieldKey, value: string) => {
    setSelections((current) => ({
      ...current,
      [key]: { ...(current[key] ?? {}), [field]: value },
    }));
  };

  const merge = async (group: DuplicateGroupPreview) => {
    if (busy || !group.papers?.length) return;
    const primary = group.papers[0]!;
    const mergeIds = group.papers.slice(1).map((paper) => paper.id);
    if (!mergeIds.length) return;
    const chosen = selections[group.key] ?? {};
    const fields: Record<string, string> = {};
    for (const field of FIELDS) {
      const value = chosen[field.key];
      if (value && value !== primary.id) fields[field.key] = value;
    }
    setBusy(group.key);
    setError("");
    setStatus("");
    try {
      if (typeof apiBridge.mergeDuplicateRecords !== "function") throw new Error("当前客户端不支持合并重复记录");
      const result = await apiBridge.mergeDuplicateRecords({
        primary_id: primary.id,
        merge_ids: mergeIds,
        fields,
      });
      setStatus(`已合并 ${mergeIds.length} 条重复记录。`);
      setGroups((current) => (current ?? []).filter((item) => item.key !== group.key));
      onMerged?.(result);
    } catch (reason) {
      setError((reason as Error)?.message || "合并重复记录失败");
    } finally {
      setBusy("");
    }
  };

  return (
    <ModalBackdrop onClose={onClose ?? (() => undefined)} busy={!!busy}>
      <section className="modal duplicates-manager" onClick={(event) => event.stopPropagation()} aria-label="重复记录管理">
        <header className="modal-head">
          <div>
            <h2>合并重复记录</h2>
            <p className="muted small">逐组确认字段来源后再合并，避免丢失笔记或摘要。</p>
          </div>
          {onClose && <button type="button" className="icon-btn" aria-label="关闭重复记录管理" disabled={!!busy} onClick={onClose}><X size={18} /></button>}
        </header>

        {groups === null && <p className="muted small" role="status"><Loader2 className="spin" size={13} /> 正在查找重复记录…</p>}
        {groups && groups.length === 0 && <div className="tag-empty"><CopyCheck size={24} /><p>{error ? `查找失败：${error}` : "没有发现重复记录。"}</p></div>}
        {groups && groups.length > 0 && (
          <>
            <p className="muted small">共 {groups.length} 组疑似重复，涉及 {totalRecords} 条记录。</p>
            <div className="duplicate-list">
              {visibleGroups.map((group) => {
                const papers = group.papers || [];
                const primary = papers[0];
                const open = !!preview[group.key];
                const merging = busy === group.key;
                const chosen = selections[group.key] ?? {};
                return (
                  <article className="duplicate-group" key={group.key} data-group={group.key}>
                    <div className="duplicate-head">
                      <strong className="dup-identity">{group.identity || group.key}</strong>
                      {group.reason && <span className="muted small">{group.reason}</span>}
                      <span className="muted small">{papers.length} 条</span>
                    </div>
                    <div className="duplicate-papers">
                      {papers.map((paper, index) => (
                        <div className={`duplicate-row ${index === 0 ? "is-primary" : ""}`} key={paper.id}>
                          <span className="dup-title">{paper.title || paper.id}</span>
                          <span className="muted small">{paper.year || ""}</span>
                        </div>
                      ))}
                    </div>
                    <div className="duplicate-actions">
                      <button type="button" className="btn tiny" onClick={() => togglePreview(group)}>
                        {open ? "收起合并预览" : "打开合并预览"}
                      </button>
                    </div>
                    {open && (
                      <div className="duplicate-preview">
                        {FIELDS.map((field) => {
                          const currentValue = chosen[field.key] ?? primary?.id ?? "";
                          return (
                            <div className="duplicate-field" key={field.key}>
                              <label htmlFor={`dup-${group.key}-${field.key}`}>合并字段：{field.label}</label>
                              <select
                                id={`dup-${group.key}-${field.key}`}
                                aria-label={`字段 ${field.label} 取值`}
                                value={currentValue}
                                disabled={merging}
                                onChange={(event) => setField(group.key, field.key, event.target.value)}
                              >
                                {papers.map((paper) => (
                                  <option value={paper.id} key={paper.id}>
                                    {paper.title || paper.id}：{displaySnippet(fieldValue(paper, field.key))}
                                  </option>
                                ))}
                                <option value="all">
                                  {field.combineLabel}（{papers.map((paper) => displaySnippet(fieldValue(paper, field.key))).join(" / ")}）
                                </option>
                              </select>
                            </div>
                          );
                        })}
                        <div className="modal-actions">
                          <button type="button" className="btn tiny ghost" disabled={merging} onClick={() => togglePreview(group)}>取消</button>
                          <button type="button" className="btn primary tiny" disabled={merging || papers.length < 2} onClick={() => void merge(group)}>
                            {merging ? <><Loader2 className="spin" size={13} />合并中…</> : "确认合并"}
                          </button>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
            {(groups?.length ?? 0) > visibleGroups.length && (
              <button
                type="button"
                className="btn tiny"
                onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}
              >
                显示更多重复组（剩余 {(groups?.length ?? 0) - visibleGroups.length} 组）
              </button>
            )}
          </>
        )}

        {status && <p className="small dup-status" role="status">{status}</p>}
        {error && groups && groups.length > 0 && <p className="small error-box" role="alert">{error}</p>}
        <div className="modal-actions">
          {onClose && <button type="button" className="btn" disabled={!!busy} onClick={onClose}>关闭</button>}
        </div>
      </section>
    </ModalBackdrop>
  );
}
