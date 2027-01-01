import { Keyboard, X } from "lucide-react";
import ModalBackdrop from "./ModalBackdrop";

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
      { keys: ["Ctrl", "K"], label: "聚焦论文搜索" },
      { keys: ["/"], label: "聚焦论文搜索" },
      { keys: ["Space"], label: "预览选中文献" },
      { keys: ["↑", "↓"], label: "上下移动预览文献" },
      { keys: ["Enter"], label: "打开当前预览文献" },
      { keys: ["Ctrl", "A"], label: "全选当前页论文" },
      { keys: ["Ctrl", "Shift", "C"], label: "复制 GB/T 7714 引用" },
      { keys: ["Delete"], label: "移入回收站" },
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
      { keys: ["J", "K"], label: "下一页 / 上一页" },
      { keys: ["Home", "End"], label: "跳到首页 / 末页" },
      { keys: ["+", "-"], label: "放大 / 缩小" },
      { keys: ["Ctrl", "0"], label: "恢复适应页宽" },
      { keys: ["Alt", "拖拽"], label: "追加多个框选片段" },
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
  if (!open) return null;
  return (
    <ModalBackdrop className="shortcuts-backdrop" onClose={onClose}>
      <div className="modal shortcuts-modal" role="dialog" aria-modal="true" aria-label="键盘快捷键">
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
                  <li key={`${group.title}:${item.label}:${item.keys.join("+")}`}>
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
    </ModalBackdrop>
  );
}
