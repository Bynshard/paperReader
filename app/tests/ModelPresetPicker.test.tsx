import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ModelPresetPicker from '../src/ModelPresetPicker';

const presets = [
  { id: 'translation-default', name: 'DeepSeek Flash（极速翻译）', provider_preset: 'deepseek' as const, base_url: 'https://api.deepseek.com/v1', model: 'deepseek-flash', supports_thinking: true, key_configured: true },
  { id: 'qa-default', name: 'DeepSeek V4 Pro（深度思考问答）', provider_preset: 'deepseek' as const, base_url: 'https://api.deepseek.com/v1', model: 'deepseek-v4-pro', supports_thinking: true, key_configured: true },
];

describe('ModelPresetPicker', () => {
  it('shows the active preset and switches the Q&A role from the composer menu', async () => {
    const onChange = vi.fn();
    render(<ModelPresetPicker presets={presets} value="qa-default" onChange={onChange} />);
    const pill = screen.getByRole('button', { name: 'AI 问答模型' });
    expect(pill.textContent).toContain('DeepSeek V4 Pro');
    expect(pill.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(pill);
    expect(pill.getAttribute('aria-expanded')).toBe('true');
    const menu = await waitFor(() => {
      const element = document.querySelector('.model-picker');
      expect(element).not.toBeNull();
      return element as HTMLElement;
    });
    expect(menu.textContent).toContain('deepseek-flash');
    expect(menu.textContent).toContain('deepseek-v4-pro');
    fireEvent.click(screen.getByText('DeepSeek Flash（极速翻译）', { exact: false }));
    expect(onChange).toHaveBeenCalledWith('translation-default');
    await waitFor(() => expect(document.querySelector('.model-picker')).toBeNull());
  });

  it('opens the advanced preset manager without changing the model', async () => {
    const onChange = vi.fn();
    const onManage = vi.fn();
    render(<ModelPresetPicker presets={presets} value="qa-default" onChange={onChange} onManage={onManage} />);
    fireEvent.click(screen.getByRole('button', { name: 'AI 问答模型' }));
    fireEvent.click(await screen.findByText('管理模型预设…'));
    expect(onManage).toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('stays a readable disabled pill when no preset has been configured', () => {
    render(<ModelPresetPicker presets={[]} onChange={vi.fn()} disabled />);
    const pill = screen.getByRole('button', { name: 'AI 问答模型' }) as HTMLButtonElement;
    expect(pill.disabled).toBe(true);
    expect(pill.textContent).toContain('默认模型');
  });
});
