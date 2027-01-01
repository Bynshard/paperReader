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

function extractFromHtml(html,url){
 const {JSDOM}=require('jsdom');
 const dom=new JSDOM(html,{url});
 const sandbox={document:dom.window.document,location:dom.window.location,URL:dom.window.URL};
 vm.runInNewContext(fs.readFileSync(path.join(root,'extract.js'),'utf8'),sandbox,{filename:'extract.js'});
 return sandbox.moonlightExtract();
}

test('extract.js parses USENIX OSDI title, full abstract and PDF link without network access',()=>{
 const papers=extractFromHtml(`<html><head>
  <title>OSDI presentation</title>
  <meta name="citation_title" content="{Throughput-Latency} Tradeoffs in {LLM} Serving">
  <meta name="citation_author" content="Alice Researcher">
 </head><body>
  <h1>{Throughput-Latency} Tradeoffs in {LLM} Serving</h1>
  <div class="field-name-field-paper-description"><div class="field-item"><p>Abstract: We present a full measurement study of serving systems across many workloads and hardware configurations.</p></div></div>
  <a href="/system/files/osdi24-researcher.pdf">Paper PDF</a>
 </body></html>`,'https://www.usenix.org/conference/osdi24/presentation/researcher');
 assert.equal(papers.length,1);
 assert.equal(papers[0].title,'Throughput-Latency Tradeoffs in LLM Serving');
 assert.match(papers[0].abstract,/^We present a full measurement study/);
 assert.doesNotMatch(papers[0].abstract,/^Abstract:/i);
 assert.equal(papers[0].pdf_url,'https://www.usenix.org/system/files/osdi24-researcher.pdf');
});

test('extract.js prefers ACL Anthology .acl-abstract over boilerplate og:description',()=>{
 const papers=extractFromHtml(`<html><head>
  <meta name="citation_title" content="A Study of Parsing">
  <meta property="og:description" content="Alice Smith, Bob Jones; Proceedings of ACL 2024">
  <meta name="citation_author" content="Alice Smith">
 </head><body>
  <div class="acl-abstract"><span>We carefully analyze parsing accuracy across low-resource languages and propose a robust decoding method.</span></div>
  <a href="/2024.acl-long.1.pdf">pdf</a>
 </body></html>`,'https://aclanthology.org/2024.acl-long.1/');
 assert.equal(papers[0].abstract,'We carefully analyze parsing accuracy across low-resource languages and propose a robust decoding method.');
 assert.equal(papers[0].pdf_url,'https://aclanthology.org/2024.acl-long.1.pdf');
});

test('extract.js merges sparse JSON-LD with meta fields and DOM PDF links',()=>{
 const papers=extractFromHtml(`<html><head>
  <script type="application/ld+json">{"@type":"ScholarlyArticle","headline":"Sparse JSON-LD Paper","author":[{"@type":"Person","name":"Jane Doe"}]}</script>
  <meta name="citation_doi" content="10.1234/merge.test">
  <meta name="citation_abstract" content="A complete abstract discovered in citation_abstract metadata.">
  <meta name="citation_conference_title" content="TestConf 2024">
 </head><body>
  <a class="fulltext-pdf" href="/downloads/paper.pdf">Download PDF</a>
 </body></html>`,'https://example.org/paper/123');
 assert.equal(papers[0].title,'Sparse JSON-LD Paper');
 assert.equal(papers[0].authors,'Jane Doe');
 assert.equal(papers[0].doi,'10.1234/merge.test');
 assert.equal(papers[0].venue,'TestConf 2024');
 assert.equal(papers[0].abstract,'A complete abstract discovered in citation_abstract metadata.');
 assert.equal(papers[0].pdf_url,'https://example.org/downloads/paper.pdf');
});

test('extract.js parses OpenURL COinS span metadata',()=>{
 const papers=extractFromHtml(`<html><head><title>Repository page</title></head><body>
  <span class="Z3988" title="ctx_ver=Z39.88-2004&amp;rft_val_fmt=info:ofi/fmt:kev:mtx:journal&amp;rft.atitle=A%20CoinS%20Paper&amp;rft.jtitle=Proceedings%20of%20TestConf&amp;rft.date=2024&amp;rft.aulast=Doe&amp;rft.aufirst=Jane&amp;rft_id=info:doi/10.5555%2Fcoins.42"></span>
 </body></html>`,'https://example.org/record/1');
 assert.equal(papers[0].title,'A CoinS Paper');
 assert.equal(papers[0].authors,'Jane Doe');
 assert.equal(papers[0].year,'2024');
 assert.equal(papers[0].venue,'Proceedings of TestConf');
 assert.equal(papers[0].doi,'10.5555/coins.42');
});
