import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import PaperEditor from '../src/PaperEditor';
import { api } from '../src/api';
import type { Paper } from '../src/types';

vi.mock('../src/api', () => ({ api: {
  taxonomy: vi.fn(async () => ({ categories: [], tags: [] })),
  refreshMetadata: vi.fn(), savePaper: vi.fn(), onFlushDrafts: vi.fn(() => () => undefined),
} }));

const paper: Paper = {
  id: 'p', title: 'Paper', authors: '', notes: 'Old notes', updated_at: 1, imported_at: 0,
  favorite: false, deleted: false, read_status: 'unread', tags: [], categories: [], versions: [],
};
const mount = () => render(<PaperEditor paper={paper} onClose={vi.fn()} onSaved={vi.fn()}/>);

describe('metadata editor drafts', () => {
  it('combines local edits with externally updated notes and tags after metadata fill', async () => {
    const remote = { ...paper, year: '2026', notes: 'External notes', tags: [{ id: 't', name: 'external' }],
      updated_at: 2, updated_fields: ['year'] };
    vi.mocked(api.refreshMetadata).mockResolvedValue(remote);
    vi.mocked(api.savePaper).mockResolvedValue(remote);
    mount();
    fireEvent.change(screen.getByLabelText('标题'), { target: { value: 'My title' } });
    fireEvent.click(screen.getByText('通过 DOI / arXiv 自动补全'));
    await waitFor(() => expect((screen.getByLabelText('论文笔记') as HTMLTextAreaElement).value).toBe('External notes'));
    const flush = vi.mocked(api.onFlushDrafts).mock.calls.at(-1)![0];
    await act(async () => { expect(await flush()).toBe(true); });
    expect(api.savePaper).toHaveBeenCalledWith(expect.objectContaining({
      expected_updated_at: 2, fields: expect.objectContaining({ title: 'My title', notes: 'External notes', year: '2026' }), tags: ['external'],
    }));
  });

  it('keeps the earlier revision and the local text when another editor changes the same field', async () => {
    vi.mocked(api.refreshMetadata).mockResolvedValue({ ...paper, notes: 'Their notes', updated_at: 3, updated_fields: [] });
    vi.mocked(api.savePaper).mockRejectedValue(new Error('资料已在其他位置修改'));
    mount();
    fireEvent.change(screen.getByLabelText('论文笔记'), { target: { value: 'My notes' } });
    fireEvent.click(screen.getByText('通过 DOI / arXiv 自动补全'));
    await screen.findByText(/同一项资料已在其他位置修改/);
    const flush = vi.mocked(api.onFlushDrafts).mock.calls.at(-1)![0];
    await act(async () => { expect(await flush()).toBe(false); });
    expect(api.savePaper).toHaveBeenLastCalledWith(expect.objectContaining({ expected_updated_at: 1 }));
    expect((screen.getByLabelText('论文笔记') as HTMLTextAreaElement).value).toBe('My notes');
  });
});
