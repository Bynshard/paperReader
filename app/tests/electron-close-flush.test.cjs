const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

const source=(name)=>fs.readFileSync(path.join(__dirname,'..','electron',name),'utf8');

test('NOTE-07: main flushes renderer drafts before closing the window or quitting',()=>{
  const main=source('main.cjs');
  // Main -> renderer request and renderer -> main confirmation.
  assert.match(main,/contents\.send\('app:flush-drafts'\)/);
  assert.match(main,/ipcMain\.once\('app:drafts-flushed'/);
  // Hard 1500 ms cap: a hung renderer must never block quitting.
  assert.match(main,/setTimeout\(\(\) => finish\(false\), 1500\)/);
  // Both the window close path and the quit path await the same flush.
  assert.match(main,/win\.on\("close", \(event\) => \{/);
  assert.match(main,/await flushRendererDrafts\(\);/);
  // The flush happens before the sidecar is stopped, otherwise the last note
  // write would race a dead backend.
  const quit=main.slice(main.indexOf('app.on("before-quit"'));
  assert.ok(quit.indexOf('await flushRendererDrafts()')<quit.indexOf("callSidecar('shutdown'"),'flush must precede sidecar shutdown');
});

test('NOTE-07: preload exposes the onFlushDrafts/draftsFlushed contract',()=>{
  const preload=source('preload.cjs');
  assert.match(preload,/onFlushDrafts: \(cb\) => \{/);
  assert.match(preload,/ipcRenderer\.on\("app:flush-drafts", handler\)/);
  assert.match(preload,/draftsFlushed: \(\) => ipcRenderer\.send\("app:drafts-flushed"\)/);
  // The listener must be removable like the other preload subscriptions.
  assert.match(preload,/removeListener\("app:flush-drafts", handler\)/);
});

test('AI-01: the main process replays gatewayParams on cold start instead of swapping endpoints',()=>{
  const main=source('main.cjs');
  assert.match(main,/callSidecar\('reload_gateway', translationSettings\.gatewayParams\(\), 20000\)/);
  const loaded=main.slice(main.indexOf('translationSettingsReady=true'));
  const spawnAt=loaded.indexOf('await startSidecar()');
  const reloadAt=loaded.indexOf("callSidecar('reload_gateway'");
  assert.ok(spawnAt>=0&&reloadAt>spawnAt,'the chat override is replayed after the sidecar is ready');
});

test('LOCAL-09: the drag-and-drop import path uses the shared case-insensitive predicate',()=>{
  const main=source('main.cjs');
  assert.match(main,/const \{ importBatches, isPdfPath \} = require\('\.\/import-batches\.cjs'\)/);
  assert.match(main,/\.filter\(isPdfPath\)/);
  assert.match(main,/filters: \[\{ name: "PDF", extensions: \["pdf"\] \}\]/);
});
