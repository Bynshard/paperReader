import ModalBackdrop from "./ModalBackdrop";
import { useEffect, useMemo, useState } from "react";
import { Palette, Tag, Trash2 } from "lucide-react";
import { api } from "./api";
import { useConfirm } from "./ConfirmDialog";
import type { Tag as TagType } from "./types";
import { cleanIpcError } from "./errorHumanizer";

const SWATCHES = ["#256353", "#8158a0", "#366ca0", "#97601f", "#9a4d63", "#4d6b34", "#a63b32", "#6b7076"];

/** Rename, recolor and delete tags without touching the papers themselves. */
export default function TagManager({ tags, onChanged, onClose, onSelectTag }: { tags: TagType[]; onChanged: () => Promise<void>; onClose: () => void; onSelectTag?: (name: string) => void }) {
  const askConfirm = useConfirm();
  const [filter, setFilter] = useState("");
  const [newTag, setNewTag] = useState("");
  const [selected, setSelected] = useState<string>("");
  const [name, setName] = useState("");
  const [color, setColor] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const visible = useMemo(() => tags.filter((tag) => tag.name.toLowerCase().includes(filter.trim().toLowerCase())), [tags, filter]);
  const current = tags.find((tag) => tag.id === selected);

  useEffect(() => {
    setName(current?.name || "");
    setColor(current?.color || "");
    setError("");
  }, [selected, current?.name, current?.color]);

  const run = async (action: () => Promise<string | void>, done: string) => {
    setBusy(true); setError(""); setMessage("");
    try { const detail = await action(); setMessage(detail || done); }
    catch (e) { setError(cleanIpcError(e)); }
    finally {
      try { await onChanged(); } catch { /* refresh failure must not hide the action result */ }
      setBusy(false);
    }
  };
  const save = () => {
    if (!current) return;
    const value = name.trim();
    if (!value) { setError("标签名称不能为空"); setMessage(""); return; }
    const renamed = value !== current.name;
    const recolored = (color || "") !== (current.color || "");
    if (!renamed && !recolored) { setError(""); setMessage(""); return; }
    void run(async () => {
      if (renamed) await api.tagRename(current.id, value);
      if (recolored) await api.tagSetColor(current.id, color);
    }, "标签已更新");
  };
  const remove = () => {
    if (!current) return;
    void askConfirm({
      title: `删除标签「${current.name}」？`,
      description: "只会解除论文与该标签的关联，不会删除论文。",
      confirmLabel: "删除标签",
      danger: true,
    }).then((ok) => {
      if (!ok) return;
      void run(async () => {
        const result = await api.tagDelete(current.id);
        setSelected("");
        return `标签已删除，${result.papers_unassigned} 篇论文解除关联`;
      }, "标签已删除");
    });
  };
  const removeAll = () => {
    if (!tags.length) return;
    void askConfirm({
      title: `删除全部 ${tags.length} 个标签？`,
      description: "只会解除所有论文与标签的关联，不会删除论文。这个操作不可撤销。",
      confirmLabel: "删除全部标签",
      danger: true,
    }).then((ok) => {
      if (!ok) return;
      void run(async () => {
        for (const tag of tags) await api.tagDelete(tag.id);
        setSelected("");
        return `已删除 ${tags.length} 个标签`;
      }, "标签已删除");
    });
  };
  const create = () => {
    const value = newTag.trim();
    if (!value) return;
    void run(async () => { await api.tagCreate(value); setNewTag(""); return `标签「${value}」已创建`; }, "标签已创建");
  };

  return <ModalBackdrop onClose={onClose} busy={busy}>
    <section className="modal tag-manager" onClick={(event) => event.stopPropagation()} aria-label="管理标签">
      <header className="modal-head">
        <div><h2>管理标签</h2><p className="muted small">重命名、改色、索引论文或删除标签；删除只解除论文关联。</p></div>
        <button className="btn tiny danger" disabled={!!busy || tags.length === 0} onClick={removeAll}><Trash2 size={13} />全部删除</button>
        <button className="icon-btn" aria-label="关闭标签管理" disabled={!!busy} onClick={onClose}>×</button>
      </header>
      <div className="tag-manager-body">
        <div className="tag-list">
          <div className="tag-create"><input aria-label="新标签名称" placeholder="新建标签…" autoFocus value={newTag} disabled={busy} onChange={(event) => setNewTag(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) { event.preventDefault(); create(); } }} /><button className="btn tiny" disabled={busy || !newTag.trim()} onClick={create}>新建</button></div>
          <input aria-label="筛选标签" placeholder="筛选标签…" value={filter} onChange={(event) => setFilter(event.target.value)} />
          <div className="tag-list-scroll">
            {visible.length === 0 && <p className="muted small">没有匹配的标签。</p>}
            {visible.map((tag) => <button key={tag.id} className={`tag-list-row ${selected === tag.id ? "on" : ""}`} onClick={() => setSelected(tag.id)}>
              <span className="tag-color" style={{ background: tag.color || "#c9c6bb" }} />
              <span className="tag-name">{tag.name}</span>
              <Tag size={13} />
            </button>)}
          </div>
        </div>
        <div className="tag-editor">
          {!current && <div className="tag-empty"><Palette size={22} /><p>从左侧选择一个标签进行编辑。</p></div>}
          {current && <>
            <label>标签名称<input aria-label="标签名称" value={name} maxLength={40} onChange={(event) => setName(event.target.value)} /></label>
            <div className="tag-swatches" role="group" aria-label="标签颜色">
              {SWATCHES.map((value) => <button key={value} className={`swatch ${color === value ? "on" : ""}`} style={{ background: value }} aria-label={`使用颜色 ${value}`} onClick={() => setColor(value)} />)}
              <button className={`swatch clear ${color ? "" : "on"}`} aria-label="清除颜色" onClick={() => setColor("")}>无</button>
            </div>
            <p className="muted small">颜色会显示在论文标签胶囊上，保存后立即生效。</p>
            <div className="row-actions">
              <button className="btn primary" disabled={busy} onClick={save}>保存标签</button>
              {onSelectTag && <button className="btn" disabled={busy} onClick={() => { onSelectTag(current.name); onClose(); }}>查看该标签论文</button>}
              <button className="btn danger" disabled={busy} onClick={remove}><Trash2 size={13} />删除标签</button>
            </div>
          </>}
        </div>
      </div>
      {error && <p className="error-box" role="alert">{error}</p>}
      {message && <p className="report-box" role="status">{message}</p>}
    </section>
  </ModalBackdrop>;
}
