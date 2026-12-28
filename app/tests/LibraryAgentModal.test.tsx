import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ organizePlan: vi.fn(), bulkAssign: vi.fn(), setShortNote: vi.fn(), updatePaper: vi.fn(), getPaper: vi.fn() }));
vi.mock('../src/api', () => ({ api: mocks }));

import LibraryAgentModal, { applyBatches, type PlanRow } from '../src/LibraryAgentModal';

const categories = [{ id: 'c1', name: '强化学习' }, { id: 'c2', name: '视觉' }];
const tags = [{ id: 't1', name: 'RL' }];
const papers = [{ id: 'p1', title: 'Paper 1', updated_at: 9 }];

function mount(onApplied = vi.fn(), onClose = vi.fn()) {
  render(<LibraryAgentModal paperIds={['p1', 'p2']} papers={papers as never} categories={categories} tags={tags} onApplied={onApplied} onClose={onClose} />);
  return { onApplied, onClose };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.bulkAssign.mockResolvedValue({ updated: 1 });
  mocks.setShortNote.mockResolvedValue({});
  mocks.updatePaper.mockResolvedValue({});
  mocks.getPaper.mockImplementation(async (id: string) => ({ id, title: `Paper ${id}`, updated_at: 7, notes: '' }));
});

describe('LibraryAgentModal plan/apply (FEAT-AI-04)', () => {
  it('renders the category diff, lets the user uncheck a row and only applies selected rows', async () => {
    mocks.organizePlan.mockResolvedValue({
      plan: [
        { paper_id: 'p1', title: 'Paper 1', before: { categories: [{ id: 'c0', name: '未分类' }] }, after: { category_id: 'c2' }, reason: '主题更接近视觉' },
        { paper_id: 'p2', title: 'Paper 2', before: { category_id: 'c1' }, after: { category_id: 'c1' }, reason: '已经正确' },
      ],
    });
    const { onApplied, onClose } = mount();
    fireEvent.click(screen.getByRole('button', { name: '生成整理计划' }));

    const list = await screen.findByRole('list', { name: '整理变更预览' });
    expect(mocks.organizePlan).toHaveBeenCalledWith(['p1', 'p2'], 'categorize');
    expect(list.textContent).toContain('当前：未分类');
    expect(list.textContent).toContain('计划：视觉');
    expect(list.textContent).toContain('理由：主题更接近视觉');
    expect((screen.getByLabelText('应用 Paper 1 的变更') as HTMLInputElement).checked).toBe(true);

    fireEvent.click(screen.getByLabelText('应用 Paper 2 的变更'));
    fireEvent.click(screen.getByRole('button', { name: '应用已选变更' }));

    await waitFor(() => expect(mocks.bulkAssign).toHaveBeenCalledTimes(1));
    expect(mocks.bulkAssign).toHaveBeenCalledWith({ paper_ids: ['p1'], category_id: 'c2', tags: [] });
    expect(mocks.setShortNote).not.toHaveBeenCalled();
    await waitFor(() => expect(onApplied).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('applies tag plans through bulkAssign', async () => {
    mocks.organizePlan.mockResolvedValueOnce({
      plan: [{ paper_id: 'p1', title: 'Paper 1', before: { tags: [] }, after: { tags: ['RL', '待读'] }, reason: '主题标签' }],
    });
    const { onApplied } = mount();
    fireEvent.click(screen.getByRole('button', { name: '生成规范标签' }));
    fireEvent.click(screen.getByRole('button', { name: '生成整理计划' }));
    await screen.findByRole('list', { name: '整理变更预览' });
    expect(mocks.organizePlan).toHaveBeenCalledWith(['p1', 'p2'], 'tag');
    fireEvent.click(screen.getByRole('button', { name: '应用已选变更' }));
    await waitFor(() => expect(mocks.bulkAssign).toHaveBeenCalledWith({ paper_ids: ['p1'], tags: ['RL', '待读'] }));
    expect(onApplied).toHaveBeenCalled();
  });

  it('applies short-note plans through setShortNote with the row version', async () => {
    mocks.organizePlan.mockResolvedValueOnce({
      plan: [{ paper_id: 'p1', title: 'Paper 1', before: { short_note: '' }, after: { short_note: '用分块卸载降低显存' }, reason: '概括核心贡献', expected_updated_at: 9 }],
    });
    const { onApplied } = mount();
    fireEvent.click(screen.getByRole('button', { name: '一句话速记' }));
    fireEvent.click(screen.getByRole('button', { name: '生成整理计划' }));
    await screen.findByRole('list', { name: '整理变更预览' });
    expect(mocks.organizePlan).toHaveBeenLastCalledWith(['p1', 'p2'], 'short_note');
    fireEvent.click(screen.getByRole('button', { name: '应用已选变更' }));
    await waitFor(() => expect(mocks.setShortNote).toHaveBeenCalledWith('p1', '用分块卸载降低显存', 9));
    expect(onApplied).toHaveBeenCalled();
  });

  it('keeps the diff open and reports the error when the plan cannot be generated', async () => {
    mocks.organizePlan.mockRejectedValueOnce(new Error('所选论文没有可用摘要'));
    mount();
    fireEvent.click(screen.getByRole('button', { name: '生成整理计划' }));
    expect((await screen.findByRole('alert')).textContent).toContain('所选论文没有可用摘要');
    expect(screen.queryByRole('list', { name: '整理变更预览' })).toBeNull();
  });

  it('groups identical category changes into one bulk assignment', () => {
    const rows: PlanRow[] = [
      { paper_id: 'a', title: 'A', before: null, after: { category_id: 'c2' }, reason: '' },
      { paper_id: 'b', title: 'B', before: null, after: { category_id: 'c2' }, reason: '' },
      { paper_id: 'c', title: 'C', before: null, after: { category_id: 'c1' }, reason: '' },
    ];
    expect(applyBatches(rows, 'categorize')).toEqual([
      { kind: 'categorize', ids: ['a', 'b'], value: 'c2' },
      { kind: 'categorize', ids: ['c'], value: 'c1' },
    ]);
  });

  it('WIDE-13: rejects an item whose paper changed after the preview instead of overwriting unseen notes', async () => {
    mocks.organizePlan.mockResolvedValueOnce({
      plan: [{ paper_id: 'p1', title: 'Paper 1', before: { short_note: '预览时的旧速记' }, after: { short_note: '计划写入的新速记' }, reason: '概括贡献', expected_updated_at: 9 }],
    });
    const onApplied = vi.fn();
    const onClose = vi.fn();
    const view = render(
      <LibraryAgentModal paperIds={['p1']} papers={[{ id: 'p1', title: 'Paper 1', updated_at: 9 }] as never}
        categories={categories} tags={tags} onApplied={onApplied} onClose={onClose} />,
    );
    fireEvent.click(screen.getByRole('button', { name: '一句话速记' }));
    fireEvent.click(screen.getByRole('button', { name: '生成整理计划' }));
    await screen.findByRole('list', { name: '整理变更预览' });
    expect(screen.getByLabelText('应用 Paper 1 的变更')).toHaveProperty('checked', true);

    // The library refreshes in the background and paper 1 is now at revision 10
    // while the plan still shows the notes that were read at revision 9.
    view.rerender(
      <LibraryAgentModal paperIds={['p1']} papers={[{ id: 'p1', title: 'Paper 1', updated_at: 10 }] as never}
        categories={categories} tags={tags} onApplied={onApplied} onClose={onClose} />,
    );
    fireEvent.click(screen.getByRole('button', { name: '应用已选变更' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('预览后被更新');
    expect(alert.textContent).toContain('9');
    expect(alert.textContent).toContain('10');
    // The stale plan must never be written with the newer optimistic-lock token.
    expect(mocks.setShortNote).not.toHaveBeenCalled();
    expect(mocks.updatePaper).not.toHaveBeenCalled();
    expect(onApplied).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('WIDE-14: retry-failed-groups never submits rows the user unchecked', async () => {
    mocks.organizePlan.mockResolvedValue({
      plan: [
        { paper_id: 'p1', title: 'Paper 1', before: null, after: { category_id: 'c2' }, reason: '视觉' },
        { paper_id: 'p2', title: 'Paper 2', before: null, after: { category_id: 'c1' }, reason: '强化学习' },
      ],
    });
    // Group 1 succeeds, group 2 fails.
    mocks.bulkAssign.mockResolvedValueOnce({ updated: 1 }).mockRejectedValueOnce(new Error('写入冲突'));
    const { onApplied } = mount();
    fireEvent.click(screen.getByRole('button', { name: '生成整理计划' }));
    await screen.findByRole('list', { name: '整理变更预览' });
    fireEvent.click(screen.getByRole('button', { name: '应用已选变更' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('写入冲突'));

    // The user withdraws the failed row; retry must not resurrect it.
    fireEvent.click(screen.getByLabelText('应用 Paper 2 的变更'));
    mocks.bulkAssign.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /重试失败分组（1 篇）/ }));

    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('没有可重试的失败分组'));
    expect(mocks.bulkAssign).not.toHaveBeenCalled();
    expect(onApplied).toHaveBeenCalledTimes(1);
  });

  it('AGENT-01: keeps applied groups, refreshes the library and retries only failures', async () => {
    mocks.organizePlan.mockResolvedValue({
      plan: [
        { paper_id: 'p1', title: 'Paper 1', before: null, after: { category_id: 'c2' }, reason: '视觉' },
        { paper_id: 'p2', title: 'Paper 2', before: null, after: { category_id: 'c1' }, reason: '强化学习' },
      ],
    });
    // Group 1 succeeds, group 2 fails.
    mocks.bulkAssign.mockResolvedValueOnce({ updated: 1 }).mockRejectedValueOnce(new Error('写入冲突'));
    const { onApplied, onClose } = mount();
    fireEvent.click(screen.getByRole('button', { name: '生成整理计划' }));
    await screen.findByRole('list', { name: '整理变更预览' });
    fireEvent.click(screen.getByRole('button', { name: '应用已选变更' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('部分应用失败');
    expect(alert.textContent).toContain('已成功 1 篇');
    expect(alert.textContent).toContain('Paper 2');
    expect(alert.textContent).toContain('写入冲突');
    // The successful group is still applied, marked and not silently retried.
    expect(onApplied).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getAllByText('已应用')).toHaveLength(1);
    expect((screen.getByLabelText('应用 Paper 1 的变更') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText('应用 Paper 1 的变更') as HTMLInputElement).checked).toBe(true);

    // Retry submits only the failed group.
    mocks.bulkAssign.mockClear();
    mocks.bulkAssign.mockResolvedValue({ updated: 1 });
    fireEvent.click(screen.getByRole('button', { name: /重试失败分组（1 篇）/ }));
    await waitFor(() => expect(mocks.bulkAssign).toHaveBeenCalledTimes(1));
    expect(mocks.bulkAssign).toHaveBeenCalledWith({ paper_ids: ['p2'], category_id: 'c1', tags: [] });
    await waitFor(() => expect(onApplied).toHaveBeenCalledTimes(2));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('preserves manual off-page tag edits after preview and offers retry', async () => {
    mocks.organizePlan.mockResolvedValueOnce({
      plan: [{ paper_id: 'p2', title: 'Paper 2', before: { tags: ['manual'] }, after: { tags: ['AI-TAG'] }, reason: '主题标签', expected_updated_at: 7 }],
    });
    mocks.getPaper.mockResolvedValueOnce({ id: 'p2', title: 'Paper 2', updated_at: 9, tags: [{ id: 't', name: 'manual' }, { id: 'm', name: 'new-manual' }] });
    const { onApplied, onClose } = mount();
    fireEvent.click(screen.getByRole('button', { name: '生成规范标签' }));
    fireEvent.click(screen.getByRole('button', { name: '生成整理计划' }));
    await screen.findByRole('list', { name: '整理变更预览' });
    fireEvent.click(screen.getByRole('button', { name: '应用已选变更' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('预览后被更新');
    expect(alert.textContent).toContain('保留当前的人工修改');
    expect(mocks.bulkAssign).not.toHaveBeenCalled();
    expect(onApplied).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /重试失败分组（1 篇）/ })).toBeTruthy();
  });

  it('WIDE-13: uses the revision returned with the preview for an off-page paper', async () => {
    mocks.organizePlan.mockResolvedValueOnce({
      plan: [{ paper_id: 'p2', title: 'Paper 2', before: { short_note: '' }, after: { short_note: '页外论文的新速记' }, reason: '概括', expected_updated_at: 7 }],
    });
    const { onApplied } = mount();
    fireEvent.click(screen.getByRole('button', { name: '一句话速记' }));
    fireEvent.click(screen.getByRole('button', { name: '生成整理计划' }));
    await screen.findByRole('list', { name: '整理变更预览' });
    fireEvent.click(screen.getByRole('button', { name: '应用已选变更' }));
    await waitFor(() => expect(mocks.setShortNote).toHaveBeenCalledWith('p2', '页外论文的新速记', 7));
    expect(onApplied).toHaveBeenCalled();
  });
});
