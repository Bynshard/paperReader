import ModalBackdrop from "./ModalBackdrop";
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Plus, Wand2, X } from "lucide-react";
import { api } from "./api";
import { useConfirm } from "./ConfirmDialog";
import { folderRows } from "./folders";
import type { Category, Paper, Tag } from "./types";
import { cleanIpcError } from "./errorHumanizer";

const TEXT_FIELDS = ["title", "authors", "year", "venue", "volume", "issue", "pages", "doi", "arxiv"] as const;
const TEXT_LABELS: Record<(typeof TEXT_FIELDS)[number], string> = { title: "标题", authors: "作者", year: "年份", venue: "期刊或会议", volume: "卷", issue: "期", pages: "页码", doi: "DOI", arxiv: "arXiv" };
const EDIT_KEYS = [...TEXT_FIELDS, "abstract", "notes", "read_status", "short_note"] as const;
const EDIT_LABELS: Record<string, string> = { ...TEXT_LABELS, abstract: "摘要", notes: "笔记", read_status: "阅读状态", short_note: "一句话速记" };

const splitTags = (value: string) => value.split(/[,，\n]/).map((tag) => tag.trim()).filter(Boolean);
const joinTags = (values: string[]) => values.join(", ");

type Snapshot = {
  revision: number;
  fields: Record<string, string>;
  tags: string[];
  categoryIds: string[];
};

function paperSnapshot(paper: Paper): Snapshot {
  return {
    revision: paper.updated_at,
    fields: Object.fromEntries(EDIT_KEYS.map((key) => [key, String((paper as unknown as Record<string, unknown>)[key] ?? "")])),
    tags: paper.tags.map((tag) => tag.name),
    categoryIds: paper.categories.map((category) => category.id).sort(),
  };
}

export default function PaperEditor({ paper, onSaved, onClose, desktopActions = true }: { paper: Paper; onSaved: (p: Paper) => void; onClose: () => void; desktopActions?: boolean }) {
  const confirm = useConfirm();
  const initial = useMemo(() => paperSnapshot(paper), [paper.id]);
  const [fields, setFields] = useState<Record<string, string>>(() => ({ ...initial.fields }));
  const [revision, setRevision] = useState(paper.updated_at);
  const [taxonomy, setTaxonomy] = useState<Category[]>([]);
  const [knownTags, setKnownTags] = useState<Tag[]>([]);
  const [ids, setIds] = useState(initial.categoryIds);
  const [tags, setTags] = useState(joinTags(initial.tags));
  const [category, setCategory] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [filling, setFilling] = useState(false);
  const [fillMessage, setFillMessage] = useState("");
  const [dirty, setDirty] = useState(false);
  const base = useRef<Snapshot>({
    revision: paper.updated_at,
    fields: { ...initial.fields },
    tags: [...initial.tags],
    categoryIds: [...initial.categoryIds],
  });
  const latest = useRef({ revision, fields, tags, ids, dirty, saving: false });
  latest.current = { revision, fields, tags, ids, dirty, saving: latest.current.saving };

  useEffect(() => {
    api.taxonomy().then((data) => { setTaxonomy(data.categories); setKnownTags(data.tags); }).catch((e) => setError(cleanIpcError(e)));
  }, []);

  const rows = useMemo(() => folderRows(taxonomy), [taxonomy]);
  const tagList = useMemo(() => splitTags(tags), [tags]);

  const set = (key: string, value: string) => {
    setFields((all) => ({ ...all, [key]: value }));
    setDirty(true);
  };
  const toggleCategory = (id: string) => {
    setIds((all) => all.includes(id) ? all.filter((value) => value !== id) : [...all, id].sort());
    setDirty(true);
  };
  const toggleTag = (name: string) => {
    setTags((all) => {
      const current = splitTags(all);
      return current.includes(name) ? joinTags(current.filter((tag) => tag !== name)) : joinTags([...current, name]);
    });
    setDirty(true);
  };

  const mergeScalar = (label: string, before: string, local: string, remote: string, conflicts: string[]) => {
    if (local === before) return remote;
    if (remote === before || remote === local) return local;
    conflicts.push(label);
    return local;
  };

  const fill = async () => {
    setFilling(true); setError(""); setFillMessage("");
    try {
      const fresh = await api.refreshMetadata(paper.id, false);
      const remote = paperSnapshot(fresh);
      const local: Snapshot = {
        revision,
        fields: { ...latest.current.fields },
        tags: splitTags(latest.current.tags),
        categoryIds: [...latest.current.ids].sort(),
      };
      const conflicts: string[] = [];
      const mergedFields = Object.fromEntries(EDIT_KEYS.map((key) => [
        key,
        mergeScalar(EDIT_LABELS[key] || key, base.current.fields[key] ?? "", local.fields[key] ?? "", remote.fields[key] ?? "", conflicts),
      ])) as Record<string, string>;
      const mergedTags = mergeScalar(
        "标签",
        joinTags([...base.current.tags].sort()),
        joinTags([...local.tags].sort()),
        joinTags([...remote.tags].sort()),
        conflicts,
      );
      const mergedIdsString = mergeScalar(
        "分类",
        [...base.current.categoryIds].sort().join("\u0000"),
        [...local.categoryIds].sort().join("\u0000"),
        [...remote.categoryIds].sort().join("\u0000"),
        conflicts,
      );
      const nextIds = mergedIdsString ? mergedIdsString.split("\u0000").filter(Boolean) : [];
      const nextTagsText = mergedTags;
      setFields(mergedFields);
      setTags(nextTagsText);
      setIds(nextIds);
      const mergedDiffers = EDIT_KEYS.some((key) => (mergedFields[key] ?? "") !== (remote.fields[key] ?? ""))
        || joinTags(splitTags(nextTagsText)) !== joinTags([...remote.tags].sort())
        || [...nextIds].sort().join("\u0000") !== [...remote.categoryIds].sort().join("\u0000");
      setDirty(mergedDiffers);
      if (conflicts.length) {
        setRevision(base.current.revision);
        setError(`同一项资料已在其他位置修改：${conflicts.join("、")}。已保留本机文本，请核对后再保存。`);
      } else {
        base.current = { revision: remote.revision, fields: { ...remote.fields }, tags: [...remote.tags], categoryIds: [...remote.categoryIds] };
        setRevision(remote.revision);
      }
      setFillMessage(fresh.updated_fields?.length ? `已补全：${fresh.updated_fields.join("、")}（${fresh.metadata_source}）` : "字段已是最新，没有可补全内容");
    } catch (e) {
      setError(cleanIpcError(e));
    } finally {
      setFilling(false);
    }
  };

  const saveCurrent = async (): Promise<boolean> => {
    if (latest.current.saving) return false;
    latest.current.saving = true;
    setBusy(true); setError("");
    try {
      const fresh = await api.savePaper({
        paper_id: paper.id,
        expected_updated_at: latest.current.revision,
        fields: { ...latest.current.fields },
        category_ids: [...latest.current.ids],
        tags: splitTags(latest.current.tags),
      });
      const saved = paperSnapshot(fresh);
      base.current = { revision: fresh.updated_at, fields: { ...saved.fields }, tags: [...saved.tags], categoryIds: [...saved.categoryIds] };
      setRevision(fresh.updated_at);
      setDirty(false);
      latest.current.dirty = false;
      onSaved(fresh);
      return true;
    } catch (e) {
      setError(cleanIpcError(e));
      return false;
    } finally {
      latest.current.saving = false;
      setBusy(false);
    }
  };

  useEffect(() => {
    const off = api.onFlushDrafts?.(async () => {
      if (!latest.current.dirty && !error) return true;
      return saveCurrent();
    });
    return () => { off?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const save = async () => {
    if (busy || filling) return;
    await saveCurrent();
  };
  const create = async () => {
    setBusy(true); setError("");
    try {
      const item = await api.addCategory(category.trim());
      setTaxonomy((old) => [...old, item]);
      setIds((old) => [...old, item.id]);
      setDirty(true);
      setCategory("");
    } catch (e) {
      setError(cleanIpcError(e));
    } finally {
      setBusy(false);
    }
  };
  const close = async () => {
    if (busy || filling) return;
    const hasEdits = dirty ||
      Object.keys(fields).some((key) => fields[key] !== base.current.fields[key]) ||
      ids.length !== base.current.categoryIds.length || base.current.categoryIds.some((item) => !ids.includes(item)) ||
      tagList.length !== base.current.tags.length || base.current.tags.some((item) => !tagList.includes(item)) || !!category.trim();
    if (!hasEdits || await confirm({
      title: "放弃未保存的论文资料？", description: "标题、笔记及其他未保存的修改将丢失。",
      confirmLabel: "放弃修改", cancelLabel: "继续编辑", danger: true,
    })) onClose();
  };

  return (
    <ModalBackdrop onClose={() => void close()} busy={busy || filling}>
      <form className="modal paper-editor" role="dialog" aria-modal="true" aria-label="编辑论文资料" onClick={(event) => event.stopPropagation()} onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <header className="modal-head">
          <div>
            <h2>编辑论文资料</h2>
            <p className="muted small">逐项修改，保存后立即写入本地论文库。</p>
          </div>
          <button type="button" className="icon-btn" aria-label="关闭编辑" disabled={busy || filling} onClick={() => void close()}><X size={18} /></button>
        </header>

        {Array.isArray(paper.source_urls) && paper.source_urls.some((url) => /^https?:\/\//i.test(url)) && (
          <section className="source-urls" role="region" aria-label="论文来源网页">
            <h3>论文来源网页</h3>
            <ul>
              {paper.source_urls.filter((url) => /^https?:\/\//i.test(url)).map((url) => (
                <li key={url}><a href={url} target="_blank" rel="noopener noreferrer">{url}</a></li>
              ))}
            </ul>
          </section>
        )}
        {desktopActions && <div className="editor-toolbar">
          <button type="button" className="btn tiny" disabled={filling} onClick={() => void fill()}><Wand2 size={13} />{filling ? "正在查询…" : "通过 DOI / arXiv 自动补全"}</button>
          {fillMessage && <span className="muted small" role="status">{fillMessage}</span>}
        </div>}

        <div className="editor-grid">
          <label className="span-2">标题<input aria-label="标题" required value={fields.title} onChange={(e) => set("title", e.target.value)} /></label>
          <label className="span-2">作者<input aria-label="作者" value={fields.authors} onChange={(e) => set("authors", e.target.value)} /></label>
          <label>年份<input aria-label="年份" inputMode="numeric" value={fields.year} onChange={(e) => set("year", e.target.value)} /></label>
          <label>期刊或会议<input aria-label="期刊或会议" value={fields.venue} onChange={(e) => set("venue", e.target.value)} /></label>
          <label>卷<input aria-label="卷" value={fields.volume} onChange={(e) => set("volume", e.target.value)} /></label>
          <label>期<input aria-label="期" value={fields.issue} onChange={(e) => set("issue", e.target.value)} /></label>
          <label>页码<input aria-label="页码" value={fields.pages} onChange={(e) => set("pages", e.target.value)} /></label>
          <label>DOI<input aria-label="DOI" className="mono" value={fields.doi} onChange={(e) => set("doi", e.target.value)} /></label>
          <label>arXiv<input aria-label="arXiv" className="mono" value={fields.arxiv} onChange={(e) => set("arxiv", e.target.value)} /></label>
          <label>阅读状态
            <select aria-label="阅读状态" value={fields.read_status} onChange={(e) => set("read_status", e.target.value)}>
              <option value="unread">未读</option><option value="reading">在读</option><option value="read">已读</option>
            </select>
          </label>
          <label>一句话速记<input aria-label="一句话速记" maxLength={300} placeholder="用一句话记住这篇论文的贡献或用途" value={fields.short_note} onChange={(e) => set("short_note", e.target.value)} /></label>
        </div>

        <fieldset className="pill-field" aria-label="论文分类">
          <legend>分类</legend>
          <div className="pill-list">
            {rows.length === 0 && <span className="muted small">{desktopActions ? "还没有分类，可在下方新建。" : "可在桌面端新建目录。"}</span>}
            {rows.map((row) => (
              <label key={row.id} className={`pill ${ids.includes(row.id) ? "on" : ""}`} title={row.path}>
                <input type="checkbox" checked={ids.includes(row.id)} onChange={() => toggleCategory(row.id)} />
                {ids.includes(row.id) && <Check size={12} />}
                <span>{row.path}</span>
              </label>
            ))}
          </div>
          {desktopActions && <div className="pill-create">
            <input aria-label="新分类" value={category} onChange={(e) => setCategory(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) {
                  e.preventDefault();
                  if (!busy && category.trim()) void create();
                }
              }}
              placeholder="新建分类" />
            <button type="button" className="btn tiny" disabled={busy || !category.trim()} onClick={() => void create()}><Plus size={13} />新建</button>
          </div>}
        </fieldset>

        <fieldset className="pill-field" aria-label="标签选择">
          <legend>标签</legend>
          <label className="field">标签（逗号分隔）<input aria-label="论文标签" value={tags} onChange={(e) => { setTags(e.target.value); setDirty(true); }} placeholder="例如：强化学习, 待读" /></label>
          <div className="pill-list">
            {knownTags.map((tag) => (
              <label key={tag.id} className={`pill ${tagList.includes(tag.name) ? "on" : ""}`}>
                <input type="checkbox" checked={tagList.includes(tag.name)} onChange={() => toggleTag(tag.name)} />
                {tagList.includes(tag.name) && <Check size={12} />}
                <span>#{tag.name}</span>
              </label>
            ))}
            {knownTags.length === 0 && <span className="muted small">输入后保存即可创建标签。</span>}
          </div>
        </fieldset>

        <div className="editor-grid">
          <label className="span-2">摘要<textarea aria-label="论文摘要" rows={3} value={fields.abstract} onChange={(e) => set("abstract", e.target.value)} /></label>
          <label className="span-2">笔记<textarea aria-label="论文笔记" rows={5} value={fields.notes} onChange={(e) => set("notes", e.target.value)} /></label>
        </div>

        {error && <p className="error-box" role="alert">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="btn" disabled={busy || filling} onClick={() => void close()}>取消</button>
          <button className="btn primary" type="submit" disabled={busy || filling}>{busy ? "保存中…" : "保存资料"}</button>
        </div>
      </form>
    </ModalBackdrop>
  );
}
