import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHttpBridge, newRequestId } from '../src/api';

/** jsdom's Blob has no #text(); read it through FileReader like the api fallback. */
function readBlob(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

type Call = { url: string; init: RequestInit };
let calls: Call[] = [];

function mockFetch(result: unknown, status = 200) {
  const fn = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return { status, json: async () => ({ ok: status < 400, result }) } as unknown as Response;
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

beforeEach(() => {
  calls = [];
  sessionStorage.clear();
  localStorage.clear();
  window.history.replaceState(null, '', '/?token=abc123');
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
  sessionStorage.clear();
  localStorage.clear();
});

describe('LAN / PWA bridge', () => {
  it('pairs from ?token, strips it from the address bar and authenticates RPC calls', async () => {
    mockFetch({ pong: true });
    const bridge = createHttpBridge();

    await expect(bridge.call('ping', { echo: 7 })).resolves.toEqual({ pong: true });

    expect(window.location.search).toBe('', 'the token must not stay in the visible URL');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('/api/rpc');
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer abc123');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ method: 'ping', params: { echo: 7 } });
    expect(sessionStorage.getItem('moonlight-lan-token')).toBe('abc123');
    expect(localStorage.getItem('moonlight-lan-token')).toBe('abc123');
  });

  it('resolves a paper pdf to a range-capable /api/pdf URL instead of bytes', async () => {
    mockFetch({ version_id: 'v-1', pages: 12 });
    const bridge = createHttpBridge();

    await expect(bridge.readPdf('paper', 'source')).resolves.toEqual({
      versionId: 'v-1',
      pages: 12,
      url: '/api/pdf/v-1?token=abc123',
    });
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.method).toBe('paper_pdf');
    expect(body.params).toEqual({ paper_id: 'paper', kind: 'source', version_id: undefined });
  });

  it('fetches app info through the shared RPC instead of the Electron preload', async () => {
    mockFetch({ version: '0.1.0', library: '/library', headless: true, model: '', credentialConfigured: false });
    const bridge = createHttpBridge();
    await expect(bridge.appInfo()).resolves.toMatchObject({ version: '0.1.0', headless: true });
    expect(JSON.parse(String(calls[0].init.body)).method).toBe('app_info');
  });

  it('subscribes to /api/events with the token and forwards parsed events', async () => {
    const sources: FakeEventSource[] = [];
    class FakeEventSource {
      closed = false;
      readonly listeners = new Map<string, (event: MessageEvent) => void>();
      constructor(readonly url: string) { sources.push(this); }
      addEventListener(type: string, listener: EventListener) { this.listeners.set(type, listener as (event: MessageEvent) => void); }
      removeEventListener(type: string) { this.listeners.delete(type); }
      close() { this.closed = true; }
      emit(data: string) { this.listeners.get('message')?.({ data } as MessageEvent); }
    }
    vi.stubGlobal('EventSource', FakeEventSource);

    const bridge = createHttpBridge();
    const seen: unknown[] = [];
    const off = bridge.onEvent((event) => seen.push(event));
    const second = vi.fn();
    const offSecond = bridge.onEvent(second);

    expect(sources).toHaveLength(1);
    expect(sources[0].url).toBe('/api/events?token=abc123');
    sources[0].emit(JSON.stringify({ event: 'ai_delta', request_id: 'r-1', answer: '你好' }));
    sources[0].emit('not json');
    expect(seen).toEqual([{ event: 'ai_delta', request_id: 'r-1', answer: '你好' }]);
    expect(second).toHaveBeenCalledOnce();

    off();
    expect(sources[0].closed).toBe(false);
    sources[0].emit(JSON.stringify({ event: 'job' }));
    expect(seen).toHaveLength(1);
    expect(second).toHaveBeenCalledTimes(2);
    offSecond();
    expect(sources[0].closed).toBe(true);
  });

  it('previews LAN context through ai_preview so the tablet shows real history', async () => {
    const bridge = createHttpBridge();
    mockFetch({ prompt: 'evidence', history: '用户：q', history_count: 1, context_info: { version_id: 'v' } });
    await expect(bridge.aiAction!('preview', { paper_id: 'p', kind: 'ask', include_history: true })).resolves.toMatchObject({ history_count: 1 });
    expect(JSON.parse(String(calls[0].init.body)).method).toBe('ai_preview');
  });

  it('routes reader AI turns and cancellation through explain/ai_cancel', async () => {
    const bridge = createHttpBridge();
    mockFetch({ answer: 'a', sources: [] });
    await expect(bridge.aiAction!('run', { kind: 'ask', paper_id: 'p', question: 'q', request_id: 'r-1' })).resolves.toEqual({ answer: 'a', sources: [] });
    expect(JSON.parse(String(calls[0].init.body)).method).toBe('explain');
    mockFetch({ ok: true, cancelled: true });
    await bridge.aiAction!('cancel', { request_id: 'r-1' });
    expect(JSON.parse(String(calls[1].init.body))).toEqual({ method: 'ai_cancel', params: { request_id: 'r-1' } });
  });

  it('routes quick explanations through the desktop AI service with an ephemeral flag', async () => {
    const aiAction = vi.fn(async () => ({ answer: 'ok', sources: [] }));
    const call = vi.fn(async () => ({ answer: 'fallback', sources: [] }));
    (window as any).moonlight = { aiAction, call, onEvent: () => () => undefined, appInfo: async () => ({}), pickPdfs: async () => [], readPdf: async () => ({}), pickDirectory: async () => null, revealAttachment: async () => undefined, syncSettings: async () => ({}), configureSync: async () => ({}), saveText: async () => ({ saved: true }) };
    try {
      const { api } = await import('../src/api');
      await expect(api.quickExplain({ paper_id: 'p', question: 'q', request_id: 'r-1' })).resolves.toEqual({ answer: 'ok', sources: [] });
      expect(aiAction).toHaveBeenCalledWith('run', expect.objectContaining({ paper_id: 'p', question: 'q', request_id: 'r-1', ephemeral: true, kind: 'explain' }));
      expect(call).not.toHaveBeenCalled();
    } finally {
      delete (window as any).moonlight;
    }
  });

  it('fails with an actionable message when the tablet was opened without a token', async () => {
    window.history.replaceState(null, '', '/');
    sessionStorage.clear();
    localStorage.clear();
    const bridge = createHttpBridge();
    await expect(bridge.call('ping')).rejects.toThrow(/尚未配对/);
  });

  it('surfaces an expired pairing instead of silently returning empty data', async () => {
    mockFetch({}, 401);
    const bridge = createHttpBridge();
    await expect(bridge.call('ping')).rejects.toThrow(/配对已失效/);
  });

  it('retries a transient 503 twice with backoff and then succeeds', async () => {
    const statuses = [503, 503, 200];
    let index = 0;
    const fn = vi.fn(async () => {
      const status = statuses[index++] ?? 200;
      return {
        status,
        json: async () => (status === 503 ? { ok: false, error: 'server busy' } : { ok: true, result: { pong: true } }),
      } as unknown as Response;
    });
    vi.stubGlobal('fetch', fn);
    const bridge = createHttpBridge();
    await expect(bridge.call('ping')).resolves.toEqual({ pong: true });
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('reports a clear busy error after the two 503 retries are exhausted', async () => {
    const fn = vi.fn(async () => ({ status: 503, json: async () => ({ ok: false, error: 'server busy' }) } as unknown as Response));
    vi.stubGlobal('fetch', fn);
    const bridge = createHttpBridge();
    await expect(bridge.call('ping')).rejects.toThrow(/HTTP 503/);
    expect(fn).toHaveBeenCalledTimes(3);
  });
});

describe('repository review contracts (PAD-01 / PAD-03 / NOTE-01)', () => {
  it('PAD-01: newRequestId falls back to random hex when crypto.randomUUID is missing', () => {
    vi.stubGlobal('crypto', { getRandomValues: (bytes: Uint8Array) => { bytes.fill(0x7b); return bytes; } });
    expect(newRequestId()).toBe('7b'.repeat(16));
    vi.stubGlobal('crypto', {});
    expect(newRequestId()).toMatch(/^req-[0-9a-f]+-[0-9a-f]{24}$/);
    vi.stubGlobal('crypto', { randomUUID: () => 'uuid-abc' });
    expect(newRequestId()).toBe('uuid-abc');
  });

  it('NOTE-01: updatePaper forwards the optimistic revision when one is given', async () => {
    const call = vi.fn(async () => ({ ...({ id: 'p', notes: 'n' } as object) }));
    (window as any).moonlight = { call, onEvent: () => () => undefined, appInfo: async () => ({}), pickPdfs: async () => [], readPdf: async () => ({}), pickDirectory: async () => null, revealAttachment: async () => undefined, syncSettings: async () => ({}), configureSync: async () => ({}), saveText: async () => ({ saved: true }) };
    try {
      const { api } = await import('../src/api');
      await api.updatePaper('p', { notes: 'n' }, 42);
      expect(call.mock.calls[0]).toEqual(['update_paper', { paper_id: 'p', fields: { notes: 'n' }, expected_updated_at: 42 }]);
      await api.updatePaper('p', { notes: 'n' });
      expect(call.mock.calls[1][1]).toEqual({ paper_id: 'p', fields: { notes: 'n' } });
    } finally {
      delete (window as any).moonlight;
    }
  });

  it('PAD-03: browser saveText verifies the Blob and reports a download only after delivery', async () => {
    const bridge = createHttpBridge();
    const blobs: Blob[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const create = vi.fn((blob: Blob) => { blobs.push(blob); return 'blob:review'; });
    const revoke = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { value: create, configurable: true, writable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: revoke, configurable: true, writable: true });
    try {
      await expect(bridge.saveText('notes.md', '导出内容')).resolves.toEqual({ saved: true, download: true });
      expect(blobs).toHaveLength(1);
      await expect(readBlob(blobs[0]!)).resolves.toBe('导出内容');
      expect(click).toHaveBeenCalledTimes(1);
      expect(revoke).not.toHaveBeenCalled();
    } finally {
      delete (URL as any).createObjectURL;
      delete (URL as any).revokeObjectURL;
      click.mockRestore();
    }
  });

  it('WIDE-17: Android WebView saveText hands the download a blob: URL, never a data: URL', async () => {
    const bridge = createHttpBridge();
    const hrefs: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { hrefs.push(this.href); });
    const create = vi.fn(() => 'blob:android-review');
    const revoke = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { value: create, configurable: true, writable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: revoke, configurable: true, writable: true });
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Linux; Android 13; Pixel 7 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36; wv',
      configurable: true,
    });
    const readDataUrl = vi.spyOn(FileReader.prototype, 'readAsDataURL');
    try {
      await expect(bridge.saveText('notes.md', '导出内容')).resolves.toEqual({ saved: true, download: true });
      expect(create).toHaveBeenCalledTimes(1);
      expect(hrefs).toEqual(['blob:android-review']);
      // The old Android branch embedded the payload in a data: URL, which the
      // native persistence listener cannot save.
      expect(readDataUrl).not.toHaveBeenCalled();
    } finally {
      delete (navigator as { userAgent?: string }).userAgent;
      delete (URL as any).createObjectURL;
      delete (URL as any).revokeObjectURL;
      readDataUrl.mockRestore();
      click.mockRestore();
    }
  });

  it('PAD-03: browser saveText rejects instead of reporting success when the Blob content is missing', async () => {
    const bridge = createHttpBridge();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    // jsdom has no Blob#text, so expose a failing one for this url/revoke-free path.
    Object.defineProperty(Blob.prototype, 'text', { value: vi.fn().mockRejectedValueOnce(new Error('blob unavailable')), configurable: true });
    try {
      await expect(bridge.saveText('notes.md', '内容')).rejects.toThrow(/blob unavailable/);
      expect(click).not.toHaveBeenCalled();
    } finally {
      delete (Blob.prototype as any).text;
      click.mockRestore();
    }
  });

  it('PAD-03: browser saveText writes the real file when the File System Access API exists', async () => {
    const bridge = createHttpBridge();
    let written: Blob | null = null;
    const close = vi.fn(async () => undefined);
    const write = vi.fn(async (blob: Blob) => { written = blob; });
    (window as any).showSaveFilePicker = vi.fn(async () => ({ name: 'notes.md', createWritable: async () => ({ write, close }) }));
    try {
      await expect(bridge.saveText('notes.md', '本地文件内容')).resolves.toMatchObject({ saved: true, path: 'notes.md' });
      expect(write).toHaveBeenCalledTimes(1);
      await expect(readBlob(written as unknown as Blob)).resolves.toBe('本地文件内容');
      expect(close).toHaveBeenCalled();
    } finally {
      delete (window as any).showSaveFilePicker;
    }
  });
});
