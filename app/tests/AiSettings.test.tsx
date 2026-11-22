import { render, screen, fireEvent } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AiSettings from '../src/AiSettings';

const api = vi.hoisted(() => ({
  aiStatus: vi.fn(),
  aiAction: vi.fn(),
  translationAction: vi.fn(),
  onEvent: vi.fn(() => () => undefined),
}));
vi.mock('../src/api', () => ({ api }));

beforeEach(() => {
  vi.clearAllMocks();
  api.aiStatus.mockResolvedValue({ provider: 'api', model: '', chat_model: '', account: null, models: [], loginPending: false });
  api.translationAction.mockResolvedValue({
    base_url: 'https://api.example.com/v1', model: 'qwen-mt', babeldoc: '', qps: 6,
    key_configured: true, pending_restart: false,
  });
  api.aiAction.mockResolvedValue({});
  api.onEvent.mockReturnValue(() => undefined);
});

describe('AI settings provider clarity', () => {
  it('hides Codex login/limits for the API provider and shows the reused API base', async () => {
    render(<AiSettings />);
    expect(await screen.findByText(/api\.example\.com\/v1/)).toBeTruthy();
    expect(screen.queryByText('通过浏览器登录 Codex')).toBeNull();
    expect(screen.queryByText('尚未登录 Codex')).toBeNull();
    expect(screen.getByRole('button', { name: '管理问答模型' })).toBeTruthy();
    expect(screen.getByText(/qwen-mt/)).toBeTruthy();
  });

  it('opens the role preset settings without saving a second model override', async () => {
    const onConfigure = vi.fn();
    render(<AiSettings onConfigure={onConfigure} />);
    await screen.findByText(/api\.example\.com\/v1/);
    fireEvent.click(screen.getByRole('button', { name: '管理问答模型' }));
    expect(onConfigure).toHaveBeenCalledOnce();
    expect(api.aiAction).not.toHaveBeenCalled();
  });

  it('shows the Codex account area only when the Codex provider is selected', async () => {
    api.aiStatus.mockResolvedValue({ provider: 'codex', model: '', chat_model: '', account: null, models: [], loginPending: false });
    render(<AiSettings />);
    expect(await screen.findByText('尚未登录 Codex')).toBeTruthy();
    expect(screen.getByText('通过浏览器登录 Codex')).toBeTruthy();
    expect(screen.queryByLabelText('问答专用模型')).toBeNull();
  });
});
