const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createDiagnostics, rendererSample, coreNetworkSample, coreDatabaseSample, coreWorkflowSample, consoleSample, networkHost } = require('../electron/diagnostics.cjs');

async function fixture(run) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'moonlight-diagnostics-'));
  try { await run(directory); }
  finally { await fs.rm(directory, { recursive: true, force: true }); }
}

const parse = (text) => text.trim().split('\n').map(JSON.parse);

test('current export includes pending events and restores mode and valid lines after restart', () => fixture(async directory => {
  const diagnostics = createDiagnostics(directory);
  await diagnostics.setVerbose(true);
  diagnostics.record('renderer', 'long_task', { duration_ms: 178 });
  const flushing = diagnostics.flush();
  diagnostics.record('network', 'core_http', { status: 429 });
  assert.deepEqual(parse(diagnostics.snapshot()).map(({event}) => event), ['capture_mode', 'long_task', 'core_http']);
  await flushing;
  await fs.appendFile(path.join(directory, 'current.jsonl'), '{"incomplete":');
  const restored = createDiagnostics(directory);
  assert.equal(restored.verbose, true);
  assert.deepEqual(parse(restored.snapshot()).map(({event}) => event), ['capture_mode', 'long_task', 'core_http']);
  await restored.setVerbose(false);
  await restored.flush();
  const latest = createDiagnostics(directory);
  assert.equal(latest.verbose, false);
  assert.equal(parse(latest.snapshot()).at(-1).verbose, false);
}));

test('keeps recent records and bounds both persisted segments during a burst', () => fixture(async directory => {
  const limit = 420;
  const diagnostics = createDiagnostics(directory, { segmentBytes: limit });
  for (let i = 0; i < 1000; i++) diagnostics.record('core', 'rpc_end', { id: i });
  await diagnostics.flush();
  const output = diagnostics.snapshot();
  assert.ok(Buffer.byteLength(output) <= limit * 2);
  assert.equal(parse(output).at(-1).id, 999);
  for (const name of ['previous.jsonl', 'current.jsonl']) {
    const file = await fs.readFile(path.join(directory, name));
    assert.ok(file.length <= limit);
    assert.ok(parse(file.toString()).length);
  }
  assert.equal(parse(createDiagnostics(directory, { segmentBytes: limit }).snapshot()).at(-1).id, 999);
}));

test('network and renderer samples ignore request data, raw errors and unexpected fields', () => {
  assert.equal(networkHost('https://user:secret@example.com/paper?token=secret'), 'example.com');
  assert.equal(networkHost('file:///private/library.db'), undefined);
  const renderer = rendererSample({ event:'script_error', file:'C:/private/paper.pdf:1:2', message:'private text', payload:'secret' });
  assert.deepEqual(JSON.parse(JSON.stringify(renderer)), {event:'script_error'});
  const line = 'MOONLIGHT_DIAGNOSTIC ' + JSON.stringify({
    id: 4, service: 'model', phase: 'response', host: 'example.com', status: 429, duration_ms: 500,
    credentials: 'secret', body: 'private text',
  });
  assert.deepEqual(coreNetworkSample(line), { id:4, service:'model', phase:'response', host:'example.com', status:429, duration_ms:500 });
  assert.equal(coreNetworkSample('arbitrary stderr or token'), null);
});

test('error reports retain system context and warnings while activity remains in the full log', () => fixture(async directory => {
  const diagnostics = createDiagnostics(directory);
  diagnostics.record('system', 'environment', {app_version:'0.1.0'});
  diagnostics.record('library', 'operation_start', {action:'import_from_picker'});
  diagnostics.record('renderer', 'console', {level:'debug'});
  diagnostics.record('renderer', 'console', {level:'warning'});
  diagnostics.record('network', 'identifier_import', {level:'error'});
  assert.equal(parse(diagnostics.snapshot()).length, 5);
  assert.deepEqual(parse(diagnostics.snapshot(true)).map(row => row.level), ['info','warning','error']);
  assert.ok(parse(diagnostics.snapshot()).every(row => row.delta_ms >= 0));
  await diagnostics.flush();
}));

test('database, job and console samples keep only operational fields', () => {
  const schema = coreDatabaseSample('MOONLIGHT_DATABASE {"event":"schema_end","schema_from":12,"schema_to":13,"duration_ms":78,"path":"secret"}');
  assert.deepEqual(JSON.parse(JSON.stringify(schema)), {event:'schema_end',schema_from:12,schema_to:13,duration_ms:78});
  assert.deepEqual(coreDatabaseSample('MOONLIGHT_DATABASE {"event":"sqlite_profile","statement":"select","duration_ms":145,"sql":"private"}'),
    {event:'sqlite_profile',statement:'select',duration_ms:145,level:'warning'});
  const job = coreWorkflowSample({event:'job',jobId:'0123-abcd',phase:'validating',progress:87.3, detail:'private PDF title'});
  assert.deepEqual(JSON.parse(JSON.stringify(job)), {event:'translation_job',job:'0123-abcd',phase:'validating',percent:87});
  assert.deepEqual(consoleSample({level:'error',sourceId:'file:///private/assets/app-123.js',lineNumber:19,message:'secret'}, []),
    {level:'error',file:'app-123.js',line:19});
});
