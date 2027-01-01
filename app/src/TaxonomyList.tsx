import { useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import FloatingLayer from './FloatingLayer';
import { useConfirm } from './ConfirmDialog';
import { api } from './api';
import { isPaperDrag, readPaperDragData } from './drag';
import { tagColor } from './PaperTable';
import type { Tag } from './types';
import { cleanIpcError } from './errorHumanizer';

const TAG_COLORS = ['#f7ce4b', '#6fce93', '#64b2f2', '#ea7f77', '#8158a0', '#366ca0', '#97601f', '#4d6b34'];

export default function TaxonomyList({ items, selected, onSelect, label, onDropPapers, onChanged, onError, canManage = true }: {
  items: Tag[]; selected?: string; onSelect: (id: string, name: string) => void; label: string;
  onDropPapers?: (paperIds: string[], tagName: string) => void;
  onChanged?: () => void;
  canManage?: boolean;
  /** Surfaces a tag action failure as a toast instead of a native alert. */
  onError?: (message: string) => void;
}) {
  const askConfirm = useConfirm();
  const [error, setError] = useState("");
  const scroll = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ item: Tag; x: number; y: number } | null>(null);
  const [editing, setEditing] = useState<{ item: Tag; text: string } | null>(null);
  const rowHeight = window.matchMedia?.("(pointer: coarse)").matches ? 44 : 34;
  const virtual = useVirtualizer({ count: items.length, getScrollElement: () => scroll.current, estimateSize: () => rowHeight, overscan: 3, getItemKey: (i) => items[i].id });
  const run = (task: Promise<unknown>) => {
    setError("");
    void task.then(() => onChanged?.()).catch((failure) => {
      const message = cleanIpcError(failure);
      setError(message);
      onError?.(message);
    });
  };
  const closeMenu = () => { setMenu(null); setEditing(null); };
  const saveRename = () => {
    const value = editing?.text.trim();
    if (!editing || !value || value === editing.item.name) { setEditing(null); return; }
    const id = editing.item.id;
    setEditing(null); setMenu(null);
    run(api.tagRename(id, value));
  };
  const cycleColor = (tag: Tag) => {
    const current = tagColor(tag).toLowerCase();
    const index = TAG_COLORS.findIndex((color) => color.toLowerCase() === current);
    return TAG_COLORS[(index + 1) % TAG_COLORS.length];
  };
  return <div ref={scroll} className="taxonomy-list" aria-label={label} style={{ height: Math.min(204, items.length * rowHeight) }}>
    {error && <p className="error-box small" role="alert">{error}</p>}    <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
      {virtual.getVirtualItems().map((row) => {
        const item = items[row.index];
        return <button key={row.key}
          className={`nav-item small ${selected === item.id ? 'on' : ''} ${over === item.id ? 'drop-target' : ''}`} title={item.name}
          style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: rowHeight, transform: `translateY(${row.start}px)`, overflow: 'hidden', whiteSpace: 'nowrap' }}
          onClick={() => onSelect(item.id, item.name)}
          onDragOver={(event) => { if (!isPaperDrag(event.dataTransfer)) return; event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setOver(item.id); }}
          onDragLeave={() => setOver((current) => current === item.id ? null : current)}
          onDrop={(event) => { if (!isPaperDrag(event.dataTransfer)) return; event.preventDefault(); setOver(null); const ids = readPaperDragData(event.dataTransfer); if (ids.length) onDropPapers?.(ids, item.name); }}
          onContextMenu={canManage ? (event) => { event.preventDefault(); setMenu({ item, x: event.clientX, y: event.clientY }); } : undefined}>
          <span className="nav-label"><span className="tag-dot" style={{ background: tagColor(item) }} />{item.name}</span>
          {item.paper_count ? <span className="nav-count">{item.paper_count}</span> : null}
        </button>;
      })}
    </div>
    {canManage && menu && <FloatingLayer x={menu.x} y={menu.y} onClose={closeMenu} className="menu context-menu" label="标签操作">
      <div className="menu-head" title={menu.item.name}>{menu.item.name}</div>
      {editing ? <div className="taxonomy-editor">
        <input aria-label="标签名称" autoFocus value={editing.text}
          onChange={(event) => setEditing({ ...editing, text: event.target.value })}
          onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) { event.preventDefault(); saveRename(); } }} />
        <div className="row-actions"><button className="btn tiny primary" onClick={saveRename}>保存</button><button className="btn tiny" onClick={() => setEditing(null)}>取消</button></div>
      </div> : <>
        <button onClick={() => setEditing({ item: menu.item, text: menu.item.name })}>重命名标签</button>
        <button onClick={() => { const item = menu.item; closeMenu(); run(api.tagSetColor(item.id, cycleColor(item))); }}>切换颜色</button>
        <button className="danger" onClick={() => { const item = menu.item; closeMenu(); void askConfirm({
          title: `删除标签「${item.name}」？`,
          description: "只会解除论文与该标签的关联，不会删除论文。",
          confirmLabel: "删除标签",
          danger: true,
        }).then((ok) => { if (ok) run(api.tagDelete(item.id)); }); }}>删除标签</button>
      </>}
    </FloatingLayer>}
  </div>;
}
