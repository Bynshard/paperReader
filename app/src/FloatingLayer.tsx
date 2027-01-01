import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { resolveAnchorRectPopoverPosition, type AnchorRect, type PopoverPlacement } from "./popoverPosition";
import { hasOpenDialog } from "./ModalBackdrop";

type Placement = "below" | "above" | "auto";

type Props = {
  /** Viewport coordinates of the anchor (usually the centre of the trigger). */
  x: number;
  y: number;
  placement?: Placement;
  gap?: number;
  /** Keep the layer below this viewport Y (e.g. under a fixed header). */
  boundsTop?: number;
  /**
   * Rect of the text/trigger this layer belongs to.  When supplied, placement is
   * resolved once by `resolveAnchorRectPopoverPosition` against the layer's real
   * measured size (right → left → below → above, zero overlap first).  This is
   * what keeps selection toolbars and quick-answer bubbles from covering the
   * selected line — and avoids a second "flip" pass on top of a pre-computed
   * position (Batch G3/G4 regression).
   */
  anchorRect?: AnchorRect;
  panelRef?: React.MutableRefObject<HTMLDivElement | null>;
  avoid?: React.RefObject<HTMLElement>;
  className?: string;
  label?: string;
  /** Element that toggles the layer; pointerdowns inside it are not treated as "outside". */
  ignore?: RefObject<HTMLElement | null>;
  onClose?: (event?: PointerEvent) => void;
  children: ReactNode;
};

/** Viewport-clamped floating surface (menus, popovers, selection toolbars). */
export default function FloatingLayer({ x, y, placement = "auto", gap = 8, boundsTop = 10, anchorRect, panelRef, avoid, className = "", label, ignore, onClose, children }: Props) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [ready, setReady] = useState(false);
  const [position, setPosition] = useState({ left: x, top: y });
  const [side, setSide] = useState<PopoverPlacement>(placement === "above" ? "above" : "below");

  // A rect is compared by value: callers may pass a fresh object every render.
  const anchorKey = anchorRect
    ? `${anchorRect.left}:${anchorRect.top}:${anchorRect.width}:${anchorRect.height}`
    : "";

  const positionPanel = useCallback(() => {
    const element = ref.current;
    if (!element) return;
    const rect = element.getBoundingClientRect();
    const pad = 10;
    const topBound = Math.max(pad, boundsTop);
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;

    if (anchorRect) {
      // One authoritative placement pass using the panel's real size.  The
      // returned coordinates are final: no second "flip when close to the
      // bottom" heuristic can push the card back over the selection.  jsdom /
      // pre-layout renders report 0×0, so keep a conservative estimate rather
      // than letting an empty panel pick the "right" slot by accident.
      const panelWidth = rect.width || 220;
      const panelHeight = rect.height || 120;
      const obstruction = avoid?.current?.getBoundingClientRect();
      const target = obstruction?.height && obstruction.width ? {
        left: anchorRect.left,
        top: Math.min(anchorRect.top, obstruction.top),
        width: anchorRect.width,
        height: Math.max(anchorRect.top + anchorRect.height, obstruction.bottom) - Math.min(anchorRect.top, obstruction.top),
      } : anchorRect;
      const resolved = resolveAnchorRectPopoverPosition({
        anchorRect: target,
        panelWidth,
        panelHeight,
        viewportWidth: vw,
        viewportHeight: vh,
        boundsTop: topBound,
        margin: pad,
        gap,
      });
      setSide(resolved.placement);
      setPosition({ left: resolved.left, top: resolved.top });
      setReady(true);
      return;
    }

    let place: Exclude<Placement, "auto"> = placement === "auto" ? (y > vh * 0.62 ? "above" : "below") : placement;
    let top = place === "below" ? y + gap : y - rect.height - gap;
    if (place === "below" && top + rect.height > vh - pad && y - rect.height - gap > topBound) { place = "above"; top = y - rect.height - gap; }
    if (place === "above" && top < topBound) { place = "below"; top = y + gap; }
    const left = Math.min(Math.max(pad, x - rect.width / 2), Math.max(pad, vw - rect.width - pad));
    top = Math.min(Math.max(topBound, top), Math.max(topBound, vh - rect.height - pad));
    setSide(place);
    setPosition({ left, top });
    setReady(true);
  }, [x, y, placement, gap, boundsTop, anchorKey, avoid]);

  useLayoutEffect(() => { positionPanel(); }, [positionPanel]);

  // Re-run positioning whenever the panel's real content size changes (e.g. a
  // streaming AI answer grows the card, or an expanding annotation textarea /
  // context preview changes its height).  Throttled to one pass per frame.
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => positionPanel());
    });
    observer.observe(element);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [positionPanel]);

  useEffect(() => {
    if (!onClose) return;
    const down = (event: PointerEvent) => {
      const target = event.target as Node;
      if (ref.current?.contains(target)) return;
      if (ignore?.current?.contains(target)) return;
      // A modal dialog is open: an outside click belongs to that dialog, not
      // this floating surface — unless this layer itself lives inside it.
      if (hasOpenDialog() && !ref.current?.closest('[role="dialog"][aria-modal="true"], [role="alertdialog"], .modal-backdrop')) return;
      onClose(event);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (event.isComposing || event.keyCode === 229) return;
      if (hasOpenDialog() && !ref.current?.closest('[role="dialog"][aria-modal="true"], [role="alertdialog"], .modal-backdrop')) return;
      event.stopPropagation();
      onClose();
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [onClose, ignore]);

  return createPortal(
    <div
      ref={(element) => {
        ref.current = element;
        if (panelRef) panelRef.current = element;
      }}
      className={`floating-layer ${className}`}
      data-side={side}
      role="dialog"
      aria-label={label}
      style={{ left: position.left, top: position.top, visibility: ready ? "visible" : "hidden" }}
    >
      {children}
    </div>,
    document.body,
  );
}
