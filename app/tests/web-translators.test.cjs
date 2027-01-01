const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {
  ZOTERO_HOST_SUFFIXES,
  cleanBibtexBraces,
  decodeOpenAlexAbstract,
  detectSpecialUrl,
  extractWebMetadata,
} = require('../electron/web-translators.cjs');
const { createAcademicSettings } = require('../electron/academic-settings.cjs');

// ---- helpers -------------------------------------------------------------

test('ZOTERO_HOST_SUFFIXES covers the major academic publishers and repositories', () => {
  for (const host of [
    'arxiv.org', 'openreview.net', 'usenix.org', 'dl.acm.org', 'ieeexplore.ieee.org',
    'proceedings.neurips.cc', 'proceedings.mlr.press', 'aclanthology.org',
    'openaccess.thecvf.com', 'jmlr.org', 'huggingface.co', 'openalex.org',
    'semanticscholar.org', 'pubmed.ncbi.nlm.nih.gov', 'pmc.ncbi.nlm.nih.gov',
    'biorxiv.org', 'springer.com', 'sciencedirect.com', 'onlinelibrary.wiley.com',
    'jstor.org', 'muse.jhu.edu', 'eccc.weizmann.ac.il', 'eprint.iacr.org',
  ]) {
    assert.ok(ZOTERO_HOST_SUFFIXES.includes(host), `${host} must be listed`);
  }
  assert.equal(new Set(ZOTERO_HOST_SUFFIXES).size, ZOTERO_HOST_SUFFIXES.length);
});

test('cleanBibtexBraces strips protection braces and preserves TeX and math groups', () => {
  assert.equal(
    cleanBibtexBraces('Taming {Throughput-Latency} Tradeoff in {LLM} Inference with {Sarathi-Serve}'),
    'Taming Throughput-Latency Tradeoff in LLM Inference with Sarathi-Serve'
  );
  assert.equal(cleanBibtexBraces('{Cost-Efficient}   {LLM}\n Serving'), 'Cost-Efficient LLM Serving');
  assert.equal(cleanBibtexBraces('The {Hello} {World}'), 'The Hello World');
  // LaTeX commands and math scripts keep their braces.
  assert.equal(cleanBibtexBraces('\\textbf{Bold} and 10^{3}'), '\\textbf{Bold} and 10^{3}');
  assert.equal(cleanBibtexBraces('{Nested {LLM} Group}'), 'Nested LLM Group');
  assert.equal(cleanBibtexBraces(null), '');
});

test('decodeOpenAlexAbstract reconstructs words by position and caps at 20,000 characters', () => {
  assert.equal(
    decodeOpenAlexAbstract({ 'quality.': [2], We: [0], 'study': [1] }),
    'We study quality.'
  );
  assert.equal(decodeOpenAlexAbstract(null), '');
  assert.equal(decodeOpenAlexAbstract('not-an-object'), '');
  const many = { word: Array.from({ length: 15000 }, (_, index) => index) };
  const decoded = decodeOpenAlexAbstract(many);
  assert.equal(decoded.length, 20000);
});

test('detectSpecialUrl maps special academic URL families and PDF landing pages', () => {
  assert.deepEqual(detectSpecialUrl(new URL('https://huggingface.co/papers/2409.19256')), {
    kind: 'arxiv', id: '2409.19256',
  });
  assert.deepEqual(detectSpecialUrl(new URL('https://openalex.org/works/W2741809807')), {
    kind: 'openalex', id: 'W2741809807',
  });
  assert.deepEqual(detectSpecialUrl(new URL('https://openalex.org/W2741809807')), {
    kind: 'openalex', id: 'W2741809807',
  });
  assert.deepEqual(detectSpecialUrl(new URL('https://pubmed.ncbi.nlm.nih.gov/12345678/')), {
    kind: 'pubmed', id: '12345678',
  });
  assert.deepEqual(detectSpecialUrl(new URL('https://pmc.ncbi.nlm.nih.gov/articles/PMC1234567/')), {
    kind: 'pmc', id: 'PMC1234567',
  });
  assert.deepEqual(detectSpecialUrl(new URL('https://www.ncbi.nlm.nih.gov/pmc/articles/PMC1234567/')), {
    kind: 'pmc', id: 'PMC1234567',
  });
  const hash = '0123456789abcdef0123456789abcdef01234567';
  assert.deepEqual(detectSpecialUrl(new URL(`https://www.semanticscholar.org/paper/Some-Paper/${hash}`)), {
    kind: 'semanticscholar', id: hash,
  });
  assert.deepEqual(detectSpecialUrl(new URL('https://aclanthology.org/2024.acl-long.1.pdf')), {
    kind: 'pdf',
    url: 'https://aclanthology.org/2024.acl-long.1.pdf',
    landingPageGuess: 'https://aclanthology.org/2024.acl-long.1/',
  });
  assert.deepEqual(
    detectSpecialUrl(new URL('https://proceedings.neurips.cc/paper_files/paper/2023/file/hash123-Paper.pdf')),
    {
      kind: 'pdf',
      url: 'https://proceedings.neurips.cc/paper_files/paper/2023/file/hash123-Paper.pdf',
      landingPageGuess: 'https://proceedings.neurips.cc/paper_files/paper/2023/hash/hash123-Abstract.html',
    }
  );
  assert.equal(
    detectSpecialUrl(new URL('https://proceedings.neurips.cc/paper_files/paper/2023/file/hash123-Paper-Conference.pdf')).landingPageGuess,
    'https://proceedings.neurips.cc/paper_files/paper/2023/hash/hash123-Abstract.html'
  );
  assert.equal(detectSpecialUrl(new URL('https://eprint.iacr.org/2024/123.pdf')).landingPageGuess, 'https://eprint.iacr.org/2024/123');
  assert.equal(
    detectSpecialUrl(new URL('https://openaccess.thecvf.com/content/CVPR2024/papers/Foo_CVPR_2024_paper.pdf')).landingPageGuess,
    'https://openaccess.thecvf.com/content/CVPR2024/html/Foo_CVPR_2024.html'
  );
  assert.deepEqual(detectSpecialUrl(new URL('https://example.org/paper.pdf')), {
    kind: 'pdf', url: 'https://example.org/paper.pdf', landingPageGuess: null,
  });
  assert.equal(detectSpecialUrl(new URL('https://example.org/paper')), null);
});

// ---- site-specific translators ------------------------------------------

test('USENIX extracts the Drupal abstract, cleans BibTeX title braces and finds the PDF', () => {
  const html = `<!doctype html><html><head>
    <meta name="citation_title" content="{Cost-Efficient} LLM Serving with {Sarathi-Serve}">
    <meta name="citation_author" content="Bin Gao"><meta name="citation_author" content="Zhuomin He">
    <meta name="citation_conference_title" content="2024 USENIX Annual Technical Conference (USENIX ATC 24)">
    <meta name="citation_publication_date" content="2024">
    <meta name="citation_pdf_url" content="https://www.usenix.org/system/files/atc24-gao-bin-cost.pdf">
  </head><body>
    <div class="field field-name-field-paper-description field-type-text-with-summary">
      <div class="field-items"><div class="field-item even">
        <p>Abstract: We build a fast serving system &amp; evaluate it.</p>
      </div></div>
    </div>
  </body></html>`;
  const meta = extractWebMetadata(html, 'https://www.usenix.org/conference/atc24/presentation/gao-bin-cost');
  assert.equal(meta.title, 'Cost-Efficient LLM Serving with Sarathi-Serve');
  assert.deepEqual(meta.authors, ['Bin Gao', 'Zhuomin He']);
  assert.equal(meta.year, 2024);
  assert.equal(meta.venue, '2024 USENIX Annual Technical Conference (USENIX ATC 24)');
  assert.equal(meta.abstract, 'We build a fast serving system & evaluate it.');
  assert.equal(meta.pdfUrl, 'https://www.usenix.org/system/files/atc24-gao-bin-cost.pdf');
  assert.equal(meta.source, 'web');
});

test('ACL Anthology prefers .acl-abstract over the author/venue og:description', () => {
  const html = `<html><head>
    <meta name="citation_title" content="A Long Context Paper">
    <meta property="og:title" content="A Long Context Paper | ACL Anthology">
    <meta property="og:description" content="Authors: Alice Zhang, Bob Martin. Venue: ACL 2024.">
    <link rel="canonical" href="https://aclanthology.org/2024.acl-long.1/">
    <meta name="citation_author" content="Alice Zhang">
    <meta name="citation_publication_date" content="2024">
    <meta name="citation_conference_title" content="Proceedings of ACL 2024">
  </head><body>
    <div class="acl-abstract"><span class="acl-abstract-content">This is the real ACL abstract text.</span></div>
  </body></html>`;
  const meta = extractWebMetadata(html, 'https://aclanthology.org/2024.acl-long.1/');
  assert.equal(meta.title, 'A Long Context Paper');
  assert.equal(meta.abstract, 'This is the real ACL abstract text.');
  assert.equal(meta.pdfUrl, 'https://aclanthology.org/2024.acl-long.1.pdf');
  assert.equal(meta.year, 2024);
  assert.equal(meta.venue, 'Proceedings of ACL 2024');
});

test('ACL Anthology keeps citation_pdf_url ahead of the derived canonical PDF', () => {
  const html = `<html><head>
    <meta name="citation_title" content="A Long Context Paper">
    <meta name="citation_pdf_url" content="https://aclanthology.org/2024.acl-long.1.pdf">
    <link rel="canonical" href="https://aclanthology.org/2024.acl-long.1/">
    <div class="acl-abstract">Abstract text for the paper.</div>
  </head></html>`;
  const meta = extractWebMetadata(html, 'https://aclanthology.org/2024.acl-long.1/');
  assert.equal(meta.pdfUrl, 'https://aclanthology.org/2024.acl-long.1.pdf');
  assert.equal(meta.pdfUrls.length, 1);
});

test('PMLR extracts #abstract and citation metadata', () => {
  const html = `<html><head>
    <meta name="citation_title" content="PMLR Paper Title">
    <meta name="citation_author" content="Alice Zhang">
    <meta name="citation_publication_date" content="2024">
    <meta name="citation_conference_title" content="Proceedings of ICML 2024">
    <meta name="citation_pdf_url" content="https://proceedings.mlr.press/v235/foo/foo.pdf">
  </head><body>
    <div id="abstract" class="abstract">PMLR abstract text here.</div>
  </body></html>`;
  const meta = extractWebMetadata(html, 'https://proceedings.mlr.press/v235/foo.html');
  assert.equal(meta.title, 'PMLR Paper Title');
  assert.equal(meta.abstract, 'PMLR abstract text here.');
  assert.equal(meta.pdfUrl, 'https://proceedings.mlr.press/v235/foo/foo.pdf');
});

test('NeurIPS / MLSys extracts the h4 Abstract + p block and ranks the paper PDF', () => {
  const html = `<html><head>
    <meta name="citation_title" content="NeurIPS Paper">
    <meta name="citation_author" content="Alice Zhang">
    <meta name="citation_publication_date" content="2023">
  </head><body>
    <h4>Abstract</h4>
    <p>This is the NeurIPS abstract.</p>
    <a href="/paper_files/paper/2023/file/abc123-Paper-Conference.pdf">Paper</a>
    <a href="/paper_files/paper/2023/file/abc123-Supplemental.pdf">Supplementary Material</a>
  </body></html>`;
  const meta = extractWebMetadata(html, 'https://proceedings.neurips.cc/paper_files/paper/2023/hash/abc123-Abstract.html');
  assert.equal(meta.title, 'NeurIPS Paper');
  assert.equal(meta.abstract, 'This is the NeurIPS abstract.');
  assert.equal(meta.pdfUrl, 'https://proceedings.neurips.cc/paper_files/paper/2023/file/abc123-Paper-Conference.pdf');
  assert.equal(meta.pdfUrls.includes('https://proceedings.neurips.cc/paper_files/paper/2023/file/abc123-Supplemental.pdf'), true);
});

test('CVF Open Access extracts #abstract and the paper PDF', () => {
  const html = `<html><head>
    <meta name="citation_title" content="CVPR Paper">
    <meta name="citation_author" content="Alice Zhang">
    <meta name="citation_publication_date" content="2024">
    <meta name="citation_conference_title" content="CVPR 2024">
    <meta name="citation_pdf_url" content="https://openaccess.thecvf.com/content/CVPR2024/papers/Foo_CVPR_2024_paper.pdf">
  </head><body>
    <div id="abstract" >This is the CVPR abstract.</div>
  </body></html>`;
  const meta = extractWebMetadata(html, 'https://openaccess.thecvf.com/content/CVPR2024/html/Foo_CVPR_2024_paper.html');
  assert.equal(meta.title, 'CVPR Paper');
  assert.equal(meta.abstract, 'This is the CVPR abstract.');
  assert.equal(meta.pdfUrl, 'https://openaccess.thecvf.com/content/CVPR2024/papers/Foo_CVPR_2024_paper.pdf');
});

test('IEEE Xplore parses xplGlobal.document.metadata JSON', () => {
  const metadata = {
    title: 'An IEEE Paper',
    abstract: 'IEEE abstract text.',
    doi: '10.1109/ABC.2024.1234567',
    publicationTitle: 'IEEE Transactions on Testing',
    publicationYear: '2024',
    authors: [{ fullName: 'Alice Zhang' }, { preferredName: 'Bob Martin' }],
    pdfUrl: '/stamp/stamp.jsp?tp=&arnumber=12345',
  };
  const html = `<html><head></head><body>
    <script>
      var xplGlobal = {};
      xplGlobal.document.metadata = ${JSON.stringify(metadata)};
    </script>
  </body></html>`;
  const meta = extractWebMetadata(html, 'https://ieeexplore.ieee.org/document/12345');
  assert.equal(meta.title, 'An IEEE Paper');
  assert.deepEqual(meta.authors, ['Alice Zhang', 'Bob Martin']);
  assert.equal(meta.year, 2024);
  assert.equal(meta.venue, 'IEEE Transactions on Testing');
  assert.equal(meta.doi, '10.1109/ABC.2024.1234567');
  assert.equal(meta.abstract, 'IEEE abstract text.');
  assert.equal(meta.pdfUrl, 'https://ieeexplore.ieee.org/stamp/stamp.jsp?tp=&arnumber=12345');
  assert.ok(meta.pdfUrls.includes('https://ieeexplore.ieee.org/stampPDF/getPDF.jsp?tp=&arnumber=12345'));
});

test('ACM DL reads .abstractSection and derives the DOI/PDF from the URL', () => {
  const html = `<html><head>
    <meta name="citation_title" content="An ACM Paper">
    <meta name="citation_author" content="Alice Zhang">
    <meta name="citation_publication_date" content="2024">
  </head><body>
    <section id="abstract"><div class="abstractSection">This is the ACM abstract.</div></section>
  </body></html>`;
  const meta = extractWebMetadata(html, 'https://dl.acm.org/doi/10.1145/3600006.3613139');
  assert.equal(meta.title, 'An ACM Paper');
  assert.equal(meta.doi, '10.1145/3600006.3613139');
  assert.equal(meta.abstract, 'This is the ACM abstract.');
  assert.equal(meta.pdfUrl, 'https://dl.acm.org/doi/pdf/10.1145/3600006.3613139');
});

// ---- generic meta / COinS / JSON-LD / ranking ---------------------------

test('COinS (span.Z3988) contributes title, authors, date, venue and DOI', () => {
  const html = `<html><body>
    <span class="Z3988" title="ctx_ver=Z39.88-2004&amp;rft.atitle=Coins+Paper+Title&amp;rft.au=Alice+Zhang&amp;rft.date=2020&amp;rft.jtitle=Coins+Journal&amp;rft_id=info:doi/10.1000/coins.1"></span>
  </body></html>`;
  const meta = extractWebMetadata(html, 'https://example.org/paper');
  assert.equal(meta.title, 'Coins Paper Title');
  assert.deepEqual(meta.authors, ['Alice Zhang']);
  assert.equal(meta.year, 2020);
  assert.equal(meta.venue, 'Coins Journal');
  assert.equal(meta.doi, '10.1000/coins.1');

  const lastFirst = `<span class="Z3988" title="rft.atitle=Last+First+Title&amp;rft.aulast=Martin&amp;rft.aufirst=Bob&amp;rft.date=2021"></span>`;
  const second = extractWebMetadata(lastFirst, 'https://example.org/other');
  assert.equal(second.title, 'Last First Title');
  assert.deepEqual(second.authors, ['Bob Martin']);
  assert.equal(second.year, 2021);
});

test('Bepress meta tags are parsed', () => {
  const html = `<html><head>
    <meta name="bepress_citation_title" content="Bepress Paper">
    <meta name="bepress_citation_author" content="Alice Zhang">
    <meta name="bepress_citation_author" content="Bob Martin">
    <meta name="bepress_citation_date" content="2019">
    <meta name="bepress_citation_journal_title" content="Bepress Journal">
    <meta name="bepress_citation_abstract" content="Bepress abstract text.">
    <meta name="bepress_citation_pdf_url" content="https://bepress.example/paper.pdf">
  </head></html>`;
  const meta = extractWebMetadata(html, 'https://bepress.example/paper');
  assert.equal(meta.title, 'Bepress Paper');
  assert.deepEqual(meta.authors, ['Alice Zhang', 'Bob Martin']);
  assert.equal(meta.year, 2019);
  assert.equal(meta.venue, 'Bepress Journal');
  assert.equal(meta.abstract, 'Bepress abstract text.');
  assert.equal(meta.pdfUrl, 'https://bepress.example/paper.pdf');
});

test('EPrints meta tags are parsed and non-PDF document URLs are ignored', () => {
  const html = `<html><head>
    <meta name="eprints.title" content="EPrints Paper">
    <meta name="eprints.creators_name" content="Alice Zhang">
    <meta name="eprints.date" content="2018-05-01">
    <meta name="eprints.publication" content="EPrints Journal">
    <meta name="eprints.abstract" content="EPrints abstract text.">
    <meta name="eprints.document_url" content="https://eprints.example/landing">
    <meta name="eprints.document_url" content="https://eprints.example/paper.pdf">
  </head></html>`;
  const meta = extractWebMetadata(html, 'https://eprints.example/record/1');
  assert.equal(meta.title, 'EPrints Paper');
  assert.deepEqual(meta.authors, ['Alice Zhang']);
  assert.equal(meta.year, 2018);
  assert.equal(meta.venue, 'EPrints Journal');
  assert.equal(meta.abstract, 'EPrints abstract text.');
  assert.equal(meta.pdfUrl, 'https://eprints.example/paper.pdf');
  assert.deepEqual(meta.pdfUrls, ['https://eprints.example/paper.pdf']);
});

test('JSON-LD merges with meta tags and handles @graph arrays', () => {
  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebPage', name: 'Ignore me' },
      {
        '@type': ['ScholarlyArticle'],
        headline: 'JSON-LD Title That Should Lose To Meta',
        author: [{ '@type': 'Person', name: 'Bob Martin' }],
        datePublished: '2023-06-01',
        description: '<p>JSON-LD abstract text.</p>',
        isPartOf: { '@type': 'Proceedings', name: 'JSON-LD Venue' },
        encoding: [{ '@type': 'MediaObject', encodingFormat: 'application/pdf', contentUrl: 'https://jsonld.example/paper.pdf' }],
      },
    ],
  };
  const html = `<html><head>
    <meta name="citation_title" content="Meta Title">
    <meta name="citation_author" content="Alice Zhang">
    <script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
  </head></html>`;
  const meta = extractWebMetadata(html, 'https://example.org/page');
  assert.equal(meta.title, 'Meta Title');
  assert.deepEqual(meta.authors, ['Alice Zhang']);
  assert.equal(meta.year, 2023);
  assert.equal(meta.venue, 'JSON-LD Venue');
  assert.equal(meta.abstract, 'JSON-LD abstract text.');
  assert.equal(meta.pdfUrl, 'https://jsonld.example/paper.pdf');
});

test('PDF link discovery resolves base href, deduplicates and penalizes non-paper assets', () => {
  const html = `<html><head>
    <meta name="citation_title" content="Ranking Paper">
    <base href="https://cdn.example.org/conf/">
  </head><body>
    <a href="slides.pdf">Slides</a>
    <a href="poster.pdf">Poster</a>
    <a href="supplement.pdf">Supplementary material</a>
    <a href="video.mp4">Presentation Video</a>
    <a href="review.pdf">Review</a>
    <a href="PAPER.pdf">PDF</a>
    <a href="paper.pdf">Duplicate case variant</a>
  </body></html>`;
  const meta = extractWebMetadata(html, 'https://example.org/paper.html');
  assert.equal(meta.pdfUrl, 'https://cdn.example.org/conf/PAPER.pdf');
  assert.equal(meta.pdfUrls[0], 'https://cdn.example.org/conf/PAPER.pdf');
  assert.equal(meta.pdfUrls.filter((url) => url.toLowerCase() === 'https://cdn.example.org/conf/paper.pdf').length, 1);
  // Penalized links are still lower priority than any normal paper PDF.
  const mainIndex = meta.pdfUrls.indexOf('https://cdn.example.org/conf/PAPER.pdf');
  for (const penalized of ['slides.pdf', 'poster.pdf', 'supplement.pdf', 'review.pdf']) {
    const index = meta.pdfUrls.indexOf(`https://cdn.example.org/conf/${penalized}`);
    assert.ok(index === -1 || index > mainIndex, `${penalized} must rank below the paper PDF`);
  }
  // <link rel="alternate" type="application/pdf"> and og:pdf are collected too.
  const alternate = `<html><head>
    <meta name="citation_title" content="Alternate Paper">
    <base href="https://cdn.example.org/conf/">
    <link rel="alternate" type="application/pdf" href="alt/paper.pdf">
    <meta property="og:pdf" content="https://cdn.example.org/conf/og/paper.pdf">
  </head></html>`;
  const other = extractWebMetadata(alternate, 'https://example.org/paper.html');
  assert.ok(other.pdfUrls.includes('https://cdn.example.org/conf/alt/paper.pdf'));
  assert.ok(other.pdfUrls.includes('https://cdn.example.org/conf/og/paper.pdf'));
});

test('PDF discovery honors isSafeDownloadUrl and generic DOM abstract fallback beats truncated meta', () => {
  const html = `<html><head>
    <meta name="citation_title" content="Fallback Paper">
    <meta name="citation_abstract" content="This truncated abstract ends with...">
    <meta name="citation_pdf_url" content="https://unsafe.example/private.pdf">
    <meta name="citation_pdf_url" content="https://safe.example/paper.pdf">
  </head><body>
    <div class="article-abstract"><p>This is the complete abstract taken from the page DOM.</p></div>
  </body></html>`;
  const meta = extractWebMetadata(html, 'https://example.org/paper', {
    isSafeDownloadUrl: (url) => url.startsWith('https://safe.example/'),
  });
  assert.equal(meta.abstract, 'This is the complete abstract taken from the page DOM.');
  assert.equal(meta.pdfUrl, 'https://safe.example/paper.pdf');
  assert.deepEqual(meta.pdfUrls, ['https://safe.example/paper.pdf']);
});

test('extractWebMetadata recognizes arXiv identifiers from DOI and PDF URLs', () => {
  const html = `<html><head>
    <meta name="citation_title" content="Arxiv Linked Paper">
    <meta name="citation_doi" content="https://doi.org/10.48550/arXiv.2409.19256">
    <meta name="citation_pdf_url" content="https://arxiv.org/pdf/2409.19256">
  </head></html>`;
  const meta = extractWebMetadata(html, 'https://example.org/page');
  assert.equal(meta.doi, '10.48550/arXiv.2409.19256');
  assert.equal(meta.arxiv, '2409.19256');
  assert.equal(meta.pdfUrl, 'https://arxiv.org/pdf/2409.19256');
});

// ---- academic-settings.cjs ----------------------------------------------

const fakeSafeStorage = {
  getSelectedStorageBackend: () => 'gnome_libsecret',
  isEncryptionAvailable: () => true,
  encryptString: (text) => Buffer.from(`cipher:${Buffer.from(text).toString('base64')}`),
  decryptString: (bytes) => Buffer.from(bytes.toString().slice(7), 'base64').toString(),
};

async function withTempAcademicFile(run) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'moonlight-academic-'));
  try {
    await run(path.join(dir, 'academic-credentials.json'));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('academic-settings encrypts, reloads and never leaks raw keys in summary', () => withTempAcademicFile(async (file) => {
  const calls = [];
  const store = createAcademicSettings({
    file,
    safeStorage: fakeSafeStorage,
    call: async (method, params) => { calls.push({ method, params }); },
  });
  assert.deepEqual(await store.load(), { openalex_configured: false, semanticscholar_configured: false });
  const summary = await store.save({
    openalex_api_key: 'oa-fixture-secret',
    semanticscholar_api_key: 's2-fixture-secret',
  });
  assert.deepEqual(summary, { openalex_configured: true, semanticscholar_configured: true });
  assert.equal(JSON.stringify(summary).includes('fixture-secret'), false);
  assert.equal(calls.at(-1).method, 'set_academic_keys');
  assert.deepEqual(calls.at(-1).params, {
    openalex_api_key: 'oa-fixture-secret',
    semanticscholar_api_key: 's2-fixture-secret',
  });
  const raw = await fs.readFile(file, 'utf8');
  assert.equal(raw.includes('oa-fixture-secret'), false);
  assert.equal(raw.includes('s2-fixture-secret'), false);
  assert.equal(JSON.parse(raw).openalex_api_key.startsWith('enc:'), true);
  assert.equal(JSON.parse(raw).semanticscholar_api_key.startsWith('enc:'), true);
  assert.deepEqual(store.rawKeys(), {
    openalex_api_key: 'oa-fixture-secret',
    semanticscholar_api_key: 's2-fixture-secret',
  });
  assert.deepEqual(store.exportRaw(), store.rawKeys());
  assert.deepEqual(store.environment(), {
    OPENALEX_API_KEY: 'oa-fixture-secret',
    SEMANTIC_SCHOLAR_API_KEY: 's2-fixture-secret',
  });

  const restored = createAcademicSettings({ file, safeStorage: fakeSafeStorage });
  const restoredSummary = await restored.load();
  assert.deepEqual(restoredSummary, { openalex_configured: true, semanticscholar_configured: true });
  assert.deepEqual(restored.rawKeys(), {
    openalex_api_key: 'oa-fixture-secret',
    semanticscholar_api_key: 's2-fixture-secret',
  });
  assert.deepEqual(restored.environment(), store.environment());
}));

test('academic-settings updates, clears and imports keys without exposing them', () => withTempAcademicFile(async (file) => {
  const calls = [];
  const store = createAcademicSettings({
    file,
    safeStorage: fakeSafeStorage,
    call: async (method, params) => { calls.push({ method, params }); },
  });
  await store.save({ openalex_api_key: 'oa-key-1', semanticscholar_api_key: 's2-key-1' });
  // Partial update keeps the other key; empty string without a clear flag is ignored.
  await store.save({ openalex_api_key: 'oa-key-2', semanticscholar_api_key: '' });
  assert.deepEqual(store.rawKeys(), { openalex_api_key: 'oa-key-2', semanticscholar_api_key: 's2-key-1' });
  const clearedOpenAlex = await store.save({ clear_openalex: true });
  assert.equal(clearedOpenAlex.openalex_configured, false);
  assert.equal(clearedOpenAlex.semanticscholar_configured, true);
  assert.deepEqual(store.environment(), { SEMANTIC_SCHOLAR_API_KEY: 's2-key-1' });
  const clearedS2 = await store.save({ clear_semanticscholar: true });
  assert.deepEqual(clearedS2, { openalex_configured: false, semanticscholar_configured: false });
  assert.deepEqual(store.environment(), {});

  // importRaw restores non-empty strings and clears fields explicitly set to ''.
  await store.save({ openalex_api_key: 'oa-before-import', semanticscholar_api_key: 's2-before-import' });
  const imported = await store.importRaw({ openalex_api_key: 'oa-imported', semanticscholar_api_key: '' });
  assert.deepEqual(imported, { openalex_configured: true, semanticscholar_configured: false });
  assert.deepEqual(store.rawKeys(), { openalex_api_key: 'oa-imported', semanticscholar_api_key: '' });
  assert.deepEqual(calls.at(-1).params, { openalex_api_key: 'oa-imported', semanticscholar_api_key: '' });
  // Omitted fields in importRaw are preserved.
  await store.importRaw({ openalex_api_key: 'oa-imported-2' });
  assert.deepEqual(store.rawKeys(), { openalex_api_key: 'oa-imported-2', semanticscholar_api_key: '' });
  // exportRaw returns a defensive copy.
  const exported = store.exportRaw();
  exported.openalex_api_key = 'mutated';
  assert.equal(store.rawKeys().openalex_api_key, 'oa-imported-2');
  // No error/summary value ever contains a secret.
  assert.equal(JSON.stringify(await store.load()).includes('oa-imported'), false);
}));

test('academic-settings falls back to 0o600 plaintext when safeStorage is unavailable and handles ENOENT/corruption', () => withTempAcademicFile(async (file) => {
  const unavailable = {
    getSelectedStorageBackend: () => 'basic_text',
    isEncryptionAvailable: () => false,
  };
  const store = createAcademicSettings({ file, safeStorage: unavailable });
  assert.deepEqual(await store.load(), { openalex_configured: false, semanticscholar_configured: false });
  await store.save({ openalex_api_key: 'plaintext-oa', semanticscholar_api_key: 'plaintext-s2' });
  const stat = await fs.stat(file);
  assert.equal(stat.mode & 0o777, 0o600);
  const restored = createAcademicSettings({ file });
  const summary = await restored.load();
  assert.deepEqual(summary, { openalex_configured: true, semanticscholar_configured: true });
  assert.equal(restored.rawKeys().openalex_api_key, 'plaintext-oa');
  assert.equal(restored.rawKeys().semanticscholar_api_key, 'plaintext-s2');
  assert.equal(restored.environment().OPENALEX_API_KEY, 'plaintext-oa');

  // Corrupted file: load returns empty keys instead of throwing or leaking content.
  await fs.writeFile(file, '{not-json', { mode: 0o600 });
  assert.deepEqual(await restored.load(), { openalex_configured: false, semanticscholar_configured: false });
  assert.deepEqual(restored.rawKeys(), { openalex_api_key: '', semanticscholar_api_key: '' });
}));
