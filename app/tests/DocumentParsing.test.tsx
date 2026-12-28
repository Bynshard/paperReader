import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import DocumentParsing from '../src/DocumentParsing';

const hoisted = vi.hoisted(() => ({
  start: vi.fn(), cancel: vi.fn(), subscribe: vi.fn(), get: vi.fn(),
  textStatus: vi.fn(),
}));
vi.mock('../src/backgroundParsing', () => ({
  startParseJob: hoisted.start,
  cancelParseJob: hoisted.cancel,
  subscribeParseJob: hoisted.subscribe,
  getParseJob: hoisted.get,
}));
vi.mock('../src/api', () => ({ api: { textStatus: hoisted.textStatus, setBlocks: vi.fn() } }));

const runningState = {
  key: 'paper:src', running: true, done: 1, total: 10, current: 2,
  progress: '第 2/10 页：正在本地识别文字…', error: '', cancelled: false, failed: 0, startedAt: 1,
};

describe('DocumentParsing background lifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.get.mockReturnValue(null);
    hoisted.subscribe.mockReturnValue(() => undefined);
    hoisted.start.mockReturnValue(runningState);
    hoisted.textStatus.mockResolvedValue({ indexed_pages: 1, pages: 10 });
  });

  it('starts a module-level full parse and does not cancel it when the Reader unmounts', async () => {
    const unsubscribe = vi.fn();
    hoisted.subscribe.mockReturnValue(unsubscribe);
    const pane = { current: {} } as never;
    const view = render(<DocumentParsing paperId="paper" versionId="src" pages={10} page={1} pane={pane} source={{ url: 'moonlight-pdf://version/src' }} onIndexed={vi.fn()} />);
    fireEvent.click(screen.getByLabelText('更多解析选项'));
    fireEvent.click(screen.getByRole('button', { name: '解析全文（10 页）' }));
    expect(hoisted.start).toHaveBeenCalledWith(expect.objectContaining({
      key: 'paper:src', paperId: 'paper', versionId: 'src',
      targets: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], source: { url: 'moonlight-pdf://version/src' },
    }));
    view.unmount();
    expect(unsubscribe).toHaveBeenCalled();
    expect(hoisted.cancel).not.toHaveBeenCalled();
  });

  it('shows a running job after reopening and stops it only on explicit user action', async () => {
    hoisted.get.mockReturnValue(runningState);
    hoisted.subscribe.mockImplementation((_key: string, listener: (value: typeof runningState) => void) => {
      listener(runningState);
      return () => undefined;
    });
    const pane = { current: {} } as never;
    render(<DocumentParsing paperId="paper" versionId="src" pages={10} page={1} pane={pane} source={{ url: 'moonlight-pdf://version/src' }} onIndexed={vi.fn()} />);
    fireEvent.click(screen.getByLabelText('更多解析选项'));
    expect(screen.getByRole('status').textContent).toContain('第 2/10 页');
    fireEvent.click(screen.getByRole('button', { name: '停止解析' }));
    expect(hoisted.cancel).toHaveBeenCalledWith('paper:src');
  });
});
