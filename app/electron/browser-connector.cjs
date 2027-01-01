/**
 * Loopback connector for the Moonlight browser extension.
 *
 * Security invariants:
 *  - binds only 127.0.0.1 and requires an explicit enable;
 *  - only Chrome/Edge extension origins are accepted;
 *  - every non-preflight request needs the current local connection token;
 *  - uploaded PDFs are written to private temporary files and removed after
 *    the import transaction; metadata and filesystem paths are whitelisted.
 */
const http = require('node:http');
const crypto = require('node:crypto');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const EXTENSION_ORIGIN = /^chrome-extension:\/\/[a-pA-P]{32}$/;
const MAX_BODY_BYTES = 96 * 1024 * 1024;

function collapse(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function normalizeDoi(value) {
  return String(value == null ? '' : value)
    .trim()
    .replace(/^doi\s*:\s*/i, '')
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
    .replace(/[.,;]+$/, '')
    .toLowerCase();
}

function normalizeArxiv(value) {
  return String(value == null ? '' : value)
    .trim()
    .replace(/^arxiv\s*:\s*/i, '')
    .replace(/[?#].*$/, '')
    .replace(/^(?:https?:\/\/)?(?:export\.|www\.)?arxiv\.org\/(?:abs|pdf)\//i, '')
    .replace(/\.pdf$/i, '')
    .replace(/\/+$/, '')
    .replace(/v\d+$/i, '')
    .toLowerCase();
}

function safeSourceUrl(raw) {
  const value = String(raw == null ? '' : raw).trim();
  if (!value) return '';
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('来源地址无效');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('来源地址只支持公开的 http(s) 链接');
  }
  return url.href;
}

function normalizeCapture(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('采集数据格式无效');
  }
  const title = collapse(input.title);
  if (!title) throw new Error('缺少论文标题');
  if (title.length > 1000) throw new Error('论文标题过长');
  const result = { title };
  if (input.authors !== undefined) {
    const authors = Array.isArray(input.authors)
      ? input.authors.map((entry) => collapse(entry)).filter(Boolean).join('; ')
      : collapse(input.authors);
    if (authors) result.authors = authors.slice(0, 2000);
  }
  const sourceUrl = safeSourceUrl(input.source_url);
  if (sourceUrl) result.source_url = sourceUrl;
  const doi = normalizeDoi(input.doi);
  if (doi) result.doi = doi.slice(0, 500);
  const arxiv = normalizeArxiv(input.arxiv);
  if (arxiv) result.arxiv = arxiv.slice(0, 200);
  for (const key of ['abstract', 'venue']) {
    if (input[key] !== undefined) {
      const text = String(input[key] == null ? '' : input[key]).trim();
      if (text) result[key] = key === 'abstract' ? text.slice(0, 20000) : text.slice(0, 1000);
    }
  }
  if (input.year !== undefined && input.year !== null && String(input.year).trim()) {
    result.year = String(input.year).trim().slice(0, 40);
  }
  if (input.tags !== undefined) {
    if (!Array.isArray(input.tags)) throw new Error('标签格式无效');
    const tags = [];
    const seen = new Set();
    for (const raw of input.tags) {
      if (typeof raw !== 'string') throw new Error('标签格式无效');
      const tag = collapse(raw);
      if (!tag) continue;
      if (tag.length > 100) throw new Error('单个标签不能超过 100 个字符');
      if (seen.has(tag)) continue;
      seen.add(tag);
      tags.push(tag);
      if (tags.length >= 50) break;
    }
    result.tags = tags;
  }
  return result;
}

function sendJson(res, status, value, origin, extraHeaders = {}) {
  const payload = JSON.stringify(value);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
    ...(origin ? {
      'Access-Control-Allow-Origin': origin,
      'Vary': 'Origin',
    } : {}),
    ...extraHeaders,
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('上传内容超过大小上限'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks, total)));
    req.on('error', reject);
  });
}

function tokenMatches(expected, header) {
  if (typeof header !== 'string') return false;
  const prefix = 'Bearer ';
  if (!header.startsWith(prefix)) return false;
  const supplied = header.slice(prefix.length);
  const left = Buffer.from(expected, 'utf8');
  const right = Buffer.from(supplied, 'utf8');
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function createBrowserConnector({ file, port = 0, call, emit, trace } = {}) {
  const traceEvent = (name, fields = {}) => {
    try { if (typeof trace === 'function') trace(name, fields); } catch { /* diagnostics must not break capture */ }
  };
  const emitEvent = (event) => {
    try { if (typeof emit === 'function') emit(event); } catch { /* renderer notifications are best-effort */ }
  };
  let settings = {
    enabled: false,
    token: crypto.randomBytes(32).toString('hex'),
    requestedPort: Number.isInteger(port) && port >= 0 ? port : 0,
    lastPort: Number.isInteger(port) && port > 0 ? port : 0,
  };
  let server = null;
  let listeningPort = 0;
  let activeCaptures = 0;
  let error = '';
  let configureQueue = Promise.resolve();
  let tempRoot = null;

  async function persist() {
    const payload = JSON.stringify({
      enabled: settings.enabled,
      token: settings.token,
      port: listeningPort || settings.lastPort || settings.requestedPort || 0,
    });
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file + '.tmp', payload, { mode: 0o600 });
    await fsp.rename(file + '.tmp', file);
  }

  function summary() {
    return {
      enabled: !!settings.enabled && !!server,
      port: listeningPort || settings.lastPort || settings.requestedPort || 0,
      token: settings.token,
      error,
    };
  }

  async function handleCapture(req, res, origin, route) {
    activeCaptures += 1;
    let temporary = null;
    try {
      const contentType = String(req.headers['content-type'] || '');
      if (!/^multipart\/form-data;/i.test(contentType)) {
        sendJson(res, 400, { error: '采集请求必须是 multipart/form-data' }, origin);
        traceEvent('http', { route, status: 400 });
        return;
      }
      const body = await readBody(req);
      let form;
      try {
        form = await new Response(body, { headers: { 'content-type': contentType } }).formData();
      } catch {
        throw new Error('无法解析上传的采集数据');
      }
      const metadataRaw = form.get('metadata');
      if (typeof metadataRaw !== 'string') throw new Error('缺少论文元数据');
      let metadata;
      try {
        metadata = JSON.parse(metadataRaw);
      } catch {
        throw new Error('论文元数据不是有效的 JSON');
      }
      const normalized = normalizeCapture(metadata);
      const pdfValue = form.get('pdf');
      const params = { ...normalized };
      if (pdfValue !== null && pdfValue !== undefined) {
        if (typeof pdfValue === 'string') throw new Error('上传的 PDF 文件无效');
        if (typeof pdfValue.arrayBuffer !== 'function') throw new Error('上传的 PDF 文件无效');
        const bytes = Buffer.from(await pdfValue.arrayBuffer());
        if (bytes.length < 5 || bytes.subarray(0, 5).toString('latin1') !== '%PDF-') {
          throw new Error('上传的文件不是 PDF（缺少 %PDF 头）');
        }
        if (bytes.length > MAX_BODY_BYTES) throw new Error('PDF 文件超过大小上限');
        if (!tempRoot) {
          tempRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'moonlight-browser-capture-'));
        }
        temporary = path.join(tempRoot, `capture-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.pdf`);
        await fsp.writeFile(temporary, bytes, { mode: 0o600 });
        params.pdf_path = temporary;
      }
      const result = await call('capture_web', params);
      const reply = result && typeof result === 'object' ? result : { status: 'imported', pdf_saved: !!temporary };
      if (reply && reply.paper_id) {
        await Promise.resolve(call('refresh_citations', { paper_id: reply.paper_id })).catch(() => undefined);
      }
      if (temporary) {
        await fsp.rm(temporary, { force: true }).catch(() => {});
        temporary = null;
      }
      if (reply.paper_id) emitEvent({ event: 'browser_capture', paper_id: reply.paper_id });
      sendJson(res, 200, reply, origin);
      traceEvent('http', { route, status: 200 });
    } catch (failure) {
      const message = failure && failure.message ? failure.message : String(failure);
      const status = /不是 PDF|缺少|格式无效|过期|只能|不能超过|无效|只支持|上传/.test(message) ? 400 : 500;
      if (temporary) {
        await fsp.rm(temporary, { force: true }).catch(() => {});
        temporary = null;
      }
      sendJson(res, status, { error: message }, origin);
      traceEvent('http', { route, status });
    } finally {
      activeCaptures -= 1;
      if (temporary) await fsp.rm(temporary, { force: true }).catch(() => {});
    }
  }

  function routeName(pathname) {
    if (pathname === '/status') return 'status';
    if (pathname === '/collections') return 'collections';
    if (pathname === '/capture') return 'capture';
    return 'unknown';
  }

  function handler(req, res) {
    const rawUrl = String(req.url || '/');
    let pathname = '/';
    try { pathname = new URL(rawUrl, 'http://127.0.0.1').pathname; } catch { pathname = rawUrl.split('?')[0]; }
    const route = routeName(pathname);
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
    const originOk = EXTENSION_ORIGIN.test(origin);
    if (!originOk) {
      sendJson(res, 403, { error: '只允许浏览器扩展访问本地连接器' }, '');
      traceEvent('http', { route, status: 403 });
      return;
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Max-Age': '600',
        'Vary': 'Origin',
      });
      res.end();
      traceEvent('http', { route, status: 204 });
      return;
    }
    if (!tokenMatches(settings.token, req.headers.authorization)) {
      sendJson(res, 401, { error: '连接码无效，请在扩展中更新插件连接码' }, origin);
      traceEvent('http', { route, status: 401 });
      return;
    }
    if (route === 'status' && req.method === 'GET') {
      sendJson(res, 200, { enabled: summary().enabled, port: summary().port }, origin);
      traceEvent('http', { route, status: 200 });
      return;
    }
    if (route === 'collections' && req.method === 'GET') {
      Promise.resolve()
        .then(() => call('list_taxonomy'))
        .then((result) => {
          const categories = result && Array.isArray(result.categories) ? result.categories : [];
          sendJson(res, 200, { categories }, origin);
          traceEvent('http', { route, status: 200 });
        })
        .catch((failure) => {
          sendJson(res, 500, { error: failure && failure.message ? failure.message : String(failure) }, origin);
          traceEvent('http', { route, status: 500 });
        });
      return;
    }
    if (route === 'capture' && req.method === 'POST') {
      if (activeCaptures > 0) {
        sendJson(res, 409, { error: '正在保存另一篇论文，请稍后再试' }, origin);
        traceEvent('http', { route, status: 409 });
        return;
      }
      handleCapture(req, res, origin, route);
      return;
    }
    sendJson(res, 404, { error: '未知的本地连接器路由' }, origin);
    traceEvent('http', { route: route === 'unknown' ? 'unknown' : route, status: 404 });
  }

  async function listen() {
    if (server && server.listening) return;
    error = '';
    const listenPort = settings.requestedPort;
    const nextServer = http.createServer(handler);
    try {
      await new Promise((resolve, reject) => {
        const onError = (failure) => {
          nextServer.removeListener('listening', onListening);
          reject(failure);
        };
        const onListening = () => {
          nextServer.removeListener('error', onError);
          resolve();
        };
        nextServer.once('error', onError);
        nextServer.once('listening', onListening);
        nextServer.listen(listenPort, '127.0.0.1');
      });
    } catch (failure) {
      error = failure && failure.message ? failure.message : String(failure);
      throw failure;
    }
    server = nextServer;
    server.on('error', (failure) => { error = failure && failure.message ? failure.message : String(failure); });
    listeningPort = server.address().port;
    settings.enabled = true;
    settings.lastPort = listeningPort;
    traceEvent('listener_ready', { port: listeningPort });
  }

  async function closeListener() {
    const active = server;
    server = null;
    listeningPort = 0;
    settings.enabled = false;
    if (!active) return;
    await new Promise((resolve) => {
      try { active.close(() => resolve()); } catch { resolve(); }
      if (typeof active.closeAllConnections === 'function') active.closeAllConnections();
    });
  }

  async function doConfigure(enabled) {
    if (enabled) {
      if (!server || !server.listening) await listen();
      else settings.enabled = true;
      error = '';
      await persist();
      return summary();
    }
    if (activeCaptures > 0) throw new Error('正在保存浏览器采集内容，请稍后停用');
    await closeListener();
    error = '';
    await persist();
    return summary();
  }

  function configure(enabled) {
    const task = configureQueue.then(() => doConfigure(!!enabled));
    configureQueue = task.catch(() => {});
    return task;
  }

  /** Raw main-process snapshot for portable config export. */
  function exportRaw() {
    return {
      enabled: !!settings.enabled,
      token: settings.token,
      port: listeningPort || settings.lastPort || settings.requestedPort || 0,
    };
  }

  /** Import a portable snapshot (enabled/port/token) and restart the listener. */
  async function doImport(raw) {
    if (!raw || typeof raw !== 'object') return summary();
    if (typeof raw.token === 'string' && /^[A-Za-z0-9_-]{16,}$/.test(raw.token)) {
      settings.token = raw.token;
    }
    if (Number.isInteger(raw.port) && raw.port > 0 && raw.port <= 65535) {
      settings.lastPort = raw.port;
      settings.requestedPort = raw.port;
    }
    const wantEnabled = typeof raw.enabled === 'boolean' ? raw.enabled : !!settings.enabled;
    if (wantEnabled) {
      if (server && server.listening) await closeListener();
      await listen();
      error = '';
      await persist();
      return summary();
    }
    if (activeCaptures > 0) throw new Error('正在保存浏览器采集内容，请稍后停用');
    await closeListener();
    error = '';
    await persist();
    return summary();
  }

  function importRaw(raw) {
    const task = configureQueue.then(() => doImport(raw));
    configureQueue = task.catch(() => {});
    return task;
  }

  async function rotate() {
    settings.token = crypto.randomBytes(32).toString('hex');
    await persist();
    return summary();
  }

  async function stop() {
    await configureQueue.catch(() => {});
    await closeListener();
    if (tempRoot) {
      const root = tempRoot;
      tempRoot = null;
      await fsp.rm(root, { recursive: true, force: true }).catch(() => {});
    }
  }

  async function load() {
    let restoreEnabled = false;
    try {
      const saved = JSON.parse(await fsp.readFile(file, 'utf8'));
      if (saved && typeof saved.token === 'string' && /^[A-Za-z0-9_-]{16,}$/.test(saved.token)) {
        settings.token = saved.token;
      }
      if (saved && Number.isInteger(saved.port) && saved.port > 0 && saved.port <= 65535) {
        settings.lastPort = saved.port;
        // Re-enabling on launch must keep the port the extension was paired
        // with instead of silently moving to another one.
        settings.requestedPort = saved.port;
      }
      restoreEnabled = !!(saved && saved.enabled === true);
    } catch (failure) {
      if (failure && failure.code !== 'ENOENT') error = '无法读取浏览器连接器设置';
    }
    if (restoreEnabled) {
      try {
        await listen();
        await persist();
      } catch (failure) {
        settings.enabled = false;
        error = `浏览器采集服务启动失败：${failure && failure.message ? failure.message : String(failure)}`;
        traceEvent('listener_error', {});
      }
    }
    return summary();
  }

  return {
    load,
    configure,
    exportRaw,
    importRaw,
    rotate,
    stop,
    summary,
    get file() { return file; },
  };
}

module.exports = { createBrowserConnector, normalizeCapture };
