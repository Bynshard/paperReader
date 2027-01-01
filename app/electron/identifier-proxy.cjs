/**
 * Proxy-aware fetch transport for identifier metadata and academic PDFs.
 *
 * Electron's Chromium network stack is used for proxy-routed academic hosts so
 * system/env proxies (including proxy authentication) behave exactly like the
 * browser.  Third-party publisher downloads and NO_PROXY hosts go through the
 * direct public-HTTPS transport.  Diagnostics never contain proxy addresses,
 * credentials, signed URLs or response bodies.
 */
const { Readable } = require('node:stream');
const { ZOTERO_HOST_SUFFIXES } = require('./web-translators.cjs');

// Electron's Chromium transport covers every Zotero-style academic host in
// addition to the original metadata/download hosts (deduplicated).
const PROXY_HOST_SUFFIXES = [...new Set([
  'arxiv.org', 'openreview.net', 'crossref.org', 'doi.org',
  'pubmed.ncbi.nlm.nih.gov', 'ncbi.nlm.nih.gov', 'ieee.org', 'usenix.org',
  'dl.acm.org', 'acm.org', 'link.springer.com', 'springer.com',
  'sciencedirect.com', 'elsevier.com', 'nature.com', 'science.org', 'cell.com',
  'onlinelibrary.wiley.com', 'wiley.com', 'tandfonline.com', 'sagepub.com',
  'cambridge.org', 'academic.oup.com', 'aclanthology.org', 'thecvf.com',
  'proceedings.mlr.press', 'neurips.cc', 'jmlr.org', 'frontiersin.org',
  'journals.plos.org', 'plos.org', 'mdpi.com', 'biomedcentral.com',
  'semanticscholar.org',
  ...ZOTERO_HOST_SUFFIXES,
])];

function isProxyEligibleHost(host) {
  const value = String(host || '').toLowerCase();
  return PROXY_HOST_SUFFIXES.some((suffix) => value === suffix || value.endsWith(`.${suffix}`));
}

function parseProxyUrl(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`);
    if (!url.hostname) return null;
    const proxyRules = `${url.protocol}//${url.host}`;
    let username = '';
    let password = '';
    try { username = decodeURIComponent(url.username); } catch { username = url.username; }
    try { password = decodeURIComponent(url.password); } catch { password = url.password; }
    const defaultPort = url.protocol === 'https:' ? 443 : url.protocol === 'socks5:' ? 1080 : 80;
    return {
      proxyRules,
      host: url.hostname.replace(/^\[|\]$/g, ''),
      port: Number(url.port || defaultPort),
      username,
      password,
    };
  } catch {
    return null;
  }
}

function hasProxyDirective(value) {
  const text = String(value || '');
  return /(?:^|;)\s*(?:PROXY|HTTPS|HTTP|SOCKS5?|QUIC)\s+\S+/i.test(text);
}

function bypassProxy(hostname, port, env) {
  const raw = env && (env.NO_PROXY || env.no_proxy);
  if (!raw) return false;
  const host = String(hostname || '').toLowerCase();
  for (const part of String(raw).split(/[,\s]+/)) {
    const entry = part.trim().toLowerCase();
    if (!entry) continue;
    if (entry === '*') return true;
    let wantedHost = entry;
    let wantedPort = '';
    const colon = entry.lastIndexOf(':');
    if (colon > 0 && entry.indexOf(':') === colon && /^\d+$/.test(entry.slice(colon + 1))) {
      wantedHost = entry.slice(0, colon);
      wantedPort = entry.slice(colon + 1);
    }
    wantedHost = wantedHost.replace(/^\.+/, '');
    if (wantedPort && wantedPort !== String(port)) continue;
    if (host === wantedHost || host.endsWith(`.${wantedHost}`)) return true;
  }
  return false;
}

function responseFromIncoming(incoming) {
  const status = Number(incoming.statusCode) || 200;
  const headers = new Headers();
  for (const [key, value] of Object.entries(incoming.headers || {})) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const entry of value) headers.append(key, String(entry));
    } else {
      headers.set(key, String(value));
    }
  }
  const hasBody = ![204, 205, 304].includes(status) && status >= 100;
  let body = null;
  if (hasBody) {
    if (incoming && typeof incoming.pipe === 'function') body = Readable.toWeb(incoming);
    else if (typeof incoming?.on === 'function') {
      const readable = new Readable().wrap(incoming);
      body = Readable.toWeb(readable);
    }
  } else if (typeof incoming?.resume === 'function') {
    incoming.resume();
  }
  return new Response(body, { status, headers });
}

function chromiumRequest(net, url, options, { session, proxyAuth }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let loginAnswered = false;
    let request;
    const signal = options && options.signal;
    const cleanup = () => {
      try { if (signal) signal.removeEventListener('abort', onAbort); } catch { /* ignore */ }
    };
    const finishResolve = (response) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(response);
    };
    const finishReject = (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const abortError = () => {
      const error = new Error('The operation was aborted');
      error.name = 'AbortError';
      return error;
    };
    function onAbort() {
      try { request?.abort?.(); } catch { /* ignore */ }
      finishReject(abortError());
    }
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    try {
      request = net.request({
        method: (options && options.method) || 'GET',
        url: url.href,
        session,
        redirect: 'manual',
        credentials: 'omit',
        headers: { ...((options && options.headers) || {}) },
      });
    } catch (error) {
      reject(error);
      return;
    }
    request.on('response', (incoming) => {
      try {
        const response = responseFromIncoming(incoming);
        finishResolve(response);
      } catch (error) {
        finishReject(error);
      }
    });
    request.on('redirect', (statusCode, _method, redirectUrl) => {
      let response;
      try {
        response = new Response(null, {
          status: Number(statusCode) || 302,
          headers: { location: String(redirectUrl) },
        });
      } catch (error) {
        finishReject(error);
        return;
      }
      finishResolve(response);
      try { request.abort?.(); } catch { /* ignore */ }
    });
    request.on('error', (error) => finishReject(error));
    request.on('close', () => {
      if (!settled && !signal?.aborted) finishReject(new Error('连接已关闭'));
    });
    request.on('login', (authInfo, callback) => {
      try {
        const wantsProxy = authInfo && authInfo.isProxy === true;
        const sameHost = String(authInfo?.host || '').replace(/^\[|\]$/g, '').toLowerCase() === String(proxyAuth?.host || '').toLowerCase();
        const samePort = Number(authInfo?.port) === Number(proxyAuth?.port);
        if (wantsProxy && sameHost && samePort && !loginAnswered && proxyAuth && (proxyAuth.username || proxyAuth.password)) {
          loginAnswered = true;
          callback(proxyAuth.username, proxyAuth.password);
        } else {
          callback();
        }
      } catch {
        try { callback(); } catch { /* ignore */ }
      }
    });
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    try {
      request.end();
    } catch (error) {
      finishReject(error);
    }
  });
}

function createIdentifierFetch({ net, sessions, env = process.env, directFetch } = {}) {
  const sessionPromises = new Map();
  const fallbackDirect = directFetch || ((url, options) => fetch(url, options));

  function envProxyRaw() {
    const source = env || {};
    const value = source.HTTPS_PROXY || source.https_proxy || source.ALL_PROXY || source.all_proxy
      || source.HTTP_PROXY || source.http_proxy || '';
    return String(value).trim();
  }

  function getSession(name, configure) {
    const key = `${name}:${configure ? configure.key : ''}`;
    if (sessionPromises.has(key)) return sessionPromises.get(key);
    const promise = (async () => {
      const session = sessions.fromPartition(name);
      if (configure && typeof session.setProxy === 'function') {
        await session.setProxy({ mode: 'fixed_servers', proxyRules: configure.proxyRules });
      }
      return session;
    })();
    sessionPromises.set(key, promise);
    return promise;
  }

  async function planFor(urlObject, trace) {
    const hostname = urlObject.hostname.toLowerCase();
    const port = urlObject.port || (urlObject.protocol === 'https:' ? '443' : '80');
    if (bypassProxy(hostname, port, env)) return { kind: 'direct' };
    if (!isProxyEligibleHost(hostname)) return { kind: 'direct' };

    const envRaw = envProxyRaw();
    if (envRaw) {
      const proxy = parseProxyUrl(envRaw);
      if (!proxy) return { kind: 'direct' };
      if (typeof trace === 'function') trace('标识符请求 · 使用环境变量代理');
      const session = await getSession('identifier-import-env', { key: proxy.proxyRules, proxyRules: proxy.proxyRules });
      return { kind: 'chromium', session, proxyAuth: proxy };
    }

    // System proxy: ask a dedicated session per URL, then reuse that session.
    const systemSession = await getSession('identifier-import-system');
    let resolved = '';
    try {
      if (typeof systemSession.resolveProxy === 'function') resolved = await systemSession.resolveProxy(urlObject.href);
    } catch {
      resolved = '';
    }
    if (!hasProxyDirective(resolved)) return { kind: 'direct' };
    if (typeof trace === 'function') trace('标识符请求 · 使用系统代理');
    return { kind: 'chromium', session: systemSession, proxyAuth: null };
  }

  async function identifierFetch(input, options = {}) {
    const urlObject = input instanceof URL ? input : new URL(String(input));
    const trace = options && typeof options.trace === 'function' ? options.trace : undefined;
    const plan = await planFor(urlObject, trace);
    if (plan.kind === 'direct') return fallbackDirect(urlObject.href, options);
    return chromiumRequest(net, urlObject, options, plan);
  }

  return identifierFetch;
}

module.exports = { createIdentifierFetch, parseProxyUrl, bypassProxy };
