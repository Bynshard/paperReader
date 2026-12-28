'use strict';

let diagnostics = [];
let captureRunning = false;
const DEFAULT_PORT = 23129;

function recordDiagnostic(entry) {
  if (!entry || typeof entry !== 'object') return;
  diagnostics.push(Object.assign({}, entry, { at: Date.now() }));
  if (diagnostics.length > 200) diagnostics = diagnostics.slice(-200);
}

function hostOf(raw) {
  try {
    const url = new URL(String(raw));
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    return url.hostname;
  } catch (_error) {
    return '';
  }
}

function safeHttpUrl(raw) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return '';
  try {
    const url = new URL(text);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    if (url.username || url.password) return '';
    return url.href;
  } catch (_error) {
    return '';
  }
}

function cleanText(value, max) {
  if (value == null) return '';
  return String(value).replace(/\s+/g, ' ').trim().slice(0, max);
}

function captureMetadata(paper) {
  const source = paper && typeof paper === 'object' ? paper : {};
  const metadata = {
    title: cleanText(source.title, 1000),
  };
  if (source.authors != null) {
    const authors = Array.isArray(source.authors) ? source.authors.map((entry) => cleanText(entry, 300)).filter(Boolean).join('; ') : cleanText(source.authors, 2000);
    if (authors) metadata.authors = authors;
  }
  if (source.source_url) {
    const sourceUrl = safeHttpUrl(source.source_url);
    if (sourceUrl) metadata.source_url = sourceUrl;
  }
  for (const key of ['doi', 'arxiv']) {
    const value = cleanText(source[key], key === 'doi' ? 500 : 200);
    if (value) metadata[key] = value;
  }
  for (const key of ['year', 'venue', 'abstract']) {
    if (source[key] != null && String(source[key]).trim()) metadata[key] = cleanText(source[key], key === 'abstract' ? 20000 : key === 'venue' ? 1000 : 40);
  }
  if (Array.isArray(source.tags)) {
    const tags = [];
    const seen = new Set();
    for (const raw of source.tags) {
      const tag = cleanText(raw, 100);
      if (!tag || seen.has(tag)) continue;
      seen.add(tag);
      tags.push(tag);
    }
    metadata.tags = tags;
  }
  // Deliberately never upload pdf_url, local paths or arbitrary page fields.
  return metadata;
}

async function loadState() {
  try {
    const state = await chrome.storage.local.get(null);
    return state && typeof state === 'object' ? state : {};
  } catch (_error) {
    return {};
  }
}

async function setBadge(text) {
  try {
    if (chrome.action && chrome.action.setBadgeText) await chrome.action.setBadgeText({ text });
    if (chrome.action && chrome.action.setBadgeBackgroundColor) {
      const color = text === '✓' ? '#2e7d32' : text === '!' ? '#c62828' : '#666666';
      await chrome.action.setBadgeBackgroundColor({ color });
    }
  } catch (_error) { /* badge is informational */ }
}

async function handleCapture(message) {
  const paper = message && message.paper && typeof message.paper === 'object' ? message.paper : {};
  const withPdf = !!(message && message.withPdf);
  const state = await loadState();
  const token = typeof state.token === 'string' ? state.token : '';
  const port = Number.isInteger(state.port) && state.port > 0 && state.port < 65536 ? state.port : DEFAULT_PORT;
  const metadata = captureMetadata(paper);
  try {
    if (!metadata.title) throw new Error('当前页面没有可采集的论文标题');
    if (!token) throw new Error('请先在扩展中填写插件连接码');
    let pdfBlob = null;
    if (withPdf) {
      const pdfUrl = safeHttpUrl(paper.pdf_url);
      if (!pdfUrl) throw new Error('当前页面没有可用的 PDF 下载地址');
      let response;
      try {
        response = await fetch(pdfUrl, { credentials: 'include' });
      } catch (_error) {
        recordDiagnostic({ event: 'pdf_fetch_error', host: hostOf(pdfUrl) });
        throw new Error('PDF 下载失败，请检查网络或登录状态');
      }
      recordDiagnostic({ event: 'pdf_headers', status: response.status, host: hostOf(pdfUrl) });
      if (!response.ok) throw new Error(`PDF 下载失败（HTTP ${response.status}）`);
      const buffer = await response.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      const header = bytes.length >= 5
        ? String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4])
        : '';
      if (header !== '%PDF-') throw new Error('下载的内容不是 PDF（可能需要先在浏览器登录）');
      pdfBlob = new Blob([buffer], { type: 'application/pdf' });
    }
    const form = new FormData();
    form.append('metadata', JSON.stringify(metadata));
    if (pdfBlob) form.append('pdf', pdfBlob, 'paper.pdf');
    let response;
    try {
      response = await fetch(`http://127.0.0.1:${port}/capture`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
    } catch (_error) {
      recordDiagnostic({ event: 'capture_end', result: 'error' });
      throw new Error('无法连接 Moonlight 桌面端，请确认已启用浏览器采集');
    }
    recordDiagnostic({ event: 'capture_response', status: response.status });
    let data = null;
    try { data = await response.json(); } catch (_error) { data = null; }
    if (!response.ok) {
      const reason = data && typeof data.error === 'string' ? data.error : `本地连接器返回错误（HTTP ${response.status}）`;
      recordDiagnostic({ event: 'capture_end', result: 'error' });
      throw new Error(reason);
    }
    recordDiagnostic({ event: 'capture_end', result: 'ok' });
    const outcome = { ok: true, result: data || {} };
    await chrome.storage.local.set({ lastCapture: outcome });
    await setBadge('✓');
    return outcome;
  } catch (error) {
    if (!diagnostics.length || diagnostics[diagnostics.length - 1].event !== 'capture_end') {
      recordDiagnostic({ event: 'capture_end', result: 'error' });
    } else if (diagnostics[diagnostics.length - 1].result !== 'error') {
      recordDiagnostic({ event: 'capture_end', result: 'error' });
    }
    const messageText = error && error.message ? error.message : String(error);
    const outcome = { ok: false, error: messageText };
    try { await chrome.storage.local.set({ lastCapture: outcome }); } catch (_error) { /* ignore */ }
    await setBadge('!');
    return outcome;
  }
}

async function handleMessage(message) {
  const action = message && typeof message.action === 'string' ? message.action : '';
  if (action === 'diagnostics') {
    return { ok: true, result: diagnostics.map((entry) => Object.assign({}, entry)) };
  }
  if (action === 'state') {
    const state = await loadState();
    return {
      ok: true,
      result: {
        configured: typeof state.token === 'string' && state.token.length > 0,
        token: typeof state.token === 'string' ? state.token : '',
        port: Number.isInteger(state.port) ? state.port : DEFAULT_PORT,
        lastCapture: state.lastCapture || null,
      },
    };
  }
  if (action === 'configure') {
    const next = {};
    if (typeof message.token === 'string') next.token = message.token.trim();
    if (Number.isInteger(message.port) && message.port > 0 && message.port < 65536) next.port = message.port;
    await chrome.storage.local.set(next);
    return { ok: true };
  }
  if (action === 'capture') {
    if (captureRunning) return { ok: false, error: '已有采集任务正在进行' };
    captureRunning = true;
    try {
      return await handleCapture(message);
    } finally {
      captureRunning = false;
    }
  }
  return { ok: false, error: '未知操作' };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  Promise.resolve()
    .then(() => handleMessage(message || {}))
    .then((result) => sendResponse(result))
    .catch((error) => sendResponse({ ok: false, error: error && error.message ? error.message : String(error) }));
  return true;
});
