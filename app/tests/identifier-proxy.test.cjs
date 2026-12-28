const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Readable } = require('node:stream');
const { test } = require('node:test');
const { resolveArxiv } = require('../electron/import-identifier.cjs');
const { createIdentifierFetch } = require('../electron/identifier-proxy.cjs');

const apiUrl = 'https://export.arxiv.org/api/query?id_list=2505.11329';

function fixture({ env = {}, system = 'DIRECT', response, hold = false } = {}) {
  const attempts = [], configurations = [], log = [];
  const makeSession = name => ({
    name, async resolveProxy() { return system; },
    async setProxy(config) { configurations.push(config); },
  });
  const net = {
    request(options) {
      const request = new EventEmitter();
      attempts.push(options);
      request.end = () => {
        if (hold) return;
        queueMicrotask(() => {
          if (response?.redirect) {
            request.emit('redirect', 302, 'GET', response.redirect);
            request.emit('close');
          } else {
            const incoming = Readable.from([Buffer.from('ok')]);
            Object.assign(incoming, { statusCode: 200, headers: { 'content-type': ['text/plain'] } });
            request.emit('response', incoming);
          }
        });
      };
      request.abort = () => { request.aborted = true; request.emit('close'); };
      attempts.push(request);
      return request;
    },
  };
  const fetch = createIdentifierFetch({
    net, sessions: { fromPartition: makeSession }, env,
    directFetch: async url => { attempts.push(url); return new Response('direct'); },
  });
  return { fetch, attempts, configurations, trace: message => log.push(message), log };
}

test('arXiv metadata and PDF requests use the configured proxy, with a shared session', async () => {
  const { fetch, attempts, configurations, trace, log } = fixture({ env: { HTTPS_PROXY: 'http://127.0.0.1:7890' } });
  const [metadata, pdf] = await Promise.all([fetch(apiUrl, { trace }), fetch('https://arxiv.org/pdf/2505.11329', { trace })]);
  assert.equal(await metadata.text(), 'ok');
  assert.equal(await pdf.text(), 'ok');
  assert.deepEqual(configurations, [{ mode: 'fixed_servers', proxyRules: 'http://127.0.0.1:7890' }]);
  assert.equal(attempts[0].redirect, 'manual');
  assert.equal(attempts[0].credentials, 'omit');
  assert.equal(attempts[0].session, attempts[2].session);
  assert.match(log.join('\n'), /环境变量代理/);
  assert.doesNotMatch(log.join('\n'), /127\.0\.0\.1|7890/);
});

test('environment credentials are scoped to the configured proxy challenge', async () => {
  const { fetch, attempts, configurations } = fixture({ env: { HTTPS_PROXY: 'http://user:p%40ss@127.0.0.1:7890' }, hold: true });
  const abort = new AbortController();
  const pending = fetch(apiUrl, { signal: abort.signal });
  await new Promise(resolve => setImmediate(resolve));
  const reply = [];
  const challenge = (isProxy, host) => attempts[1].emit('login', { isProxy, host, port: 7890 }, (...parts) => reply.push(parts));
  challenge(false, '127.0.0.1');
  challenge(true, 'wrong.example');
  challenge(true, '127.0.0.1');
  challenge(true, '127.0.0.1');
  abort.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.deepEqual(configurations, [{ mode: 'fixed_servers', proxyRules: 'http://127.0.0.1:7890' }]);
  assert.deepEqual(reply, [[], [], ['user', 'p@ss'], []]);
});

test('system proxy, NO_PROXY and third-party publishers use the appropriate transport', async () => {
  const { fetch, attempts, trace } = fixture({ system: 'PROXY proxy.example:8080; DIRECT', env: { NO_PROXY: 'api.crossref.org:443' } });
  await fetch(apiUrl, { trace });
  await fetch('https://api.crossref.org/works/10.1000%2Fpaper', { trace });
  await fetch('https://publisher.example/paper.pdf', { trace });
  assert.equal(attempts[0].session.name, 'identifier-import-system');
  assert.equal(attempts[2], 'https://api.crossref.org/works/10.1000%2Fpaper');
  assert.equal(attempts[3], 'https://publisher.example/paper.pdf');
});

test('a proxy redirect still passes through the importer URL policy', async () => {
  const { fetch, attempts } = fixture({
    env: { HTTPS_PROXY: 'http://127.0.0.1:7890' },
    response: { redirect: 'https://localhost/paper.pdf' },
  });
  await assert.rejects(resolveArxiv('2505.11329', { fetchImpl: fetch }), /地址指向本机或内网/);
  assert.equal(attempts.length, 2);
});

test('metadata timeout aborts the Chromium request', async () => {
  const { fetch, attempts } = fixture({ system: 'PROXY proxy.example:8080', hold: true });
  await assert.rejects(resolveArxiv('2505.11329', { fetchImpl: fetch, timeoutMs: 20 }), /arXiv 元数据超时/);
  assert.equal(attempts[1].aborted, true);
});
