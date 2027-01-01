import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import FindBar from '../src/FindBar';
import type { PaneApi } from '../src/PdfPane';
import type { RefObject } from 'react';

const rows = [
  { page: 1, bbox: [1, 2, 3, 4] },
  { page: 6, bbox: [5, 6, 7, 8] },
];
const searchProps = { query: "attention", onQueryChange: vi.fn(), focusRequest: 0 };
function paneFor(find: () => Promise<typeof rows>) {
  return { current: { find } as unknown as PaneApi } as RefObject<PaneApi | null>;
}

describe('find bar preferred page', () => {
  it('lands on the library search hit page instead of the first occurrence', async () => {
    const onJump = vi.fn();
    render(<FindBar {...searchProps} pane={paneFor(async () => rows)} preferredPage={6} onJump={onJump} onResults={vi.fn()} onClose={vi.fn()} />);
    await waitFor(() => expect(onJump).toHaveBeenCalledWith(6, [5, 6, 7, 8]));
  });

  it('falls back to the first occurrence when the preferred page has no hit', async () => {
    const onJump = vi.fn();
    render(<FindBar {...searchProps} pane={paneFor(async () => rows)} preferredPage={9} onJump={onJump} onResults={vi.fn()} onClose={vi.fn()} />);
    await waitFor(() => expect(onJump).toHaveBeenCalledWith(1, [1, 2, 3, 4]));
  });

  it('waits for PaneApi registration before reporting a match', async () => {
    let resolveFind: ((value: typeof rows) => void) | undefined;
    const pane = { current: null } as RefObject<PaneApi | null>;
    const onJump = vi.fn();
    render(<FindBar {...searchProps} pane={pane} preferredPage={6} onJump={onJump} onResults={vi.fn()} onClose={vi.fn()} />);
    // Simulate pdf.js registering its API a tick after the bar mounts.
    setTimeout(() => {
      pane.current = {
        find: () => new Promise<typeof rows>((resolve) => { resolveFind = resolve; }),
      } as unknown as PaneApi;
    }, 80);
    await waitFor(() => expect(pane.current).not.toBeNull(), { timeout: 2000 });
    await waitFor(() => expect(resolveFind).toBeTypeOf('function'), { timeout: 2000 });
    resolveFind?.(rows);
    await waitFor(() => expect(onJump).toHaveBeenCalledWith(6, [5, 6, 7, 8]), { timeout: 2000 });
  });

  it('ignores IME-composing Escape key events', () => {
    const onClose = vi.fn();
    render(<FindBar {...searchProps} pane={paneFor(async () => rows)} onJump={vi.fn()} onResults={vi.fn()} onClose={onClose} />);
    const input = screen.getByLabelText('文内查找关键词');
    fireEvent.keyDown(input, { key: 'Escape', isComposing: true });
    fireEvent.keyDown(input, { key: 'Escape', keyCode: 229 });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not abort and restart a scan when Enter is pressed while busy', async () => {
    const find = vi.fn(() => new Promise<typeof rows>(() => undefined));
    render(<FindBar {...searchProps} query="attention" pane={paneFor(find)} onJump={vi.fn()} onResults={vi.fn()} onClose={vi.fn()} />);
    const input = screen.getByLabelText('文内查找关键词');
    await waitFor(() => expect(find).toHaveBeenCalledTimes(1), { timeout: 2000 });
    fireEvent.keyDown(input, { key: 'Enter' });
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(find).toHaveBeenCalledTimes(1);
  });
});
