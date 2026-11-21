import { describe, expect, it } from 'vitest';
import {
  POPOVER_ANCHOR_GAP,
  POPOVER_VIEWPORT_MARGIN,
  clampPopoverCoordinate,
  getRectOverlapArea,
  normalizeAnchorRect,
  resolveAnchorRectPopoverPosition,
  type AnchorRect,
} from '../src/popoverPosition';

const VIEWPORT = { viewportWidth: 1024, viewportHeight: 768 };
const PANEL = { panelWidth: 280, panelHeight: 200 };

/** Area of the resolved panel that still covers the anchor (0 = never covers). */
function overlapOf(position: { left: number; top: number }, anchor: AnchorRect, panel = PANEL) {
  return getRectOverlapArea(position.left, position.top, panel.panelWidth, panel.panelHeight, anchor);
}

describe('resolveAnchorRectPopoverPosition', () => {
  it('puts the panel to the right of a narrow mid-page selection when there is room', () => {
    const anchorRect: AnchorRect = { left: 300, top: 300, width: 120, height: 20 };
    const position = resolveAnchorRectPopoverPosition({ anchorRect, ...PANEL, ...VIEWPORT });
    expect(position.placement).toBe('right');
    expect(position.left).toBe(300 + 120 + POPOVER_ANCHOR_GAP);
    expect(position.top).toBe(310 - PANEL.panelHeight / 2);
    expect(position.overlapArea).toBe(0);
    expect(position.clampDistance).toBe(0);
    expect(overlapOf(position, anchorRect)).toBe(0);
  });

  it('flips to the left of a selection that touches the right edge of the window', () => {
    const anchorRect: AnchorRect = { left: 880, top: 300, width: 120, height: 20 };
    const position = resolveAnchorRectPopoverPosition({ anchorRect, ...PANEL, ...VIEWPORT });
    expect(position.placement).toBe('left');
    expect(position.left).toBe(880 - PANEL.panelWidth - POPOVER_ANCHOR_GAP);
    expect(position.left + PANEL.panelWidth).toBeLessThanOrEqual(1024 - POPOVER_VIEWPORT_MARGIN);
    expect(overlapOf(position, anchorRect)).toBe(0);
  });

  it('drops below a full-width selection on the top edge instead of covering the text', () => {
    const anchorRect: AnchorRect = { left: 40, top: 40, width: 944, height: 22 };
    const position = resolveAnchorRectPopoverPosition({ anchorRect, ...PANEL, ...VIEWPORT });
    expect(position.placement).toBe('below');
    expect(position.top).toBe(40 + 22 + POPOVER_ANCHOR_GAP);
    expect(position.top).toBeGreaterThanOrEqual(anchorRect.top + anchorRect.height);
    expect(overlapOf(position, anchorRect)).toBe(0);
  });

  it('flips above a full-width selection near the bottom edge', () => {
    const anchorRect: AnchorRect = { left: 40, top: 700, width: 944, height: 20 };
    const position = resolveAnchorRectPopoverPosition({ anchorRect, ...PANEL, ...VIEWPORT });
    expect(position.placement).toBe('above');
    expect(position.top + PANEL.panelHeight).toBeLessThanOrEqual(anchorRect.top);
    expect(position.top + PANEL.panelHeight).toBeLessThanOrEqual(768 - POPOVER_VIEWPORT_MARGIN);
    expect(overlapOf(position, anchorRect)).toBe(0);
  });

  it('never slides above boundsTop (the fixed reader header)', () => {
    const anchorRect: AnchorRect = { left: 40, top: 60, width: 944, height: 20 };
    const position = resolveAnchorRectPopoverPosition({ anchorRect, ...PANEL, ...VIEWPORT, boundsTop: 56 });
    expect(position.top).toBeGreaterThanOrEqual(56);
    expect(position.placement).toBe('below');
    expect(overlapOf(position, anchorRect)).toBe(0);
  });

  it('clamps a panel bigger than the viewport to the top-left margin', () => {
    const anchorRect: AnchorRect = { left: 40, top: 300, width: 200, height: 20 };
    const panel = { panelWidth: 1200, panelHeight: 900 };
    const position = resolveAnchorRectPopoverPosition({ anchorRect, ...panel, ...VIEWPORT });
    expect(position.left).toBe(POPOVER_VIEWPORT_MARGIN);
    expect(position.top).toBe(POPOVER_VIEWPORT_MARGIN);
  });

  it('honours explicit margin and gap overrides', () => {
    const anchorRect: AnchorRect = { left: 10, top: 10, width: 20, height: 20 };
    const position = resolveAnchorRectPopoverPosition({
      anchorRect,
      panelWidth: 50,
      panelHeight: 50,
      viewportWidth: 200,
      viewportHeight: 200,
      margin: 0,
      gap: 0,
    });
    expect(position.left).toBe(30);
    expect(position.top).toBe(0);
  });

  it('falls back to the viewport margin when the anchor rect is unusable', () => {
    const position = resolveAnchorRectPopoverPosition({
      anchorRect: { left: Number.NaN, top: 10, width: 10, height: 10 },
      ...PANEL,
      ...VIEWPORT,
    });
    // The degenerate anchor collapses to the top-left margin, so the panel parks
    // beside it at (margin + gap, margin) instead of flying off screen.
    expect(position.left).toBe(POPOVER_VIEWPORT_MARGIN + POPOVER_ANCHOR_GAP);
    expect(position.top).toBe(POPOVER_VIEWPORT_MARGIN);
  });
});

describe('getRectOverlapArea', () => {
  const anchorRect: AnchorRect = { left: 50, top: 50, width: 100, height: 100 };

  it('measures the shared rectangle', () => {
    expect(getRectOverlapArea(0, 0, 100, 100, anchorRect)).toBe(2500);
  });

  it('returns 0 for disjoint rects', () => {
    expect(getRectOverlapArea(200, 200, 100, 100, anchorRect)).toBe(0);
    expect(getRectOverlapArea(0, 0, 50, 50, anchorRect)).toBe(0);
  });

  it('returns the panel area when the panel sits inside the anchor', () => {
    expect(getRectOverlapArea(60, 60, 20, 10, anchorRect)).toBe(200);
  });
});

describe('popover geometry helpers', () => {
  it('clamps into range and keeps the minimum when the range is inverted', () => {
    expect(clampPopoverCoordinate(5, 16, 100)).toBe(16);
    expect(clampPopoverCoordinate(500, 16, 100)).toBe(100);
    expect(clampPopoverCoordinate(Number.NaN, 16, 100)).toBe(16);
    expect(clampPopoverCoordinate(50, 16, -20)).toBe(16);
  });

  it('rejects rects with missing or non-finite numbers', () => {
    expect(normalizeAnchorRect(undefined)).toBeUndefined();
    expect(normalizeAnchorRect({ left: 0, top: 0, width: Number.POSITIVE_INFINITY, height: 1 })).toBeUndefined();
    expect(normalizeAnchorRect({ left: 0, top: 0, width: 10, height: 10 })).toEqual({ left: 0, top: 0, width: 10, height: 10 });
  });
});
