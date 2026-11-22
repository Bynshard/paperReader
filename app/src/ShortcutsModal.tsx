import { useEffect } from "react";
import { Keyboard, X } from "lucide-react";

/**
 * Batch G7 · C09: the `?` keyboard cheat-sheet.
 *
 * Two columns (文献库 / 阅读器) rendered as real `<kbd>` chips. Escape and a
 * backdrop click close it; Escape is captured before the reader's own handler
 * so closing the sheet never also exits 框选 / 禅模式 in the same keystroke.
 */
export type ShortcutItem = { keys: string[]; label: string };
export type ShortcutGroup = { title: string; items: ShortcutItem[] };

export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  {
    title: "文献库",
    items: [
      { keys: ["Ctrl", "K"], label: "打开命令面板 / 快速切换" },
      { keys: ["Ctrl", "N"], label: "导入新的 PDF" },
      { keys: ["Ctrl", "F"], label: "在文献列表中检索" },
      { keys: ["Space"], label: "预览选中文献" },
      { keys: ["Delete"], label: "移入废纸篓" },
      { keys: ["?"], label: "打开本快捷键面板" },
    ],
  },
  {
    title: "阅读器",
    items: [
      { keys: ["W"], label: "适配页宽" },
      { keys: ["R"], label: "向右旋转 90°" },
      { keys: ["H"], label: "抓手平移工具" },
      { keys: ["Space"], label: "按住临时抓手" },
      { keys: ["F"], label: "禅模式（专注阅读）" },
      { keys: ["Esc"], label: "退出禅模式 / 框选 / 关闭浮层" },
      { keys: ["Ctrl", "F"], label: "文内查找" },
      { keys: ["Alt", "←"], label: "阅读回溯（上一位置）" },
      { keys: ["Alt", "→"], label: "阅读回溯（下一位置）" },
      { keys: ["Ctrl", "W"], label: "关闭当前标签页" },
      { keys: ["?"], label: "打开本快捷键面板" },
    ],
  },
];

type Props = {
  open: boolean;
  onClose: () => void;
  /** Override the sheet contents (tests / future library-only sheet). */
  groups?: readonly ShortcutGroup[];
};

export default function ShortcutsModal({ open, onClose, groups = SHORTCUT_GROUPS }: Props) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      // Capture phase first: stop the reader from also acting on this Escape.
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="shortcuts-backdrop" onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="shortcuts-modal" role="dialog" aria-modal="true" aria-label="键盘快捷键">
        <header className="shortcuts-head">
          <Keyboard size={16} aria-hidden="true" />
          <strong>键盘快捷键</strong>
          <span className="muted small">按 ? 随时打开 · Esc 关闭</span>
          <button type="button" className="icon-btn" aria-label="关闭快捷键面板" title="关闭快捷键面板（Esc）" onClick={onClose}><X size={14} /></button>
        </header>
        <div className="shortcuts-columns">
          {groups.map((group) => (
            <section key={group.title} className="shortcuts-group" aria-label={group.title}>
              <h4>{group.title}</h4>
              <ul>
                {group.items.map((item) => (
                  <li key={`${group.title}:${item.label}`}>
                    <span className="shortcut-keys">{item.keys.map((key) => <kbd key={key}>{key}</kbd>)}</span>
                    <span className="shortcut-label">{item.label}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        <p className="shortcuts-foot muted small">输入框内不会触发单键快捷键；Ctrl+R 保留给页面重新加载，旋转请用单键 R。</p>
      </div>
    </div>
  );
}
