import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ChevronDown, ChevronRight, Dot } from 'lucide-react';
import type { Category } from './types';
import { canParent, folderRows, type FolderRow } from './folders';
import { api } from './api';
import FloatingLayer from './FloatingLayer';
import { useConfirm } from './ConfirmDialog';
import { isCategoryDrag, isPaperDrag, readCategoryDragData, readPaperDragData, setCategoryDragData } from './drag';
import { cleanIpcError } from './errorHumanizer';
type Row = FolderRow & { paper_count?: number };

export default function FolderTree({ items, selected, onSelect, onDropPapers, onChanged, onError, canManage = true }: {
  items: Category[]; selected?: string; onSelect: (id: string, name: string) => void;
  onDropPapers?: (paperIds: string[], categoryId: string) => void;
  onChanged?: () => void;
  /** Surfaces a folder action failure as a toast instead of a native alert. */
  onError?: (message: string) => void;
  canManage?: boolean;
}) {
  const askConfirm = useConfirm();
  const [error, setError] = useState("");
  const [closed, setClosed] = useState<Set<string>>(new Set()), scroll = useRef<HTMLDivElement>(null);
  const rowRefs = useRef(new Map<string, HTMLDivElement>());
  const [over, setOver] = useState<string | null>(null);
  const [draggingCategory, setDraggingCategory] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ item: FolderRow; x: number; y: number } | null>(null);
  const [editor, setEditor] = useState<{ mode: "new" | "rename"; item: FolderRow; text: string } | null>(null);
  const allRows = useMemo(() => folderRows(items) as Row[], [items]);
  const rows = useMemo(() => { const visible: Row[] = []; let hiddenDepth: number | null = null; for (const row of allRows) { if (hiddenDepth !== null && row.depth > hiddenDepth) continue; hiddenDepth = null; visible.push(row); if (closed.has(row.id)) hiddenDepth = row.depth; } return visible; }, [allRows, closed]);
  const virtual = useVirtualizer({ count: rows.length, getScrollElement: () => scroll.current, estimateSize: () => 32, overscan: 3, getItemKey: (index) => rows[index].id });
  const changed = () => onChanged?.();
  const run = (task: Promise<unknown>) => {
    setError("");
    void task.then(changed).catch((failure) => {
      const message = cleanIpcError(failure);
      setError(message);
      onError?.(message);
    });
  };
  const closeMenu = () => { setMenu(null); setEditor(null); };
  const toggleClosed = (id: string) => setClosed((old) => {
    const next = new Set(old);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const focusRow = (id: string | null | undefined) => {
    if (!id) return;
    const index = rows.findIndex((row) => row.id === id);
    if (index >= 0) virtual.scrollToIndex(index, { align: "auto" });
    window.requestAnimationFrame(() => rowRefs.current.get(id)?.focus());
  };
  const handleRowKeyDown = (event: KeyboardEvent<HTMLDivElement>, item: Row) => {
    if (event.key === "Enter") {
      event.preventDefault();
      onSelect(item.id, item.path);
      return;
    }
    if (event.key === " ") {
      event.preventDefault();
      if (item.hasChildren) toggleClosed(item.id); else onSelect(item.id, item.path);
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const index = rows.findIndex((row) => row.id === item.id);
      const next = event.key === "ArrowDown" ? rows[index + 1] : rows[index - 1];
      focusRow(next?.id);
      return;
    }
    if (event.key === "ArrowRight" && item.hasChildren) {
      event.preventDefault();
      if (closed.has(item.id)) toggleClosed(item.id);
      else focusRow(rows.find((row) => row.parent_id === item.id)?.id);
      return;
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      if (item.hasChildren && !closed.has(item.id)) toggleClosed(item.id);
      else focusRow(rows.find((row) => row.id === item.parent_id)?.id);
    }
  };
  const saveEditor = () => {
    const value = editor?.text.trim();
    if (!editor || !value) return;
    const { mode, item } = editor;
    closeMenu();
    run(mode === "new" ? api.saveCategory({ name: value, parent_id: item.id }) : api.saveCategory({ id: item.id, name: value, parent_id: item.parent_id ?? null }));
  };
  const moveCategory = (categoryId: string, parentId: string | null) => {
    if (!categoryId || !canParent(items, parentId ?? "", categoryId)) {
      setError("不能把目录移动到自身或它的子目录中");
      return;
    }
    run(api.folderMove(categoryId, parentId));
  };
  const expandAll = () => setClosed(new Set());
  const collapseAll = () => setClosed(new Set(allRows.filter((row) => row.hasChildren).map((row) => row.id)));
  return <div ref={scroll} className="taxonomy-list folder-tree" role="tree" aria-label="论文目录" style={{ height: Math.min(336, Math.max(54, rows.length * 32 + 30)) }}>{error && <p className="error-box small" role="alert">{error}</p>}<div className={`folder-tree-actions${draggingCategory ? " category-drop-root" : ""}`} onDragOver={(event) => { if (!canManage || !isCategoryDrag(event.dataTransfer)) return; event.preventDefault(); event.dataTransfer.dropEffect = "move"; }} onDrop={(event) => { if (!canManage || !isCategoryDrag(event.dataTransfer)) return; event.preventDefault(); const id = draggingCategory || readCategoryDragData(event.dataTransfer); setDraggingCategory(null); moveCategory(id, null); }}><span className="muted small">{draggingCategory ? "松开移至根目录" : items.length ? `目录 · ${items.length}` : "暂无目录"}</span>{items.length > 0 && <span className="folder-bulk-actions"><button type="button" className="btn tiny ghost" aria-label="全部展开目录" onClick={expandAll}>全部展开</button><button type="button" className="btn tiny ghost" aria-label="全部折叠目录" onClick={collapseAll}>全部折叠</button></span>}</div><div role="none" style={{ height: virtual.getTotalSize(), position: 'relative' }}>{virtual.getVirtualItems().map((virtualRow) => { const item = rows[virtualRow.index]; return <div key={virtualRow.key} ref={(node) => { if (node) rowRefs.current.set(item.id, node); else rowRefs.current.delete(item.id); }} role="treeitem" tabIndex={0} draggable={canManage} aria-level={item.depth + 1} aria-selected={selected === item.id} aria-expanded={item.hasChildren ? !closed.has(item.id) : undefined}
    className={`folder-row ${selected === item.id ? 'on' : ''} ${over === item.id ? 'drop-target' : ''}`}
    style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: 32, transform: `translateY(${virtualRow.start}px)`, paddingLeft: Math.min(item.depth, 12) * 12 }}
    onKeyDown={(event) => handleRowKeyDown(event, item)}
    onDragStart={(event) => { if (!canManage) return; setCategoryDragData(event.dataTransfer, item.id); setDraggingCategory(item.id); }}
    onDragEnd={() => setDraggingCategory(null)}
    onDragOver={(event) => {
      if (isCategoryDrag(event.dataTransfer)) {
        const sourceId = draggingCategory || readCategoryDragData(event.dataTransfer);
        if (!canManage || !sourceId || !canParent(items, item.id, sourceId)) return;
        event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setOver(item.id); return;
      }
      if (!isPaperDrag(event.dataTransfer)) return; event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setOver(item.id);
    }}
    onDragLeave={() => setOver((current) => current === item.id ? null : current)}
    onDrop={(event) => { if (isCategoryDrag(event.dataTransfer)) { event.preventDefault(); setOver(null); const sourceId = draggingCategory || readCategoryDragData(event.dataTransfer); setDraggingCategory(null); moveCategory(sourceId, item.id); return; } if (!isPaperDrag(event.dataTransfer)) return; event.preventDefault(); setOver(null); const ids = readPaperDragData(event.dataTransfer); if (ids.length) onDropPapers?.(ids, item.id); }}
    onContextMenu={canManage ? (event) => { event.preventDefault(); setMenu({ item, x: event.clientX, y: event.clientY }); } : undefined}>
    <button tabIndex={-1} className="folder-toggle" disabled={!item.hasChildren} aria-label={`${closed.has(item.id) ? '展开' : '折叠'} ${item.path}`} onClick={() => toggleClosed(item.id)}>{item.hasChildren ? (closed.has(item.id) ? <ChevronRight size={14} /> : <ChevronDown size={14} />) : <Dot size={14} />}</button><button tabIndex={-1} className="folder-name" title={`${item.path}（包含子目录论文）`} onClick={() => onSelect(item.id, item.path)}>{item.name}</button>{item.paper_count ? <span className="nav-count folder-count">{item.paper_count}</span> : null}
  </div>; })}</div>
    {canManage && menu && <FloatingLayer x={menu.x} y={menu.y} onClose={closeMenu} className="menu context-menu" label="目录操作">
      <div className="menu-head" title={menu.item.path}>{menu.item.path}</div>
      {editor ? <div className="taxonomy-editor">
        <input aria-label={editor.mode === "new" ? "子目录名称" : "目录名称"} autoFocus value={editor.text}
          onChange={(event) => setEditor({ ...editor, text: event.target.value })}
          onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) { event.preventDefault(); saveEditor(); } }} />
        <div className="row-actions"><button className="btn tiny primary" onClick={saveEditor}>保存</button><button className="btn tiny" onClick={() => setEditor(null)}>取消</button></div>
      </div> : <>
        <button onClick={() => setEditor({ mode: "new", item: menu.item, text: "" })}>新建子目录</button>
        <button onClick={() => setEditor({ mode: "rename", item: menu.item, text: menu.item.name })}>重命名</button>
        <button disabled={!menu.item.parent_id} onClick={() => { const id = menu.item.id; closeMenu(); run(api.folderMove(id, null)); }}>移至根目录</button>
        <button className="danger" onClick={() => { const item = menu.item; closeMenu(); void askConfirm({
          title: `删除目录「${item.path}」？`,
          description: "其中的论文会保留并移到未分类，子目录会提升到上一级。",
          confirmLabel: "删除目录",
          danger: true,
        }).then((ok) => { if (ok) run(api.folderDelete(item.id)); }); }}>删除目录</button>
      </>}
    </FloatingLayer>}
  </div>;
}
