/**
 * Import a paper from an arXiv identifier/URL or a DOI.
 *
 * Flow: parse identifier → resolve metadata (arXiv Atom / Crossref JSON) →
 * download an open PDF into a temp file → `import_pdfs` through the sidecar →
 * complete title/authors/year/venue/abstract with `save_paper` (falling back to
 * `refresh_metadata`) → return a small renderer-safe result object.
 *
 * Everything that touches the network, the filesystem temp dir or the sidecar is
 * injectable so the node regression tests never hit the internet:
 *
 *   importIdentifier({input, callSidecar, fetchImpl?, tmpDir?, download?, downloadUrl?})
 *
 * The module runs in the Electron main process (Node) only; the renderer never
 * sees paths or network access.
 */
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { lookup } = require('node:dns');
const https = require('node:https');
const { BlockList, isIP } = require('node:net');
const { Readable } = require('node:stream');
const {
  ZOTERO_HOST_SUFFIXES,
  cleanBibtexBraces,
  decodeOpenAlexAbstract,
  detectSpecialUrl,
  extractWebMetadata: extractWebMetadataWithTranslators,
} = require('./web-translators.cjs');

const ARXIV_QUERY = 'https://export.arxiv.org/api/query?id_list=';
const CROSSREF_WORKS = 'https://api.crossref.org/works/';
const ARXIV_PDF = 'https://arxiv.org/pdf/';
const OPENALEX_WORKS = 'https://api.openalex.org/works';
const SEMANTIC_SCHOLAR_API = 'https://api.semanticscholar.org/graph/v1/paper/';
const SEMANTIC_SCHOLAR_FIELDS = 'title,authors,year,venue,abstract,externalIds,citationCount,url,openAccessPdf';
const MAX_PDF_BYTES = 80 * 1024 * 1024; // arXiv PDFs are far smaller; refuse anything absurd.
const MAX_INPUT_LENGTH = 1024;
const META_TIMEOUT_MS = 20 * 1000;
const DOWNLOAD_TIMEOUT_MS = 60 * 1000;
const IMPORT_TIMEOUT_MS = 10 * 60 * 1000;
const SAVE_TIMEOUT_MS = 60 * 1000;
const USER_AGENT = 'Moonlight/0.1 (desktop paper reader)';

// ---- small text helpers -------------------------------------------------

function collapse(value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
}

function decodeXml(value) {
  const codePoint = (text, radix) => {
    const code = parseInt(text, radix);
    try {
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    } catch {
      return '';
    }
  };
  return String(value)
    .replace(/&#x([0-9a-f]+);/gi, (_match, code) => codePoint(code, 16))
    .replace(/&#(\d+);/g, (_match, code) => codePoint(code, 10))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

/** Strip markup (Crossref JATS, Atom CDATA) and normalise whitespace. */
function plainText(value) {
  const stripped = String(value == null ? '' : value)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]*>/g, ' ');
  return collapse(decodeXml(stripped));
}

function firstString(value) {
  if (typeof value === 'string') return collapse(value);
  if (Array.isArray(value)) {
    for (const entry of value) {
      const text = firstString(entry);
      if (text) return text;
    }
  }
  return '';
}

// ---- transport ----------------------------------------------------------

function timeoutSignal(ms, onTimeout) {
  const controller = new AbortController();
  // Keep the timer ref'd while awaiting: it is always cleared in the caller's
  // finally block, and an unref'd timer would let a test process (or a quiet
  // main process) exit before the timeout can fire.
  let timer;
  // Resolves (never rejects) when the deadline passes, so callers can race it
  // with their own labelled error.
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => {
      try { if (typeof onTimeout === 'function') onTimeout(); } catch { /* tracing is best effort */ }
      controller.abort(new Error('timeout'));
      resolve();
    }, ms);
  });
  return { signal: controller.signal, timeout, cancel: () => clearTimeout(timer) };
}

function timeoutError(label) {
  return new Error(`${label}超时，请检查网络后重试`);
}

function transportError(label, error, signal) {
  const message = error && error.message ? error.message : String(error);
  if (signal?.aborted || (error && error.name === 'AbortError') || /abort/i.test(message)) {
    return new Error(`${label}超时，请检查网络后重试`);
  }
  return new Error(`${label}网络请求失败：${message}`);
}

function httpError(label, status) {
  const hint =
    status === 404 ? '（内容不存在）'
      : status === 429 ? '（请求过于频繁，请稍后重试）'
        : status >= 500 ? '（服务暂时不可用）'
          : '';
  return new Error(`${label}请求失败：HTTP ${status || '未知'}${hint}`);
}

const privateAddresses = new BlockList();
for (const [address, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) privateAddresses.addSubnet(address, bits);
const globalIpv6 = new BlockList();
globalIpv6.addSubnet('2000::', 3, 'ipv6');
for (const [address, bits] of [['2001::', 32], ['2001:db8::', 32], ['2002::', 16]]) {
  privateAddresses.addSubnet(address, bits, 'ipv6');
}

function publicAddress(address, family) {
  if (family === 4) return !privateAddresses.check(address, 'ipv4');
  return family === 6 && globalIpv6.check(address, 'ipv6') && !privateAddresses.check(address, 'ipv6');
}

function isPrivateHost(host) {
  const clean = String(host || '').replace(/^\[|\]$/g, '').toLowerCase();
  if (!clean) return true;
  if (/(^|\.)(localhost|local|internal)\.?$/i.test(clean)) return true;
  const family = isIP(clean);
  if (family) return !publicAddress(clean, family);
  return false;
}

/**
 * Validate one network hop before any request is made: only public HTTPS URLs
 * without embedded credentials are allowed.  Every redirect target is passed
 * through this same check by `openResponse`.
 */
function validatePublicHttpsUrl(raw, label = '请求') {
  let target;
  try {
    target = new URL(String(raw));
  } catch {
    throw new Error(`${label}地址无效`);
  }
  if (target.protocol !== 'https:') throw new Error(`${label}只支持 https 地址`);
  if (target.username || target.password) throw new Error(`${label}地址不能包含账号信息`);
  if (target.port) throw new Error(`${label}地址端口不受支持`);
  const host = target.hostname.replace(/^\[|\]$/g, '');
  if (isPrivateHost(host)) throw new Error(`${label}地址指向本机或内网，已拒绝访问`);
  return target;
}

function isSafeDownloadUrl(raw) {
  if (typeof raw !== 'string' || !/^https:\/\//i.test(raw.trim())) return false;
  try {
    validatePublicHttpsUrl(raw.trim(), 'PDF 下载');
    return true;
  } catch {
    return false;
  }
}

function publicHttpsFetch(url, { headers, signal }) {
  return new Promise((resolve, reject) => {
    const client = https.get(url, {
      headers: { ...headers, 'Accept-Encoding': 'identity' },
      agent: false,
      signal,
      lookup(host, options, callback) {
        lookup(host, { all: true }, (error, candidates) => {
          if (error) return callback(error);
          const addresses = candidates.filter(({ address, family }) => publicAddress(address, family));
          if (!addresses.length) return callback(new Error('拒绝访问非公网地址'));
          if (options.all) return callback(null, addresses);
          const [{ address, family }] = addresses;
          return callback(null, address, family);
        });
      },
    }, (incoming) => {
      const status = incoming.statusCode;
      const headers = new Headers();
      for (const [key, value] of Object.entries(incoming.headers)) {
        if (value !== undefined) headers.set(key, String(value));
      }
      if (status < 200 || status > 599) {
        incoming.destroy();
        reject(new Error('无效的 HTTP 响应'));
        return;
      }
      const hasBody = ![204, 205, 304].includes(status);
      if (!hasBody) incoming.resume();
      resolve(new Response(hasBody ? Readable.toWeb(incoming) : null, { status, headers }));
    });
    client.on('error', reject);
  });
}

async function openResponse(url, { fetchImpl, label = '请求', headers, signal, trace, traceTarget } = {}) {
  let target = validatePublicHttpsUrl(url, label);
  for (let redirects = 0; redirects <= 5; redirects++) {
    if (redirects > 0) target = validatePublicHttpsUrl(target.href, label);
    if (typeof trace === 'function') {
      const shown = typeof traceTarget === 'function' ? traceTarget(target) : target.origin;
      trace(`${label} · GET ${shown}`);
    }
    let response;
    try {
      response = await (fetchImpl || publicHttpsFetch)(target.href, {
        method: 'GET',
        redirect: 'manual',
        headers: { 'User-Agent': USER_AGENT, Accept: '*/*', ...headers },
        signal,
      });
    } catch (error) {
      throw transportError(label, error, signal);
    }
    const status = Number(response?.status) || 0;
    if (typeof trace === 'function') trace(`${label} · HTTP ${status}`);
    const location = response?.headers?.get?.('location');
    if ([301, 302, 303, 307, 308].includes(status) && location) {
      await response.body?.cancel?.().catch(() => {});
      let next;
      try {
        next = new URL(location, target);
      } catch {
        throw new Error(`${label}跳转地址无效`);
      }
      target = next;
      continue;
    }
    const ok = typeof response?.ok === 'boolean' ? response.ok : status >= 200 && status < 300;
    if (!ok) {
      await response?.body?.cancel?.().catch(() => {});
      throw httpError(label, status);
    }
    return response;
  }
  throw new Error(`${label}跳转次数过多`);
}

/** GET with a hard timeout that also covers a stalled response body. */
async function request(url, { fetchImpl, timeoutMs = META_TIMEOUT_MS, label = '请求', headers, trace } = {}) {
  if (typeof trace === 'function') trace(`${label} · 读取时限 ${timeoutMs} ms`);
  const { signal, timeout, cancel } = timeoutSignal(timeoutMs, () => {
    if (typeof trace === 'function') trace(`${label} · 达到读取时限`);
  });
  try {
    return await Promise.race([
      openResponse(url, { fetchImpl, label, headers, signal, trace, traceTarget: (target) => target.href }),
      timeout.then(() => { throw timeoutError(label); }),
    ]);
  } finally {
    cancel();
  }
}

async function readJson(response, label) {
  try {
    return await response.json();
  } catch {
    throw new Error(`${label}返回的数据无法解析，请确认标识符是否正确`);
  }
}

async function readText(response, label) {
  try {
    return await response.text();
  } catch {
    throw new Error(`${label}返回的内容无法读取`);
  }
}

function limitError(label, maxBytes) {
  return new Error(`${label}文件超过 ${Math.round(maxBytes / 1024 / 1024)}MB 上限，已取消下载`);
}

/** Read a response body as a Buffer, refusing anything larger than maxBytes. */
async function responseBytes(response, maxBytes, label) {
  const declared = Number(response?.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) throw limitError(label, maxBytes);
  const body = response?.body;
  if (body && typeof body.getReader === 'function') {
    const reader = body.getReader();
    const chunks = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = Buffer.from(value);
        total += chunk.length;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw limitError(label, maxBytes);
        }
        chunks.push(chunk);
      }
    } finally {
      reader.releaseLock?.();
    }
    return Buffer.concat(chunks, total);
  }
  if (typeof response?.arrayBuffer !== 'function') throw new Error(`${label}响应无法读取`);
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > maxBytes) throw limitError(label, maxBytes);
  return buffer;
}

// ---- identifier parsing -------------------------------------------------

/** Split "2409.19256v2" / "arXiv:2409.19256" / an arXiv URL into base + version. */
function splitArxiv(value) {
  const text = String(value == null ? '' : value)
    .trim()
    .replace(/^arxiv\s*:\s*/i, '')
    .replace(/[?#].*$/, '')
    .replace(/^(?:https?:\/\/)?(?:export\.|www\.)?arxiv\.org\/(?:abs|pdf)\//i, '')
    .replace(/\.pdf$/i, '')
    .replace(/\/+$/, '')
    .trim();
  const match = /^(\d{4}\.\d{4,5}|[A-Za-z.-]+\/\d{7})(v\d+)?$/.exec(text);
  if (!match) return null;
  const result = { id: match[1].toLowerCase() };
  if (match[2]) result.version = match[2].toLowerCase();
  return result;
}

function isDoi(value) {
  return /^10\.\d{4,9}\/\S+$/.test(value) && value.length <= 500;
}

function arxivIdentifier(parsed) {
  const result = { kind: 'arxiv', id: parsed.id };
  if (parsed.version) result.version = parsed.version;
  return result;
}

// Kept for reference by integrations that inspect which academic hosts have a
// first-class translator: every public web page is accepted now, but these
// hosts get richer embedded-metadata extraction in web-translators.cjs.
const ZOTERO_ACADEMIC_SUFFIXES = ZOTERO_HOST_SUFFIXES;

function isZoteroAcademicHost(host) {
  const value = String(host || '').toLowerCase();
  return ZOTERO_ACADEMIC_SUFFIXES.some((suffix) => value === suffix || value.endsWith(`.${suffix}`));
}

function parseIdentifier(input) {
  const raw = typeof input === 'string' ? input.trim() : '';
  if (!raw) throw new Error('请输入 arXiv ID、arXiv 链接或 DOI');
  if (raw.length > MAX_INPUT_LENGTH) throw new Error(`标识符过长（最多 ${MAX_INPUT_LENGTH} 个字符），请只粘贴一条标识符`);

  const arxiv = splitArxiv(raw);
  if (arxiv) return arxivIdentifier(arxiv);

  const doiText = raw.replace(/^doi\s*:\s*/i, '').trim();
  if (isDoi(doiText)) return { kind: 'doi', id: doiText };

  const url = parseUrl(raw);
  if (url) {
    const host = url.hostname.toLowerCase();
    if (host === 'doi.org' || host.endsWith('.doi.org')) {
      const doi = safeDecode(url.pathname.replace(/^\//, '')).trim();
      if (!isDoi(doi)) throw new Error(`无法从该 doi.org 链接中识别 DOI：${raw}`);
      return { kind: 'doi', id: doi };
    }
    if (host === 'arxiv.org' || host.endsWith('.arxiv.org')) {
      throw new Error(`无法从该 arXiv 链接中识别编号：${raw}`);
    }
    if (host === 'openreview.net' || host.endsWith('.openreview.net')) {
      const noteId = String(url.searchParams.get('id') || '').trim();
      const notePath = /^\/(?:forum|pdf)(?:\/|$)/i.test(url.pathname);
      if (!notePath || !/^[A-Za-z0-9_-]{5,64}$/.test(noteId)) {
        throw new Error(`无法从该 OpenReview 链接中识别 note id：${raw}`);
      }
      return { kind: 'openreview', id: noteId };
    }
    if (isPrivateHost(host)) {
      throw new Error(`不支持访问本机或内网地址：${raw}`);
    }
    const special = detectSpecialUrl(url);
    if (special) {
      if (special.kind === 'arxiv') {
        const parsedArxiv = splitArxiv(special.id);
        if (parsedArxiv) return arxivIdentifier(parsedArxiv);
      } else if (special.kind === 'pdf') {
        return {
          kind: 'pdf',
          id: special.url,
          url: special.url,
          landingPageGuess: special.landingPageGuess || null,
        };
      } else {
        return special;
      }
    }
    // Any other public http(s) page is accepted: the embedded-metadata/Zotero
    // translator extracts title/authors/abstract/PDF for arbitrary conferences.
    return { kind: 'web', id: url.href, url: url.href };
  }

  throw new Error(`无法识别的标识符：${raw}。请输入 arXiv ID（如 2409.19256）、arXiv 链接或 DOI（如 10.1145/3600006.3613139）`);
}

function parseUrl(raw) {
  try {
    const text = String(raw == null ? '' : raw).trim();
    if (!text) return null;
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    const host = url.hostname.toLowerCase();
    const hasDomain = /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host);
    const isLocalhost = host === 'localhost' || host.endsWith('.localhost');
    if (!hasDomain && !isLocalhost) return null;
    return url;
  } catch {
    return null;
  }
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

// ---- arXiv metadata -----------------------------------------------------

function arxivYear(feed) {
  const published = tagText(feed, 'published');
  const match = /\b(19|20)\d{2}\b/.exec(published) || /\b(19|20)\d{2}\b/.exec(tagText(feed, 'updated'));
  return match ? Number(match[0]) : null;
}

function tagText(xml, tag) {
  const pattern = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`);
  const match = pattern.exec(xml);
  return match ? plainText(match[1]) : '';
}

function arxivEntryId(value) {
  const match = /(?:abs|pdf)\/([^?#]+)$/.exec(String(value || '').trim());
  return match ? splitArxiv(match[1]) : null;
}

async function resolveArxiv(identifier, { fetchImpl, timeoutMs = META_TIMEOUT_MS, trace } = {}) {
  const parsed = splitArxiv(identifier);
  if (!parsed) throw new Error(`arXiv 编号无效：${identifier}`);
  const requested = parsed.id + (parsed.version || '');
  const label = 'arXiv 元数据';
  // The id is already validated against a strict pattern; keep "/" readable for
  // legacy ids (hep-th/9901001) instead of percent-encoding it.
  const response = await request(`${ARXIV_QUERY}${requested}`, {
    fetchImpl,
    timeoutMs,
    label,
    trace,
    headers: { Accept: 'application/atom+xml, application/xml;q=0.9, */*;q=0.8' },
  });
  const feed = await readText(response, label);
  const entry = /<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/.exec(feed);
  if (!entry) throw new Error(`arXiv 上没有找到 ${requested}（可能编号有误或尚未公开）`);
  const body = entry[1];
  const found = arxivEntryId(tagText(body, 'id') || '');
  if (!found) throw new Error(`arXiv 返回的编号无法识别，已停止导入`);
  if (found.id !== parsed.id) throw new Error(`arXiv 返回的编号（${found.id}）与请求的 ${parsed.id} 不一致，已停止导入`);
  if (parsed.version && found.version !== parsed.version) {
    throw new Error(`arXiv 上没有 ${parsed.id}${parsed.version}（返回的是 ${found.id}${found.version || ''}），已停止导入`);
  }
  const title = tagText(body, 'title');
  if (!title) throw new Error(`arXiv 没有返回 ${requested} 的标题，已停止导入`);
  const authors = [...body.matchAll(/<author(?:\s[^>]*)?>([\s\S]*?)<\/author>/g)]
    .map((match) => tagText(match[1], 'name'))
    .filter(Boolean);
  const metadata = {
    title: cleanBibtexBraces(title),
    authors,
    year: arxivYear(body),
    arxiv: found.id,
    source: 'arxiv',
  };
  const doi = tagText(body, 'arxiv\\:doi');
  if (doi) metadata.doi = doi;
  const venue = tagText(body, 'arxiv\\:journal_ref');
  if (venue) metadata.venue = venue;
  const abstract = tagText(body, 'summary');
  if (abstract) metadata.abstract = abstract;
  return metadata;
}

// ---- Crossref (DOI) metadata -------------------------------------------

function crossrefAuthors(message) {
  const list = Array.isArray(message?.author) ? message.author : [];
  const names = [];
  for (const author of list) {
    const given = typeof author?.given === 'string' ? author.given.trim() : '';
    const family = typeof author?.family === 'string' ? author.family.trim() : '';
    const literal = typeof author?.name === 'string' ? author.name.trim() : '';
    const name = collapse([given, family].filter(Boolean).join(' ')) || literal;
    if (name) names.push(name);
  }
  return names;
}

function crossrefYear(message) {
  for (const key of ['published-print', 'published-online', 'issued', 'created']) {
    const year = message?.[key]?.['date-parts']?.[0]?.[0];
    const value = Number(year);
    if (Number.isFinite(value) && value > 1800) return value;
  }
  return null;
}

function crossrefArxiv(message) {
  const candidates = [];
  for (const relations of Object.values(message?.relation || {})) {
    if (!Array.isArray(relations)) continue;
    for (const relation of relations) if (typeof relation?.id === 'string') candidates.push(relation.id);
  }
  for (const id of Array.isArray(message?.['alternative-id']) ? message['alternative-id'] : []) candidates.push(String(id));
  for (const link of Array.isArray(message?.link) ? message.link : []) if (typeof link?.URL === 'string') candidates.push(link.URL);
  for (const candidate of candidates) {
    const direct = splitArxiv(candidate);
    if (direct) return direct.id;
    const asDoi = /^10\.48550\/arxiv\.(.+)$/i.exec(candidate.trim());
    if (asDoi) {
      const parsed = splitArxiv(asDoi[1]);
      if (parsed) return parsed.id;
    }
    const inUrl = /arxiv\.org\/(?:abs|pdf)\/([^\s?#]+)/i.exec(candidate);
    if (inUrl) {
      const parsed = splitArxiv(inUrl[1]);
      if (parsed) return parsed.id;
    }
  }
  return null;
}

function crossrefPdfUrls(message) {
  const urls = [];
  const push = (value) => {
    const url = typeof value === 'string' ? value.trim() : '';
    if (!isSafeDownloadUrl(url)) return;
    if (urls.some((existing) => existing.toLowerCase() === url.toLowerCase())) return;
    urls.push(url);
  };
  const links = Array.isArray(message?.link) ? message.link : [];
  for (const link of links) {
    const url = typeof link?.URL === 'string' ? link.URL : '';
    const type = String(link?.['content-type'] || '').toLowerCase();
    if (type === 'application/pdf' || /\.pdf(?:$|\?)/i.test(url)) push(url);
  }
  const primary = message?.resource?.primary?.URL;
  if (typeof primary === 'string' && /\.pdf(?:$|\?)/i.test(primary)) push(primary);
  return urls;
}

/** Back-compat helper: the first candidate, or null. */
function crossrefPdfUrl(message) {
  return crossrefPdfUrls(message)[0] || null;
}

async function resolveDoi(identifier, { fetchImpl, timeoutMs = META_TIMEOUT_MS, trace } = {}) {
  const requested = String(identifier || '').trim();
  if (!isDoi(requested)) throw new Error(`DOI 格式无效：${identifier}`);
  const label = 'Crossref 元数据';
  const response = await request(`${CROSSREF_WORKS}${encodeURIComponent(requested)}`, {
    fetchImpl,
    timeoutMs,
    label,
    trace,
    headers: { Accept: 'application/json' },
  });
  const body = await readJson(response, label);
  const message = body?.message;
  if (!message || typeof message !== 'object') throw new Error(`${label}没有返回 ${requested} 的资料`);
  const returned = firstString(message.DOI);
  if (!returned || returned.toLowerCase() !== requested.toLowerCase()) {
    throw new Error(`Crossref 返回的 DOI（${returned || '空'}）与请求的 ${requested} 不一致，已停止导入`);
  }
  const title = firstString(message.title);
  if (!title) throw new Error(`Crossref 没有返回 ${requested} 的标题，已停止导入`);
  const metadata = {
    title: cleanBibtexBraces(title),
    authors: crossrefAuthors(message),
    year: crossrefYear(message),
    venue: firstString(message['container-title']) || firstString(message['short-container-title']),
    doi: returned,
    source: 'doi',
  };
  const arxiv = crossrefArxiv(message);
  if (arxiv) metadata.arxiv = arxiv;
  const abstract = plainText(firstString(message.abstract));
  if (abstract) metadata.abstract = abstract.slice(0, 20000);
  const pdfUrls = crossrefPdfUrls(message);
  if (pdfUrls.length) {
    metadata.pdfUrls = pdfUrls;
    metadata.pdfUrl = pdfUrls[0];
  }
  return metadata;
}

// ---- OpenReview metadata -----------------------------------------------

function openReviewValue(content, key) {
  if (!content || typeof content !== 'object') return undefined;
  const entry = content[key];
  if (entry && typeof entry === 'object' && !Array.isArray(entry) && Object.prototype.hasOwnProperty.call(entry, 'value')) {
    return entry.value;
  }
  return entry;
}

function openReviewPdfUrl(value, noteId) {
  const canonical = `https://openreview.net/pdf?id=${encodeURIComponent(noteId)}`;
  if (typeof value === 'string' && value.trim()) {
    try {
      const resolved = new URL(value.trim(), 'https://openreview.net/');
      if (isSafeDownloadUrl(resolved.href)) return resolved.href;
    } catch { /* fall through to canonical */ }
  }
  return canonical;
}

async function resolveOpenReview(noteId, { fetchImpl, timeoutMs = META_TIMEOUT_MS, trace } = {}) {
  const id = String(noteId || '').trim();
  if (!/^[A-Za-z0-9_-]{5,64}$/.test(id)) throw new Error(`OpenReview note id 无效：${noteId}`);
  const label = 'OpenReview 元数据';
  const response = await request(`https://api2.openreview.net/notes?id=${encodeURIComponent(id)}`, {
    fetchImpl,
    timeoutMs,
    label,
    trace,
    headers: { Accept: 'application/json' },
  });
  const body = await readJson(response, label);
  const notes = Array.isArray(body?.notes) ? body.notes : [];
  const note = notes.find((entry) => entry && (entry.id === id || !entry.id)) || notes[0];
  if (!note) throw new Error(`OpenReview 上没有找到 ${id}`);
  const content = note.content && typeof note.content === 'object' ? note.content : {};
  const title = collapse(openReviewValue(content, 'title'));
  if (!title) throw new Error(`OpenReview 没有返回 ${id} 的标题`);
  const rawAuthors = openReviewValue(content, 'authors');
  const authors = Array.isArray(rawAuthors)
    ? rawAuthors.map((entry) => collapse(entry)).filter(Boolean)
    : (typeof rawAuthors === 'string' && rawAuthors.trim() ? [collapse(rawAuthors)] : []);
  const yearValue = openReviewValue(content, 'year');
  const yearNumber = Number(yearValue);
  const metadata = {
    title: cleanBibtexBraces(title),
    authors,
    year: Number.isFinite(yearNumber) && yearNumber > 1800 ? yearNumber : null,
    venue: collapse(openReviewValue(content, 'venue')),
    source: 'openreview',
  };
  const doi = collapse(openReviewValue(content, 'doi'));
  if (doi) metadata.doi = doi;
  const abstract = collapse(openReviewValue(content, 'abstract'));
  if (abstract) metadata.abstract = abstract.slice(0, 20000);
  const pdfUrl = openReviewPdfUrl(openReviewValue(content, 'pdf'), id);
  metadata.pdfUrl = pdfUrl;
  metadata.pdfUrls = [pdfUrl];
  return metadata;
}

// ---- common academic web pages -----------------------------------------

function extractWebMetadata(html, pageUrl, { isSafeDownloadUrl: checker } = {}) {
  return extractWebMetadataWithTranslators(html, pageUrl, {
    isSafeDownloadUrl: typeof checker === 'function' ? checker : isSafeDownloadUrl,
  });
}

async function resolveWebPage(url, { fetchImpl, timeoutMs = META_TIMEOUT_MS, trace } = {}) {
  const label = '网页元数据';
  const response = await request(String(url), {
    fetchImpl,
    timeoutMs,
    label,
    trace,
    headers: { Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8' },
  });
  const html = await readText(response, label);
  const metadata = extractWebMetadataWithTranslators(html, String(url), { isSafeDownloadUrl });
  if (!metadata.title && !metadata.doi) throw new Error(`网页没有找到可用的论文元数据：${url}`);
  return metadata;
}

// ---- OpenAlex / PubMed / PMC / Semantic Scholar -------------------------

function nonNegativeInteger(value) {
  if (typeof value === 'number') return Number.isInteger(value) && value >= 0 ? value : null;
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) return Number(value.trim());
  return null;
}

function normalizeOpenAlexId(workId) {
  const text = String(workId == null ? '' : workId).trim();
  const match = /(?:^|\/)(W\d+)\/?$/i.exec(text) || /\b(W\d+)\b/i.exec(text);
  return match ? match[1].toUpperCase() : '';
}

function arxivIdFromValue(value) {
  const text = String(value == null ? '' : value).trim();
  if (!text) return '';
  const asDoi = /^10\.48550\/arxiv\.(.+)$/i.exec(text);
  const candidate = (asDoi ? asDoi[1] : text)
    .replace(/^arxiv\s*:\s*/i, '')
    .replace(/^https?:\/\/(?:export\.|www\.)?arxiv\.org\/(?:abs|pdf)\//i, '')
    .replace(/\.pdf$/i, '')
    .replace(/[?#].*$/, '')
    .trim();
  const parsed = splitArxiv(candidate);
  return parsed ? parsed.id : '';
}

function openAlexPdfUrls(work, arxivId) {
  const candidates = [];
  const push = (value) => {
    if (typeof value !== 'string') return;
    const url = value.trim();
    if (url) candidates.push(url);
  };
  push(work?.best_oa_location?.pdf_url);
  for (const location of Array.isArray(work?.locations) ? work.locations : []) push(location?.pdf_url);
  push(work?.open_access?.oa_url);
  if (arxivId) push(`${ARXIV_PDF}${arxivId}`);
  const urls = [];
  const seen = new Set();
  for (const candidate of candidates) {
    if (!isSafeDownloadUrl(candidate)) continue;
    const key = candidate.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    urls.push(candidate);
  }
  return urls;
}

function openAlexFields(work) {
  const safe = work && typeof work === 'object' ? work : {};
  const title = cleanBibtexBraces(collapse(safe.title || safe.display_name));
  const authors = (Array.isArray(safe.authorships) ? safe.authorships : [])
    .map((entry) => collapse(entry?.author?.display_name || entry?.raw_author_name || ''))
    .filter(Boolean);
  const rawYear = safe.publication_year ?? (/\b(1[89]\d{2}|20\d{2})\b/.exec(String(safe.publication_date || '')) || [])[0];
  const yearNumber = Number(rawYear);
  const year = Number.isFinite(yearNumber) && yearNumber > 1800 ? yearNumber : null;
  const venue = collapse(
    safe.primary_location?.source?.display_name
    || safe.host_venue?.display_name
    || safe.primary_location?.source?.host_organization_name
    || ''
  );
  let doi = normalizeDoi(safe.doi || safe.ids?.doi || '');
  if (!isDoi(doi)) doi = '';
  let arxiv = arxivIdFromValue(safe.ids?.arxiv || '');
  if (!arxiv && doi) arxiv = arxivIdFromValue(doi);
  const abstract = decodeOpenAlexAbstract(safe.abstract_inverted_index);
  const citationCount = nonNegativeInteger(safe.cited_by_count);
  const citationUrl = typeof safe.id === 'string' && /^https?:\/\//i.test(safe.id.trim()) ? safe.id.trim() : '';
  const pdfUrls = openAlexPdfUrls(safe, arxiv);
  return {
    title,
    authors,
    year,
    venue,
    doi,
    arxiv,
    abstract,
    citationCount,
    citationSource: citationCount == null ? '' : 'OpenAlex',
    citationUrl,
    pdfUrls,
  };
}

function openAlexWorkToMetadata(work) {
  const fields = openAlexFields(work);
  const metadata = {
    title: fields.title,
    authors: fields.authors,
    year: fields.year,
    venue: fields.venue,
    source: 'web',
  };
  if (fields.doi) metadata.doi = fields.doi;
  if (fields.arxiv) metadata.arxiv = fields.arxiv;
  if (fields.abstract) metadata.abstract = fields.abstract.slice(0, 20000);
  if (fields.citationCount != null) metadata.citation_count = fields.citationCount;
  if (fields.citationSource) metadata.citation_source = fields.citationSource;
  if (fields.citationUrl) metadata.citation_url = fields.citationUrl;
  if (fields.pdfUrls.length) {
    metadata.pdfUrl = fields.pdfUrls[0];
    metadata.pdfUrls = [...fields.pdfUrls];
  }
  return metadata;
}

async function resolveOpenAlex(workId, { fetchImpl, timeoutMs = META_TIMEOUT_MS, academicKeys, trace } = {}) {
  const id = normalizeOpenAlexId(workId);
  if (!id) throw new Error(`OpenAlex 编号无效：${workId}`);
  const label = 'OpenAlex 元数据';
  const headers = { Accept: 'application/json' };
  const key = typeof academicKeys?.openalex_api_key === 'string' ? academicKeys.openalex_api_key.trim() : '';
  if (key) headers.Authorization = `Bearer ${key}`;
  const response = await request(`${OPENALEX_WORKS}/${encodeURIComponent(id)}`, {
    fetchImpl,
    timeoutMs,
    label,
    trace,
    headers,
  });
  const body = await readJson(response, label);
  if (!body || typeof body !== 'object' || (!body.title && !body.display_name)) {
    throw new Error(`OpenAlex 没有返回 ${id} 的资料`);
  }
  const metadata = openAlexWorkToMetadata(body);
  if (!metadata.title) throw new Error(`OpenAlex 没有返回 ${id} 的标题`);
  if (!metadata.citation_url) metadata.citation_url = `https://openalex.org/${id}`;
  if (!metadata.citation_source && metadata.citation_count != null) metadata.citation_source = 'OpenAlex';
  return metadata;
}

async function resolvePubMed(pmid, { fetchImpl, timeoutMs = META_TIMEOUT_MS, trace } = {}) {
  const id = String(pmid == null ? '' : pmid).trim();
  if (!/^\d+$/.test(id)) throw new Error(`PubMed 编号无效：${pmid}`);
  const label = 'PubMed 元数据';
  const response = await request(
    `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&id=${id}&retmode=json`,
    { fetchImpl, timeoutMs, label, trace, headers: { Accept: 'application/json' } }
  );
  const body = await readJson(response, label);
  const result = body && typeof body === 'object' ? body.result : null;
  const item = result && typeof result === 'object'
    ? (result[id] || Object.values(result).find((entry) => entry && typeof entry === 'object'))
    : null;
  if (!item || typeof item !== 'object') throw new Error(`PubMed 没有找到 ${id} 的资料`);
  const title = cleanBibtexBraces(collapse(item.title || ''));
  if (!title) throw new Error(`PubMed 没有返回 ${id} 的标题`);
  const authors = (Array.isArray(item.authors) ? item.authors : [])
    .map((author) => collapse(author?.name || ''))
    .filter(Boolean);
  const dateText = collapse(item.pubdate || item.epubdate || item.sortpubdate || '');
  const yearMatch = /\b(1[89]\d{2}|20\d{2})\b/.exec(dateText);
  const year = yearMatch ? Number(yearMatch[0]) : null;
  const venue = collapse(item.fulljournalname || item.source || item.bookname || '');
  let doi = '';
  let pmcid = '';
  for (const articleId of Array.isArray(item.articleids) ? item.articleids : []) {
    if (!articleId) continue;
    const type = String(articleId.idtype || '').toLowerCase();
    const value = collapse(articleId.value);
    if (type === 'doi' && !doi) {
      const normalized = normalizeDoi(value);
      if (isDoi(normalized)) doi = normalized;
    }
    if (type === 'pmc' && !pmcid && /^PMC\d+$/i.test(value)) pmcid = value.toUpperCase();
  }
  if (!doi && item.elocationid) {
    const match = /(10\.\d{4,9}\/\S+)/.exec(String(item.elocationid));
    if (match) {
      const normalized = normalizeDoi(match[1]);
      if (isDoi(normalized)) doi = normalized;
    }
  }
  if (!doi && typeof item.doi === 'string') {
    const normalized = normalizeDoi(item.doi);
    if (isDoi(normalized)) doi = normalized;
  }
  const metadata = { title, authors, year, venue, source: 'web' };
  if (doi) metadata.doi = doi;
  if (pmcid) metadata.pmcid = pmcid;
  try {
    const abstractResponse = await request(
      `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&id=${id}&retmode=xml`,
      { fetchImpl, timeoutMs, label: 'PubMed 摘要', trace, headers: { Accept: 'application/xml,text/xml,*/*' } }
    );
    const xml = await readText(abstractResponse, 'PubMed 摘要');
    const chunks = [...xml.matchAll(/<AbstractText(?:\s[^>]*)?>([\s\S]*?)<\/AbstractText>/gi)]
      .map((match) => plainText(match[1]))
      .filter(Boolean);
    if (chunks.length) metadata.abstract = chunks.join(' ').slice(0, 20000);
  } catch {
    // The abstract is optional; esummary metadata is still usable.
  }
  return metadata;
}

async function resolvePmc(pmcid, { fetchImpl, timeoutMs = META_TIMEOUT_MS, trace } = {}) {
  const raw = String(pmcid == null ? '' : pmcid).trim();
  const match = /^(?:PMC)?(\d+)$/i.exec(raw);
  if (!match) throw new Error(`PMC 编号无效：${pmcid}`);
  const id = `PMC${match[1]}`;
  const pageUrl = `https://pmc.ncbi.nlm.nih.gov/articles/${id}/`;
  const metadata = await resolveWebPage(pageUrl, { fetchImpl, timeoutMs, trace });
  const canonicalPdf = `https://pmc.ncbi.nlm.nih.gov/articles/${id}/pdf/`;
  const existing = Array.isArray(metadata.pdfUrls)
    ? metadata.pdfUrls
    : (metadata.pdfUrl ? [metadata.pdfUrl] : []);
  const merged = [];
  const seen = new Set();
  for (const candidate of [canonicalPdf, ...existing]) {
    if (typeof candidate !== 'string' || !isSafeDownloadUrl(candidate)) continue;
    const key = candidate.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(candidate);
  }
  metadata.pdfUrl = canonicalPdf;
  metadata.pdfUrls = merged;
  metadata.source = 'web';
  return metadata;
}

function semanticScholarFields(data) {
  const safe = data && typeof data === 'object' ? data : {};
  const title = cleanBibtexBraces(collapse(safe.title || ''));
  const authors = (Array.isArray(safe.authors) ? safe.authors : [])
    .map((author) => collapse(author?.name || ''))
    .filter(Boolean);
  const yearNumber = Number(safe.year);
  const year = Number.isFinite(yearNumber) && yearNumber > 1800 ? yearNumber : null;
  const venue = collapse(safe.venue || '');
  const abstract = typeof safe.abstract === 'string' ? collapse(safe.abstract) : '';
  const external = safe.externalIds && typeof safe.externalIds === 'object' ? safe.externalIds : {};
  let doi = normalizeDoi(external.DOI || safe.doi || '');
  if (!isDoi(doi)) doi = '';
  let arxiv = arxivIdFromValue(external.ArXiv || external.Arxiv || '');
  if (!arxiv && doi) arxiv = arxivIdFromValue(doi);
  const citationCount = nonNegativeInteger(safe.citationCount);
  const citationUrl = typeof safe.url === 'string' && /^https?:\/\//i.test(safe.url.trim()) ? safe.url.trim() : '';
  const pdfCandidates = [];
  const openPdf = safe.openAccessPdf?.url;
  if (typeof openPdf === 'string') pdfCandidates.push(openPdf.trim());
  if (arxiv) pdfCandidates.push(`${ARXIV_PDF}${arxiv}`);
  const pdfUrls = [];
  const seen = new Set();
  for (const candidate of pdfCandidates) {
    if (!isSafeDownloadUrl(candidate)) continue;
    const key = candidate.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    pdfUrls.push(candidate);
  }
  return {
    title,
    authors,
    year,
    venue,
    doi,
    arxiv,
    abstract,
    citationCount,
    citationSource: citationCount == null ? '' : 'Semantic Scholar',
    citationUrl,
    pdfUrls,
  };
}

function semanticScholarPaperToMetadata(data) {
  const fields = semanticScholarFields(data);
  const metadata = {
    title: fields.title,
    authors: fields.authors,
    year: fields.year,
    venue: fields.venue,
    source: 'web',
  };
  if (fields.doi) metadata.doi = fields.doi;
  if (fields.arxiv) metadata.arxiv = fields.arxiv;
  if (fields.abstract) metadata.abstract = fields.abstract.slice(0, 20000);
  if (fields.citationCount != null) metadata.citation_count = fields.citationCount;
  if (fields.citationSource) metadata.citation_source = fields.citationSource;
  if (fields.citationUrl) metadata.citation_url = fields.citationUrl;
  if (fields.pdfUrls.length) {
    metadata.pdfUrl = fields.pdfUrls[0];
    metadata.pdfUrls = [...fields.pdfUrls];
  }
  return metadata;
}

async function resolveSemanticScholar(paperId, { fetchImpl, timeoutMs = META_TIMEOUT_MS, academicKeys, trace } = {}) {
  const id = String(paperId == null ? '' : paperId).trim();
  if (!/^[a-f0-9]{40}$/i.test(id)) throw new Error(`Semantic Scholar 编号无效：${paperId}`);
  const label = 'Semantic Scholar 元数据';
  const headers = { Accept: 'application/json' };
  const key = typeof academicKeys?.semanticscholar_api_key === 'string' ? academicKeys.semanticscholar_api_key.trim() : '';
  if (key) headers['x-api-key'] = key;
  const response = await request(
    `${SEMANTIC_SCHOLAR_API}${encodeURIComponent(id)}?fields=${SEMANTIC_SCHOLAR_FIELDS}`,
    { fetchImpl, timeoutMs, label, trace, headers }
  );
  const body = await readJson(response, label);
  if (!body || typeof body !== 'object') throw new Error(`${label}没有返回 ${id} 的资料`);
  const metadata = semanticScholarPaperToMetadata(body);
  if (!metadata.title) throw new Error(`Semantic Scholar 没有返回 ${id} 的标题`);
  return metadata;
}

// ---- best-effort enrichment (never fails an import) ---------------------

function matchesCandidateFields(fields, target) {
  const wantedDoi = normalizeDoi(target && target.doi || '');
  if (wantedDoi && fields.doi && normalizeDoi(fields.doi) === wantedDoi) return true;
  const wantedArxiv = splitArxiv(target && target.arxiv || '')?.id || '';
  const foundArxiv = splitArxiv(fields.arxiv || '')?.id || '';
  if (wantedArxiv && foundArxiv && wantedArxiv === foundArxiv) return true;
  const wantedTitle = normalizedTitle(target && target.title || '');
  if (wantedTitle.length >= 8 && normalizedTitle(fields.title) === wantedTitle) return true;
  return false;
}

function applyDiscoveredMetadata(metadata, fields) {
  if (!collapse(metadata.title) && fields.title) metadata.title = fields.title;
  const existingAuthors = Array.isArray(metadata.authors) ? metadata.authors.filter((name) => collapse(name)) : [];
  if (!existingAuthors.length && Array.isArray(fields.authors) && fields.authors.length) {
    metadata.authors = [...fields.authors];
  }
  const year = Number(metadata.year);
  if (!(Number.isFinite(year) && year > 1800) && fields.year != null) metadata.year = fields.year;
  if (!collapse(metadata.venue) && fields.venue) metadata.venue = fields.venue;
  if (!collapse(metadata.doi) && fields.doi) metadata.doi = fields.doi;
  if (!collapse(metadata.arxiv) && fields.arxiv) metadata.arxiv = fields.arxiv;
  if (!collapse(metadata.abstract) && fields.abstract) metadata.abstract = fields.abstract.slice(0, 20000);
}

function applyCitationCount(metadata, count, source, url) {
  if (count == null) return false;
  const current = nonNegativeInteger(metadata.citation_count);
  if (current != null) {
    if (count < current) return false;
    if (count === current) {
      if (source && !metadata.citation_source) metadata.citation_source = source;
      if (url && !metadata.citation_url) metadata.citation_url = url;
      return false;
    }
  }
  metadata.citation_count = count;
  if (source) metadata.citation_source = source;
  if (url) metadata.citation_url = url;
  return true;
}

function mergeSafePdfUrls(metadata, candidates) {
  const existing = Array.isArray(metadata.pdfUrls)
    ? metadata.pdfUrls
    : (metadata.pdfUrl ? [metadata.pdfUrl] : []);
  const merged = [];
  const seen = new Set();
  for (const candidate of [...existing, ...(Array.isArray(candidates) ? candidates : [candidates])]) {
    if (typeof candidate !== 'string') continue;
    const url = candidate.trim();
    if (!url || !isSafeDownloadUrl(url)) continue;
    const key = url.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(url);
  }
  if (merged.length) {
    metadata.pdfUrls = merged;
    if (!metadata.pdfUrl) metadata.pdfUrl = merged[0];
  }
}

function openAlexDoiUrl(doi) {
  const encoded = String(doi).split('/').map(encodeURIComponent).join('/');
  return `${OPENALEX_WORKS}/https://doi.org/${encoded}`;
}

function openAlexTitleSearchUrl(title) {
  return `${OPENALEX_WORKS}?search=${encodeURIComponent(title)}&per-page=5`;
}

function semanticScholarSearchUrl(title) {
  return `https://api.semanticscholar.org/graph/v1/paper/search?query=${encodeURIComponent(title)}&limit=5&fields=${SEMANTIC_SCHOLAR_FIELDS}`;
}

async function enrichMetadataAndCitations(metadata, { fetchImpl, academicKeys, trace } = {}) {
  if (!metadata || typeof metadata !== 'object') return metadata;
  const report = (line) => {
    if (typeof trace !== 'function') return;
    try { trace(String(line)); } catch { /* diagnostics are best-effort */ }
  };
  const openalexKey = typeof academicKeys?.openalex_api_key === 'string' ? academicKeys.openalex_api_key.trim() : '';
  const s2Key = typeof academicKeys?.semanticscholar_api_key === 'string' ? academicKeys.semanticscholar_api_key.trim() : '';

  // ---- OpenAlex ----
  try {
    const doi = normalizeDoi(metadata.doi || '');
    const arxiv = splitArxiv(metadata.arxiv || '')?.id || '';
    const title = collapse(metadata.title || '');
    const titleNorm = normalizedTitle(title);
    const queries = [];
    if (isDoi(doi)) queries.push({ kind: 'doi', doi, url: openAlexDoiUrl(doi) });
    if (arxiv) {
      const arxivDoi = `10.48550/arxiv.${arxiv}`;
      if (!isDoi(doi) || doi.toLowerCase() !== arxivDoi) queries.push({ kind: 'doi', doi: arxivDoi, url: openAlexDoiUrl(arxivDoi) });
    }
    if (titleNorm.length >= 8 && (openalexKey || metadata.citation_count == null)) {
      queries.push({ kind: 'title', title, url: openAlexTitleSearchUrl(title) });
    }
    for (const query of queries) {
      try {
        const headers = { Accept: 'application/json' };
        if (openalexKey) headers.Authorization = `Bearer ${openalexKey}`;
        report(`学术元数据补全 · OpenAlex 查询（${query.kind === 'title' ? '标题' : 'DOI'}）`);
        const response = await request(query.url, {
          fetchImpl,
          label: 'OpenAlex 元数据',
          trace: report,
          headers,
        });
        const body = await readJson(response, 'OpenAlex 元数据');
        let work = null;
        if (query.kind === 'title') {
          const results = Array.isArray(body?.results) ? body.results : [];
          work = results.find((item) => item && normalizedTitle(cleanBibtexBraces(collapse(item.title || item.display_name))) === titleNorm) || null;
        } else if (body && typeof body === 'object' && (body.title || body.display_name)) {
          work = body;
        } else if (Array.isArray(body?.results)) {
          work = body.results[0] || null;
        }
        if (!work) continue;
        const fields = openAlexFields(work);
        const matched = query.kind === 'title'
          ? normalizedTitle(fields.title) === titleNorm
          : matchesCandidateFields(fields, { doi: query.doi || doi, arxiv, title });
        if (!matched) continue;
        applyDiscoveredMetadata(metadata, fields);
        if (fields.citationCount != null) {
          const citationUrl = fields.citationUrl || (normalizeOpenAlexId(work.id) ? `https://openalex.org/${normalizeOpenAlexId(work.id)}` : '');
          applyCitationCount(metadata, fields.citationCount, 'OpenAlex', citationUrl);
        }
        mergeSafePdfUrls(metadata, fields.pdfUrls);
        report('学术元数据补全 · OpenAlex 命中');
        break;
      } catch {
        // A 404/429/network error must never fail the import.
      }
    }
  } catch {
    // Best effort only.
  }

  // ---- Semantic Scholar fallback ----
  try {
    const pdfList = Array.isArray(metadata.pdfUrls)
      ? metadata.pdfUrls.filter(Boolean)
      : (metadata.pdfUrl ? [metadata.pdfUrl] : []);
    const needsCitation = metadata.citation_count == null;
    const needsPdf = !pdfList.length;
    if (needsCitation || needsPdf) {
      const doi = normalizeDoi(metadata.doi || '');
      const arxiv = splitArxiv(metadata.arxiv || '')?.id || '';
      const title = collapse(metadata.title || '');
      const titleNorm = normalizedTitle(title);
      const queries = [];
      if (isDoi(doi)) {
        queries.push({
          kind: 'lookup',
          match: { doi },
          url: `${SEMANTIC_SCHOLAR_API}DOI:${doi}?fields=${SEMANTIC_SCHOLAR_FIELDS}`,
        });
      }
      if (arxiv) {
        queries.push({
          kind: 'lookup',
          match: { arxiv },
          url: `${SEMANTIC_SCHOLAR_API}ARXIV:${arxiv}?fields=${SEMANTIC_SCHOLAR_FIELDS}`,
        });
      }
      if (titleNorm.length >= 8) {
        queries.push({ kind: 'search', title, url: semanticScholarSearchUrl(title) });
      }
      for (const query of queries) {
        try {
          const headers = { Accept: 'application/json' };
          if (s2Key) headers['x-api-key'] = s2Key;
          report('学术元数据补全 · Semantic Scholar 查询');
          const response = await request(query.url, {
            fetchImpl,
            label: 'Semantic Scholar 元数据',
            trace: report,
            headers,
          });
          const body = await readJson(response, 'Semantic Scholar 元数据');
          let paper = null;
          if (query.kind === 'search') {
            const items = Array.isArray(body?.data) ? body.data : [];
            paper = items.find((item) => item && normalizedTitle(cleanBibtexBraces(collapse(item.title))) === titleNorm) || null;
          } else if (body && typeof body === 'object' && (body.title || body.externalIds)) {
            paper = body;
          }
          if (!paper) continue;
          const fields = semanticScholarFields(paper);
          const matched = query.kind === 'search'
            ? normalizedTitle(fields.title) === titleNorm
            : matchesCandidateFields(fields, { ...query.match, title });
          if (!matched) continue;
          applyDiscoveredMetadata(metadata, fields);
          if (fields.citationCount != null) {
            applyCitationCount(metadata, fields.citationCount, 'Semantic Scholar', fields.citationUrl);
          }
          mergeSafePdfUrls(metadata, fields.pdfUrls);
          report('学术元数据补全 · Semantic Scholar 命中');
          break;
        } catch {
          // Ignore every provider failure: enrichment is best effort.
        }
      }
    }
  } catch {
    // Best effort only.
  }

  return metadata;
}

// ---- PDF download -------------------------------------------------------

function sanitizeFileName(value) {
  return String(value || '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'paper';
}

async function downloadPdfUrl(url, destDir, options = {}) {
  const { fetchImpl, timeoutMs = DOWNLOAD_TIMEOUT_MS, maxBytes = MAX_PDF_BYTES, label = 'PDF 下载', name, trace } = options;
  if (!/^https:\/\//i.test(String(url))) throw new Error(`只支持 https 下载地址：${url}`);
  validatePublicHttpsUrl(String(url), label);
  const directory = destDir || path.join(os.tmpdir(), 'moonlight-import');
  await fsp.mkdir(directory, { recursive: true });
  const { signal, timeout, cancel } = timeoutSignal(timeoutMs, () => {
    if (typeof trace === 'function') trace(`${label} · 达到读取时限`);
  });
  let bytes;
  try {
    const body = (async () => {
      const response = await openResponse(String(url), {
        fetchImpl,
        signal,
        label,
        trace,
        headers: { Accept: 'application/pdf,*/*;q=0.8' },
      });
      return responseBytes(response, maxBytes, label);
    })();
    bytes = await Promise.race([body, timeout.then(() => { throw timeoutError(label); })]);
  } finally {
    cancel();
  }
  if (bytes.length < 5 || bytes.subarray(0, 5).toString('latin1') !== '%PDF-') {
    throw new Error(`${label}到的文件不是 PDF（缺少 %PDF 头），该文献可能没有开放版本`);
  }
  const file = path.join(directory, `${sanitizeFileName(name || 'paper')}-${Date.now()}-${randomUUID().slice(0, 8)}.pdf`);
  await fsp.writeFile(file, bytes, { mode: 0o600 });
  return file;
}

async function downloadArxivPdf(identifier, destDir, options = {}) {
  const parsed = splitArxiv(identifier);
  if (!parsed) throw new Error(`arXiv 编号无效：${identifier}`);
  const requested = parsed.id + (parsed.version || '');
  return downloadPdfUrl(`${ARXIV_PDF}${requested}`, destDir, {
    ...options,
    label: 'arXiv PDF 下载',
    name: `arxiv-${requested}`,
  });
}

// ---- import orchestration ----------------------------------------------

function metadataFields(metadata) {
  const fields = {};
  const title = collapse(metadata?.title);
  if (title) fields.title = title;
  const authors = Array.isArray(metadata?.authors) ? metadata.authors.map(collapse).filter(Boolean) : [];
  if (authors.length) fields.authors = authors.join(', ');
  const year = Number(metadata?.year);
  if (Number.isFinite(year) && year > 1800) fields.year = String(year);
  for (const [key, value] of [['venue', metadata?.venue], ['doi', metadata?.doi], ['arxiv', metadata?.arxiv], ['abstract', metadata?.abstract]]) {
    const text = collapse(value);
    if (text) fields[key] = key === 'abstract' ? text.slice(0, 20000) : text;
  }
  const citationCount = nonNegativeInteger(metadata?.citation_count);
  if (citationCount != null) fields.citation_count = citationCount;
  const citationSource = collapse(metadata?.citation_source);
  if (citationSource) fields.citation_source = citationSource.slice(0, 100);
  const citationUrl = collapse(metadata?.citation_url);
  if (citationUrl) fields.citation_url = citationUrl.slice(0, 1000);
  return fields;
}

function localPath(value) {
  if (typeof value === 'string' && value.trim()) return value;
  if (value && typeof value.path === 'string' && value.path.trim()) return value.path;
  throw new Error('下载 PDF 没有返回本地路径');
}

function sourceOf(kind) {
  if (kind === 'arxiv') return 'arxiv';
  if (kind === 'openreview') return 'openreview';
  if (kind === 'doi') return 'doi';
  return 'web';
}

// ---- identity verification (ID-01) --------------------------------------

/** Bare lowercase DOI for comparison: strips resolver prefixes/punctuation. */
function normalizeDoi(value) {
  return String(value == null ? '' : value)
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
    .replace(/^doi\s*:\s*/i, '')
    .replace(/[.,;]+$/, '')
    .toLowerCase();
}

/** Lowercase alphanumerics (incl. CJK) only — spacing/punctuation-insensitive. */
function normalizedTitle(value) {
  return collapse(value).toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, '');
}

function titleWords(value) {
  return collapse(value)
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, ' ')
    .split(' ')
    .filter((word) => word.length > 2 || /[\u4e00-\u9fff]/.test(word));
}

const PLACEHOLDER_TITLES = new Set(['untitled', 'untitleddocument', 'notitle', 'pdf', 'document', 'microsoftword', '无标题']);

/**
 * Compare the title the core parsed from the downloaded PDF with the resolved
 * Crossref/arXiv title.  Returns `null` when the PDF carries no usable title
 * (scans, placeholder metadata) — unknown is not a mismatch.
 */
function titlesMatch(pdfTitle, recordTitle) {
  const left = normalizedTitle(pdfTitle);
  const right = normalizedTitle(recordTitle);
  if (!left || !right || PLACEHOLDER_TITLES.has(left) || PLACEHOLDER_TITLES.has(right) || left.length < 5) return null;
  if (left === right) return true;
  if (left.length >= 10 && right.length >= 10 && (left.includes(right) || right.includes(left))) return true;
  const recordWords = new Set(titleWords(recordTitle));
  const pdfWords = titleWords(pdfTitle);
  if (recordWords.size && pdfWords.length) {
    const shared = pdfWords.filter((word) => recordWords.has(word)).length;
    if (shared / Math.min(recordWords.size, pdfWords.length) >= 0.7) return true;
  }
  return false;
}

/**
 * ID-01: `import_pdfs` parses the PDF inside the core and returns its embedded
 * title (plus DOI/arXiv when the backend exposes them).  A PDF whose identifier
 * or title contradicts the resolved record must never receive that metadata.
 */
function pdfMatchesMetadata(metadata, imported) {
  const pdfDoi = normalizeDoi(imported?.doi || imported?.metadata?.doi || '');
  const recordDoi = normalizeDoi(metadata?.doi || '');
  if (pdfDoi && recordDoi && pdfDoi !== recordDoi) {
    return {ok: false, reason: `PDF 内置 DOI（${pdfDoi}）与题录 DOI（${recordDoi}）不一致`};
  }
  const pdfArxiv = splitArxiv(imported?.arxiv || imported?.metadata?.arxiv || '');
  const recordArxiv = splitArxiv(metadata?.arxiv || '');
  if (pdfArxiv && recordArxiv && pdfArxiv.id !== recordArxiv.id) {
    return {ok: false, reason: `PDF 内置 arXiv 编号（${pdfArxiv.id}）与题录（${recordArxiv.id}）不一致`};
  }
  const titleMatch = titlesMatch(imported?.title || imported?.metadata?.title || '', metadata?.title);
  if (titleMatch === false) {
    const pdfTitle = collapse(imported?.title || imported?.metadata?.title).slice(0, 80);
    return {ok: false, reason: `PDF 标题「${pdfTitle}」与题录「${collapse(metadata?.title).slice(0, 80)}」不一致`};
  }
  return {ok: true, unverified: titleMatch === null};
}

// ---- metadata-only fallback (ID-01) -------------------------------------

function bibtexEntry(metadata) {
  const clean = (value) => collapse(value).replace(/[{}]/g, '');
  const authors = (Array.isArray(metadata?.authors) ? metadata.authors : []).map(clean).filter(Boolean);
  const firstAuthor = authors.length ? authors[0].split(/\s+/).pop().toLowerCase().replace(/[^a-z0-9]/g, '') : 'moonlight';
  const year = Number(metadata?.year);
  const key = `${firstAuthor || 'moonlight'}${Number.isFinite(year) && year > 1800 ? year : ''}`;
  const fields = [];
  if (clean(metadata?.title)) fields.push(`title = {${clean(metadata.title)}}`);
  if (authors.length) fields.push(`author = {${authors.join(' and ')}}`);
  if (Number.isFinite(year) && year > 1800) fields.push(`year = {${year}}`);
  if (clean(metadata?.venue)) fields.push(`journal = {${clean(metadata.venue)}}`);
  if (clean(metadata?.doi)) fields.push(`doi = {${clean(metadata.doi)}}`);
  if (metadata?.arxiv) fields.push(`eprint = {${clean(metadata.arxiv)}}`);
  return `@article{${key}, ${fields.join(', ')}}`;
}

/**
 * Import the resolved record without any PDF.  Used only when every candidate
 * PDF contradicts the record: a metadata-only paper is honest, a wrong PDF
 * bound to a real DOI is not.
 */
async function importMetadataOnly(callSidecar, metadata, source, failures = []) {
  const result = await callSidecar('import_bibliography', {format: 'bibtex', text: bibtexEntry(metadata)}, IMPORT_TIMEOUT_MS);
  const imported = Number(result?.imported) || 0;
  const duplicates = Number(result?.duplicates) || 0;
  if (!imported && !duplicates) {
    const errors = Array.isArray(result?.errors) ? result.errors.filter(Boolean).join('；') : '';
    throw new Error(`题录导入失败${errors ? `：${errors}` : ''}`);
  }
  let found = null;
  if (typeof result?.paper_id === 'string' && result.paper_id.trim()) {
    found = { id: result.paper_id.trim(), title: metadata?.title || '' };
  } else {
    const query = collapse(metadata?.doi) || collapse(metadata?.title);
    const list = await callSidecar('list_papers', {query}, SAVE_TIMEOUT_MS);
    const papers = Array.isArray(list) ? list : [];
    const wantedDoi = normalizeDoi(metadata?.doi);
    const wantedTitle = normalizedTitle(metadata?.title);
    found = papers.find((paper) => (wantedDoi && normalizeDoi(paper?.doi) === wantedDoi))
      || papers.find((paper) => (wantedTitle && normalizedTitle(paper?.title) === wantedTitle))
      || papers.find((paper) => (wantedTitle && normalizedTitle(paper?.title).includes(wantedTitle.slice(0, 40))))
      || (duplicates ? papers[0] : null);
  }
  if (!found || typeof found.id !== 'string' || !found.id) throw new Error('题录已建立，但未能取回论文编号');
  const reason = failures.length ? `：${failures.join('；')}` : '';
  const out = {
    status: imported ? 'imported' : 'duplicate',
    paper_id: found.id,
    title: collapse(found.title) || collapse(metadata?.title),
    source,
    metadata_filled: true,
    metadata_only: true,
    warning: `没有可安全绑定的开放 PDF，仅导入了题录${reason}；可在浏览器下载 PDF 后拖入导入`,
  };
  if (metadata?.doi) out.doi = metadata.doi;
  if (metadata?.arxiv) out.arxiv = metadata.arxiv;
  addCitationFields(out, metadata);
  return out;
}

/**
 * ID-02: a DOI duplicate still has to fill the fields the existing paper is
 * missing (DOI/title/venue/…) instead of reporting the DOI and leaving the row
 * empty.  Existing non-empty fields are never overwritten.
 */
async function completeDuplicateMetadata(callSidecar, paperId, metadata) {
  const fields = metadataFields(metadata);
  const writable = {};
  let paper = null;
  try {
    paper = await callSidecar('get_paper', {paper_id: paperId}, SAVE_TIMEOUT_MS);
  } catch {
    paper = null;
  }
  if (paper && typeof paper === 'object') {
    const current = (key) => (typeof paper[key] === 'string' ? paper[key].trim() : '');
    for (const [key, value] of Object.entries(fields)) {
      if (!current(key)) writable[key] = value;
    }
    // save_paper requires a title even when only DOI/venue change (DS-07).
    if (Object.keys(writable).length && !writable.title) {
      writable.title = current('title') || collapse(metadata?.title) || 'Untitled';
    }
  } else {
    // Older sidecar: only the identifier fields are idempotent enough to write
    // blind.  This still fixes the empty-DOI reproduction.
    if (fields.doi) writable.doi = fields.doi;
    if (fields.arxiv) writable.arxiv = fields.arxiv;
  }
  const updated = Object.keys(writable);
  if (updated.length) {
    try {
      await callSidecar('save_paper', {paper_id: paperId, fields: writable}, SAVE_TIMEOUT_MS);
    } catch {
      // The duplicate report must stay truthful: no update happened.
      return {updated: [], pdf_attached: null};
    }
  }
  const versions = Array.isArray(paper?.versions) ? paper.versions : null;
  return {updated, pdf_attached: versions ? versions.some((entry) => entry && entry.kind === 'source') : null};
}

/**
 * Parse → resolve metadata → fetch an open PDF → import through the sidecar →
 * complete metadata. Resolves to:
 *   {status:'imported', paper_id, title, source, metadata_filled, doi?, arxiv?, warning?}
 *   {status:'duplicate', paper_id, title, source, message, doi?, arxiv?}
 * and rejects with a readable Chinese Error otherwise.
 */
function addCitationFields(result, metadata) {
  if (!result || typeof result !== 'object') return result;
  const count = nonNegativeInteger(metadata?.citation_count);
  if (count != null) result.citation_count = count;
  const source = collapse(metadata?.citation_source);
  if (source) result.citation_source = source;
  return result;
}

async function importIdentifier({ input, callSidecar, fetchImpl, tmpDir, download = downloadArxivPdf, downloadUrl = downloadPdfUrl, trace, academicKeys } = {}) {
  if (typeof callSidecar !== 'function') throw new Error('缺少 sidecar 调用函数，无法导入论文');
  const report = (line) => { if (typeof trace === 'function') { try { trace(String(line)); } catch { /* diagnostics are best-effort */ } } };
  let parsed = parseIdentifier(input);
  const dataCite = parsed.kind === 'doi' && /^10\.48550\/arxiv\.(.+)$/i.exec(parsed.id);
  if (dataCite) parsed = parseIdentifier(dataCite[1]);
  const source = sourceOf(parsed.kind);
  report(`解析标识符：${source}`);
  let metadata;
  if (parsed.kind === 'arxiv') metadata = await resolveArxiv(parsed.version ? parsed.id + parsed.version : parsed.id, { fetchImpl, trace: report });
  else if (parsed.kind === 'openreview') metadata = await resolveOpenReview(parsed.id, { fetchImpl, trace: report });
  else if (parsed.kind === 'openalex') metadata = await resolveOpenAlex(parsed.id, { fetchImpl, trace: report, academicKeys });
  else if (parsed.kind === 'pubmed') metadata = await resolvePubMed(parsed.id, { fetchImpl, trace: report });
  else if (parsed.kind === 'pmc') metadata = await resolvePmc(parsed.id, { fetchImpl, trace: report });
  else if (parsed.kind === 'semanticscholar') metadata = await resolveSemanticScholar(parsed.id, { fetchImpl, trace: report, academicKeys });
  else if (parsed.kind === 'pdf') {
    let landing = null;
    if (parsed.landingPageGuess) {
      try { landing = await resolveWebPage(parsed.landingPageGuess, { fetchImpl, trace: report }); } catch { landing = null; }
    }
    metadata = landing || { title: '', authors: [], year: null, venue: '', source: 'web' };
    const direct = parsed.url || parsed.id;
    const rest = Array.isArray(metadata.pdfUrls) ? metadata.pdfUrls : (metadata.pdfUrl ? [metadata.pdfUrl] : []);
    const merged = [];
    const seen = new Set();
    for (const candidate of [direct, ...rest]) {
      if (typeof candidate !== 'string' || !candidate.trim()) continue;
      const key = candidate.trim().toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(candidate.trim());
    }
    if (merged.length) {
      metadata.pdfUrls = merged;
      metadata.pdfUrl = merged[0];
    }
  } else if (parsed.kind === 'web') metadata = await resolveWebPage(parsed.url, { fetchImpl, trace: report });
  else metadata = await resolveDoi(parsed.id, { fetchImpl, trace: report });
  await enrichMetadataAndCitations(metadata, { fetchImpl, academicKeys, trace: report });
  report(`元数据解析完成：${collapse(metadata?.title).slice(0, 120) || source}`);
  const directory = tmpDir || path.join(os.tmpdir(), 'moonlight-import');
  const temporaryFiles = new Set();
  const failures = [];
  try {
    if (parsed.kind === 'arxiv') {
      // arXiv has exactly one canonical PDF; a title mismatch cannot be retried.
      const requested = parsed.version ? parsed.id + parsed.version : parsed.id;
      let temporary = null;
      try {
        temporary = localPath(await download(requested, directory, { fetchImpl, trace: report }));
        temporaryFiles.add(temporary);
      } catch (error) {
        failures.push(`arXiv PDF 下载失败：${error && error.message ? error.message : error}`);
      }
      if (temporary) {
        try {
          const first = await importCandidate(temporary);
          if (first.metadata_committed) return await finalize(committedResult(first));
          const identity = pdfMatchesMetadata(metadata, first);
          if (identity.ok === false) {
            failures.push(`arXiv PDF：${identity.reason}`);
            if (first.status !== 'duplicate') await detachFreshImport(first);
          } else if (first.status === 'duplicate') {
            return await finalize(await duplicateResult(first, metadata, source, callSidecar));
          } else {
            return await finalize(await completeImported(first, metadata, source, identity));
          }
        } catch (error) {
          failures.push(`arXiv PDF：${error?.message || error}`);
        }
      }
    } else {
      const candidates = Array.isArray(metadata.pdfUrls) && metadata.pdfUrls.length
        ? metadata.pdfUrls
        : (metadata.pdfUrl ? [metadata.pdfUrl] : []);
      if (metadata.arxiv && !candidates.includes(`${ARXIV_PDF}${metadata.arxiv}`)) {
        candidates.push(`${ARXIV_PDF}${metadata.arxiv}`);
      }
      for (const [index, url] of candidates.entries()) {
        let temporary;
        try {
          temporary = localPath(await downloadUrl(url, directory, { fetchImpl, trace: report }));
          temporaryFiles.add(temporary);
        } catch (error) {
          // ID-04: a 403/404 on one publisher link must not abort the others.
          failures.push(`候选 PDF ${index + 1} 下载失败：${error && error.message ? error.message : error}`);
          continue;
        }
        let first;
        try {
          first = await importCandidate(temporary);
        } catch (error) {
          failures.push(`候选 PDF ${index + 1} 入库失败：${error && error.message ? error.message : error}`);
          continue;
        }
        if (first.metadata_committed) return await finalize(committedResult(first));
        const identity = pdfMatchesMetadata(metadata, first);
        if (identity.ok === false) {
          failures.push(`候选 PDF ${index + 1}：${identity.reason}`);
          if (first.status !== 'duplicate') await detachFreshImport(first);
          continue;
        }
        if (first.status === 'duplicate') return await finalize(await duplicateResult(first, metadata, source, callSidecar));
        return await finalize(await completeImported(first, metadata, source, identity));
      }
    }

    // No downloaded PDF can be safely bound: import the record alone instead of
    // binding a wrong PDF (ID-01).  A failure here re-surfaces the original
    // reasons, never a generic "success".
    try {
      return await finalize(await importMetadataOnly(callSidecar, metadata, source, failures));
    } catch (metadataError) {
      const detail = failures.length ? `${failures.join('；')}；${metadataError && metadataError.message ? metadataError.message : metadataError}` : (metadataError && metadataError.message ? metadataError.message : metadataError);
      throw new Error(`无法导入这篇论文：${detail}`);
    }
  } finally {
    for (const file of temporaryFiles) await fsp.rm(file, { force: true }).catch(() => {});
  }

  async function finalize(result) {
    if (result && typeof result === 'object'
      && typeof result.paper_id === 'string' && result.paper_id
      && metadata?.citation_count == null) {
      try {
        const refreshed = await callSidecar('refresh_citations', { paper_id: result.paper_id }, 15_000);
        if (refreshed && typeof refreshed === 'object') {
          const count = nonNegativeInteger(refreshed.citation_count);
          if (count != null) {
            result.citation_count = count;
            const source = collapse(refreshed.citation_source);
            if (source) result.citation_source = source;
          }
        }
      } catch {
        // Older sidecars may lack refresh_citations; never fail a good import.
      }
    }
    return result;
  }

  function committedResult(first) {
    const result = {
      status: first.status,
      paper_id: first.paper_id,
      title: collapse(first.paper_title || first.title || metadata.title),
      source,
      metadata_filled: first.status === 'imported' || first.metadata_filled?.length > 0,
    };
    if (metadata.doi) result.doi = metadata.doi;
    if (metadata.arxiv) result.arxiv = metadata.arxiv;
    addCitationFields(result, metadata);
    if (!first.identity_verified) result.warning = 'PDF 内没有足够的标识或标题，未能核对它与题录是否对应';
    if (result.status === 'duplicate') result.message = '论文库已有此题录，已核对下载的附件';
    return result;
  }

  /**
   * Import one downloaded candidate and normalise the core's result shape.  A
   * sidecar `failed` row is an error for this candidate (next one may work).
   */
  async function importCandidate(temporary) {
    // DS-04/07/08: the resolved DOI/arXiv identity is passed into the same core
    // transaction that attaches the PDF, so a wrong body DOI is rejected before
    // any row exists and same-DOI/arXiv versions attach to one paper.
    const params = { path: temporary, ...metadataFields(metadata) };
    let first;
    try {
      const imported = await callSidecar('import_pdf_with_metadata', params, IMPORT_TIMEOUT_MS);
      first = Array.isArray(imported) ? imported[0] : imported;
    } catch (error) {
      const message = String(error?.message || error);
      // Backward compatibility with an older installed core: only an explicitly
      // unsupported method falls back to the legacy two-step import.
      if (!/unexpected sidecar call|unknown method|不支持|unsupported methods?/i.test(message)) throw error;
      const imported = await callSidecar('import_pdfs', {paths: [temporary]}, IMPORT_TIMEOUT_MS);
      first = Array.isArray(imported) ? imported[0] : imported;
    }
    if (!first || typeof first !== 'object') throw new Error('导入 PDF 没有返回结果，请重试');
    if (first.status === 'failed') throw new Error(`PDF 入库失败：${first.error || '未知错误'}`);
    if (typeof first.paper_id !== 'string' || !first.paper_id) throw new Error('导入结果缺少论文编号，请重试');
    // Normalise the core's duplicate_doi/duplicate_arxiv/duplicate_hash names to
    // the duplicate branch the caller already handles.
    if (typeof first.status === 'string' && first.status.startsWith('duplicate')) {
      return {...first, status: 'duplicate'};
    }
    return first;
  }

  /** Never leave a freshly created wrong paper behind (the PDF goes to trash). */
  async function detachFreshImport(first) {
    if (first.attached === true || first.repaired === true) return false;
    try {
      await callSidecar('trash_paper', {paper_id: first.paper_id}, SAVE_TIMEOUT_MS);
      return true;
    } catch {
      return false;
    }
  }

  /** Fill the metadata of a verified import (save_paper, then refresh). */
  async function completeImported(first, meta, kind, identity) {
    const title = collapse(first.title) || collapse(meta.title);
    const fields = metadataFields(meta);
    let metadata_filled = false;
    let warning;
    if (identity.unverified) warning = '已导入 PDF，但文件内没有可用的标题/DOI，未能校验它与题录是否对应';
    try {
      if (!fields.title) throw new Error('缺少标题');
      const paper = await callSidecar('save_paper', {paper_id: first.paper_id, fields}, SAVE_TIMEOUT_MS);
      metadata_filled = true;
      if (paper) {
        const savedTitle = collapse(paper.title);
        if (savedTitle) fields.title = savedTitle;
      }
    } catch {
      // Never lose a successful import because metadata completion failed.
      try {
        await callSidecar('refresh_metadata', {paper_id: first.paper_id, force: true}, SAVE_TIMEOUT_MS);
        metadata_filled = true;
      } catch (error) {
        warning = `已在论文库中，但元数据补全失败：${error && error.message ? error.message : error}`;
      }
    }
    const result = {
      status: 'imported',
      paper_id: first.paper_id,
      title: collapse(fields.title) || title,
      source: kind,
      metadata_filled,
    };
    if (meta.doi) result.doi = meta.doi;
    if (meta.arxiv) result.arxiv = meta.arxiv;
    addCitationFields(result, meta);
    if (warning) result.warning = warning;
    return result;
  }
}

/** ID-02: duplicate branch that repairs the existing record instead of lying. */
async function duplicateResult(first, metadata, source, callSidecar) {
  const title = collapse(first.title) || collapse(metadata.title);
  const filled = await completeDuplicateMetadata(callSidecar, first.paper_id, metadata);
  const result = {
    status: 'duplicate',
    paper_id: first.paper_id,
    title,
    source,
    message: '论文库中已存在这篇论文，未重复导入',
  };
  if (metadata.doi) result.doi = metadata.doi;
  if (metadata.arxiv) result.arxiv = metadata.arxiv;
  addCitationFields(result, metadata);
  if (filled.updated && filled.updated.length) {
    result.metadata_filled = true;
    result.updated = filled.updated;
  }
  if (filled.pdf_attached === false) result.warning = '论文库中已有这篇题录，但还没有可阅读的 PDF，请在浏览器下载后拖入导入';
  return result;
}

module.exports = {
  parseIdentifier,
  splitArxiv,
  resolveArxiv,
  resolveDoi,
  resolveOpenReview,
  resolveOpenAlex,
  resolvePubMed,
  resolvePmc,
  resolveSemanticScholar,
  resolveWebPage,
  enrichMetadataAndCitations,
  extractWebMetadata,
  crossrefPdfUrl,
  crossrefPdfUrls,
  downloadArxivPdf,
  downloadPdfUrl,
  importIdentifier,
  pdfMatchesMetadata,
  MAX_PDF_BYTES,
  MAX_INPUT_LENGTH,
};
