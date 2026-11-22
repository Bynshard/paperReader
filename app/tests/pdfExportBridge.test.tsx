import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHttpBridge } from '../src/api';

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

/** jsdom cannot download, so capture the anchors the bridge clicks. */
function captureDownloads() {
  const anchors: HTMLAnchorElement[] = [];
  const spy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    anchors.push(this);
  });
  return { anchors, restore: () => spy.mockRestore() };
}

beforeEach(() => {
  calls = [];
  sessionStorage.clear();
  localStorage.clear();
  window.history.replaceState(null, '', '/?token=abc123');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
  sessionStorage.clear();
  localStorage.clear();
  delete (window as any).moonlight;
});

describe('LAN / PWA PDF export fallback (Batch G2)', () => {
  it('downloads an explicit version through /api/pdf with the pairing token', async () => {
    const { anchors, restore } = captureDownloads();
    try {
      const bridge = createHttpBridge();
      const result = await bridge.exportPdf!({ paperId: 'p', kind: 'translated', versionId: 'v-7', defaultName: '论文译文' });
      expect(result).toEqual({ saved: true, download: true, versionId: 'v-7', kind: 'translated' });
      expect(calls).toHaveLength(0);
      expect(anchors).toHaveLength(1);
      const anchor = anchors[0];
      expect(anchor.download).toBe('论文译文.pdf');
      const url = new URL(anchor.href);
      expect(url.pathname).toBe('/api/pdf/v-7');
      expect(url.searchParams.get('token')).toBe('abc123');
      expect(url.searchParams.get('download')).toBe('论文译文.pdf');
      expect(anchor.isConnected, 'anchor must not stay in the DOM').toBe(false);
    } finally {
      restore();
    }
  });

  it('resolves the primary translated version when no versionId is given', async () => {
    mockFetch({ version_id: 'v-primary', pages: 9 });
    const { anchors, restore } = captureDownloads();
    try {
      const bridge = createHttpBridge();
      const result = await bridge.exportPdf!({ paperId: 'paper-1', kind: 'translated' });
      expect(result).toMatchObject({ saved: true, download: true, versionId: 'v-primary' });
      expect(JSON.parse(String(calls[0].init.body))).toEqual({ method: 'paper_pdf', params: { paper_id: 'paper-1', kind: 'translated' } });
      expect(anchors[0].download).toBe('moonlight-译文.pdf');
    } finally {
      restore();
    }
  });

  it('refuses to export without any way to identify a version', async () => {
    const bridge = createHttpBridge();
    await expect(bridge.exportPdf!({ kind: 'translated' })).rejects.toThrow(/缺少论文标识/);
  });

  it('reports revealVersion as desktop-only instead of returning nothing', async () => {
    const bridge = createHttpBridge();
    const result = await bridge.revealVersion!({ paperId: 'p', kind: 'translated' });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/桌面端/);
  });
});

describe('api surface shared with the reader (Batch G2 contracts)', () => {
  it('passes a per-run thinking flag to start_translate and omits it when undefined', async () => {
    const call = vi.fn(async () => ({ job_id: 'job-1' }));
    (window as any).moonlight = { call, onEvent: () => () => undefined, appInfo: async () => ({}), pickPdfs: async () => [], readPdf: async () => ({}), pickDirectory: async () => null, revealAttachment: async () => undefined, syncSettings: async () => ({}), configureSync: async () => ({}), saveText: async () => ({ saved: true }) };
    const { api } = await import('../src/api');
    await api.startTranslate('paper', '1-3', 'src', true);
    expect(call).toHaveBeenCalledWith('start_translate', { paper_id: 'paper', pages: '1-3', version_id: 'src', thinking: true });
    await api.startTranslate('paper');
    expect(call).toHaveBeenLastCalledWith('start_translate', { paper_id: 'paper', pages: undefined, version_id: undefined });
  });

  it('explains that exporting needs an updated desktop client when the bridge is old', async () => {
    (window as any).moonlight = { call: vi.fn(async () => ({})), onEvent: () => () => undefined, appInfo: async () => ({}), pickPdfs: async () => [], readPdf: async () => ({}), pickDirectory: async () => null, revealAttachment: async () => undefined, syncSettings: async () => ({}), configureSync: async () => ({}), saveText: async () => ({ saved: true }) };
    const { api } = await import('../src/api');
    await expect(api.exportPdf({ paperId: 'p', kind: 'translated' })).rejects.toThrow(/升级桌面客户端/);
    const reveal = await api.revealVersion({ paperId: 'p', kind: 'translated' });
    expect(reveal.ok).toBe(false);
    expect(reveal.error).toMatch(/桌面端/);
  });

  it('forwards the desktop exportPdf/revealVersion bridge results untouched', async () => {
    const exportPdf = vi.fn(async () => ({ saved: true, path: '/tmp/out.pdf' }));
    const revealVersion = vi.fn(async () => ({ ok: true, path: '/tmp/v.pdf' }));
    (window as any).moonlight = { call: vi.fn(async () => ({})), exportPdf, revealVersion, onEvent: () => () => undefined, appInfo: async () => ({}), pickPdfs: async () => [], readPdf: async () => ({}), pickDirectory: async () => null, revealAttachment: async () => undefined, syncSettings: async () => ({}), configureSync: async () => ({}), saveText: async () => ({ saved: true }) };
    const { api } = await import('../src/api');
    await expect(api.exportPdf({ paperId: 'p', kind: 'translated', defaultName: 'a.pdf' })).resolves.toEqual({ saved: true, path: '/tmp/out.pdf' });
    expect(exportPdf).toHaveBeenCalledWith({ paperId: 'p', kind: 'translated', defaultName: 'a.pdf' });
    await expect(api.revealVersion({ paperId: 'p', versionId: 'v-1' })).resolves.toEqual({ ok: true, path: '/tmp/v.pdf' });
    expect(revealVersion).toHaveBeenCalledWith({ paperId: 'p', versionId: 'v-1' });
  });
});
