const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const net=require('node:net');
const {createBrowserConnector,normalizeCapture}=require('../electron/browser-connector.cjs');
const ORIGIN='chrome-extension://'+'a'.repeat(32);
const paper={title:'A Paper',authors:'Alice; Bob',source_url:'https://example.org/paper',doi:'10.1234/abc',tags:['reading']};
async function fixture(t,call){
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'moonlight-connector-test-'));
 const calls=[],events=[],diagnostics=[];
 const connector=createBrowserConnector({file:path.join(directory,'settings.json'),port:0,call:async(...args)=>{calls.push(args);return call?call(...args):args[0]==='list_taxonomy'?{categories:[{id:'c',name:'Papers'}]}:{paper_id:'paper',status:'imported',pdf_saved:!!args[1].pdf_path};},emit:e=>events.push(e),
  trace:(name,fields)=>diagnostics.push({name,...fields})});
 await connector.load();assert.equal(connector.summary().enabled,false);
 await connector.configure(true);
 const request=(route,options={})=>fetch(`http://127.0.0.1:${connector.summary().port}${route}`,{...options,headers:{Origin:ORIGIN,Authorization:`Bearer ${connector.summary().token}`,...options.headers}});
 t.after(async()=>{await connector.stop();await fs.rm(directory,{recursive:true,force:true});});
 return {connector,request,calls,events,diagnostics,directory};
}
function captureForm(metadata=paper,pdf){const form=new FormData();form.append('metadata',JSON.stringify(metadata));if(pdf)form.append('pdf',new Blob([pdf],{type:'application/pdf'}),'paper.pdf');return form;}
test('loopback connector requires an extension origin, token and an explicit route',async t=>{
 const {connector,request,calls,diagnostics}=await fixture(t);
 assert.equal((await request('/status')).status,200);
 assert.equal((await request('/status',{headers:{Origin:'https://example.org'}})).status,403);
 assert.equal((await request('/status',{headers:{Authorization:'Bearer wrong'}})).status,401);
 assert.equal((await request('/api:call',{method:'POST'})).status,404);
 const preflight=await request('/capture',{method:'OPTIONS',headers:{Authorization:''}});assert.equal(preflight.status,204);assert.equal(preflight.headers.get('Access-Control-Allow-Origin'),ORIGIN);
 assert.deepEqual((await(await request('/collections')).json()).categories,[{id:'c',name:'Papers'}]);
 assert.deepEqual(calls.map(c=>c[0]),['list_taxonomy']);
 assert.ok(diagnostics.some(entry=>entry.name==='listener_ready' && entry.port===connector.summary().port));
 assert.ok(diagnostics.some(entry=>entry.route==='status' && entry.status===401));
 assert.ok(diagnostics.some(entry=>entry.route==='unknown' && entry.status===404));
 assert.ok(!JSON.stringify(diagnostics).includes(connector.summary().token));
});
test('PDF capture uses private temporary files and removes them after import',async t=>{
 let pdfPath;
 const {request,calls,events}=await fixture(t,async(method,p)=>{pdfPath=p.pdf_path;assert.equal((await fs.readFile(pdfPath)).toString(),'%PDF-1.4 test');return {paper_id:'p',status:'imported',pdf_saved:true};});
 const response=await request('/capture',{method:'POST',body:captureForm({...paper,pdf_path:'/private/forbidden',unexpected:'ignore'},'%PDF-1.4 test')});
 assert.equal(response.status,200);assert.equal((await response.json()).pdf_saved,true);
 assert.equal(calls[0][0],'capture_web');assert.notEqual(pdfPath,'/private/forbidden');assert.equal(calls[0][1].unexpected,undefined);
 await assert.rejects(fs.access(pdfPath));assert.deepEqual(events,[{event:'browser_capture',paper_id:'p'}]);
});
test('metadata-only capture, invalid PDF and malformed metadata are handled explicitly',async t=>{
 const {request,calls}=await fixture(t);
 let response=await request('/capture',{method:'POST',body:captureForm()});assert.equal(response.status,200);assert.equal((await response.json()).pdf_saved,false);
 response=await request('/capture',{method:'POST',body:captureForm(paper,'<html>Sign in</html>')});assert.equal(response.status,400);assert.match((await response.json()).error,/不是 PDF/);
 response=await request('/capture',{method:'POST',body:captureForm({...paper,source_url:'file:///private'})});assert.equal(response.status,400);
 response=await request('/capture',{method:'POST',body:captureForm({...paper,title:''})});assert.equal(response.status,400);
 response=await request('/capture',{method:'POST',body:captureForm({...paper,tags:['x'.repeat(101)]})});assert.equal(response.status,400);
 assert.deepEqual(calls.map(c=>c[0]),['capture_web','refresh_citations']);
});
test('connection codes rotate locally, survive restart, and disabled connector stops listening',async t=>{
 const {connector,request,directory}=await fixture(t);const old=connector.summary().token;
 await connector.rotate();assert.notEqual(connector.summary().token,old);
 assert.equal((await request('/status',{headers:{Authorization:`Bearer ${old}`}})).status,401);
 const current=connector.summary().token;
 await connector.configure(false);assert.equal(connector.summary().enabled,false);
 const saved=JSON.parse(await fs.readFile(path.join(directory,'settings.json'),'utf8'));assert.equal(saved.enabled,false);assert.equal(saved.token,current);
});
test('concurrent captures and disable while importing cannot interrupt a save',async t=>{
 let finish,entered;const started=new Promise(r=>entered=r);const gate=new Promise(r=>finish=r);
 const {request,connector}=await fixture(t,async()=>{entered();await gate;return {paper_id:'p'};});
 const first=request('/capture',{method:'POST',body:captureForm()});await started;
 assert.equal((await request('/capture',{method:'POST',body:captureForm()})).status,409);
 await assert.rejects(connector.configure(false),/正在保存/);
 finish();assert.equal((await first).status,200);
});
test('capture field validation discards local paths and deduplicates tags',()=>{
 const value=normalizeCapture({...paper,tags:['reading','reading',' x '],pdf_path:'/secret',method:'shutdown'});
 assert.equal(normalizeCapture({...paper,doi:'https://doi.org/10.1234/ABC',arxiv:'https://arxiv.org/abs/1706.03762v7'}).doi,'10.1234/abc');
 assert.equal(normalizeCapture({...paper,arxiv:'https://arxiv.org/abs/1706.03762v7'}).arxiv,'1706.03762');
 assert.equal(value.pdf_path,undefined);assert.equal(value.method,undefined);assert.deepEqual(value.tags,['reading','x']);
});
test('concurrent enable leaves one listener that stop() actually closes',async t=>{
 const port=await new Promise((resolve,reject)=>{const probe=net.createServer();probe.on('error',reject);probe.listen(0,'127.0.0.1',()=>{const {port}=probe.address();probe.close(()=>resolve(port));});});
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'moonlight-connector-race-'));
 const connector=createBrowserConnector({file:path.join(directory,'settings.json'),port,call:async()=>({}),emit:()=>{}});
 t.after(async()=>{await connector.stop();await fs.rm(directory,{recursive:true,force:true});});
 const settled=await Promise.allSettled([connector.configure(true),connector.configure(true)]);
 assert.deepEqual(settled.map(r=>r.status),['fulfilled','fulfilled'],'并发启用必须互相等待，不能抢占同一个端口');
 assert.equal(connector.summary().enabled,true);
 assert.equal(connector.summary().error,'');
 const status=await fetch(`http://127.0.0.1:${port}/status`,{headers:{Origin:ORIGIN,Authorization:`Bearer ${connector.summary().token}`}});
 assert.equal(status.status,200);
 await connector.stop();
 assert.equal(connector.summary().enabled,false);
 await assert.rejects(fetch(`http://127.0.0.1:${port}/status`,{headers:{Origin:ORIGIN}}),/fetch failed|ECONNREFUSED|other side closed/);
});
