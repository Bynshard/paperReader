import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import DuplicatesManager from '../src/DuplicatesManager';
import SavedSearchEditor from '../src/SavedSearchEditor';

const api = vi.hoisted(() => ({ saveSearch: vi.fn(), findDuplicates: vi.fn(), mergeDuplicateRecords: vi.fn() }));
vi.mock('../src/api', () => ({ api }));

it('edits a saved root term independently of an OR group and its required terms', async () => {
  const initial = { id: 'saved', name: 'My search', updated_at: 1, query: 'legacy term', match_mode: 'any' as const,
    filters: [{ field: 'favorite' as const }, { field: 'has_pdf' as const }], scope: { queries: ['second term'], trashed: true } };
  render(<SavedSearchEditor initial={initial} taxonomy={{ categories: [] }} onSaved={vi.fn()} onClose={vi.fn()} />);
  fireEvent.change(screen.getByDisplayValue('legacy term'), { target: { value: 'edited term' } });
  fireEvent.change(screen.getByDisplayValue('second term'), { target: { value: '' } });
  fireEvent.click(screen.getByText('保存'));
  await waitFor(() => expect(api.saveSearch).toHaveBeenCalledWith(expect.objectContaining({
    query: 'edited term', match_mode: 'any', scope: { queries: [], trashed: true },
    filters: [expect.objectContaining({ field: 'favorite' }), expect.objectContaining({ field: 'has_pdf' })],
  })));
});

it('reveals later duplicate groups and previews actual notes and abstracts before merging', async () => {
  const group = (index: number) => ({
    key: String(index), identity: `Candidate ${index}`, reason: 'Same title', papers: ['a', 'b'].map(id => ({
      id: `${index}-${id}`, title: `Paper ${id}`, tags: 0, abstract: `Abstract ${id}`, notes: `Notes ${id}`,
    })),
  });
  api.findDuplicates.mockResolvedValue(Array.from({ length: 51 }, (_, index) => group(index + 1)));
  api.mergeDuplicateRecords.mockResolvedValue({ merged: 1 });
  render(<DuplicatesManager onMerged={vi.fn()} onClose={vi.fn()} />);
  fireEvent.click(await screen.findByText(/显示更多重复组/));
  const last = (await screen.findByText('Candidate 51')).closest('.duplicate-group') as HTMLElement;
  fireEvent.click(within(last).getByText('打开合并预览'));
  const options = within(last).getByLabelText('字段 笔记 取值');
  expect(options.textContent).toContain('合并全部笔记');
  expect(options.textContent).toContain('Notes b');
  expect(within(last).getByLabelText('字段 摘要 取值').textContent).toContain('Abstract a');
  fireEvent.change(options, { target: { value: '51-b' } });
  fireEvent.click(within(last).getByRole('button', { name: /确认合并/ }));
  await waitFor(() => expect(api.mergeDuplicateRecords).toHaveBeenCalledWith({
    primary_id: '51-a', merge_ids: ['51-b'], fields: { notes: '51-b' },
  }));
});
