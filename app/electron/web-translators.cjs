/**
 * Zotero-grade, dependency-free (Node built-ins only) multi-site academic
 * metadata extractor.  It performs ZERO network calls: callers fetch the HTML
 * (or JSON from OpenAlex) and hand the text to these pure helpers.
 *
 * Exports:
 *   ZOTERO_HOST_SUFFIXES      - academic hosts covered by the translators
 *   cleanBibtexBraces(text)   - strip BibTeX protection braces safely
 *   decodeOpenAlexAbstract()  - rebuild OpenAlex inverted-index abstract text
 *   detectSpecialUrl(urlObj)  - special identifier URLs (HF, OpenAlex, PubMed, PDF)
 *   extractWebMetadata()      - HTML -> normalized `{source:'web'}` metadata
 */

const ZOTERO_HOST_SUFFIXES = [
  'arxiv.org', 'openreview.net', 'usenix.org', 'dl.acm.org', 'acm.org',
  'ieeexplore.ieee.org', 'ieee.org', 'proceedings.neurips.cc', 'papers.nips.cc',
  'neurips.cc', 'proceedings.mlr.press', 'proceedings.mlsys.org', 'iclr.cc',
  'aaai.org', 'ojs.aaai.org', 'aclanthology.org', 'openaccess.thecvf.com',
  'thecvf.com', 'jmlr.org', 'ijcai.org', 'vldb.org', 'ndss-symposium.org',
  'eprint.iacr.org', 'drops.dagstuhl.de', 'ceur-ws.org', 'dblp.org',
  'huggingface.co', 'semanticscholar.org', 'openalex.org', 'opencitations.net',
  'crossref.org', 'doi.org', 'link.springer.com', 'springer.com',
  'springeropen.com', 'nature.com', 'science.org', 'cell.com',
  'sciencedirect.com', 'elsevier.com', 'onlinelibrary.wiley.com', 'wiley.com',
  'tandfonline.com', 'sagepub.com', 'cambridge.org', 'academic.oup.com',
  'oxfordacademic.com', 'pnas.org', 'journals.plos.org', 'plos.org', 'mdpi.com',
  'frontiersin.org', 'biomedcentral.com', 'elifesciences.org', 'peerj.com',
  'bmj.com', 'jamanetwork.com', 'nejm.org', 'thelancet.com', 'pubs.aip.org',
  'aip.org', 'journals.aps.org', 'aps.org', 'iopscience.iop.org', 'iop.org',
  'pubs.acs.org', 'acs.org', 'pubs.rsc.org', 'rsc.org', 'opg.optica.org',
  'optica.org', 'ams.org', 'epubs.siam.org', 'siam.org', 'projecteuclid.org',
  'annualreviews.org', 'royalsocietypublishing.org', 'pubmed.ncbi.nlm.nih.gov',
  'pmc.ncbi.nlm.nih.gov', 'ncbi.nlm.nih.gov', 'europepmc.org', 'biorxiv.org',
  'medrxiv.org', 'chemrxiv.org', 'techrxiv.org', 'researchsquare.com',
  'preprints.org', 'ssrn.com', 'osf.io', 'psyarxiv.com', 'socarxiv.org',
  'hal.science', 'zenodo.org', 'figshare.com', 'datadryad.org',
  'inspirehep.net', 'ui.adsabs.harvard.edu', 'nber.org', 'repec.org',
  'eccc.weizmann.ac.il', 'philpapers.org', 'jstor.org', 'muse.jhu.edu',
];

// ---- text helpers -------------------------------------------------------

function collapse(value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
}

function safeDecode(value) {
  try { return decodeURIComponent(value); } catch { return value; }
}

function decodeHtmlEntities(value) {
  const fromCode = (text, radix) => {
    const code = parseInt(text, radix);
    try {
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    } catch {
      return '';
    }
  };
  return String(value == null ? '' : value)
    .replace(/&#x([0-9a-f]+);/gi, (_match, code) => fromCode(code, 16))
    .replace(/&#(\d+);/g, (_match, code) => fromCode(code, 10))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&ndash;/g, '-')
    .replace(/&mdash;/g, '-')
    .replace(/&amp;/g, '&');
}

function parseHtmlAttributes(tag) {
  const attrs = {};
  const pattern = /([A-Za-z_:][-A-Za-z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match;
  while ((match = pattern.exec(String(tag || '')))) {
    attrs[match[1].toLowerCase()] = decodeHtmlEntities(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return attrs;
}

function stripMarkup(html) {
  return String(html == null ? '' : html)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(?:p|div|section|article|li|h[1-6]|tr|td|th|blockquote)>/gi, ' ')
    .replace(/<[^>]*>/g, ' ');
}

function htmlToText(html) {
  return collapse(decodeHtmlEntities(stripMarkup(html)));
}

function cleanText(value) {
  return collapse(decodeHtmlEntities(stripMarkup(String(value == null ? '' : value))));
}

function hostEndsWith(host, suffix) {
  const value = String(host || '').toLowerCase();
  const wanted = String(suffix || '').toLowerCase();
  return value === wanted || value.endsWith(`.${wanted}`);
}

/**
 * Strip BibTeX casing-protection braces: `{Throughput-Latency}` ->
 * `Throughput-Latency`, `{LLM}` -> `LLM`.  LaTeX commands (`\textbf{...}`),
 * math superscripts/subscripts (`10^{3}`), and groups containing TeX/math
 * syntax keep their braces so the text stays valid.
 */
function cleanBibtexBraces(text) {
  const source = String(text == null ? '' : text);
  function parse(str) {
    let out = '';
    let i = 0;
    while (i < str.length) {
      const ch = str[i];
      if (ch === '\\') {
        const command = /^\\(?:[A-Za-z]+\*?|.)/.exec(str.slice(i));
        if (command) {
          out += command[0];
          i += command[0].length;
          continue;
        }
        out += ch;
        i += 1;
        continue;
      }
      if (ch === '{') {
        let depth = 1;
        let j = i + 1;
        while (j < str.length && depth > 0) {
          if (str[j] === '\\') { j += 2; continue; }
          if (str[j] === '{') depth++;
          else if (str[j] === '}') depth--;
          if (depth === 0) break;
          j++;
        }
        if (depth !== 0) { out += ch; i += 1; continue; }
        const inner = str.slice(i + 1, j);
        const processed = parse(inner);
        const protectedBefore = /(?:\\[A-Za-z]+\*?|\^|_)$/.test(out);
        const safe = !/[\\{}$^_]/.test(processed)
          && /[A-Za-z0-9\u00C0-\uFFFF]/.test(processed)
          && !protectedBefore;
        out += safe ? processed : `{${processed}}`;
        i = j + 1;
        continue;
      }
      out += ch;
      i += 1;
    }
    return out;
  }
  return collapse(parse(source));
}

function decodeOpenAlexAbstract(invertedIndex) {
  if (!invertedIndex || typeof invertedIndex !== 'object' || Array.isArray(invertedIndex)) return '';
  const pairs = [];
  for (const [word, positions] of Object.entries(invertedIndex)) {
    if (typeof word !== 'string' || !word.trim()) continue;
    if (!Array.isArray(positions)) continue;
    for (const position of positions) {
      const index = Number(position);
      if (!Number.isFinite(index) || index < 0) continue;
      pairs.push([Math.floor(index), word]);
    }
  }
  if (!pairs.length) return '';
  pairs.sort((a, b) => a[0] - b[0]);
  const joined = pairs.map(([, word]) => word).join(' ');
  return collapse(joined).slice(0, 20000);
}

// ---- specialized URL identification -------------------------------------

function pdfLandingPageGuess(urlObj) {
  const host = urlObj.hostname.toLowerCase();
  if (hostEndsWith(host, 'aclanthology.org')) {
    const path = urlObj.pathname.replace(/\.pdf$/i, '');
    if (path && path !== '/') return `https://aclanthology.org${path}/`;
  }
  if (hostEndsWith(host, 'proceedings.neurips.cc') || hostEndsWith(host, 'papers.nips.cc') || hostEndsWith(host, 'proceedings.mlsys.org')) {
    const match = /^(.*\/)file\/([^/]+?)-Paper(?:-Conference)?\.pdf$/i.exec(urlObj.pathname);
    if (match) return `${urlObj.origin}${match[1]}hash/${match[2]}-Abstract.html`;
  }
  if (hostEndsWith(host, 'eprint.iacr.org')) {
    const match = /^\/(\d{4}\/\d+)\.pdf$/i.exec(urlObj.pathname);
    if (match) return `https://eprint.iacr.org/${match[1]}`;
  }
  if (hostEndsWith(host, 'openaccess.thecvf.com')) {
    const match = /^(.*\/)papers\/(.+)\.pdf$/i.exec(urlObj.pathname);
    if (match) {
      const stem = match[2].replace(/_paper$/i, '');
      return `${urlObj.origin}${match[1]}html/${stem}.html`;
    }
  }
  return null;
}

function detectSpecialUrl(urlObj) {
  let url = urlObj;
  if (typeof urlObj === 'string') {
    try { url = new URL(urlObj); } catch { return null; }
  }
  if (!url || typeof url.href !== 'string') return null;
  const host = url.hostname.toLowerCase();
  const pathname = url.pathname;

  if (hostEndsWith(host, 'huggingface.co')) {
    const match = /^\/papers\/([^/]+)\/?$/.exec(pathname);
    if (match) {
      const id = safeDecode(match[1]).trim().toLowerCase();
      if (/^(?:\d{4}\.\d{4,5}|[A-Za-z.-]+\/\d{7})(?:v\d+)?$/.test(id)) return { kind: 'arxiv', id };
    }
  }
  if (hostEndsWith(host, 'openalex.org')) {
    const match = /^(?:\/works)?\/(W\d+)\/?$/i.exec(pathname);
    if (match) return { kind: 'openalex', id: match[1].toUpperCase() };
  }
  if (hostEndsWith(host, 'pubmed.ncbi.nlm.nih.gov')) {
    const match = /^\/(\d+)\/?$/.exec(pathname);
    if (match) return { kind: 'pubmed', id: match[1] };
  }
  if (hostEndsWith(host, 'pmc.ncbi.nlm.nih.gov')) {
    const match = /^\/articles\/(PMC\d+)\/?$/i.exec(pathname);
    if (match) return { kind: 'pmc', id: match[1].toUpperCase() };
  } else if (hostEndsWith(host, 'ncbi.nlm.nih.gov')) {
    const match = /^\/pmc\/articles\/(PMC\d+)\/?$/i.exec(pathname);
    if (match) return { kind: 'pmc', id: match[1].toUpperCase() };
  }
  if (hostEndsWith(host, 'semanticscholar.org')) {
    const match = /^\/paper\/(?:[^/]+\/)?([a-f0-9]{40})(?:\/|$)/i.exec(pathname);
    if (match) return { kind: 'semanticscholar', id: match[1].toLowerCase() };
  }
  if (/\.pdf$/i.test(pathname)) {
    return { kind: 'pdf', url: url.href, landingPageGuess: pdfLandingPageGuess(url) };
  }
  return null;
}

// ---- HTML DOM helpers ---------------------------------------------------

function elementInner(source, match, tagName) {
  const start = match.index + match[0].length;
  const re = new RegExp(`<\\/?${tagName}\\b[^>]*>`, 'gi');
  re.lastIndex = start;
  let depth = 1;
  let m;
  while ((m = re.exec(source))) {
    if (/^<\//.test(m[0])) {
      depth--;
      if (depth === 0) return source.slice(start, m.index);
    } else if (!/\/>\s*$/.test(m[0])) {
      depth++;
    }
  }
  return source.slice(start);
}

function findAllElements(source, predicate, limit = 16) {
  const results = [];
  const re = /<([a-z][a-z0-9:-]*)\b[^>]*>/gi;
  let m;
  const skip = new Set(['meta', 'link', 'script', 'style', 'img', 'input', 'br', 'hr', 'source', 'base', 'title', 'head', 'html', 'body', 'a']);
  while ((m = re.exec(source)) && results.length < limit) {
    const tag = m[1].toLowerCase();
    if (skip.has(tag)) continue;
    const attrs = parseHtmlAttributes(m[0]);
    let matched = false;
    try { matched = predicate(tag, attrs); } catch { matched = false; }
    if (!matched) continue;
    results.push({ tag, attrs, inner: elementInner(source, m, tag) });
  }
  return results;
}

function findFirstElement(source, predicate) {
  return findAllElements(source, predicate, 1)[0] || null;
}

function classTokens(attrs) {
  return String(attrs && attrs.class || '').toLowerCase().split(/\s+/).filter(Boolean);
}

function extractAssignedJson(source, marker) {
  const index = source.indexOf(marker);
  if (index < 0) return null;
  const braceStart = source.indexOf('{', index);
  if (braceStart < 0) return null;
  let depth = 0;
  let inString = false;
  let escape = false;
  for (let i = braceStart; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (escape) escape = false;
      else if (ch === '\\') escape = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        try { return JSON.parse(source.slice(braceStart, i + 1)); } catch { return null; }
      }
    }
  }
  return null;
}

// ---- web metadata extraction -------------------------------------------

function normalizeDoiValue(value) {
  const text = cleanText(value)
    .replace(/^doi\s*:\s*/i, '')
    .replace(/^info:doi\//i, '')
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
    .replace(/[.,;]+$/, '')
    .trim();
  return /^10\.\d{4,9}\/\S+$/.test(text) ? text : '';
}

function normalizeArxivValue(value) {
  let text = cleanText(value)
    .replace(/^arxiv\s*:\s*/i, '')
    .replace(/^https?:\/\/(?:export\.|www\.)?arxiv\.org\/(?:abs|pdf)\//i, '')
    .replace(/\.pdf$/i, '')
    .replace(/[?#].*$/, '')
    .trim();
  const asDoi = /^10\.48550\/arxiv\.(.+)$/i.exec(text);
  if (asDoi) text = asDoi[1];
  text = text.replace(/v\d+$/i, '');
  if (/^(?:\d{4}\.\d{4,5}|[A-Za-z.-]+\/\d{7})$/i.test(text)) return text.toLowerCase();
  return '';
}

const ABSTRACT_PENALTY_TOKENS = new Set([
  'slide', 'slides', 'slideshow', 'poster', 'posters', 'supp', 'supplement',
  'supplementary', 'supplemental', 'appendix', 'errata', 'bibtex', 'review',
  'reviews', 'video', 'videos', 'presentation', 'presentations', 'talk', 'talks',
]);

function extractWebMetadata(html, pageUrl, { isSafeDownloadUrl } = {}) {
  const source = String(html == null ? '' : html);
  let page = null;
  try { page = new URL(String(pageUrl || 'https://localhost/')); } catch { page = null; }
  const allowed = typeof isSafeDownloadUrl === 'function'
    ? isSafeDownloadUrl
    : (url) => /^https:\/\//i.test(String(url || ''));

  // -- meta tags ----------------------------------------------------------
  const metaMap = new Map();
  const metaRe = /<meta\b[^>]*>/gi;
  let metaMatch;
  while ((metaMatch = metaRe.exec(source))) {
    const attrs = parseHtmlAttributes(metaMatch[0]);
    const key = String(attrs.name || attrs.property || attrs.itemprop || '').trim().toLowerCase();
    if (!key) continue;
    const content = collapse(attrs.content);
    if (!content) continue;
    if (!metaMap.has(key)) metaMap.set(key, []);
    metaMap.get(key).push(content);
  }
  const metaValues = (name) => metaMap.get(String(name).toLowerCase()) || [];
  const firstMeta = (...names) => {
    for (const name of names) {
      const list = metaValues(name);
      if (list.length) return list[0];
    }
    return '';
  };

  // -- base / links -------------------------------------------------------
  let baseHref = '';
  const baseMatch = /<base\b[^>]*>/i.exec(source);
  if (baseMatch) {
    const attrs = parseHtmlAttributes(baseMatch[0]);
    if (attrs.href) {
      try { baseHref = new URL(attrs.href, page?.href).href; } catch { baseHref = ''; }
    }
  }
  const resolveUrl = (raw) => {
    const value = typeof raw === 'string' ? raw.trim() : '';
    if (!value) return null;
    try {
      const resolved = new URL(value, baseHref || page?.href);
      if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return null;
      return resolved.href;
    } catch {
      return null;
    }
  };
  const links = [];
  const linkRe = /<link\b[^>]*>/gi;
  let linkMatch;
  while ((linkMatch = linkRe.exec(source))) links.push(parseHtmlAttributes(linkMatch[0]));

  // -- candidate collectors ----------------------------------------------
  const titleList = [];
  const authorList = [];
  const yearList = [];
  const venueList = [];
  const doiList = [];
  const arxivList = [];
  const abstractList = [];
  const pdfCandidates = [];
  let pdfOrder = 0;

  function pushTitle(value, score) {
    const text = cleanBibtexBraces(cleanText(value));
    if (text) titleList.push({ value: text, score });
  }
  function pushAuthors(value, score) {
    const list = (Array.isArray(value) ? value : [value])
      .map((entry) => cleanText(entry))
      .filter(Boolean);
    if (list.length) authorList.push({ value: list, score });
  }
  function pushYear(value, score) {
    const text = cleanText(value);
    const match = /\b(1[89]\d{2}|20\d{2}|21\d{2})\b/.exec(text);
    if (match) yearList.push({ value: Number(match[0]), score });
  }
  function pushVenue(value, score) {
    const text = cleanText(value);
    if (text) venueList.push({ value: text, score });
  }
  function pushDoi(value, score) {
    const text = normalizeDoiValue(value);
    if (text) doiList.push({ value: text, score });
  }
  function pushArxiv(value, score) {
    const text = normalizeArxivValue(value);
    if (text) arxivList.push({ value: text, score });
  }
  function pushAbstract(value, score, kind = 'meta') {
    const text = cleanText(value).replace(/^abstract(?:\s*[:：\-–—]\s*|\s+)/i, '');
    if (text) abstractList.push({ value: text, score, kind });
  }
  function addPdf(rawUrl, baseScore, kind, label = '') {
    const resolved = resolveUrl(rawUrl);
    if (!resolved) return;
    if (!/^https?:\/\//i.test(resolved)) return;
    if (!allowed(resolved)) return;
    let score = baseScore;
    const haystack = `${resolved} ${label}`.toLowerCase();
    const tokens = haystack.split(/[^a-z0-9]+/i).filter(Boolean);
    if (tokens.some((token) => ABSTRACT_PENALTY_TOKENS.has(token)
      || token.startsWith('slide') || token.startsWith('supplement')
      || token.startsWith('presentation') || token.startsWith('appendix'))) {
      score -= 500;
    }
    if (/\.pdf(?:$|[?#])/i.test(resolved)) score += 10;
    if (/\/pdf\//i.test(resolved) || /[?&](?:format|type)=pdf\b/i.test(resolved) || /download=pdf/i.test(resolved)) score += 5;
    if (/\.pdf(?:$|[?#])/i.test(String(rawUrl)) === false && /\.pdf[?#]/i.test(String(rawUrl))) score += 5;
    if (/\b(?:pdf|full text|full-text|paper|download)\b/i.test(label)) score += 3;
    pdfCandidates.push({ url: resolved, score, order: pdfOrder++, kind });
  }

  const host = page ? page.hostname.toLowerCase() : '';
  const isUsenix = hostEndsWith(host, 'usenix.org');
  const isAcl = hostEndsWith(host, 'aclanthology.org');
  const isPmlr = hostEndsWith(host, 'proceedings.mlr.press');
  const isNeurips = hostEndsWith(host, 'proceedings.neurips.cc') || hostEndsWith(host, 'papers.nips.cc')
    || hostEndsWith(host, 'neurips.cc') || hostEndsWith(host, 'proceedings.mlsys.org');
  const isCvf = hostEndsWith(host, 'openaccess.thecvf.com') || hostEndsWith(host, 'thecvf.com');
  const isIeee = hostEndsWith(host, 'ieeexplore.ieee.org');
  const isAcm = hostEndsWith(host, 'dl.acm.org') || hostEndsWith(host, 'acm.org');

  // -- site-specific extractors -----------------------------------------
  if (isUsenix) {
    const block = findFirstElement(source, (_tag, attrs) => {
      const classes = classTokens(attrs);
      return classes.includes('field-name-field-paper-description')
        || classes.includes('field-name-field-presentation-abstract');
    });
    if (block) pushAbstract(htmlToText(block.inner), 100, 'dom');
    const anchorRe = /<a\b[^>]*>/gi;
    let anchorMatch;
    while ((anchorMatch = anchorRe.exec(source))) {
      const attrs = parseHtmlAttributes(anchorMatch[0]);
      const href = attrs.href || '';
      if (/\/system\/files\/[^?#]+\.pdf/i.test(href)) addPdf(href, 92, 'usenix');
    }
  }

  if (isAcl) {
    const block = findFirstElement(source, (_tag, attrs) => {
      const classes = classTokens(attrs);
      return classes.includes('acl-abstract') || String(attrs.id || '').toLowerCase() === 'abstract';
    });
    if (block) pushAbstract(htmlToText(block.inner), 100, 'dom');
    const canonical = links.find((attrs) => /\bcanonical\b/i.test(String(attrs.rel || '')) && attrs.href);
    const canonicalUrl = resolveUrl(canonical?.href || '') || page?.href || '';
    if (canonicalUrl) {
      const cleaned = canonicalUrl.replace(/[?#].*$/, '').replace(/\/+$/, '');
      if (cleaned && !/\.pdf$/i.test(cleaned)) addPdf(`${cleaned}.pdf`, 85, 'acl');
    }
  }

  if (isPmlr) {
    const block = findFirstElement(source, (_tag, attrs) => String(attrs.id || '').toLowerCase() === 'abstract');
    if (block) pushAbstract(htmlToText(block.inner), 100, 'dom');
  }

  if (isNeurips) {
    const match = /<h4[^>]*>\s*Abstract\s*<\/h4>[\s\S]{0,600}?<p[^>]*>([\s\S]*?)<\/p>/i.exec(source);
    if (match) pushAbstract(htmlToText(match[1]), 100, 'dom');
  }

  if (isCvf) {
    const block = findFirstElement(source, (_tag, attrs) => String(attrs.id || '').toLowerCase() === 'abstract');
    if (block) pushAbstract(htmlToText(block.inner), 100, 'dom');
    if (page) {
      const match = /^(.*\/)html\/(.+)\.html$/i.exec(page.pathname);
      if (match) addPdf(`${page.origin}${match[1]}papers/${match[2]}_paper.pdf`, 80, 'cvf');
    }
  }

  if (isIeee) {
    const metadata = extractAssignedJson(source, 'xplGlobal.document.metadata');
    if (metadata && typeof metadata === 'object') {
      pushTitle(metadata.title, 5);
      if (Array.isArray(metadata.authors)) {
        pushAuthors(metadata.authors.map((author) => author && (author.fullName || author.preferredName || author.name)), 5);
      }
      pushYear(metadata.publicationYear, 5);
      pushVenue(metadata.publicationTitle, 5);
      if (metadata.doi) pushDoi(metadata.doi, 5);
      if (metadata.abstract) pushAbstract(metadata.abstract, 100, 'site');
      if (metadata.pdfUrl) addPdf(String(metadata.pdfUrl), 95, 'ieee');
      const arnumber = metadata.arnumber || (page && /\/document\/(\d+)/i.exec(page.pathname)?.[1]);
      if (arnumber) addPdf(`https://ieeexplore.ieee.org/stampPDF/getPDF.jsp?tp=&arnumber=${arnumber}`, 85, 'ieee');
    }
  }

  if (isAcm) {
    const pathname = page ? page.pathname : '';
    const doiMatch = /\/doi\/(?:abs\/|full\/|epdf\/|pdf\/)?(10\.\d{4,9}\/[^?#]+)/i.exec(pathname);
    const pathDoi = doiMatch ? normalizeDoiValue(safeDecode(doiMatch[1]).replace(/\/+$/, '')) : '';
    if (pathDoi) pushDoi(pathDoi, 12);
    const blocks = findAllElements(source, (_tag, attrs) => {
      const classes = classTokens(attrs);
      return String(attrs.id || '').toLowerCase() === 'abstract'
        || classes.some((token) => token.includes('abstractsection'));
    }, 4);
    for (const block of blocks) {
      const text = htmlToText(block.inner);
      if (text) { pushAbstract(text, 100, 'site'); break; }
    }
    if (pathDoi) addPdf(`https://dl.acm.org/doi/pdf/${pathDoi}`, 80, 'acm');
  }

  // -- Highwire (citation_*) ---------------------------------------------
  pushTitle(firstMeta('citation_title'), 10);
  pushAuthors(metaValues('citation_author'), 10);
  pushDoi(firstMeta('citation_doi'), 10);
  pushYear(firstMeta('citation_publication_date', 'citation_online_date', 'citation_date', 'citation_year'), 10);
  pushVenue(firstMeta('citation_conference_title', 'citation_journal_title', 'citation_venue', 'citation_publisher'), 10);
  pushAbstract(firstMeta('citation_abstract'), 90, 'meta');
  for (const value of metaValues('citation_pdf_url')) addPdf(value, 100, 'citation');
  pushArxiv(firstMeta('citation_arxiv_id'), 10);

  // -- Bepress ------------------------------------------------------------
  pushTitle(firstMeta('bepress_citation_title'), 11);
  pushAuthors(metaValues('bepress_citation_author'), 11);
  pushYear(firstMeta('bepress_citation_date'), 11);
  pushVenue(firstMeta('bepress_citation_journal_title', 'bepress_citation_publication', 'bepress_citation_publisher'), 11);
  pushDoi(firstMeta('bepress_citation_doi'), 11);
  pushAbstract(firstMeta('bepress_citation_abstract'), 90, 'meta');
  for (const value of metaValues('bepress_citation_pdf_url')) addPdf(value, 95, 'bepress');

  // -- EPrints (eprints.*) -----------------------------------------------
  pushTitle(firstMeta('eprints.title'), 12);
  pushAuthors(metaValues('eprints.creators_name'), 12);
  pushYear(firstMeta('eprints.date'), 12);
  pushVenue(firstMeta('eprints.publication', 'eprints.journal', 'eprints.journal_title', 'eprints.conference', 'eprints.conference_title', 'eprints.book_title'), 12);
  pushDoi(firstMeta('eprints.doi'), 12);
  pushAbstract(firstMeta('eprints.abstract'), 90, 'meta');
  for (const value of metaValues('eprints.document_url')) {
    if (/\.pdf(?:$|[?#])/i.test(value)) addPdf(value, 90, 'eprints');
  }

  // -- PRISM (prism.*) ----------------------------------------------------
  pushTitle(firstMeta('prism.title'), 13);
  pushAuthors([...metaValues('prism.creator'), ...metaValues('prism.creators')], 13);
  pushYear(firstMeta('prism.coverDate', 'prism.publicationDate'), 13);
  pushVenue(firstMeta('prism.publicationName', 'prism.aggregateTitle'), 13);
  pushDoi(firstMeta('prism.doi'), 13);
  pushAbstract(firstMeta('prism.abstract'), 90, 'meta');
  for (const value of metaValues('prism.url')) {
    if (/\.pdf(?:$|[?#])/i.test(value)) addPdf(value, 80, 'prism');
  }

  // -- OpenURL COinS (span.Z3988) ----------------------------------------
  const spanRe = /<span\b[^>]*>/gi;
  let spanMatch;
  while ((spanMatch = spanRe.exec(source))) {
    const attrs = parseHtmlAttributes(spanMatch[0]);
    if (!classTokens(attrs).includes('z3988')) continue;
    const titleAttr = attrs.title || '';
    if (!titleAttr) continue;
    let params;
    try { params = new URLSearchParams(titleAttr); } catch { continue; }
    const get = (name) => collapse(params.get(name) || '');
    const getAll = (name) => params.getAll(name).map(collapse).filter(Boolean);
    pushTitle(get('rft.atitle'), 14);
    const au = getAll('rft.au');
    if (au.length) pushAuthors(au, 14);
    else {
      const lasts = getAll('rft.aulast');
      const firsts = getAll('rft.aufirst');
      const names = lasts.map((last, index) => collapse([firsts[index] || '', last].filter(Boolean).join(' '))).filter(Boolean);
      pushAuthors(names, 14);
    }
    pushYear(get('rft.date'), 14);
    pushVenue(get('rft.jtitle') || get('rft.btitle'), 14);
    for (const id of getAll('rft_id')) {
      const cleaned = id.replace(/^info:doi\//i, '');
      if (/^10\.\d{4,9}\//.test(cleaned) || /doi\.org\//i.test(id)) pushDoi(cleaned, 14);
    }
  }

  // -- JSON-LD ------------------------------------------------------------
  const JSONLD_TYPES = new Set(['scholarlyarticle', 'article', 'report', 'thesis', 'book', 'chapter', 'creativework']);
  const jsonLdEntities = [];
  function isArticleType(value) {
    const types = Array.isArray(value) ? value : (typeof value === 'string' ? value.split(/[,\s]+/) : []);
    return types.some((entry) => JSONLD_TYPES.has(String(entry || '').trim().toLowerCase()));
  }
  function walkJson(value, depth = 0) {
    if (!value || depth > 8) return;
    if (Array.isArray(value)) { for (const item of value) walkJson(item, depth + 1); return; }
    if (typeof value !== 'object') return;
    if (isArticleType(value['@type'])) jsonLdEntities.push(value);
    for (const key of ['@graph', 'mainEntity', 'mainEntityOfPage', 'hasPart']) {
      if (value[key]) walkJson(value[key], depth + 1);
    }
  }
  const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let scriptMatch;
  while ((scriptMatch = scriptRe.exec(source))) {
    const attrs = parseHtmlAttributes(`<script ${scriptMatch[1]}>`);
    if (!String(attrs.type || '').toLowerCase().includes('application/ld+json')) continue;
    const content = scriptMatch[2].trim();
    if (!content) continue;
    try { walkJson(JSON.parse(content)); } catch { /* ignore malformed JSON-LD */ }
  }
  function jsonLdString(value) {
    if (typeof value === 'string') return cleanText(value);
    if (Array.isArray(value)) {
      for (const entry of value) { const found = jsonLdString(entry); if (found) return found; }
    }
    return '';
  }
  function jsonLdAuthorNames(value) {
    const list = Array.isArray(value) ? value : [value];
    const names = [];
    for (const entry of list) {
      if (typeof entry === 'string') { const name = cleanText(entry); if (name) names.push(name); continue; }
      if (!entry || typeof entry !== 'object') continue;
      let name = cleanText(entry.name || entry.alternateName || '');
      if (!name && (entry.givenName || entry.familyName)) {
        name = cleanText([entry.givenName, entry.familyName].filter(Boolean).join(' '));
      }
      if (name) names.push(name);
    }
    return names;
  }
  function jsonLdVenue(value, depth = 0) {
    if (!value || depth > 5) return '';
    if (typeof value === 'string') return cleanText(value);
    if (Array.isArray(value)) {
      for (const item of value) { const found = jsonLdVenue(item, depth + 1); if (found) return found; }
      return '';
    }
    if (typeof value === 'object') {
      if (typeof value.name === 'string' && value.name.trim()) return cleanText(value.name);
      for (const key of ['isPartOf', 'publication', 'periodical', 'publisher']) {
        if (value[key]) { const found = jsonLdVenue(value[key], depth + 1); if (found) return found; }
      }
    }
    return '';
  }
  function jsonLdStrings(value, out = []) {
    if (value == null) return out;
    if (Array.isArray(value)) { for (const item of value) jsonLdStrings(item, out); return out; }
    if (typeof value === 'string' || typeof value === 'number') { out.push(String(value)); return out; }
    if (typeof value === 'object') {
      for (const key of ['value', 'identifier', 'url', '@id', 'contentUrl']) {
        if (value[key] != null) jsonLdStrings(value[key], out);
      }
    }
    return out;
  }
  for (const entity of jsonLdEntities) {
    pushTitle(jsonLdString(entity.headline || entity.name), 15);
    pushAuthors(jsonLdAuthorNames(entity.author), 15);
    pushYear(jsonLdString(entity.datePublished || entity.publicationDate || entity.dateCreated), 15);
    const partOfVenue = jsonLdVenue(entity.isPartOf);
    if (partOfVenue) pushVenue(partOfVenue, 15);
    else {
      const directVenue = jsonLdString(entity.publicationTitle || entity.containerTitle);
      if (directVenue) pushVenue(directVenue, 15);
      else {
        const publisherVenue = jsonLdVenue(entity.publisher);
        if (publisherVenue) pushVenue(publisherVenue, 25);
      }
    }
    const abstractValue = entity.abstract || entity.description;
    if (abstractValue) pushAbstract(jsonLdString(abstractValue), 88, 'jsonld');
    const identifiers = [];
    if (entity.doi) identifiers.push(...jsonLdStrings(entity.doi));
    if (entity.identifier) identifiers.push(...jsonLdStrings(entity.identifier));
    if (entity.sameAs) identifiers.push(...jsonLdStrings(entity.sameAs));
    for (const identifier of identifiers) {
      const doi = normalizeDoiValue(identifier);
      if (doi) pushDoi(doi, 15);
      const arxiv = normalizeArxivValue(identifier);
      if (arxiv) pushArxiv(arxiv, 15);
    }
    for (const key of ['encoding', 'associatedMedia', 'distribution']) {
      const value = entity[key];
      if (!value) continue;
      const list = Array.isArray(value) ? value : [value];
      for (const item of list) {
        const url = typeof item === 'string' ? item : (item && (item.contentUrl || item.url || item['@id']));
        const format = String(item && typeof item === 'object'
          ? (item.encodingFormat || item.fileFormat || item.contentType || item['@type'] || '')
          : '').toLowerCase();
        const target = typeof url === 'string' ? url : (url && typeof url === 'object' ? jsonLdString(url.contentUrl || url.url || url['@id']) : '');
        if (target && (format.includes('pdf') || /\.pdf(?:$|[?#])/i.test(target))) addPdf(target, 72, 'jsonld');
      }
    }
  }

  // -- Dublin Core --------------------------------------------------------
  pushTitle(firstMeta('dc.title', 'dcterms.title'), 20);
  pushAuthors([...metaValues('dc.creator'), ...metaValues('dcterms.creator')], 20);
  pushYear(firstMeta('dc.date', 'dcterms.issued', 'dcterms.created'), 20);
  pushVenue(firstMeta('dc.source', 'dcterms.ispartof'), 20);
  pushAbstract(firstMeta('dc.description', 'dcterms.abstract'), 89, 'meta');
  for (const value of [...metaValues('dc.identifier'), ...metaValues('dc.identifier.doi'), ...metaValues('dcterms.identifier')]) {
    const doi = normalizeDoiValue(value);
    if (doi) pushDoi(doi, 20);
  }

  // -- OpenGraph / Twitter / generic meta ---------------------------------
  pushTitle(firstMeta('og:title', 'twitter:title'), 30);
  if (!authorList.length) pushAuthors(metaValues('author'), 35);
  pushYear(firstMeta('article:published_time', 'og:updated_time'), 30);
  pushAbstract(firstMeta('og:description', 'twitter:description'), 40, 'social');
  pushAbstract(firstMeta('description'), 35, 'meta');
  for (const value of metaValues('og:pdf')) addPdf(value, 75, 'og');
  const titleTag = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(source);
  if (titleTag) pushTitle(htmlToText(titleTag[1]), 50);

  // -- general academic DOM abstract fallback ----------------------------
  const domBlocks = findAllElements(source, (tag, attrs) => {
    const id = String(attrs.id || '').toLowerCase();
    if (id === 'abstract') return true;
    if (String(attrs.itemprop || '').toLowerCase() === 'description') return true;
    const classes = classTokens(attrs);
    if (classes.some((token) => token.includes('abstract'))) return true;
    if (tag === 'p' && classes.some((token) => token.includes('abstract'))) return true;
    return false;
  }, 16);
  for (const block of domBlocks) {
    const text = htmlToText(block.inner);
    if (!text || text.length > 30000) continue;
    pushAbstract(text, 85, 'dom');
  }

  // -- alternate PDF links and anchors -----------------------------------
  for (const attrs of links) {
    const rel = String(attrs.rel || '').toLowerCase();
    const type = String(attrs.type || '').toLowerCase();
    if (rel.includes('alternate') && type.includes('application/pdf') && attrs.href) {
      addPdf(attrs.href, 70, 'link');
    }
  }
  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let anchorMatch;
  while ((anchorMatch = anchorRe.exec(source))) {
    const attrs = parseHtmlAttributes(`<a ${anchorMatch[1]}>`);
    const href = String(attrs.href || '').trim();
    if (!href || /^(?:javascript|mailto|tel):/i.test(href) || href.startsWith('#')) continue;
    const label = collapse([htmlToText(anchorMatch[2]), attrs.title, attrs['aria-label'], attrs.download].filter(Boolean).join(' '));
    const pdfHref = /\.pdf(?:$|[?#])/i.test(href)
      || /\/pdf(?:\/|[?#]|$)/i.test(href)
      || /(?:stamp(?:PDF)?\/[^?#]*getPDF|stamp\/stamp\.jsp)/i.test(href)
      || /[?&](?:format|type)=pdf\b/i.test(href);
    const pdfLabel = /\bpdf\b/i.test(label);
    if (!pdfHref && !pdfLabel) continue;
    addPdf(href, pdfLabel ? 32 : 25, 'anchor', label);
  }

  // -- choose values ------------------------------------------------------
  function pickLowest(list) {
    let best = null;
    for (const entry of list) {
      if (!best || entry.score < best.score) best = entry;
    }
    return best ? best.value : null;
  }
  function isWeakAbstract(text, kind) {
    if (!text) return true;
    if (text.length < 30) return true;
    if (/(?:\.\.\.|…)\s*$/.test(text)) return true;
    if (/^(?:authors?|author\(s\))\s*:/i.test(text) || /\bvenue\s*:/i.test(text)) return true;
    if (kind !== 'dom' && text.length < 220 && /\b(?:conference|proceedings|journal|symposium|workshop)\b/i.test(text) && !/[.!?]/.test(text)) return true;
    return false;
  }
  function chooseAbstract() {
    if (!abstractList.length) return '';
    const ordered = abstractList
      .map((entry, index) => ({ ...entry, index }))
      .sort((a, b) => (b.score - a.score) || (a.index - b.index));
    const strong = ordered.find((entry) => !isWeakAbstract(entry.value, entry.kind));
    return (strong || ordered[0]).value;
  }

  const title = pickLowest(titleList) || '';
  const authors = pickLowest(authorList) || [];
  const year = pickLowest(yearList);
  const venue = pickLowest(venueList) || '';
  const doi = pickLowest(doiList) || '';
  let arxiv = pickLowest(arxivList) || '';
  if (!arxiv && doi) {
    const match = /^10\.48550\/arxiv\.(.+)$/i.exec(doi);
    if (match) arxiv = normalizeArxivValue(match[1]);
  }
  const abstract = chooseAbstract();

  pdfCandidates.sort((a, b) => (b.score - a.score) || (a.order - b.order));
  const seenPdf = new Set();
  const pdfUrls = [];
  for (const entry of pdfCandidates) {
    const key = entry.url.toLowerCase();
    if (seenPdf.has(key)) continue;
    seenPdf.add(key);
    pdfUrls.push(entry.url);
  }
  if (!arxiv) {
    for (const url of pdfUrls) {
      const match = /arxiv\.org\/(?:pdf|abs)\/([^\s?#]+)/i.exec(url);
      if (match) {
        arxiv = normalizeArxivValue(match[1]);
        if (arxiv) break;
      }
    }
  }

  const metadata = {
    title,
    authors,
    year: year == null ? null : year,
    venue,
    source: 'web',
  };
  if (doi) metadata.doi = doi;
  if (arxiv) metadata.arxiv = arxiv;
  if (abstract) metadata.abstract = abstract.slice(0, 20000);
  if (pdfUrls.length) {
    metadata.pdfUrl = pdfUrls[0];
    metadata.pdfUrls = pdfUrls;
  }
  return metadata;
}

module.exports = {
  ZOTERO_HOST_SUFFIXES,
  cleanBibtexBraces,
  decodeOpenAlexAbstract,
  detectSpecialUrl,
  extractWebMetadata,
};
