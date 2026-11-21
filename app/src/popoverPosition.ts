/**
 * Zero-overlap floating panel placement (Batch G3 · C05).
 *
 * Ported from `work/PaperQuay/src/features/reader/readerSelectionQuickActions.tsx`
 * (`resolveAnchorRectPopoverPosition`, L58-L127) as a dependency-free pure
 * module: no DOM access, no React, no Tailwind — just the geometry that keeps a
 * selection toolbar / quick-answer bubble from covering the text the reader
 * just selected.
 *
 * Candidate order is right → left → below → above. Every candidate is clamped
 * into the viewport, then scored by (1) how much of it overlaps the anchor rect
 * and (2) how far the clamp had to move it; the first candidate with the
 * smallest overlap wins, ties broken by clamp distance and then by priority.
 */

/** A viewport-space rectangle, e.g. `Range#getBoundingClientRect()`. */
export type AnchorRect = { left: number; top: number; width: number; height: number };

/** Which side of the anchor the panel ended up on (useful for arrows/CSS). */
export type PopoverPlacement = "right" | "left" | "below" | "above";

export type PopoverPositionInput = {
  /** Rect of the selected text (or of the trigger button for an anchored menu). */
  anchorRect: AnchorRect;
  panelWidth: number;
  panelHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  /** Keep the panel below this viewport Y, e.g. the fixed reader header. */
  boundsTop?: number;
  /** Minimum distance to every viewport edge. Defaults to 16px. */
  margin?: number;
  /** Distance between the anchor rect and the panel. Defaults to 12px. */
  gap?: number;
};

export type PopoverPosition = {
  left: number;
  top: number;
  placement: PopoverPlacement;
  /** Area of the panel that still covers the anchor rect (usually 0). */
  overlapArea: number;
  /** How far the chosen candidate had to move to stay on screen. */
  clampDistance: number;
};

export const POPOVER_VIEWPORT_MARGIN = 16;
export const POPOVER_ANCHOR_GAP = 12;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function finiteOr(value: number | undefined, fallback: number): number {
  return isFiniteNumber(value) ? value : fallback;
}

/** Drops a rect built from `undefined`/`NaN` numbers (detached ranges, SSR). */
export function normalizeAnchorRect(rect: AnchorRect | null | undefined): AnchorRect | undefined {
  if (
    !rect ||
    !isFiniteNumber(rect.left) ||
    !isFiniteNumber(rect.top) ||
    !isFiniteNumber(rect.width) ||
    !isFiniteNumber(rect.height)
  ) {
    return undefined;
  }
  return rect;
}

/**
 * Clamps `value` into `[min, max]`. When the panel is wider/taller than the
 * space available (`max < min`) the minimum wins so the panel stays measurable
 * and visually anchored to the top/left margin instead of flying off screen.
 */
export function clampPopoverCoordinate(value: number, min: number, max: number): number {
  if (!isFiniteNumber(value)) return min;
  if (max < min) return min;
  return Math.min(max, Math.max(min, value));
}

/** Shared area (in px²) of a panel rect and the anchor rect: 0 means no covering. */
export function getRectOverlapArea(
  left: number,
  top: number,
  width: number,
  height: number,
  anchorRect: AnchorRect,
): number {
  const overlapWidth = Math.max(
    0,
    Math.min(left + width, anchorRect.left + anchorRect.width) - Math.max(left, anchorRect.left),
  );
  const overlapHeight = Math.max(
    0,
    Math.min(top + height, anchorRect.top + anchorRect.height) - Math.max(top, anchorRect.top),
  );
  return overlapWidth * overlapHeight;
}

/**
 * Resolves the best viewport position for a floating panel anchored to a rect.
 * The returned `left`/`top` are ready to use as `position: fixed` coordinates.
 */
export function resolveAnchorRectPopoverPosition({
  anchorRect,
  panelWidth,
  panelHeight,
  viewportWidth,
  viewportHeight,
  boundsTop,
  margin,
  gap,
}: PopoverPositionInput): PopoverPosition {
  const viewportMargin = Math.max(0, finiteOr(margin, POPOVER_VIEWPORT_MARGIN));
  const anchorGap = Math.max(0, finiteOr(gap, POPOVER_ANCHOR_GAP));
  const width = Math.max(0, finiteOr(panelWidth, 0));
  const height = Math.max(0, finiteOr(panelHeight, 0));
  const vw = Math.max(1, finiteOr(viewportWidth, 1024));
  const vh = Math.max(1, finiteOr(viewportHeight, 768));

  const viewportMinLeft = viewportMargin;
  // `boundsTop` lifts the top boundary below a fixed header; the panel may never
  // slide above it, otherwise it would cover the reader toolbar.
  const viewportMinTop = Math.max(viewportMargin, finiteOr(boundsTop, 0));
  const viewportMaxLeft = vw - viewportMargin - width;
  const viewportMaxTop = vh - viewportMargin - height;

  const rect = normalizeAnchorRect(anchorRect) ?? { left: viewportMinLeft, top: viewportMinTop, width: 0, height: 0 };
  const anchorCenterX = rect.left + rect.width / 2;
  const anchorCenterY = rect.top + rect.height / 2;

  const candidates: {
    priority: number;
    placement: PopoverPlacement;
    left: number;
    top: number;
  }[] = [
    { priority: 0, placement: "right", left: rect.left + rect.width + anchorGap, top: anchorCenterY - height / 2 },
    { priority: 1, placement: "left", left: rect.left - width - anchorGap, top: anchorCenterY - height / 2 },
    { priority: 2, placement: "below", left: anchorCenterX - width / 2, top: rect.top + rect.height + anchorGap },
    { priority: 3, placement: "above", left: anchorCenterX - width / 2, top: rect.top - height - anchorGap },
  ];

  const scored = candidates.map((candidate) => {
    const left = clampPopoverCoordinate(candidate.left, viewportMinLeft, viewportMaxLeft);
    const top = clampPopoverCoordinate(candidate.top, viewportMinTop, viewportMaxTop);
    return {
      ...candidate,
      left,
      top,
      overlapArea: getRectOverlapArea(left, top, width, height, rect),
      clampDistance: Math.abs(left - candidate.left) + Math.abs(top - candidate.top),
    };
  });

  scored.sort((left, right) => {
    if (left.overlapArea !== right.overlapArea) return left.overlapArea - right.overlapArea;
    if (left.clampDistance !== right.clampDistance) return left.clampDistance - right.clampDistance;
    return left.priority - right.priority;
  });

  const best = scored[0];
  if (!best) {
    return { left: viewportMinLeft, top: viewportMinTop, placement: "below", overlapArea: 0, clampDistance: 0 };
  }
  return {
    left: best.left,
    top: best.top,
    placement: best.placement,
    overlapArea: best.overlapArea,
    clampDistance: best.clampDistance,
  };
}
