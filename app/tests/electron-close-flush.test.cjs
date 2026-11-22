const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const source=(name)=>fs.readFileSync(path.join(__dirname,'..','electron',name),'utf8');

test('NOTE-07: main flushes renderer drafts before closing the window or quitting',()=>{
  const main=source('main.cjs');
  // Main -> renderer request and renderer -> main confirmation.
  assert.match(main,/contents\.send\('app:flush-drafts', request\)/);
  assert.match(main,/ipcMain\.on\('app:drafts-flushed'/);
  assert.match(main,/if \(event.sender === contents && reply === request\) finish\(persisted !== false\)/);
  assert.match(main,/setTimeout\(\(\) => finish\(null\), 5000\)/);
  // Both the window close path and the quit path await the same flush.
  assert.match(main,/win\.on\("close", \(event\) => \{/);
  assert.match(main,/await flushRendererDrafts\(\);/);
  // The flush happens before the sidecar is stopped, otherwise the last note
  // write would race a dead backend.
  const quit=main.slice(main.indexOf('app.on("before-quit"'));
  assert.ok(quit.indexOf('await flushRendererDrafts()')<quit.indexOf("callSidecar('shutdown'"),'flush must precede sidecar shutdown');
});

test('NOTE-07: preload acknowledges only after all mounted readers finish',async()=>{
  let bridge, flush;
  const sent=[];
  const electron={
    contextBridge:{exposeInMainWorld:(_name, api)=>{ bridge=api; }},
    ipcRenderer:{on:(_channel, cb)=>{ flush=cb; },send:(...args)=>sent.push(args)},
  };
  vm.runInNewContext(source('preload.cjs'),{require:()=>electron});
  let finish;
  bridge.onFlushDrafts(()=>Promise.resolve());
  bridge.onFlushDrafts(()=>new Promise(resolve=>{finish=resolve;}));
  const unsubscribe=bridge.onFlushDrafts(()=>new Promise(()=>{}));
  unsubscribe();
  const pending=flush(null,24);
  await Promise.resolve();
  assert.deepEqual(sent,[]);
  finish();
  await pending;
  assert.deepEqual(sent,[["app:drafts-flushed",24,true]]);
  bridge.onFlushDrafts(() => false);
  bridge.onFlushDrafts(() => Promise.reject(new Error('storage unavailable')));
  // The first callback remains registered and starts another deferred flush.
  const blocked = flush(null,25);
  await Promise.resolve();
  finish();
  await blocked;
  assert.deepEqual(sent.at(-1),["app:drafts-flushed",25,false]);
});

test('AI-01: the main process replays gatewayParams on cold start instead of swapping endpoints',()=>{
  const main=source('main.cjs');
  assert.match(main,/callSidecar\(['"]reload_gateway['"], translationSettings\.gatewayParams\(\), 20_?000\)/);
  const loaded=main.slice(main.indexOf('translationSettingsReady=true'));
  const spawnAt=loaded.indexOf('await startSidecar()');
  const reloadAt=loaded.indexOf('await configureRunningSidecar()');
  assert.ok(spawnAt>=0&&reloadAt>spawnAt,'the chat override is replayed after the sidecar is ready');
});

test('LOCAL-09: the drag-and-drop import path uses the shared case-insensitive predicate',()=>{
  const main=source('main.cjs');
  assert.match(main,/const \{ importBatches, isPdfPath \} = require\('\.\/import-batches\.cjs'\)/);
  assert.match(main,/\.filter\(isPdfPath\)/);
  assert.match(main,/filters: \[\{ name: "PDF", extensions: \["pdf"\] \}\]/);
});
