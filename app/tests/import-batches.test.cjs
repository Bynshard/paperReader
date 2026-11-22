const {test}=require('node:test');
const assert=require('node:assert/strict');
const {importBatches,isPdfPath,BATCH_TIMEOUT_MS}=require('../electron/import-batches.cjs');

test('large imports yield between bounded batches and report completed counts',async()=>{
  const paths=Array.from({length:123},(_,i)=>`paper-${i}.pdf`);
  const sizes=[],progress=[];
  let active=0;
  const results=await importBatches(paths,async(method,params,timeout)=>{
    assert.equal(method,'import_pdfs');assert.equal(timeout,600000);assert.equal(timeout,BATCH_TIMEOUT_MS);
    assert.equal(active++,0);
    await Promise.resolve();
    sizes.push(params.paths.length);active--;
    return params.paths.map(path=>({status:'imported',path}));
  },state=>progress.push(state.completed));
  assert.deepEqual(sizes,[50,50,23]);
  assert.deepEqual(progress,[0,50,100,123]);
  assert.deepEqual(results.map(result=>result.path),paths);
});

test('LOCAL-05: a timed-out batch keeps already completed results and reports the rest per file',async()=>{
  const paths=Array.from({length:120},(_,i)=>`paper-${i}.pdf`);
  const progress=[];
  let calls=0;
  const results=await importBatches(paths,async(method,params)=>{
    calls++;
    if(calls===1)return params.paths.map(path=>({status:'imported',path}));
    throw new Error('sidecar timeout: import_pdfs');
  },state=>progress.push(state.completed));
  // The first batch is still in the library, so it must survive the failure.
  assert.equal(results.length,120);
  assert.deepEqual(results.slice(0,50).map(row=>row.status),Array(50).fill('imported'));
  assert.deepEqual(results.slice(50).map(row=>row.status),Array(70).fill('failed'));
  assert.equal(results[50].path,'paper-50.pdf');
  assert.match(results[50].error,/sidecar timeout: import_pdfs/);
  // The queue is not retried after the transport failed ...
  assert.equal(calls,2);
  // ... and progress always reflects every accounted-for file, never "0".
  assert.deepEqual(progress,[0,50,100,120]);
});

test('a failing first batch reports every file as failed instead of throwing the batch away',async()=>{
  const progress=[];
  const results=await importBatches(Array(3).fill('paper.pdf'),async()=>{
    throw new Error('core exited');
  },state=>progress.push(state.completed));
  assert.equal(results.length,3);
  assert.ok(results.every(row=>row.status==='failed'&&/core exited/.test(row.error)));
  assert.deepEqual(progress,[0,3]);
});

test('LOCAL-09: isPdfPath accepts any case while rejecting lookalikes and empty values',()=>{
  for(const value of ['a.pdf','A.PDF','dir/Paper.Pdf','  x.pdf  '])assert.equal(isPdfPath(value),true,value);
  for(const value of ['a.pdf.txt','a.pdfx','a.txt','',null,undefined,42])assert.equal(isPdfPath(value),false,String(value));
});
