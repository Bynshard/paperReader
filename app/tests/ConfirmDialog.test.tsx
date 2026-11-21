import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { ConfirmDialog, ConfirmProvider, useConfirm } from '../src/ConfirmDialog';

/** Renders a button whose click awaits `confirm(...)`, mirroring production use. */
function Harness({ options }: { options: Parameters<ReturnType<typeof useConfirm>>[0] }) {
  const confirm = useConfirm();
  const [result, setResult] = useState('idle');
  return (
    <div>
      <button onClick={async () => setResult((await confirm(options)) ? 'confirmed' : 'cancelled')}>
        删除
      </button>
      <output data-testid="result">{result}</output>
    </div>
  );
}

describe('ConfirmDialog', () => {
  it('renders the description and settles the promise with true on confirm', async () => {
    render(
      <ConfirmProvider>
        <Harness options={{ title: '删除目录', description: '论文会保留并移到未分类。', confirmLabel: '删除目录' }} />
      </ConfirmProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '删除' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('删除目录');
    expect(dialog.textContent).toContain('论文会保留并移到未分类。');
    fireEvent.click(screen.getByRole('button', { name: '删除目录' }));
    await waitFor(() => expect(screen.getByTestId('result').textContent).toBe('confirmed'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('resolves false on cancel and on Escape', async () => {
    render(
      <ConfirmProvider>
        <Harness options={{ title: '清空对话', description: '不可恢复。', danger: true }} />
      </ConfirmProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '删除' }));
    await screen.findByRole('alertdialog');
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    await waitFor(() => expect(screen.getByTestId('result').textContent).toBe('cancelled'));

    fireEvent.click(screen.getByRole('button', { name: '删除' }));
    await screen.findByRole('alertdialog');
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.getByTestId('result').textContent).toBe('cancelled'));
  });

  it('focuses the cancel button for a destructive dialog so Enter cannot delete', async () => {
    render(
      <ConfirmProvider>
        <Harness options={{ title: '永久删除', description: '只删除本应用管理的文件。', danger: true, confirmLabel: '永久删除' }} />
      </ConfirmProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '删除' }));
    await screen.findByRole('alertdialog');
    const cancel = screen.getByRole('button', { name: '取消' });
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    // Enter is ignored for danger dialogs.
    fireEvent.keyDown(document, { key: 'Enter' });
    expect(screen.getByTestId('result').textContent).toBe('idle');
  });

  it('falls back to its own root when used without a provider and never calls window.confirm', async () => {
    const native = vi.fn(() => true);
    const original = window.confirm;
    // @ts-expect-error test-only override
    window.confirm = native;
    try {
      render(<Harness options={{ title: '未挂载 Provider', description: '仍然可用。' }} />);
      fireEvent.click(screen.getByRole('button', { name: '删除' }));
      const dialog = await screen.findByRole('alertdialog');
      expect(dialog.textContent).toContain('未挂载 Provider');
      fireEvent.click(screen.getByRole('button', { name: '确定' }));
      await waitFor(() => expect(screen.getByTestId('result').textContent).toBe('confirmed'));
      expect(native).not.toHaveBeenCalled();
    } finally {
      window.confirm = original;
    }
  });

  it('shows a busy label and hides the close button while a destructive action runs', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmDialog
        open
        busy
        danger
        title="正在删除"
        description="请稍候"
        confirmLabel="删除"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );
    expect((screen.getByRole('button', { name: '处理中…' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '关闭确认对话框' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
