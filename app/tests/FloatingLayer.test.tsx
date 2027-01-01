import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import FloatingLayer from '../src/FloatingLayer';
import { getRectOverlapArea, type AnchorRect } from '../src/popoverPosition';

/**
 * Batch G4 regression: FloatingLayer used to receive a pre-computed `top` and
 * then flip it a second time near the bottom of the viewport, pushing the
 * quick-answer card back over the selected text.  With `anchorRect` the layer
 * owns the placement and must never re-cover the anchor.
 */
function styleOf() {
  const layer = document.querySelector('.floating-layer') as HTMLElement;
  return { left: parseFloat(layer.style.left), top: parseFloat(layer.style.top), side: layer.dataset.side };
}

function panelSize() {
  const layer = document.querySelector('.floating-layer') as HTMLElement;
  return { width: layer.offsetWidth || 220, height: layer.offsetHeight || 120 };
}

describe('FloatingLayer anchorRect placement', () => {
  it('drops below a top-edge full-width selection without covering it', () => {
    const anchorRect: AnchorRect = { left: 40, top: 60, width: 944, height: 20 };
    render(
      <FloatingLayer x={512} y={80} anchorRect={anchorRect} boundsTop={56} onClose={vi.fn()}>
        <p>answer</p>
      </FloatingLayer>,
    );
    const { left, top, side } = styleOf();
    const { width, height } = panelSize();
    expect(side).toBe('below');
    expect(top).toBeGreaterThanOrEqual(anchorRect.top + anchorRect.height);
    expect(getRectOverlapArea(left, top, width, height, anchorRect)).toBe(0);
  });

  it('flips above a bottom-edge selection instead of covering it', () => {
    const anchorRect: AnchorRect = { left: 40, top: 700, width: 944, height: 20 };
    render(
      <FloatingLayer x={512} y={720} anchorRect={anchorRect} boundsTop={56} onClose={vi.fn()}>
        <p>answer</p>
      </FloatingLayer>,
    );
    const { left, top, side } = styleOf();
    const { width, height } = panelSize();
    expect(side).toBe('above');
    expect(top + height).toBeLessThanOrEqual(anchorRect.top);
    expect(getRectOverlapArea(left, top, width, height, anchorRect)).toBe(0);
  });

  it('keeps the layer inside the viewport and below the header', () => {
    const anchorRect: AnchorRect = { left: 900, top: 60, width: 100, height: 20 };
    render(
      <FloatingLayer x={950} y={80} anchorRect={anchorRect} boundsTop={56} onClose={vi.fn()}>
        <p>answer</p>
      </FloatingLayer>,
    );
    const { left, top } = styleOf();
    const { width, height } = panelSize();
    expect(left).toBeGreaterThanOrEqual(10);
    expect(left + width).toBeLessThanOrEqual(1024 - 10);
    expect(top).toBeGreaterThanOrEqual(56);
    expect(top + height).toBeLessThanOrEqual(768 - 10);
  });
});

describe('FloatingLayer dismissal guards', () => {
  it('ignores IME-composing Escape key events', () => {
    const onClose = vi.fn();
    render(<FloatingLayer x={100} y={100} onClose={onClose}><p>menu</p></FloatingLayer>);
    fireEvent.keyDown(document, { key: 'Escape', isComposing: true });
    fireEvent.keyDown(document, { key: 'Escape', keyCode: 229 });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not dismiss on outside pointerdown while a modal dialog is open', () => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-backdrop';
    overlay.innerHTML = '<div role="dialog" aria-modal="true"></div>';
    document.body.appendChild(overlay);
    const onClose = vi.fn();
    try {
      render(<FloatingLayer x={100} y={100} onClose={onClose}><p>menu</p></FloatingLayer>);
      fireEvent.pointerDown(document.body);
      expect(onClose).not.toHaveBeenCalled();
    } finally {
      overlay.remove();
    }
    fireEvent.pointerDown(document.body);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
