// GitHub Windows CI only: run the extracted ZIP or the MSI-installed app.
import {_electron} from '@playwright/test';
import {listPackage} from '@electron/asar';
import packageChecks from './package-checks.cjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
const root=path.resolve(import.meta.dirname,'../..'),output=path.join(root,'artifacts/validation/windows');
const installedApp=process.argv[2];
const reportName=installedApp?'msi':'desktop';
await fs.mkdir(output,{recursive:true});
const temp=await fs.mkdtemp(path.join(os.tmpdir(),'Moonlight-Windows-smoke-'));
const report={scope:'Real Windows packaged Electron/Rust/PDF.js; generated PDF; no login or inference',steps:[],page_errors:[]};
let app,page;
try{
 let installed=installedApp;
 if(!installed){
   const manifest=JSON.parse(await fs.readFile(path.join(root,'release/manifest-windows.json'),'utf8'));
   execFileSync(process.env.MOONLIGHT_PYTHON||'python',['-c','import zipfile,sys; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])',manifest.archive,temp]);
   installed=path.join(temp,'Moonlight-win32-x64');
 }
 const entries=listPackage(path.join(installed,'resources/app.asar'));
 packageChecks.checkOfflineOcrAssets(entries);
 assert(entries.every(p=>!/(node_modules|\.env|auth\.json|library\.db|sync-credentials)/.test(p)));
 const env={...process.env};for(const k of Object.keys(env))if(k.startsWith('MOONLIGHT_'))delete env[k];
 Object.assign(env,{MOONLIGHT_USER_DATA:path.join(temp,'profile'),MOONLIGHT_LIBRARY:path.join(temp,'library')});
 app=await _electron.launch({executablePath:path.join(installed,'moonlight.exe'),cwd:temp,env,timeout:60000});
 page=await app.firstWindow();page.setDefaultTimeout(30000);page.on('pageerror',error=>report.page_errors.push(error.message));
 await page.getByRole('heading',{name:'论文库',exact:true}).waitFor();
 assert.equal(await app.evaluate(({app})=>app.isPackaged),true);report.steps.push(installedApp?'MSI-installed Windows EXE starts':'Extracted Windows EXE starts');
 // The native menu bar is installed by electron/app-menu.cjs; Electron's default
 // menu is English, so a packaged build that loses it silently regresses here.
 const menuLabels=await app.evaluate(({Menu})=>Menu.getApplicationMenu()?.items.map(item=>item.label));
 assert.deepEqual(menuLabels,['文件(&F)','编辑(&E)','视图(&V)','窗口(&W)','帮助(&H)']);report.steps.push('Native menu bar is Chinese');
 const bundledBabeldoc=await page.evaluate(()=>window.moonlight.translationAction('checkBabeldoc', {}));
 assert.equal(bundledBabeldoc.ok,true,bundledBabeldoc.error);
 assert.match(bundledBabeldoc.path||'',/babeldoc[\\/]/i);
 assert.match(bundledBabeldoc.version||'',/0\.6\.2/);report.steps.push('Bundled BabelDOC runtime reports its version (no system Python needed)');
 await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},path.join(output,'fixture.pdf'));
 await page.getByRole('button',{name:'导入 PDF',exact:true}).first().click();await page.locator('.paper-row').waitFor();
 await page.locator('button[aria-label^="更多操作"]').first().click();await page.getByRole('button',{name:'编辑资料',exact:true}).click();
 const editor=page.locator('.paper-editor');
 await editor.getByLabel('标题',{exact:true}).fill('Windows packaged test');await editor.getByLabel('论文笔记').fill('Windows 中文笔记');await editor.getByRole('textbox',{name:'论文标签'}).fill('Windows, CI');
 await page.getByRole('button',{name:'保存资料',exact:true}).click();await page.locator('.paper-title').filter({hasText:'Windows packaged test'}).waitFor();
 report.steps.push('Native file chooser, import, metadata, notes and tags');
 await page.locator('.paper-title').dblclick();await page.locator('.pane-source canvas[data-rendered="true"]').first().waitFor();report.steps.push('PDF.js renders through file protocol and native IPC');
 // Forced OCR also verifies the bundled worker, local protocol, WASM and languages.
 // The current reader keeps the parsing capsule collapsed; the OCR entry now
 // lives under “⋯ 更多工具” (aria-label) instead of the old parse-options menu.
 await page.getByRole('button',{name:'更多工具',exact:true}).first().click();
 await page.getByRole('button',{name:'强制 OCR 当前页',exact:true}).first().click();
 await page.locator('.textLayer span[data-ocr="true"]').first().waitFor({timeout:150000});
 const ocr=await page.evaluate(async()=>{
   const papers=await window.moonlight.call('list_papers');
   const paper=await window.moonlight.call('get_paper',{paper_id:papers[0].id});
   return window.moonlight.call('blocks',{paper_id:paper.id,version_id:paper.versions.find(v=>v.kind==='source').id,page:0});
 });
 assert(ocr.some(b=>b.kind==='ocr'&&/attention/i.test(b.text)));
 report.steps.push('Bundled offline OCR renders a selectable text layer and persists recognized evidence');
 // Uses the bundled official App Server, reads its isolated signed-out account only.
 // Never opens OAuth or sends a paper/model request in CI.
 const account=await page.evaluate(async () => {
   await window.moonlight.aiAction('configure', {provider:'codex', model:''});
   return window.moonlight.aiAction('status');
 });
 assert.equal(account.account,null);assert(!account.error,account.error);report.steps.push('Bundled official Codex App Server initializes and reads signed-out state');
 await page.screenshot({path:path.join(output,reportName==='msi'?'windows-msi-reader.png':'windows-reader.png')});
 assert.deepEqual(report.page_errors,[]);report.completed=true;
}catch(error){report.error=error.stack;await page?.screenshot({path:path.join(output,`windows-${reportName}-failure.png`)}).catch(()=>{});process.exitCode=1;}
finally{
 await app?.close().catch(()=>{});await fs.rm(temp,{recursive:true,force:true,maxRetries:5,retryDelay:500});
 await fs.writeFile(path.join(output,`${reportName}.json`),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}
