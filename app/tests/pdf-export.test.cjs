const {test}=require('node:test');
const assert=require('node:assert/strict');
const nodeFs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {createPdfExport,isInsideDirectory,safeFileName,defaultExportName}=require('../electron/pdf-export.cjs');

async function sandbox(run){
  const root=await nodeFs.mkdtemp(path.join(os.tmpdir(),'pdf-export-'));
  const library=path.join(root,'library');
  const versions=path.join(library,'versions');
  await nodeFs.mkdir(versions,{recursive:true});
  const translated=path.join(versions,'v-translated.pdf');
  const source=path.join(versions,'v-source.pdf');
  await nodeFs.writeFile(translated,'%PDF-1.7 translated');
  await nodeFs.writeFile(source,'%PDF-1.7 source');
  try{await run({root,library,versions,translated,source});}
  finally{await nodeFs.rm(root,{recursive:true,force:true});}
}

/** Minimal dependency-injected harness: no Electron, no real dialogs. */
function harness({file, copies, saveTo, onPaperPdf, onVersionPath}){
  const calls=[];
  const call=async(method,params)=>{
    calls.push({method,params});
    if(method==='paper_pdf')return onPaperPdf?onPaperPdf(params):{version_id:'v-translated',path:file,pages:3};
    if(method==='version_path')return onVersionPath?onVersionPath(params):{path:file};
    if(method==='export_annotated_pdf')return {ok:true,count:2,path:params.dest_path};
    throw new Error(`unexpected sidecar call: ${method}`);
  };
  const dialog={showSaveDialog:async(...args)=>{
    const [win,options]=args.length>1?args:[null,args[0]];
    dialog.seen={win,options};
    return saveTo===undefined?{canceled:true}:{canceled:false,filePath:saveTo};
  }};
  const revealed=[];
  const shell={showItemInFolder:(target)=>revealed.push(target)};
  const fs={promises:{stat:nodeFs.stat,copyFile:async(from,to)=>{copies.push([from,to]);return nodeFs.copyFile(from,to);}}};
  return {call,calls,dialog,shell,revealed,fs};
}

test('exportPdf copies the translated PDF to a user-chosen path outside the library',()=>sandbox(async({root,library,translated})=>{
  const exportsDir=path.join(root,'exports');
  await nodeFs.mkdir(exportsDir,{recursive:true});
  const target=path.join(exportsDir,'论文-译文.pdf');
  const copies=[];
  const kit=harness({file:translated,copies,saveTo:target});
  const exporter=createPdfExport({...kit,call:kit.call,getWindow:()=>({id:'win'}),libraryRoot:()=>library});
  const result=await exporter.exportPdf({paperId:'paper-1',kind:'translated'});

  assert.deepEqual(result,{saved:true,path:target,versionId:'v-translated',kind:'translated'});
  assert.deepEqual(kit.calls.map((entry)=>entry.method),['paper_pdf'],'无 versionId 时先取主译文 version_id');
  assert.deepEqual(kit.calls[0].params,{paper_id:'paper-1',kind:'translated'});
  assert.deepEqual(copies,[[translated,target]],'只做 copyFile，绝不写回库内文件');
  assert.equal(await nodeFs.readFile(translated,'utf8'),'%PDF-1.7 translated','库内译文保持原样');
  assert.equal(await nodeFs.readFile(target,'utf8'),'%PDF-1.7 translated');
  assert.equal(kit.dialog.seen.win.id,'win','另存为对话框挂在主窗口上');
  assert.match(kit.dialog.seen.options.title,/译文/);
  assert.match(kit.dialog.seen.options.defaultPath,/-译文\.pdf$/);
  assert.deepEqual(kit.dialog.seen.options.filters,[{name:'PDF',extensions:['pdf']}]);
}));

test('an explicit versionId resolves through version_path and honors the requested kind',()=>sandbox(async({root,library,source})=>{
  const target=path.join(root,'source-copy.pdf');
  const copies=[];
  const kit=harness({file:source,copies,saveTo:target});
  const exporter=createPdfExport({...kit,call:kit.call,getWindow:()=>null,libraryRoot:()=>library});
  const result=await exporter.exportPdf({paperId:'paper-1',kind:'source',versionId:'v-source',defaultName:'原始论文.pdf'});

  assert.deepEqual(result,{saved:true,path:target,versionId:'v-source',kind:'source'});
  assert.deepEqual(kit.calls.map((entry)=>entry.method),['version_path']);
  assert.deepEqual(kit.calls[0].params,{version_id:'v-source'});
  assert.match(kit.dialog.seen.options.defaultPath,/原始论文\.pdf$/);
}));

test('a cancelled save dialog reports cancelled instead of copying anything',()=>sandbox(async({library,translated})=>{
  const copies=[];
  const kit=harness({file:translated,copies,saveTo:undefined});
  const exporter=createPdfExport({...kit,call:kit.call,getWindow:()=>null,libraryRoot:()=>library});
  assert.deepEqual(await exporter.exportPdf({paperId:'paper-1',kind:'translated'}),{saved:false,canceled:true,cancelled:true,versionId:'v-translated'});
  assert.deepEqual(copies,[]);
}));

test('refuses to export into the library or over the version file itself',()=>sandbox(async({library,versions,translated})=>{
  const copies=[];
  const inside=harness({file:translated,copies,saveTo:path.join(versions,'copy.pdf')});
  const exporter=createPdfExport({...inside,call:inside.call,getWindow:()=>null,libraryRoot:()=>library});
  await assert.rejects(exporter.exportPdf({paperId:'p',kind:'translated'}),/论文库目录/);
  assert.deepEqual(copies,[],'被拒绝的目标绝不产生任何写入');

  const same=harness({file:translated,copies,saveTo:translated});
  const overwrite=createPdfExport({...same,call:same.call,getWindow:()=>null,libraryRoot:()=>''});
  await assert.rejects(overwrite.exportPdf({paperId:'p',kind:'translated'}),/不能是库内原文\/译文本身/);
  assert.deepEqual(copies,[]);
}));

test('a missing version becomes a readable Chinese error, not a sidecar dump',()=>sandbox(async({library,translated})=>{
  const copies=[];
  const kit=harness({file:translated,copies,saveTo:path.join(os.tmpdir(),'never.pdf'),onPaperPdf:()=>{throw new Error('no translated version');}});
  const exporter=createPdfExport({...kit,call:kit.call,getWindow:()=>null,libraryRoot:()=>library});
  await assert.rejects(exporter.exportPdf({paperId:'p',kind:'translated'}),/还没有译文 PDF/);

  const sourceKit=harness({file:translated,copies,saveTo:path.join(os.tmpdir(),'never.pdf'),onPaperPdf:()=>{throw new Error('no source version');}});
  const sourceExporter=createPdfExport({...sourceKit,call:sourceKit.call,getWindow:()=>null,libraryRoot:()=>library});
  await assert.rejects(sourceExporter.exportPdf({paperId:'p',kind:'source'}),/没有可导出的原文 PDF/);
}));

test('revealVersion hands the resolved absolute path to showItemInFolder',()=>sandbox(async({library,translated})=>{
  const kit=harness({file:translated,copies:[],saveTo:undefined});
  const exporter=createPdfExport({...kit,call:kit.call,getWindow:()=>null,libraryRoot:()=>library});
  const result=await exporter.revealVersion({paperId:'paper-1',kind:'translated'});
  assert.equal(result.ok,true);
  assert.equal(result.versionId,'v-translated');
  assert.deepEqual(kit.revealed,[translated]);
  assert.equal(kit.dialog.seen,undefined,'定位文件不弹任何对话框');
}));


test('exportAnnotatedPdf asks the sidecar to write a NEW standard PDF outside the library',()=>sandbox(async({root,library,source})=>{
  const target=path.join(root,'论文-批注.pdf');
  const kit=harness({file:source,copies:[],saveTo:target});
  const exporter=createPdfExport({...kit,call:kit.call,getWindow:()=>null,libraryRoot:()=>library});
  const result=await exporter.exportAnnotatedPdf({paperId:'paper-1',kind:'source',versionId:'v-source'});
  assert.equal(result.saved,true);
  assert.equal(result.path,target);
  assert.equal(result.count,2);
  assert.deepEqual(kit.calls.map((entry)=>entry.method),['version_path','export_annotated_pdf']);
  assert.deepEqual(kit.calls[1].params,{paper_id:'paper-1',version_id:'v-source',dest_path:target});
  assert.match(kit.dialog.seen.options.defaultPath,/-批注\.pdf$/);
  assert.equal(await nodeFs.readFile(source,'utf8'),'%PDF-1.7 source','原文永不被就地覆盖');
}));

test('exportAnnotatedPdf refuses library destinations and never writes before the guard',()=>sandbox(async({root,library,versions,translated})=>{
  const kit=harness({file:translated,copies:[],saveTo:path.join(versions,'annotated.pdf')});
  const exporter=createPdfExport({...kit,call:kit.call,getWindow:()=>null,libraryRoot:()=>library});
  await assert.rejects(exporter.exportAnnotatedPdf({paperId:'p',kind:'translated'}),/论文库目录/);
  assert.deepEqual(kit.calls.map((entry)=>entry.method),['paper_pdf'],'拒绝后绝不调用写入 RPC');
}));

test('a cancelled annotated export reports cancelled',()=>sandbox(async({library,source})=>{
  const kit=harness({file:source,copies:[],saveTo:undefined});
  const exporter=createPdfExport({...kit,call:kit.call,getWindow:()=>null,libraryRoot:()=>library});
  const result=await exporter.exportAnnotatedPdf({paperId:'p',kind:'source',versionId:'v-source'});
  assert.equal(result.saved,false);
  assert.equal(result.canceled,true);
  assert.deepEqual(kit.calls.map((entry)=>entry.method),['version_path']);
}));
test('library containment and file-name helpers keep exports predictable',()=>{
  const root=path.join(os.tmpdir(),'lib');
  assert.equal(isInsideDirectory(root,path.join(root,'versions','a.pdf')),true);
  assert.equal(isInsideDirectory(root,path.join(root,'..','elsewhere','a.pdf')),false);
  assert.equal(isInsideDirectory(root,root + '2/a.pdf'),false);
  assert.equal(isInsideDirectory('',path.join(root,'a.pdf')),false);
  assert.equal(safeFileName('论文: 2026 / v1.pdf'),'论文_ 2026 _ v1.pdf');
  assert.equal(safeFileName(''),'moonlight.pdf');
  assert.equal(safeFileName('notes'),'notes.pdf');
  assert.match(defaultExportName({},'translated','/tmp/v-1.pdf'),/-译文\.pdf$/);
  assert.equal(defaultExportName({defaultName:'自定义名'},'source','/tmp/v-1.pdf'),'自定义名.pdf');
});
