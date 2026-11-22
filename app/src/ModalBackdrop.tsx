import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";

const visibleBackdrop = ":is(.modal-backdrop, .confirm-overlay, .shortcuts-backdrop):not([hidden] *)";

export function hasOpenDialog() {
  return document.querySelector(visibleBackdrop) !== null;
}

function topBackdrop() {
  const overlays = Array.from(document.querySelectorAll<HTMLElement>(visibleBackdrop));
  return overlays.filter((overlay) => overlay.classList.contains("confirm-overlay")).at(-1) ?? overlays.at(-1);
}

function tabStops(backdrop: HTMLElement) {
  return Array.from(backdrop.querySelectorAll<HTMLElement>("button, a[href], input, select, textarea, summary, [tabindex], [contenteditable='true']"))
    .filter((element) => element.tabIndex >= 0 && !element.matches(":disabled, input[type='hidden']") &&
      !element.closest("[hidden], [inert]") && element.closest(visibleBackdrop) === backdrop &&
      getComputedStyle(element).visibility !== "hidden" && element.getClientRects().length > 0);
}

export default function ModalBackdrop({ children, onClose, busy = false, className = "modal-backdrop" }: {
  children: ReactNode;
  onClose: () => void;
  busy?: boolean;
  className?: string;
}) {
  const backdrop = useRef<HTMLDivElement>(null);
  const pointerStartedOutside = useRef(false);
  const pointerEndedOutside = useRef(false);

  useLayoutEffect(() => {
    const panel = backdrop.current;
    if (!panel || topBackdrop() !== panel) return;
    const previous = document.activeElement;
    if (!panel.contains(previous)) (tabStops(panel)[0] ?? panel).focus();
    return () => {
      queueMicrotask(() => {
        if (panel.isConnected || !(previous instanceof HTMLElement) || !previous.isConnected) return;
        const top = topBackdrop();
        if (!top || top.contains(previous)) previous.focus();
      });
    };
  }, []);

  useEffect(() => {
    const keyDown = (event: KeyboardEvent) => {
      const panel = backdrop.current;
      if (!panel || topBackdrop() !== panel || event.isComposing || event.keyCode === 229) return;
      if (event.key === "Tab" && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const stops = tabStops(panel);
        const current = stops.indexOf(document.activeElement as HTMLElement);
        if (current === -1 || (event.shiftKey ? current === 0 : current === stops.length - 1)) {
          event.preventDefault();
          ((event.shiftKey ? stops.at(-1) : stops[0]) ?? panel).focus();
        }
        return;
      }
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!busy) onClose();
    };
    window.addEventListener("keydown", keyDown, true);
    return () => window.removeEventListener("keydown", keyDown, true);
  }, [busy, onClose]);

  return <div
    ref={backdrop}
    className={className}
    tabIndex={-1}
    onPointerDown={(event) => {
      pointerStartedOutside.current = event.target === event.currentTarget;
      pointerEndedOutside.current = false;
    }}
    onPointerUp={(event) => { pointerEndedOutside.current = event.target === event.currentTarget; }}
    onPointerCancel={() => { pointerStartedOutside.current = false; pointerEndedOutside.current = false; }}
    onClick={(event) => {
      const outside = pointerStartedOutside.current && pointerEndedOutside.current && event.target === event.currentTarget;
      pointerStartedOutside.current = false;
      if (outside && !busy) onClose();
    }}
  >
    {children}
  </div>;
}
