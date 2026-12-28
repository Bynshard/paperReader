const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'../../browser-extension');
function worker(network){
 let listener;const state={token:'a'.repeat(64)},badges=[];
 const chrome={storage:{local:{get:async()=>state,set:async update=>Object.assign(state,update)}},action:{setBadgeText:async x=>badges.push(x.text),setBadgeBackgroundColor:async()=>{}},runtime:{onMessage:{addListener:fn=>listener=fn}}};
 vm.runInNewContext(fs.readFileSync(path.join(root,'background.js'),'utf8'),{chrome,fetch:network,URL,FormData,Blob,AbortSignal,Date,Set,Error,performance});
 const send=message=>new Promise(resolve=>listener(message,{},resolve));
 return {send,state,badges};
}
test('browser worker sends an actual multipart PDF to loopback with only capture metadata',async()=>{
 let uploaded;
 const fixture=worker(async(url,options)=>{
  if(url==='https://example.org/paper.pdf'){assert.equal(options.credentials,'include');return new Response('%PDF-1.7 fixture');}
  assert.equal(url,'http://127.0.0.1:23129/capture');assert.equal(options.headers.Authorization,'Bearer '+'a'.repeat(64));
  uploaded=options.body;return Response.json({paper_id:'p',status:'imported',pdf_saved:true});
 });
 const reply=await fixture.send({action:'capture',paper:{title:'Paper',source_url:'https://example.org/paper',pdf_url:'https://example.org/paper.pdf',tags:['read']},withPdf:true});
 assert.equal(reply.ok,true);assert.equal(await uploaded.get('pdf').text(),'%PDF-1.7 fixture');
 assert.equal(JSON.parse(uploaded.get('metadata')).pdf_url,undefined);assert.equal(fixture.state.lastCapture.result.paper_id,'p');assert.equal(fixture.badges.at(-1),'✓');
});
test('login HTML fails explicitly without creating a metadata-only record',async()=>{
 let uploads=0;const fixture=worker(async url=>{if(url.startsWith('http://127.0.0.1'))uploads++;return new Response('<html>Please sign in</html>');});
 const reply=await fixture.send({action:'capture',paper:{title:'Paper',source_url:'https://example.org/paper',pdf_url:'https://example.org/paper.pdf'},withPdf:true});
 assert.equal(reply.ok,false);assert.match(reply.error,/不是 PDF/);assert.equal(uploads,0);assert.ok(fixture.state.lastCapture.error);assert.equal(fixture.badges.at(-1),'!');
});
test('metadata-only capture needs no PDF network request',async()=>{
 const requests=[];const fixture=worker(async(url,options)=>{requests.push(url);assert.equal(options.body.get('pdf'),null);return Response.json({paper_id:'p',status:'imported',pdf_saved:false});});
 const result=await fixture.send({action:'capture',paper:{title:'Paper',source_url:'https://example.org/paper'},withPdf:false});
 assert.equal(result.ok,true);assert.deepEqual(requests,['http://127.0.0.1:23129/capture']);
});
test('capture diagnostics expose HTTP outcomes without credentials, query strings or paper text',async()=>{
 const fixture=worker(async url=>url.startsWith('https:') ? new Response('private server response',{status:403}) : Response.json({}));
 await fixture.send({action:'capture',paper:{title:'private paper title',pdf_url:'https://example.org/private.pdf?token=private-token'},withPdf:true});
 const {result}=await fixture.send({action:'diagnostics'});
 assert.ok(result.some(item=>item.event==='pdf_headers' && item.status===403 && item.host==='example.org'));
 assert.ok(result.some(item=>item.event==='capture_end' && item.result==='error'));
 assert.doesNotMatch(JSON.stringify(result),/private|aaaaaaaaaaaa|token/);
});
test('extension has no synchronized storage, remote scripts or automatic page collectors',()=>{
 const manifest=JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8'));
 assert.equal(manifest.manifest_version,3);assert.equal(manifest.content_scripts,undefined);assert.equal(manifest.externally_connectable,undefined);
 assert.deepEqual(manifest.host_permissions,['http://127.0.0.1/*']);
 for(const name of ['background.js','popup.js','extract.js']){
  const source=fs.readFileSync(path.join(root,name),'utf8');assert.doesNotMatch(source,/storage\.sync|eval\(/);new vm.Script(source,{filename:name});
 }
});
