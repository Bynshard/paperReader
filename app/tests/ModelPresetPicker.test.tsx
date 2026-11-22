import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ModelPresetPicker from '../src/ModelPresetPicker';

const presets = [
  { id: 'translation-default', name: 'DeepSeek Flash（极速翻译）', provider_preset: 'deepseek' as const, base_url: 'https://api.deepseek.com/v1', model: 'deepseek-flash', supports_thinking: true, key_configured: true },
  { id: 'qa-default', name: 'DeepSeek V4 Pro（深度思考问答）', provider_preset: 'deepseek' as const, base_url: 'https://api.deepseek.com/v1', model: 'deepseek-v4-pro', supports_thinking: true, key_configured: true },
];

const openMenu = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'AI 问答模型' }));
  const menu = await waitFor(() => {
    const element = document.querySelector('.model-picker');
    expect(element).not.toBeNull();
    return element as HTMLElement;
  });
  const buttons = Array.from(menu.querySelectorAll('button'));
  return {menu, buttons};
};

describe('ModelPresetPicker', () => {
  it('shows the active preset and switches the Q&A role from the composer menu', async () => {
    const onChange = vi.fn();
    render(<ModelPresetPicker presets={presets} value="qa-default" onChange={onChange} />);
    const pill = screen.getByRole('button', { name: 'AI 问答模型' });
    // Accessible contract: a labelled pill with an expanded state and a menu popup.
    expect(pill.getAttribute('aria-haspopup')).toBe('menu');
    expect(pill.getAttribute('aria-expanded')).toBe('false');
    expect(pill.textContent).toContain('DeepSeek V4 Pro');
    expect(pill.textContent).toContain('deepseek-v4-pro');
    const {menu, buttons} = await openMenu();
    expect(pill.getAttribute('aria-expanded')).toBe('true');
    // Moonlight CSS menu (not a native select) listing every preset by model name.
    expect(menu.className).toContain('menu');
    expect(menu.getAttribute('aria-label')).toBe('AI 问答模型');
    expect(menu.textContent).toContain('deepseek-flash');
    expect(menu.textContent).toContain('deepseek-v4-pro');
    const active = buttons.find((button) => button.getAttribute('aria-pressed') === 'true');
    expect(active?.textContent).toContain('DeepSeek V4 Pro（深度思考问答）');
    const flash = buttons.find((button) => button.textContent?.includes('DeepSeek Flash'));
    expect(flash).toBeTruthy();
    fireEvent.click(flash!);
    expect(onChange).toHaveBeenCalledWith('translation-default');
    await waitFor(() => expect(document.querySelector('.model-picker')).toBeNull());
  });

  it('opens the advanced preset manager without changing the model', async () => {
    const onChange = vi.fn();
    const onManage = vi.fn();
    render(<ModelPresetPicker presets={presets} value="qa-default" onChange={onChange} onManage={onManage} />);
    await openMenu();
    fireEvent.click(await screen.findByText('管理预设…'));
    expect(onManage).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
    await waitFor(() => expect(document.querySelector('.model-picker')).toBeNull());
  });

  it('hides the manage entry when no handler is wired and closes on Escape', async () => {
    const onChange = vi.fn();
    render(<ModelPresetPicker presets={presets} value="qa-default" onChange={onChange} />);
    await openMenu();
    expect(screen.queryByText('管理预设…')).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(document.querySelector('.model-picker')).toBeNull());
    expect(onChange).not.toHaveBeenCalled();
  });

  it('falls back to the first preset and stays a readable disabled pill when unconfigured', () => {
    render(<ModelPresetPicker presets={[]} onChange={vi.fn()} disabled />);
    const pill = screen.getByRole('button', { name: 'AI 问答模型' }) as HTMLButtonElement;
    expect(pill.disabled).toBe(true);
    expect(pill.textContent).toContain('默认模型');
  });
});
