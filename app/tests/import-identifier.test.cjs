const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {
  parseIdentifier,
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
  pdfMatchesMetadata,
  downloadArxivPdf,
  downloadPdfUrl,
  importIdentifier,
  MAX_PDF_BYTES,
  MAX_INPUT_LENGTH,
} = require('../electron/import-identifier.cjs');

const ARXIV_TITLE = 'Distilling Long Context Models for Efficient Retrieval';
const ARXIV_ABSTRACT = 'We study & measure retrieval quality.';

test('traces the arXiv metadata timeout without capturing the response body', async () => {
  const diagnostics = [];
  await assert.rejects(resolveArxiv('2505.11329', {
    timeoutMs: 10,
    fetchImpl: async () => new Promise(() => {}),
    trace: line => diagnostics.push(line),
  }), /arXiv 元数据超时/);
  assert.deepEqual(diagnostics, [
    'arXiv 元数据 · 读取时限 10 ms',
    'arXiv 元数据 · GET https://export.arxiv.org/api/query?id_list=2505.11329',
    'arXiv 元数据 · 达到读取时限',
  ]);
});

test('publisher diagnostics omit signed request paths and query strings', async () => {
  const diagnostics = [];
  await assert.rejects(downloadPdfUrl('https://publisher.example/private/token?signature=secret', os.tmpdir(), {
    fetchImpl: async () => new Response(null, { status: 403 }),
    trace: line => diagnostics.push(line),
  }), /HTTP 403/);
  assert.ok(diagnostics.includes('PDF 下载 · GET https://publisher.example'));
  assert.ok(diagnostics.includes('PDF 下载 · HTTP 403'));
  assert.doesNotMatch(diagnostics.join('\n'), /private|token|signature|secret/);
});

const ATOM = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <link href="http://arxiv.org/api/query?search_query%3D%26id_list%3D2409.19256" rel="self" type="application/atom+xml"/>
  <title type="html">ArXiv Query: search_query=&amp;id_list=2409.19256</title>
  <id>http://arxiv.org/api/xxxxxxxxxxxxxxxxxxxxxxxx</id>
  <updated>2024-10-01T00:00:00-04:00</updated>
  <opensearch:totalResults xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/">1</opensearch:totalResults>
  <entry>
    <id>http://arxiv.org/abs/2409.19256v2</id>
    <updated>2024-10-02T10:00:00Z</updated>
    <published>2024-09-30T17:59:59Z</published>
    <title>Distilling   Long Context
      Models for Efficient Retrieval</title>
    <summary>  We study &amp; measure
      retrieval quality.  </summary>
    <author><name>Alice Zhang</name></author>
    <author><name>Bob Martin</name></author>
    <arxiv:doi xmlns:arxiv="http://arxiv.org/schemas/atom">10.1145/3600006.3613139</arxiv:doi>
    <arxiv:journal_ref xmlns:arxiv="http://arxiv.org/schemas/atom">NeurIPS 2024</arxiv:journal_ref>
    <link href="http://arxiv.org/abs/2409.19256v2" rel="alternate" type="text/html"/>
  </entry>
</feed>`;

const EMPTY_ATOM = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title type="html">ArXiv Query: search_query=&amp;id_list=2409.00000</title>
  <id>http://arxiv.org/api/empty</id>
  <opensearch:totalResults xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/">0</opensearch:totalResults>
</feed>`;

const DOI = '10.1145/3600006.3613139';
const DOI_TITLE = 'Distilling Long Context Models for Efficient Retrieval';
const DOI_ABSTRACT = 'We study <retrieval> quality & speed.';
const CROSSREF = {
  status: 'ok',
  message: {
    DOI,
    title: [DOI_TITLE],
    author: [
      { given: 'Alice', family: 'Zhang' },
      { given: 'Bob', family: 'Martin' },
      { name: 'Moonlight Research Group' },
    ],
    'container-title': ['Proceedings of the 30th ACM SIGKDD'],
    'published-print': { 'date-parts': [[2024, 8, 1]] },
    abstract: '<jats:p>We study &lt;retrieval&gt; quality &amp; speed.</jats:p>',
    link: [
      { URL: 'https://example.org/paper.html', 'content-type': 'text/html' },
      { URL: 'https://example.org/paper.pdf', 'content-type': 'application/pdf' },
    ],
    relation: { 'is-preprint-of': [{ id: '10.48550/arXiv.2409.19256', 'id-type': 'doi' }] },
  },
};

// ---- test doubles -------------------------------------------------------

function headerMap(values = {}) {
  const map = new Map();
  for (const [key, value] of Object.entries(values)) map.set(key.toLowerCase(), String(value));
  return { get: (name) => map.get(String(name).toLowerCase()) ?? null };
}

function textResponse(body, { status = 200, contentType = 'text/plain', extra = {} } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: headerMap({ 'content-type': contentType, ...extra }),
    async text() { return body; },
    async json() { return JSON.parse(body); },
    async arrayBuffer() { return Buffer.from(body).buffer; },
  };
}

function jsonResponse(value, options = {}) {
  return textResponse(JSON.stringify(value), { contentType: 'application/json', ...options });
}

function binaryResponse(bytes, { status = 200, contentLength } = {}) {
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  const extra = contentLength === undefined ? {} : { 'content-length': String(contentLength) };
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: headerMap({ 'content-type': 'application/pdf', ...extra }),
    async arrayBuffer() { return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength); },
    async text() { return buffer.toString('latin1'); },
  };
}

function streamResponse(chunks, { status = 200 } = {}) {
  let index = 0;
  const cancelled = [];
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: headerMap({ 'content-type': 'application/pdf' }),
    cancelled,
    body: {
      getReader() {
        return {
          async read() {
            if (index >= chunks.length) return { done: true, value: undefined };
            return { done: false, value: new Uint8Array(chunks[index++]) };
          },
          async cancel() { cancelled.push(true); },
          releaseLock() {},
        };
      },
    },
  };
}

/** Route fake fetches by URL substring/RegExp and record every request. */
function fakeFetch(routes) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const hit = routes.find(([match]) => (typeof match === 'string' ? String(url).includes(match) : match.test(String(url))));
    if (!hit) throw new Error(`unexpected fetch: ${url}`);
    return typeof hit[1] === 'function' ? hit[1](String(url), init) : hit[1];
  };
  return { fetchImpl, calls };
}

/** Record sidecar calls and answer method by method. */
function fakeSidecar(handlers) {
  const calls = [];
  const call = async (method, params, timeoutMs) => {
    const handler = handlers[method];
    // Do not record a method the (legacy) fake core does not support: the
    // production code may probe the newer metadata-first RPC first.
    if (!handler) throw new Error(`unexpected sidecar call: ${method}`);
    calls.push({ method, params, timeoutMs });
    return typeof handler === 'function' ? handler(params) : handler;
  };
  return { call, calls };
}

async function tempDir(t) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'moonlight-import-test-'));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  return dir;
}

async function seedPdf(dir, name = 'arxiv-2409.19256v2.pdf') {
  const file = path.join(dir, name);
  await fsp.writeFile(file, Buffer.from('%PDF-1.7\n% test\n'));
  return file;
}

// ---- parseIdentifier ----------------------------------------------------

test('parseIdentifier accepts arXiv ids, versions and arXiv URLs', () => {
  const cases = [
    ['2409.19256', { kind: 'arxiv', id: '2409.19256' }],
    ['  2409.19256  ', { kind: 'arxiv', id: '2409.19256' }],
    ['2409.19256v2', { kind: 'arxiv', id: '2409.19256', version: 'v2' }],
    ['2409.19256v10', { kind: 'arxiv', id: '2409.19256', version: 'v10' }],
    ['arXiv:2409.19256v2', { kind: 'arxiv', id: '2409.19256', version: 'v2' }],
    ['ARXIV: 2409.19256', { kind: 'arxiv', id: '2409.19256' }],
    ['https://arxiv.org/abs/2409.19256', { kind: 'arxiv', id: '2409.19256' }],
    ['http://www.arxiv.org/abs/2409.19256v2', { kind: 'arxiv', id: '2409.19256', version: 'v2' }],
    ['https://export.arxiv.org/abs/2409.19256v1', { kind: 'arxiv', id: '2409.19256', version: 'v1' }],
    ['https://arxiv.org/pdf/2409.19256v2.pdf', { kind: 'arxiv', id: '2409.19256', version: 'v2' }],
    ['arxiv.org/abs/hep-th/9901001', { kind: 'arxiv', id: 'hep-th/9901001' }],
    ['https://arxiv.org/abs/2409.19256?context=cs.CL', { kind: 'arxiv', id: '2409.19256' }],
  ];
  for (const [input, expected] of cases) assert.deepEqual(parseIdentifier(input), expected, input);
});

test('parseIdentifier accepts DOIs and doi.org links', () => {
  const cases = [
    [DOI, { kind: 'doi', id: DOI }],
    ['doi:10.1000/xyz123', { kind: 'doi', id: '10.1000/xyz123' }],
    ['DOI: 10.1000/xyz123', { kind: 'doi', id: '10.1000/xyz123' }],
    [`https://doi.org/${DOI}`, { kind: 'doi', id: DOI }],
    [`https://dx.doi.org/${DOI}`, { kind: 'doi', id: DOI }],
    [`doi.org/${DOI}`, { kind: 'doi', id: DOI }],
    ['https://doi.org/10.1002%2Fadv.202400001', { kind: 'doi', id: '10.1002/adv.202400001' }],
  ];
  for (const [input, expected] of cases) assert.deepEqual(parseIdentifier(input), expected, input);
});

test('parseIdentifier accepts OpenReview forum and PDF links', () => {
  const expected = { kind: 'openreview', id: 'LuYFpySWA2' };
  assert.deepEqual(parseIdentifier('https://openreview.net/forum?id=LuYFpySWA2'), expected);
  assert.deepEqual(parseIdentifier('https://openreview.net/pdf?id=LuYFpySWA2'), expected);
  assert.deepEqual(parseIdentifier('openreview.net/forum?id=LuYFpySWA2'), expected);
  assert.throws(() => parseIdentifier('https://openreview.net/forum?id=bad'), /note id/);
});

test('resolveOpenReview parses note content and provides the canonical PDF', async () => {
  const response = { notes: [{ id: 'LuYFpySWA2', content: {
    title: { value: 'A reviewable paper' }, authors: { value: ['Alice', 'Bob'] },
    abstract: { value: 'An abstract.' }, venue: { value: 'NeurIPS 2024' }, year: { value: 2024 },
    pdf: { value: '/pdf?id=LuYFpySWA2' }, doi: { value: '10.1000/example' },
  } }] };
  const meta = await resolveOpenReview('LuYFpySWA2', {
    fetchImpl: async (url) => {
      assert.equal(url, 'https://api2.openreview.net/notes?id=LuYFpySWA2');
      return jsonResponse(response);
    },
  });
  assert.equal(meta.title, 'A reviewable paper');
  assert.deepEqual(meta.authors, ['Alice', 'Bob']);
  assert.equal(meta.year, 2024);
  assert.equal(meta.venue, 'NeurIPS 2024');
  assert.equal(meta.doi, '10.1000/example');
  assert.equal(meta.pdfUrl, 'https://openreview.net/pdf?id=LuYFpySWA2');
  assert.equal(meta.source, 'openreview');
});

test('common academic URLs resolve embedded metadata and an open PDF link', async () => {
  assert.deepEqual(parseIdentifier('https://pubmed.ncbi.nlm.nih.gov/12345678/'), {
    kind: 'pubmed', id: '12345678',
  });
  const html = `<!doctype html><html><head>
    <title>Example article | IEEE Xplore</title>
    <meta name="citation_title" content="A Robust Paper">
    <meta name="citation_author" content="Alice Zhang"><meta name="citation_author" content="Bob Martin">
    <meta name="citation_doi" content="10.1000/example.1"><meta name="citation_publication_date" content="2025-01-01">
    <meta name="citation_conference_title" content="Example Conference"><meta name="citation_abstract" content="An abstract.">
    <meta name="citation_pdf_url" content="https://ieeexplore.ieee.org/stamp/stamp.jsp?arnumber=1">
  </head></html>`;
  const meta = await resolveWebPage('https://ieeexplore.ieee.org/document/1', {
    fetchImpl: async () => textResponse(html, { contentType: 'text/html' }),
  });
  assert.equal(meta.title, 'A Robust Paper');
  assert.deepEqual(meta.authors, ['Alice Zhang', 'Bob Martin']);
  assert.equal(meta.doi, '10.1000/example.1');
  assert.equal(meta.year, 2025);
  assert.equal(meta.venue, 'Example Conference');
  assert.equal(meta.pdfUrl, 'https://ieeexplore.ieee.org/stamp/stamp.jsp?arnumber=1');
});

test('USENIX conference pages are accepted as common academic URLs', async () => {
  const page = 'https://www.usenix.org/conference/atc24/presentation/gao-bin-cost';
  assert.deepEqual(parseIdentifier(page), { kind: 'web', id: page, url: page });
  const html = `<meta name="citation_title" content="{Cost-Efficient} LLM Serving">
    <meta name="citation_author" content="Bin Gao"><meta name="citation_author" content="Zhuomin He">
    <meta name="citation_conference_title" content="2024 USENIX Annual Technical Conference (USENIX ATC 24)">
    <meta name="citation_publication_date" content="2024">
    <meta name="citation_pdf_url" content="https://www.usenix.org/system/files/atc24-gao-bin-cost.pdf">`;
  const meta = await resolveWebPage(page, { fetchImpl: async () => textResponse(html, { contentType: 'text/html' }) });
  assert.equal(meta.title, 'Cost-Efficient LLM Serving');
  assert.deepEqual(meta.authors, ['Bin Gao', 'Zhuomin He']);
  assert.equal(meta.venue, '2024 USENIX Annual Technical Conference (USENIX ATC 24)');
  assert.equal(meta.pdfUrl, 'https://www.usenix.org/system/files/atc24-gao-bin-cost.pdf');
});

test('parseIdentifier rejects empty, unknown and over-long input', () => {
  assert.throws(() => parseIdentifier(''), /请输入 arXiv ID/);
  assert.throws(() => parseIdentifier('   '), /请输入 arXiv ID/);
  assert.throws(() => parseIdentifier(42), /请输入 arXiv ID/);
  assert.throws(() => parseIdentifier('hello world'), /无法识别的标识符/);
  assert.throws(() => parseIdentifier('10.12/too-short'), /无法识别的标识符/);
  assert.throws(() => parseIdentifier('ftp://example.com/paper.pdf'), /无法识别的标识符/);
  assert.throws(() => parseIdentifier('javascript:alert(1)'), /无法识别的标识符/);
  assert.throws(() => parseIdentifier('file:///tmp/paper.pdf'), /无法识别的标识符/);
  assert.throws(() => parseIdentifier('https://localhost/paper.pdf'), /本机或内网/);
  assert.throws(() => parseIdentifier('https://arxiv.org/abs/not-an-id'), /无法从该 arXiv 链接中识别编号/);
  assert.throws(() => parseIdentifier('https://doi.org/not-a-doi'), /无法从该 doi\.org 链接中识别 DOI/);
  assert.throws(() => parseIdentifier(`10.1000/${'x'.repeat(1100)}`), /标识符过长/);
  assert.equal(parseIdentifier('https://example.com/paper.pdf').kind, 'pdf');
});

// ---- resolveArxiv -------------------------------------------------------

test('resolveArxiv parses the Atom entry and validates the requested version', async () => {
  const { fetchImpl, calls } = fakeFetch([['export.arxiv.org/api/query', textResponse(ATOM, { contentType: 'application/atom+xml' })]]);
  const meta = await resolveArxiv('2409.19256v2', { fetchImpl });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://export.arxiv.org/api/query?id_list=2409.19256v2');
  assert.equal(calls[0].init.headers['User-Agent'], 'Moonlight/0.1 (desktop paper reader)');
  assert.equal(calls[0].init.signal instanceof AbortSignal, true);
  assert.equal(meta.title, ARXIV_TITLE);
  assert.deepEqual(meta.authors, ['Alice Zhang', 'Bob Martin']);
  assert.equal(meta.year, 2024);
  assert.equal(meta.arxiv, '2409.19256');
  assert.equal(meta.doi, DOI);
  assert.equal(meta.venue, 'NeurIPS 2024');
  assert.equal(meta.abstract, ARXIV_ABSTRACT);
  assert.equal(meta.source, 'arxiv');

  const base = await resolveArxiv('2409.19256', { fetchImpl });
  assert.equal(base.arxiv, '2409.19256');

  // Legacy ids keep their readable slash in the API query.
  const legacy = ATOM.replace('abs/2409.19256v2', 'abs/hep-th/9901001');
  const legacyCalls = fakeFetch([['export.arxiv.org', textResponse(legacy)]]);
  const legacyMeta = await resolveArxiv('hep-th/9901001', { fetchImpl: legacyCalls.fetchImpl });
  assert.equal(legacyCalls.calls[0].url, 'https://export.arxiv.org/api/query?id_list=hep-th/9901001');
  assert.equal(legacyMeta.arxiv, 'hep-th/9901001');
});

test('resolveArxiv rejects a mismatched or unavailable arXiv version', async () => {
  const mismatched = ATOM.replace('abs/2409.19256v2', 'abs/2409.99999v2');
  await assert.rejects(
    resolveArxiv('2409.19256', { fetchImpl: fakeFetch([['export.arxiv.org', textResponse(mismatched)]]).fetchImpl }),
    /不一致/
  );
  await assert.rejects(
    resolveArxiv('2409.19256v3', { fetchImpl: fakeFetch([['export.arxiv.org', textResponse(ATOM)]]).fetchImpl }),
    /没有 2409\.19256v3/
  );
  await assert.rejects(resolveArxiv('not-an-id'), /arXiv 编号无效/);
});

test('resolveArxiv reports missing entries, HTTP failures and network errors readably', async () => {
  await assert.rejects(
    resolveArxiv('2409.19256', { fetchImpl: fakeFetch([['export.arxiv.org', textResponse(EMPTY_ATOM)]]).fetchImpl }),
    /没有找到 2409\.19256/
  );
  await assert.rejects(
    resolveArxiv('2409.19256', { fetchImpl: fakeFetch([['export.arxiv.org', textResponse('nope', { status: 404 })] ]).fetchImpl }),
    /arXiv 元数据请求失败：HTTP 404/
  );
  await assert.rejects(
    resolveArxiv('2409.19256', {
      fetchImpl: async () => { throw new Error('getaddrinfo ENOTFOUND export.arxiv.org'); },
    }),
    /网络请求失败：getaddrinfo ENOTFOUND/
  );
  const aborted = Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });
  await assert.rejects(
    resolveArxiv('2409.19256', { fetchImpl: async () => { throw aborted; } }),
    /超时/
  );
  const hanging = (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  });
  await assert.rejects(resolveArxiv('2409.19256', { fetchImpl: hanging, timeoutMs: 10 }), /超时/);
  // A fetch that ignores AbortSignal must still time out instead of hanging the main process.
  await assert.rejects(resolveArxiv('2409.19256', { fetchImpl: () => new Promise(() => {}), timeoutMs: 10 }), /超时/);
});

// ---- resolveDoi ---------------------------------------------------------

test('resolveDoi parses Crossref metadata, the PDF link and a related arXiv id', async () => {
  const { fetchImpl, calls } = fakeFetch([['api.crossref.org/works/', jsonResponse(CROSSREF)]]);
  const meta = await resolveDoi(DOI, { fetchImpl });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `https://api.crossref.org/works/${encodeURIComponent(DOI)}`);
  assert.equal(calls[0].init.headers.Accept, 'application/json');
  assert.equal(meta.title, DOI_TITLE);
  assert.deepEqual(meta.authors, ['Alice Zhang', 'Bob Martin', 'Moonlight Research Group']);
  assert.equal(meta.year, 2024);
  assert.equal(meta.venue, 'Proceedings of the 30th ACM SIGKDD');
  assert.equal(meta.doi, DOI);
  assert.equal(meta.arxiv, '2409.19256');
  assert.equal(meta.abstract, DOI_ABSTRACT);
  assert.equal(meta.pdfUrl, 'https://example.org/paper.pdf');
  assert.equal(meta.source, 'doi');
});

test('resolveDoi rejects a mismatched DOI and unreadable payloads', async () => {
  const mismatched = { ...CROSSREF, message: { ...CROSSREF.message, DOI: '10.1145/9999999.9999999' } };
  await assert.rejects(
    resolveDoi(DOI, { fetchImpl: fakeFetch([['api.crossref.org', jsonResponse(mismatched)]]).fetchImpl }),
    /与请求的 10\.1145\/3600006\.3613139 不一致/
  );
  await assert.rejects(
    resolveDoi(DOI, { fetchImpl: fakeFetch([['api.crossref.org', textResponse('<html>oops</html>', { contentType: 'text/html' })]]).fetchImpl }),
    /无法解析/
  );
  await assert.rejects(
    resolveDoi(DOI, { fetchImpl: fakeFetch([['api.crossref.org', jsonResponse({ status: 'ok' })]]).fetchImpl }),
    /没有返回/
  );
  await assert.rejects(
    resolveDoi(DOI, {
      fetchImpl: fakeFetch([['api.crossref.org', jsonResponse({ message: { DOI, title: [] } })]]).fetchImpl,
    }),
    /标题/
  );
  await assert.rejects(
    resolveDoi(DOI, { fetchImpl: fakeFetch([['api.crossref.org', textResponse('missing', { status: 404 })]]).fetchImpl }),
    /Crossref 元数据请求失败：HTTP 404/
  );
  await assert.rejects(resolveDoi('not-a-doi'), /DOI 格式无效/);
});

test('resolveDoi tolerates a record without an open PDF or arXiv relation', async () => {
  const plain = {
    message: {
      DOI,
      title: [DOI_TITLE],
      author: [{ given: 'Alice', family: 'Zhang' }],
      issued: { 'date-parts': [[2023]] },
      link: [],
    },
  };
  const meta = await resolveDoi(DOI, { fetchImpl: fakeFetch([['api.crossref.org', jsonResponse(plain)]]).fetchImpl });
  assert.equal(meta.year, 2023);
  assert.equal(meta.arxiv, undefined);
  assert.equal(meta.pdfUrl, undefined);
  assert.equal(meta.venue, '');
});

// ---- PDF download -------------------------------------------------------

test('downloadArxivPdf writes a validated PDF into the temp directory', async (t) => {
  const dir = await tempDir(t);
  const pdf = Buffer.from('%PDF-1.7\n% moonlight test\n');
  const { fetchImpl, calls } = fakeFetch([['arxiv.org/pdf/', binaryResponse(pdf, { contentLength: pdf.length })]]);
  const file = await downloadArxivPdf('2409.19256v2', dir, { fetchImpl });
  assert.equal(calls[0].url, 'https://arxiv.org/pdf/2409.19256v2');
  assert.equal(path.dirname(file), dir);
  assert.match(path.basename(file), /^arxiv-2409\.19256v2-\d+-[0-9a-f]{8}\.pdf$/);
  assert.deepEqual(await fsp.readFile(file), pdf);

  const legacy = await downloadArxivPdf('hep-th/9901001', dir, { fetchImpl });
  assert.match(path.basename(legacy), /^arxiv-hep-th-9901001-\d+-[0-9a-f]{8}\.pdf$/);
});

test('downloadArxivPdf streams the body and rejects non-PDF payloads', async (t) => {
  const dir = await tempDir(t);
  const chunks = [Buffer.from('%PDF-1.4'), Buffer.from(' streamed body')];
  const stream = streamResponse(chunks);
  const file = await downloadArxivPdf('2409.19256', dir, { fetchImpl: fakeFetch([['arxiv.org/pdf/', stream]]).fetchImpl });
  assert.deepEqual(await fsp.readFile(file), Buffer.concat(chunks));

  const html = Buffer.from('<html>not a pdf</html>');
  await assert.rejects(
    downloadArxivPdf('2409.19256', dir, { fetchImpl: fakeFetch([['arxiv.org/pdf/', binaryResponse(html)]]).fetchImpl }),
    /不是 PDF/
  );
});

test('downloadArxivPdf enforces the 80MB size cap and readable HTTP errors', async (t) => {
  const dir = await tempDir(t);
  assert.equal(MAX_PDF_BYTES, 80 * 1024 * 1024);

  const huge = Buffer.alloc(64 * 1024, 1);
  await assert.rejects(
    downloadArxivPdf('2409.19256', dir, { fetchImpl: fakeFetch([['arxiv.org/pdf/', binaryResponse(huge, { contentLength: 100 * 1024 * 1024 })]]).fetchImpl }),
    /超过 80MB/
  );
  await assert.rejects(
    downloadPdfUrl('https://arxiv.org/pdf/2409.19256', dir, { fetchImpl: fakeFetch([['arxiv.org', binaryResponse(huge)]]).fetchImpl, maxBytes: 10 }),
    /上限/
  );
  const stream = streamResponse([Buffer.alloc(8, 1), Buffer.alloc(8, 1)]);
  await assert.rejects(
    downloadPdfUrl('https://arxiv.org/pdf/2409.19256', dir, { fetchImpl: fakeFetch([['arxiv.org', stream]]).fetchImpl, maxBytes: 10 }),
    /上限/
  );
  assert.equal(stream.cancelled.length, 1);
  await assert.rejects(
    downloadPdfUrl('https://arxiv.org/pdf/2409.19256', dir, { fetchImpl: () => new Promise(() => {}), timeoutMs: 10 }),
    /超时/
  );
  await assert.rejects(
    downloadArxivPdf('2409.19256', dir, { fetchImpl: fakeFetch([['arxiv.org/pdf/', textResponse('gone', { status: 404 })]]).fetchImpl }),
    /HTTP 404/
  );
  await assert.rejects(
    downloadPdfUrl('http://example.org/paper.pdf', dir, { fetchImpl: fakeFetch([['example.org', binaryResponse(Buffer.from('%PDF-1.4'))]]).fetchImpl }),
    /只支持 https/
  );
});

// ---- redirect / SSRF policy ---------------------------------------------

/** Fake fetch that emulates the platform's two redirect modes for one hop. */
function redirectingFetch(first, location, body) {
  const hops = [];
  const fetchImpl = async (url, init = {}) => {
    const target = String(url);
    hops.push({ url: target, redirect: init.redirect });
    if (target !== first && target !== location) throw new Error(`unexpected fetch: ${target}`);
    if (target === first) {
      if (init.redirect === 'manual') {
        return { ok: false, status: 302, headers: headerMap({ location }), async text() { return ''; } };
      }
      // `redirect:'follow'` means the platform performs the next request itself.
      hops.push({ url: location, redirect: init.redirect });
    }
    return binaryResponse(body);
  };
  return { fetchImpl, hops };
}

test('PDF download validates every redirect hop instead of letting the platform follow it', async (t) => {
  const dir = await tempDir(t);
  const pdf = Buffer.from('%PDF-1.7\n% private hop\n');
  const first = 'https://publisher.example/paper.pdf';
  const targets = [
    ['http://127.0.0.1:8765/x.pdf', /只支持 https/],
    ['https://127.0.0.1/x.pdf', /本机或内网/],
    ['http://169.254.169.254/latest/meta-data/x.pdf', /只支持 https/],
    ['https://169.254.169.254/latest/meta-data/x.pdf', /本机或内网/],
    ['http://publisher.example/plain.pdf', /只支持 https/],
    ['https://10.0.0.5/x.pdf', /本机或内网/],
    ['https://192.168.1.9/x.pdf', /本机或内网/],
    ['https://172.20.0.1/x.pdf', /本机或内网/],
    ['https://[::1]/x.pdf', /本机或内网/],
    ['https://user:pw@publisher.example/paper.pdf', /账号信息/],
  ];
  for (const [location, error] of targets) {
    const { fetchImpl, hops } = redirectingFetch(first, location, pdf);
    await assert.rejects(downloadPdfUrl(first, dir, { fetchImpl }), error, `跳转到 ${location} 必须被拒绝`);
    assert.deepEqual(hops.map((hop) => hop.url), [first], `不得向 ${location} 发起请求`);
    assert.equal(hops[0].redirect, 'manual', '跳转必须由主进程逐跳校验');
  }
});

test('PDF download still follows a public https redirect and refuses redirect loops', async (t) => {
  const dir = await tempDir(t);
  const pdf = Buffer.from('%PDF-1.7\n% cdn body\n');
  const first = 'https://publisher.example/paper.pdf';
  const cdn = 'https://cdn.example/paper.pdf';
  const redirecting = redirectingFetch(first, cdn, pdf);
  const file = await downloadPdfUrl(first, dir, { fetchImpl: redirecting.fetchImpl });
  assert.deepEqual(await fsp.readFile(file), pdf);
  assert.deepEqual(redirecting.hops.map((hop) => hop.url), [first, cdn]);
  assert.deepEqual(redirecting.hops.map((hop) => hop.redirect), ['manual', 'manual']);

  const loop = async (url) => ({ ok: false, status: 307, headers: headerMap({ location: String(url) }), async text() { return ''; } });
  await assert.rejects(downloadPdfUrl(first, dir, { fetchImpl: loop }), /跳转次数过多/);
  const relative = async (url) => ({ ok: false, status: 302, headers: headerMap({ location: '/moved.pdf' }), async text() { return ''; } });
  await assert.rejects(downloadPdfUrl(first, dir, { fetchImpl: relative }), /跳转次数过多/);
});

test('PDF download refuses a loopback or private target outright', async (t) => {
  const dir = await tempDir(t);
  const never = async () => { throw new Error('must not fetch'); };
  for (const url of [
    'https://127.0.0.1/x.pdf',
    'https://127.9.9.9/x.pdf',
    'https://169.254.169.254/latest/meta-data/x.pdf',
    'https://10.1.2.3/x.pdf',
    'https://192.168.1.5/x.pdf',
    'https://172.20.0.1/x.pdf',
    'https://100.64.0.1/x.pdf',
    'https://[::1]/x.pdf',
    'https://[fd00::1]/x.pdf',
    'https://[::ffff:127.0.0.1]/x.pdf',
    'https://localhost/x.pdf',
    'https://metadata.google.internal/x.pdf',
  ]) {
    await assert.rejects(downloadPdfUrl(url, dir, { fetchImpl: never }), /本机或内网/, `${url} 必须被拒绝`);
  }
  // Public hosts still work, including a bare IPv4 address.
  const pdf = Buffer.from('%PDF-1.7 ok');
  const file = await downloadPdfUrl('https://93.184.216.34/paper.pdf', dir, { fetchImpl: fakeFetch([['93.184.216.34', binaryResponse(pdf)]]).fetchImpl });
  assert.deepEqual(await fsp.readFile(file), pdf);
});

test('resolveDoi ignores publisher links pointing at local or private addresses', async () => {
  for (const url of [
    'https://127.0.0.1/paper.pdf',
    'https://169.254.169.254/paper.pdf',
    'https://[::1]/paper.pdf',
    'https://localhost/paper.pdf',
    'https://user:pass@example.org/paper.pdf',
    'http://example.org/paper.pdf',
  ]) {
    const record = { message: { DOI, title: [DOI_TITLE], link: [{ URL: url, 'content-type': 'application/pdf' }] } };
    const { fetchImpl, calls } = fakeFetch([['api.crossref.org', jsonResponse(record)]]);
    const meta = await resolveDoi(DOI, { fetchImpl });
    assert.equal(meta.pdfUrl, undefined, `${url} 不应被当作可下载链接`);
    assert.equal(calls.length, 1, `${url} 不应被提前请求`);
  }
  // A safe link in the same record is still picked up.
  const mixed = {
    message: {
      DOI,
      title: [DOI_TITLE],
      link: [
        { URL: 'https://127.0.0.1/internal.pdf', 'content-type': 'application/pdf' },
        { URL: 'https://example.org/paper.pdf', 'content-type': 'application/pdf' },
      ],
    },
  };
  const meta = await resolveDoi(DOI, { fetchImpl: fakeFetch([['api.crossref.org', jsonResponse(mixed)]]).fetchImpl });
  assert.equal(meta.pdfUrl, 'https://example.org/paper.pdf');
});

// ---- importIdentifier ---------------------------------------------------

test('importIdentifier imports an arXiv paper, completes metadata and cleans the temp PDF', async (t) => {
  const dir = await tempDir(t);
  const pdfFile = await seedPdf(dir);
  const sidecar = fakeSidecar({
    import_pdfs: [{ status: 'imported', paper_id: 'paper-1', title: ARXIV_TITLE }],
    save_paper: (params) => ({ id: params.paper_id, ...params.fields }),
  });
  const { fetchImpl, calls: fetches } = fakeFetch([['export.arxiv.org/api/query', textResponse(ATOM)]]);
  const downloads = [];
  const download = async (id, destDir) => { downloads.push({ id, destDir }); return pdfFile; };

  const result = await importIdentifier({ input: 'arXiv:2409.19256v2', callSidecar: sidecar.call, fetchImpl, tmpDir: dir, download });

  assert.deepEqual(downloads, [{ id: '2409.19256v2', destDir: dir }]);
  assert.equal(fetches[0].url, 'https://export.arxiv.org/api/query?id_list=2409.19256v2');
  assert.deepEqual(sidecar.calls.map((entry) => entry.method), ['import_pdfs', 'save_paper']);
  assert.deepEqual(sidecar.calls[0].params, { paths: [pdfFile] });
  assert.equal(sidecar.calls[0].timeoutMs, 10 * 60 * 1000);
  assert.equal(sidecar.calls[1].params.paper_id, 'paper-1');
  assert.deepEqual(sidecar.calls[1].params.fields, {
    title: ARXIV_TITLE,
    authors: 'Alice Zhang, Bob Martin',
    year: '2024',
    venue: 'NeurIPS 2024',
    doi: DOI,
    arxiv: '2409.19256',
    abstract: ARXIV_ABSTRACT,
  });
  assert.deepEqual(result, {
    status: 'imported',
    paper_id: 'paper-1',
    title: ARXIV_TITLE,
    source: 'arxiv',
    metadata_filled: true,
    doi: DOI,
    arxiv: '2409.19256',
  });
  assert.equal(fs.existsSync(pdfFile), false, 'temporary PDF must be removed after the import');
});

test('importIdentifier reports an existing paper as duplicate without touching metadata', async (t) => {
  const dir = await tempDir(t);
  const pdfFile = await seedPdf(dir);
  const sidecar = fakeSidecar({
    import_pdfs: [{ status: 'duplicate', paper_id: 'paper-9', title: ARXIV_TITLE }],
  });

  const result = await importIdentifier({
    input: '2409.19256',
    callSidecar: sidecar.call,
    fetchImpl: fakeFetch([['export.arxiv.org', textResponse(ATOM)]]).fetchImpl,
    tmpDir: dir,
    download: async () => pdfFile,
  });

  assert.deepEqual(result, {
    status: 'duplicate',
    paper_id: 'paper-9',
    title: ARXIV_TITLE,
    source: 'arxiv',
    message: '论文库中已存在这篇论文，未重复导入',
    doi: DOI,
    arxiv: '2409.19256',
  });
  // ID-02: the duplicate branch now looks at the existing row to fill missing
  // fields; it must still not re-import or complete metadata blindly.
  assert.equal(sidecar.calls.filter((entry) => entry.method === 'import_pdfs').length, 1);
  assert.equal(sidecar.calls[0].method, 'import_pdfs');
  assert.equal(fs.existsSync(pdfFile), false);
});

test('importIdentifier falls back to refresh_metadata when save_paper is rejected', async (t) => {
  const dir = await tempDir(t);
  const sidecar = fakeSidecar({
    import_pdfs: [{ status: 'imported', paper_id: 'paper-2', title: ARXIV_TITLE }],
    save_paper: () => { throw new Error('标题不能为空'); },
    refresh_metadata: (params) => {
      assert.deepEqual(params, { paper_id: 'paper-2', force: true });
      return { id: 'paper-2', title: '刷新后的标题', updated_fields: ['title'] };
    },
  });

  const result = await importIdentifier({
    input: '2409.19256',
    callSidecar: sidecar.call,
    fetchImpl: fakeFetch([['export.arxiv.org', textResponse(ATOM)]]).fetchImpl,
    tmpDir: dir,
    download: async () => seedPdf(dir),
  });

  assert.equal(result.status, 'imported');
  assert.equal(result.metadata_filled, true);
  assert.equal(result.warning, undefined);
  assert.deepEqual(sidecar.calls.map((entry) => entry.method), ['import_pdfs', 'save_paper', 'refresh_metadata']);
});

test('importIdentifier still imports when metadata completion fails completely', async (t) => {
  const dir = await tempDir(t);
  const sidecar = fakeSidecar({
    import_pdfs: [{ status: 'imported', paper_id: 'paper-3', title: ARXIV_TITLE }],
    save_paper: () => { throw new Error('boom'); },
    refresh_metadata: () => { throw new Error('网络不可用'); },
  });

  const result = await importIdentifier({
    input: '2409.19256',
    callSidecar: sidecar.call,
    fetchImpl: fakeFetch([['export.arxiv.org', textResponse(ATOM)]]).fetchImpl,
    tmpDir: dir,
    download: async () => seedPdf(dir),
  });

  assert.equal(result.status, 'imported');
  assert.equal(result.paper_id, 'paper-3');
  assert.equal(result.metadata_filled, false);
  assert.equal(result.warning, '已在论文库中，但元数据补全失败：网络不可用');
});

test('importIdentifier imports a DOI paper through the Crossref PDF link', async (t) => {
  const dir = await tempDir(t);
  const pdfFile = await seedPdf(dir, 'doi-paper.pdf');
  const sidecar = fakeSidecar({
    import_pdfs: [{ status: 'imported', paper_id: 'paper-4', title: DOI_TITLE }],
    save_paper: (params) => ({ id: params.paper_id, title: params.fields.title }),
  });
  const downloads = [];
  const downloadUrl = async (url, destDir) => { downloads.push({ url, destDir }); return pdfFile; };

  const result = await importIdentifier({
    input: `https://doi.org/${DOI}`,
    callSidecar: sidecar.call,
    fetchImpl: fakeFetch([['api.crossref.org/works/', jsonResponse(CROSSREF)]]).fetchImpl,
    tmpDir: dir,
    downloadUrl,
  });

  assert.deepEqual(downloads, [{ url: 'https://example.org/paper.pdf', destDir: dir }]);
  assert.deepEqual(sidecar.calls[0].params, { paths: [pdfFile] });
  assert.equal(result.status, 'imported');
  assert.equal(result.source, 'doi');
  assert.equal(result.doi, DOI);
  assert.equal(result.arxiv, '2409.19256');
  assert.deepEqual(sidecar.calls[1].params.fields, {
    title: DOI_TITLE,
    authors: 'Alice Zhang, Bob Martin, Moonlight Research Group',
    year: '2024',
    venue: 'Proceedings of the 30th ACM SIGKDD',
    doi: DOI,
    arxiv: '2409.19256',
    abstract: DOI_ABSTRACT,
  });
});

test('importIdentifier saves metadata when a DOI has no open PDF', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'moonlight-import-test-'));
  try {
    const closed = { message: { DOI, title: [DOI_TITLE], author: [], link: [] } };
    const sidecar = fakeSidecar({
      import_bibliography: () => ({ imported: 1, duplicates: 0, failed: 0 }),
      list_papers: () => [{ id: 'paper-meta', title: DOI_TITLE, doi: DOI }],
    });
    const result = await importIdentifier({
      input: DOI,
      callSidecar: sidecar.call,
      fetchImpl: fakeFetch([['api.crossref.org', jsonResponse(closed)]]).fetchImpl,
      tmpDir: dir,
      downloadUrl: async () => { throw new Error('must not download'); },
    });
    assert.equal(result.paper_id, 'paper-meta');
    assert.equal(result.metadata_only, true);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('arXiv metadata remains importable when the PDF has a separate network failure', async () => {
  const sidecar = fakeSidecar({
    import_bibliography: () => ({ imported: 1, paper_id: 'metadata-paper' }),
    get_paper: ({ paper_id }) => ({ id: paper_id, title: ARXIV_TITLE, versions: [] }),
  });
  const result = await importIdentifier({
    input: '2409.19256', callSidecar: sidecar.call,
    fetchImpl: fakeFetch([['export.arxiv.org', textResponse(ATOM)]]).fetchImpl,
    download: async () => { throw new Error('net::ERR_CERT_AUTHORITY_INVALID'); },
  });
  assert.equal(result.paper_id, 'metadata-paper');
  assert.equal(result.metadata_only, true);
  assert.match(result.warning, /ERR_CERT_AUTHORITY_INVALID/);
  assert.equal(sidecar.calls.some(entry => entry.method === 'list_papers'), false);
  assert.equal(sidecar.calls.some(entry => entry.method === 'import_pdf_with_metadata'), false);
});

test('importIdentifier reports sidecar failures readably and cleans up the temp PDF', async (t) => {
  const dir = await tempDir(t);
  const pdfFile = await seedPdf(dir, 'broken.pdf');
  const sidecar = fakeSidecar({
    import_pdfs: [{ status: 'failed', path: pdfFile, error: 'not a PDF file' }],
  });

  await assert.rejects(
    importIdentifier({
      input: '2409.19256',
      callSidecar: sidecar.call,
      fetchImpl: fakeFetch([['export.arxiv.org', textResponse(ATOM)]]).fetchImpl,
      tmpDir: dir,
      download: async () => pdfFile,
    }),
    /PDF 入库失败：not a PDF file/
  );
  assert.equal(fs.existsSync(pdfFile), false);

  const noId = fakeSidecar({ import_pdfs: [{ status: 'imported' }] });
  await assert.rejects(
    importIdentifier({
      input: '2409.19256',
      callSidecar: noId.call,
      fetchImpl: fakeFetch([['export.arxiv.org', textResponse(ATOM)]]).fetchImpl,
      tmpDir: dir,
      download: async () => seedPdf(dir, 'missing-id.pdf'),
    }),
    /缺少论文编号/
  );
});

test('importIdentifier validates its arguments before any network access', async () => {
  await assert.rejects(importIdentifier({ input: '2409.19256' }), /缺少 sidecar/);
  await assert.rejects(
    importIdentifier({ input: 'hello world', callSidecar: async () => assert.fail('sidecar must not be called') }),
    /无法识别的标识符/
  );
});

// ---- Batch fixes: ID-01 / ID-02 / ID-04 --------------------------------

function crossrefWithPdfs(urls) {
  return {
    status: 'ok',
    message: {
      ...CROSSREF.message,
      link: urls.map((url) => ({ URL: url, 'content-type': 'application/pdf' })),
    },
  };
}

test('ID-04: every Crossref PDF candidate is attempted after a 403', async (t) => {
  const dir = await tempDir(t);
  const pdfFile = await seedPdf(dir, 'second.pdf');
  const crossref = crossrefWithPdfs([
    'https://publisher.example/forbidden.pdf',
    'https://publisher.example/working.pdf',
  ]);
  const sidecar = fakeSidecar({
    import_pdfs: [{ status: 'imported', paper_id: 'paper-ci', title: DOI_TITLE }],
    save_paper: (params) => ({ id: params.paper_id, ...params.fields }),
  });
  const downloads = [];
  const downloadUrl = async (url) => {
    downloads.push(url);
    if (url.endsWith('forbidden.pdf')) throw new Error('PDF 下载请求失败：HTTP 403');
    return pdfFile;
  };
  const result = await importIdentifier({
    input: DOI,
    callSidecar: sidecar.call,
    fetchImpl: fakeFetch([['api.crossref.org/works/', jsonResponse(crossref)]]).fetchImpl,
    tmpDir: dir,
    downloadUrl,
  });
  assert.deepEqual(downloads, [
    'https://publisher.example/forbidden.pdf',
    'https://publisher.example/working.pdf',
  ]);
  assert.equal(result.status, 'imported');
  assert.equal(result.paper_id, 'paper-ci');
  assert.equal(result.doi, DOI);
});

test('ID-01: a downloaded PDF with a different title is detached, then the next candidate is used', async (t) => {
  const dir = await tempDir(t);
  const wrongPdf = await seedPdf(dir, 'wrong.pdf');
  const rightPdf = await seedPdf(dir, 'right.pdf');
  const crossref = crossrefWithPdfs([
    'https://publisher.example/wrong.pdf',
    'https://publisher.example/right.pdf',
  ]);
  let imports = 0;
  const sidecar = fakeSidecar({
    import_pdfs: () => {
      imports += 1;
      return imports === 1
        ? [{ status: 'imported', paper_id: 'paper-wrong', title: 'A Completely Different Paper' }]
        : [{ status: 'imported', paper_id: 'paper-right', title: DOI_TITLE }];
    },
    trash_paper: () => ({ ok: true }),
    save_paper: (params) => ({ id: params.paper_id, ...params.fields }),
  });
  const result = await importIdentifier({
    input: DOI,
    callSidecar: sidecar.call,
    fetchImpl: fakeFetch([['api.crossref.org/works/', jsonResponse(crossref)]]).fetchImpl,
    tmpDir: dir,
    downloadUrl: async (url) => (url.endsWith('wrong.pdf') ? wrongPdf : rightPdf),
  });
  // The wrong PDF is never bound: it is moved to trash and the next URL wins.
  const methods = sidecar.calls.map((entry) => entry.method);
  assert.deepEqual(methods.slice(0, 3), ['import_pdfs', 'trash_paper', 'import_pdfs']);
  assert.deepEqual(sidecar.calls[1].params, { paper_id: 'paper-wrong' });
  assert.equal(result.status, 'imported');
  assert.equal(result.paper_id, 'paper-right');
  assert.equal(result.doi, DOI);
  const save = sidecar.calls.find((entry) => entry.method === 'save_paper');
  assert.equal(save.params.fields.doi, DOI);
});

test('ID-01: when every PDF contradicts the record, only metadata is imported', async (t) => {
  const dir = await tempDir(t);
  const wrongPdf = await seedPdf(dir, 'wrong.pdf');
  const crossref = crossrefWithPdfs(['https://publisher.example/wrong.pdf']);
  const sidecar = fakeSidecar({
    import_pdfs: [{ status: 'imported', paper_id: 'paper-wrong', title: 'Unrelated Analytics Survey' }],
    trash_paper: () => ({ ok: true }),
    import_bibliography: (params) => {
      assert.equal(params.format, 'bibtex');
      assert.match(params.text, /Distilling Long Context Models/);
      assert.match(params.text, /10\.1145\/3600006\.3613139/);
      return { imported: 1, duplicates: 0, failed: 0, errors: [] };
    },
    list_papers: () => [{ id: 'paper-meta', title: DOI_TITLE, doi: DOI }],
  });
  const result = await importIdentifier({
    input: DOI,
    callSidecar: sidecar.call,
    fetchImpl: fakeFetch([['api.crossref.org/works/', jsonResponse(crossref)]]).fetchImpl,
    tmpDir: dir,
    downloadUrl: async () => wrongPdf,
  });
  assert.equal(result.status, 'imported');
  assert.equal(result.paper_id, 'paper-meta');
  assert.equal(result.metadata_only, true);
  assert.equal(result.metadata_filled, true);
  assert.match(result.warning, /与题录.*不一致/);
  const trashed = sidecar.calls.find((entry) => entry.method === 'trash_paper');
  assert.deepEqual(trashed.params, { paper_id: 'paper-wrong' });
});

test('ID-02: a duplicate DOI import fills the missing DOI/metadata instead of leaving the record empty', async (t) => {
  const dir = await tempDir(t);
  const pdfFile = await seedPdf(dir, 'doi-duplicate.pdf');
  const sidecar = fakeSidecar({
    import_pdfs: [{ status: 'duplicate', paper_id: 'paper-9', title: CROSSREF.message.title[0] }],
    get_paper: {
      id: 'paper-9',
      title: '本地 PDF 标题',
      authors: '',
      year: null,
      venue: null,
      doi: null,
      arxiv: null,
      abstract: null,
      versions: [{ kind: 'source' }],
    },
    save_paper: (params) => ({ id: params.paper_id, ...params.fields }),
  });
  const result = await importIdentifier({
    input: DOI,
    callSidecar: sidecar.call,
    fetchImpl: fakeFetch([['api.crossref.org/works/', jsonResponse(CROSSREF)]]).fetchImpl,
    tmpDir: dir,
    downloadUrl: async () => pdfFile,
  });
  assert.equal(result.status, 'duplicate');
  assert.equal(result.paper_id, 'paper-9');
  assert.equal(result.metadata_filled, true);
  assert.equal(result.updated.includes('doi'), true);
  const save = sidecar.calls.find((entry) => entry.method === 'save_paper');
  assert.equal(save.params.paper_id, 'paper-9');
  assert.equal(save.params.fields.doi, DOI);
  // save_paper requires a title; sending the existing one must not change it.
  assert.equal(save.params.fields.title ?? '本地 PDF 标题', '本地 PDF 标题', '既有标题不得被覆盖');
});

test('ID-01 helper: DOI mismatch, title normalisation and placeholder metadata', () => {
  const meta = { title: 'Deep Learning for Graphs', doi: '10.1000/ABC' };
  assert.equal(pdfMatchesMetadata(meta, { title: 'Deep  Learning for Graphs!', doi: 'https://doi.org/10.1000/abc' }).ok, true);
  assert.equal(pdfMatchesMetadata(meta, { title: 'Something Else Entirely', doi: '10.1000/abc' }).ok, false);
  assert.equal(pdfMatchesMetadata(meta, { title: 'Deep Learning for Graphs', doi: '10.9999/other' }).ok, false);
  assert.equal(pdfMatchesMetadata(meta, { title: 'Untitled' }).unverified, true);
  assert.equal(pdfMatchesMetadata(meta, { title: '' }).unverified, true);
  assert.equal(pdfMatchesMetadata(meta, { title: 'Deep Learning for Graphs' }).ok, true);
});

test('DS-04/07/08: the metadata-first RPC is used before any legacy PDF import', async (t) => {
  const dir = await tempDir(t);
  const pdfFile = await seedPdf(dir, 'metadata-first.pdf');
  const sidecar = fakeSidecar({
    import_pdf_with_metadata: (params) => {
      assert.equal(params.doi, DOI);
      assert.equal(params.title, DOI_TITLE);
      return { status: 'duplicate_doi', paper_id: 'paper-meta', version_id: 'v-meta', attached: true, metadata_filled: ['doi'], title: DOI_TITLE, doi: DOI };
    },
    get_paper: { id: 'paper-meta', title: DOI_TITLE, doi: DOI, authors: 'Alice Zhang', abstract: DOI_ABSTRACT },
    save_paper: (params) => ({ id: params.paper_id, ...params.fields }),
    list_papers: [{ id: 'paper-meta', title: DOI_TITLE, doi: DOI }],
  });
  const result = await importIdentifier({
    input: DOI,
    callSidecar: sidecar.call,
    fetchImpl: fakeFetch([['api.crossref.org/works/', jsonResponse(CROSSREF)]]).fetchImpl,
    tmpDir: dir,
    downloadUrl: async () => pdfFile,
  });
  assert.equal(result.status, 'duplicate');
  assert.equal(result.paper_id, 'paper-meta');
  assert.equal(sidecar.calls.some((entry) => entry.method === 'import_pdfs'), false, 'the legacy split import must not run');
  const first = sidecar.calls[0];
  assert.equal(first.method, 'import_pdf_with_metadata');
});

// ---- Zotero-style web translators, special URLs and enrichment ----------

test('parseIdentifier recognizes special academic URLs and direct PDFs', () => {
  assert.equal(MAX_INPUT_LENGTH, 1024);
  assert.deepEqual(parseIdentifier('https://huggingface.co/papers/2409.19256'), { kind: 'arxiv', id: '2409.19256' });
  assert.deepEqual(parseIdentifier('https://openalex.org/works/W2741809807'), { kind: 'openalex', id: 'W2741809807' });
  assert.deepEqual(parseIdentifier('https://openalex.org/W2741809807'), { kind: 'openalex', id: 'W2741809807' });
  assert.deepEqual(parseIdentifier('https://pubmed.ncbi.nlm.nih.gov/12345678/'), { kind: 'pubmed', id: '12345678' });
  assert.deepEqual(parseIdentifier('https://pmc.ncbi.nlm.nih.gov/articles/PMC7654321/'), { kind: 'pmc', id: 'PMC7654321' });
  assert.deepEqual(parseIdentifier('https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7654321/'), { kind: 'pmc', id: 'PMC7654321' });
  const hash = 'a'.repeat(40);
  assert.deepEqual(parseIdentifier(`https://www.semanticscholar.org/paper/Some-Title/${hash}`), {
    kind: 'semanticscholar', id: hash,
  });
  const pdf = parseIdentifier('https://aclanthology.org/2024.acl-long.1.pdf');
  assert.equal(pdf.kind, 'pdf');
  assert.equal(pdf.url, 'https://aclanthology.org/2024.acl-long.1.pdf');
  assert.equal(pdf.landingPageGuess, 'https://aclanthology.org/2024.acl-long.1/');
  assert.equal(
    parseIdentifier('https://proceedings.neurips.cc/paper_files/paper/2023/file/abc123-Paper-Conference.pdf').landingPageGuess,
    'https://proceedings.neurips.cc/paper_files/paper/2023/hash/abc123-Abstract.html'
  );
  assert.equal(parseIdentifier('https://eprint.iacr.org/2024/123.pdf').landingPageGuess, 'https://eprint.iacr.org/2024/123');
  assert.equal(
    parseIdentifier('https://openaccess.thecvf.com/content/CVPR2024/papers/Some_Author_Paper.pdf').landingPageGuess,
    'https://openaccess.thecvf.com/content/CVPR2024/html/Some_Author.html'
  );
  const generic = parseIdentifier('https://conference.example.org/paper.pdf');
  assert.equal(generic.kind, 'pdf');
  assert.equal(generic.landingPageGuess, null);
});

test('resolveOpenAlex parses work metadata, abstract, OA PDFs and sends the bearer key', async () => {
  const work = {
    id: 'https://openalex.org/W42',
    title: 'Taming {Throughput-Latency} Tradeoff in {LLM} Inference',
    publication_year: 2024,
    doi: 'https://doi.org/10.1145/3600006.3613139',
    ids: { arxiv: 'https://arxiv.org/abs/2409.19256' },
    cited_by_count: 123,
    authorships: [
      { author: { display_name: 'Alice Zhang' } },
      { author: { display_name: 'Bob Martin' } },
    ],
    primary_location: { source: { display_name: 'Proceedings of the 30th ACM SIGKDD' } },
    abstract_inverted_index: { We: [0], study: [1], retrieval: [2], 'quality.': [3] },
    best_oa_location: { pdf_url: 'https://oa.example/best.pdf' },
    locations: [
      { pdf_url: 'https://oa.example/second.pdf' },
      { pdf_url: 'http://insecure.example/paper.pdf' },
    ],
    open_access: { oa_url: 'https://oa.example/landing' },
  };
  const seen = [];
  const meta = await resolveOpenAlex('https://openalex.org/W42', {
    academicKeys: { openalex_api_key: 'fixture-openalex-token' },
    fetchImpl: async (url, init) => {
      seen.push({ url: String(url), headers: init.headers });
      assert.equal(String(url), 'https://api.openalex.org/works/W42');
      return jsonResponse(work);
    },
  });
  assert.equal(seen[0].headers.Authorization, 'Bearer fixture-openalex-token');
  assert.equal(meta.title, 'Taming Throughput-Latency Tradeoff in LLM Inference');
  assert.deepEqual(meta.authors, ['Alice Zhang', 'Bob Martin']);
  assert.equal(meta.year, 2024);
  assert.equal(meta.venue, 'Proceedings of the 30th ACM SIGKDD');
  assert.equal(meta.doi, '10.1145/3600006.3613139');
  assert.equal(meta.arxiv, '2409.19256');
  assert.equal(meta.abstract, 'We study retrieval quality.');
  assert.equal(meta.citation_count, 123);
  assert.equal(meta.citation_source, 'OpenAlex');
  assert.equal(meta.citation_url, 'https://openalex.org/W42');
  assert.equal(meta.pdfUrl, 'https://oa.example/best.pdf');
  assert.deepEqual(meta.pdfUrls, [
    'https://oa.example/best.pdf',
    'https://oa.example/second.pdf',
    'https://oa.example/landing',
    'https://arxiv.org/pdf/2409.19256',
  ]);
});

test('resolvePubMed parses esummary and efetch abstract', async () => {
  const summary = {
    result: {
      12345678: {
        title: 'A Medical {Study}',
        authors: [{ name: 'Alice Zhang' }, { name: 'Bob Martin' }],
        pubdate: '2024 Mar 12',
        fulljournalname: 'Journal of Tests',
        articleids: [
          { idtype: 'pubmed', value: '12345678' },
          { idtype: 'doi', value: '10.1000/medical.1' },
          { idtype: 'pmc', value: 'PMC999' },
        ],
      },
    },
  };
  const xml = `<PubmedArticle><Abstract>
    <AbstractText Label="BACKGROUND">First part.</AbstractText>
    <AbstractText>Second &amp; final.</AbstractText>
  </Abstract></PubmedArticle>`;
  const { fetchImpl, calls } = fakeFetch([
    ['esummary.fcgi', jsonResponse(summary)],
    ['efetch.fcgi', textResponse(xml, { contentType: 'application/xml' })],
  ]);
  const meta = await resolvePubMed('12345678', { fetchImpl });
  assert.match(calls[0].url, /esummary\.fcgi\?db=pubmed&id=12345678&retmode=json/);
  assert.equal(meta.title, 'A Medical Study');
  assert.deepEqual(meta.authors, ['Alice Zhang', 'Bob Martin']);
  assert.equal(meta.year, 2024);
  assert.equal(meta.venue, 'Journal of Tests');
  assert.equal(meta.doi, '10.1000/medical.1');
  assert.equal(meta.pmcid, 'PMC999');
  assert.equal(meta.abstract, 'First part. Second & final.');
});

test('resolvePmc reads the page and adds the canonical PMC PDF', async () => {
  const html = `<html><head>
    <meta name="citation_title" content="A PMC Paper">
    <meta name="citation_author" content="Alice Zhang">
    <meta name="citation_publication_date" content="2023">
    <meta name="citation_journal_title" content="PMC Journal">
    <meta name="citation_pdf_url" content="https://pmc.ncbi.nlm.nih.gov/articles/PMC7654321/pdf/main.pdf">
  </head></html>`;
  const meta = await resolvePmc('PMC7654321', {
    fetchImpl: async (url) => {
      assert.equal(String(url), 'https://pmc.ncbi.nlm.nih.gov/articles/PMC7654321/');
      return textResponse(html, { contentType: 'text/html' });
    },
  });
  assert.equal(meta.title, 'A PMC Paper');
  assert.equal(meta.pdfUrl, 'https://pmc.ncbi.nlm.nih.gov/articles/PMC7654321/pdf/');
  assert.equal(meta.pdfUrls[0], 'https://pmc.ncbi.nlm.nih.gov/articles/PMC7654321/pdf/');
  assert.ok(meta.pdfUrls.includes('https://pmc.ncbi.nlm.nih.gov/articles/PMC7654321/pdf/main.pdf'));
});

test('resolveSemanticScholar parses paper fields and sends x-api-key', async () => {
  const hash = 'b'.repeat(40);
  const paper = {
    title: 'A Semantic Paper',
    authors: [{ name: 'Alice Zhang' }],
    year: 2022,
    venue: 'NeurIPS',
    abstract: 'An abstract from S2.',
    externalIds: { DOI: '10.1000/s2.1', ArXiv: '2201.00001' },
    citationCount: 55,
    url: `https://www.semanticscholar.org/paper/${hash}`,
    openAccessPdf: { url: 'https://pdf.example/s2.pdf' },
  };
  let seenInit;
  const meta = await resolveSemanticScholar(hash, {
    academicKeys: { semanticscholar_api_key: 'fixture-s2-token' },
    fetchImpl: async (url, init) => {
      assert.equal(String(url), `https://api.semanticscholar.org/graph/v1/paper/${hash}?fields=title,authors,year,venue,abstract,externalIds,citationCount,url,openAccessPdf`);
      seenInit = init;
      return jsonResponse(paper);
    },
  });
  assert.equal(seenInit.headers['x-api-key'], 'fixture-s2-token');
  assert.equal(meta.title, 'A Semantic Paper');
  assert.equal(meta.doi, '10.1000/s2.1');
  assert.equal(meta.arxiv, '2201.00001');
  assert.equal(meta.citation_count, 55);
  assert.equal(meta.citation_source, 'Semantic Scholar');
  assert.equal(meta.abstract, 'An abstract from S2.');
  assert.equal(meta.pdfUrl, 'https://pdf.example/s2.pdf');
});

test('enrichMetadataAndCitations never throws and falls back to Semantic Scholar', async () => {
  const metadata = {
    title: 'A Semantic Paper',
    authors: [],
    year: null,
    venue: '',
    source: 'web',
  };
  const hash = 'c'.repeat(40);
  const { fetchImpl, calls } = fakeFetch([
    ['api.openalex.org', textResponse('not found', { status: 404 })],
    ['api.semanticscholar.org/graph/v1/paper/search', jsonResponse({
      data: [{
        title: 'A Semantic Paper',
        authors: [{ name: 'Alice Zhang' }],
        year: 2021,
        venue: 'ICML',
        abstract: 'Filled from Semantic Scholar.',
        externalIds: { DOI: '10.1000/enrich.1' },
        citationCount: 9,
        url: `https://www.semanticscholar.org/paper/${hash}`,
        openAccessPdf: { url: 'https://pdf.example/oa.pdf' },
      }],
    })],
  ]);
  const diagnostics = [];
  const result = await enrichMetadataAndCitations(metadata, {
    fetchImpl,
    academicKeys: { semanticscholar_api_key: 'fixture-secret-s2-key' },
    trace: (line) => diagnostics.push(line),
  });
  assert.equal(result, metadata);
  assert.deepEqual(metadata.authors, ['Alice Zhang']);
  assert.equal(metadata.year, 2021);
  assert.equal(metadata.doi, '10.1000/enrich.1');
  assert.equal(metadata.abstract, 'Filled from Semantic Scholar.');
  assert.equal(metadata.citation_count, 9);
  assert.equal(metadata.citation_source, 'Semantic Scholar');
  assert.equal(metadata.pdfUrl, 'https://pdf.example/oa.pdf');
  assert.equal(diagnostics.join('\n').includes('fixture-secret-s2-key'), false);
  assert.equal(calls.some((call) => call.init.headers['x-api-key'] === 'fixture-secret-s2-key'), true);

  // Every provider failing still leaves the metadata untouched and never throws.
  const untouched = { title: 'Broken Network Paper', authors: ['A'], year: 2020, venue: 'V', source: 'web' };
  const failed = await enrichMetadataAndCitations(untouched, {
    fetchImpl: async () => { throw new Error('offline'); },
    trace: () => { throw new Error('trace failure must be ignored'); },
  });
  assert.equal(failed, untouched);
  assert.equal(untouched.citation_count, undefined);
});

test('importIdentifier enriches DOI metadata with OpenAlex and downloads the OA PDF fallback', async (t) => {
  const dir = await tempDir(t);
  const pdfFile = await seedPdf(dir, 'openalex-oa.pdf');
  const closed = {
    message: {
      DOI,
      title: [DOI_TITLE],
      author: [{ given: 'Alice', family: 'Zhang' }],
      'container-title': ['Proceedings of the 30th ACM SIGKDD'],
      'published-print': { 'date-parts': [[2024, 8, 1]] },
      link: [],
    },
  };
  const openAlexWork = {
    id: 'https://openalex.org/W99',
    title: DOI_TITLE,
    doi: `https://doi.org/${DOI}`,
    publication_year: 2024,
    cited_by_count: 321,
    authorships: [{ author: { display_name: 'Alice Zhang' } }],
    primary_location: { source: { display_name: 'Proceedings of the 30th ACM SIGKDD' } },
    abstract_inverted_index: { Enriched: [0], abstract: [1], text: [2] },
    ids: { arxiv: '2409.19256' },
    best_oa_location: { pdf_url: 'https://oa.example/final.pdf' },
  };
  const { fetchImpl, calls: fetches } = fakeFetch([
    ['api.crossref.org/works/', jsonResponse(closed)],
    ['api.openalex.org/works/', jsonResponse(openAlexWork)],
  ]);
  const sidecar = fakeSidecar({
    import_pdf_with_metadata: (params) => ({
      status: 'imported', paper_id: 'paper-oa', title: params.title,
    }),
    save_paper: (params) => ({ id: params.paper_id, ...params.fields }),
  });
  const downloads = [];
  const diagnostics = [];
  const result = await importIdentifier({
    input: DOI,
    callSidecar: sidecar.call,
    fetchImpl,
    tmpDir: dir,
    academicKeys: { openalex_api_key: 'fixture-openalex-secret' },
    trace: (line) => diagnostics.push(String(line)),
    downloadUrl: async (url) => { downloads.push(url); return pdfFile; },
  });
  assert.equal(result.status, 'imported');
  assert.equal(result.paper_id, 'paper-oa');
  assert.equal(result.citation_count, 321);
  assert.equal(result.citation_source, 'OpenAlex');
  assert.deepEqual(downloads, ['https://oa.example/final.pdf']);
  const openAlexCall = fetches.find((call) => call.url.includes('api.openalex.org'));
  assert.ok(openAlexCall, 'OpenAlex enrichment must be requested');
  assert.equal(openAlexCall.init.headers.Authorization, 'Bearer fixture-openalex-secret');
  const importedParams = sidecar.calls.find((entry) => entry.method === 'import_pdf_with_metadata').params;
  assert.equal(importedParams.citation_count, 321);
  assert.equal(importedParams.citation_source, 'OpenAlex');
  assert.equal(importedParams.citation_url, 'https://openalex.org/W99');
  assert.equal(importedParams.abstract, 'Enriched abstract text');
  assert.equal(importedParams.arxiv, '2409.19256');
  const traceText = diagnostics.join('\n');
  assert.equal(traceText.includes('fixture-openalex-secret'), false, 'API keys must never reach trace logs');
  assert.match(traceText, /OpenAlex/);
});

test('importIdentifier calls refresh_citations best-effort only when citation_count is missing', async (t) => {
  const dir = await tempDir(t);
  const pdfFile = await seedPdf(dir, 'refresh.pdf');
  const refreshes = [];
  const sidecar = fakeSidecar({
    import_pdfs: [{ status: 'imported', paper_id: 'paper-r', title: DOI_TITLE }],
    save_paper: (params) => ({ id: params.paper_id, ...params.fields }),
    refresh_citations: (params) => { refreshes.push(params); return { cached: false, citation_count: 1 }; },
  });
  await importIdentifier({
    input: DOI,
    callSidecar: sidecar.call,
    fetchImpl: fakeFetch([['api.crossref.org/works/', jsonResponse(CROSSREF)]]).fetchImpl,
    tmpDir: dir,
    downloadUrl: async () => pdfFile,
  });
  assert.deepEqual(refreshes, [{ paper_id: 'paper-r' }]);
  const refreshCall = sidecar.calls.find((entry) => entry.method === 'refresh_citations');
  assert.equal(refreshCall.timeoutMs, 15000);
});

test('importIdentifier imports direct PDF URLs using the landing page and keeps the PDF first', async (t) => {
  const dir = await tempDir(t);
  const pdfFile = await seedPdf(dir, 'direct.pdf');
  const landingHtml = `<html><head>
    <meta name="citation_title" content="Direct PDF Paper">
    <meta name="citation_author" content="Alice Zhang">
    <meta name="citation_publication_date" content="2024">
    <meta name="citation_pdf_url" content="https://online.example/other.pdf">
  </head></html>`;
  const { fetchImpl, calls: fetches } = fakeFetch([
    ['aclanthology.org', textResponse(landingHtml, { contentType: 'text/html' })],
    ['api.openalex.org', textResponse('missing', { status: 404 })],
    ['api.semanticscholar.org', textResponse('missing', { status: 404 })],
  ]);
  const sidecar = fakeSidecar({
    import_pdf_with_metadata: (params) => ({ status: 'imported', paper_id: 'paper-pdf', title: params.title }),
    save_paper: (params) => ({ id: params.paper_id, ...params.fields }),
  });
  const downloads = [];
  const result = await importIdentifier({
    input: 'https://aclanthology.org/2024.acl-long.1.pdf',
    callSidecar: sidecar.call,
    fetchImpl,
    tmpDir: dir,
    downloadUrl: async (url) => { downloads.push(url); return pdfFile; },
  });
  assert.equal(result.status, 'imported');
  assert.equal(result.title, 'Direct PDF Paper');
  assert.equal(fetches[0].url, 'https://aclanthology.org/2024.acl-long.1/');
  assert.equal(downloads[0], 'https://aclanthology.org/2024.acl-long.1.pdf');
});

test('importIdentifier pdf kind still imports when the landing page is unavailable', async (t) => {
  const dir = await tempDir(t);
  const pdfFile = await seedPdf(dir, 'direct-only.pdf');
  const sidecar = fakeSidecar({
    import_pdf_with_metadata: (params) => ({ status: 'imported', paper_id: 'paper-direct', title: params.title || 'Untitled' }),
    save_paper: (params) => ({ id: params.paper_id, ...params.fields }),
  });
  const downloads = [];
  const result = await importIdentifier({
    input: 'https://conference.example.org/papers/abc.pdf',
    callSidecar: sidecar.call,
    fetchImpl: async () => new Response('not found', { status: 404 }),
    tmpDir: dir,
    downloadUrl: async (url) => { downloads.push(url); return pdfFile; },
  });
  assert.equal(result.status, 'imported');
  assert.equal(downloads[0], 'https://conference.example.org/papers/abc.pdf');
});
