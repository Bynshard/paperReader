import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  configTransfer: vi.fn(),
  backup: vi.fn(),
}));
vi.mock('../src/api', () => ({ api: mocks }));

import BackupSettings from '../src/BackupSettings';

describe('BackupSettings cross-computer config transfer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('exports includeSecrets, passphrase and collected localStorage uiPreferences', async () => {
    localStorage.setItem('moonlight-theme-mode', 'dark');
    localStorage.setItem('moonlight-pdf-paper', 'green');
    localStorage.setItem('moonlight-reader-split', 'vertical');
    localStorage.setItem('unrelated-key', 'ignored');
    mocks.configTransfer.mockResolvedValue({
      saved: true,
      path: '/tmp/moonlight-config.json',
      encrypted: true,
      includesSecrets: true,
      sections: ['translation', 'uiPreferences'],
    });

    render(<BackupSettings />);
    const checkbox = screen.getByRole('checkbox', {
      name: '包含 API 密钥与云同步凭据（DeepSeek / OpenCode / S3 / WebDAV）',
    }) as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    const passwordInput = screen.getByPlaceholderText(
      '设置导出加密密码（推荐填写；留空则明文导出）',
    ) as HTMLInputElement;
    fireEvent.change(passwordInput, { target: { value: 'portable-pass' } });
    fireEvent.click(screen.getByRole('button', { name: '导出全部配置…' }));

    await waitFor(() => {
      expect(mocks.configTransfer).toHaveBeenCalledWith('export', {
        includeSecrets: true,
        passphrase: 'portable-pass',
        uiPreferences: {
          'moonlight-theme-mode': 'dark',
          'moonlight-pdf-paper': 'green',
          'moonlight-reader-split': 'vertical',
        },
      });
    });
    await waitFor(() => expect(passwordInput.value).toBe(''));
    expect(await screen.findByText(/\/tmp\/moonlight-config\.json/)).toBeTruthy();
  });

  it('prompts for a passphrase on encrypted files, imports and restores uiPreferences', async () => {
    mocks.configTransfer
      .mockResolvedValueOnce({
        cancelled: false,
        filePath: '/tmp/encrypted-config.json',
        encrypted: true,
        exportedAt: '2027-01-01T00:00:00.000Z',
        includesSecrets: true,
      })
      .mockResolvedValueOnce({
        imported: true,
        sections: ['translation', 'uiPreferences'],
        warnings: [],
        uiPreferences: {
          'moonlight-theme-mode': 'sepia',
          'moonlight-pdf-paper': 'green',
          'moonlight-reader-split': 'vertical',
        },
      });
    const onChanged = vi.fn();
    const onBusyChange = vi.fn();
    render(<BackupSettings onChanged={onChanged} onBusyChange={onBusyChange} />);

    fireEvent.click(screen.getByRole('button', { name: '导入配置文件…' }));
    await waitFor(() => {
      expect(mocks.configTransfer).toHaveBeenCalledWith('pickImport');
    });
    const prompt = await screen.findByPlaceholderText('输入导入解密密码');
    expect(mocks.configTransfer).toHaveBeenCalledTimes(1);
    fireEvent.change(prompt, { target: { value: 'open-sesame' } });
    fireEvent.click(screen.getByRole('button', { name: '确认解密并导入' }));

    await waitFor(() => {
      expect(mocks.configTransfer).toHaveBeenCalledWith('import', {
        filePath: '/tmp/encrypted-config.json',
        passphrase: 'open-sesame',
      });
    });
    await waitFor(() => {
      expect(localStorage.getItem('moonlight-pdf-paper')).toBe('green');
      expect(localStorage.getItem('moonlight-theme-mode')).toBe('sepia');
      expect(localStorage.getItem('moonlight-reader-split')).toBe('vertical');
      expect(onChanged).toHaveBeenCalledTimes(1);
    });
    expect(onBusyChange).toHaveBeenCalledWith(true);
    expect(onBusyChange).toHaveBeenCalledWith(false);
    expect(await screen.findByText(/配置已导入/)).toBeTruthy();
  });
});
