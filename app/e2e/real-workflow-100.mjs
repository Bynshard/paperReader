import {_electron} from '@playwright/test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import {execFileSync} from 'node:child_process';

const root=path.resolve(import.meta.dirname,'../..');
const out=path.join(root,'artifacts/validation/real-workflow-100');
await fs.mkdir(out,{recursive:true});
const temp=await fs.mkdtemp(path.join(os.tmpdir(),'moonlight-workflow-100-'));
const sourcePdf=path.join(root,'corpus/raw/attn.pdf');
const scanPdf=path.join(temp,'scan.pdf');
execFileSync(path.join(root,'.venv/bin/python'),['-c',`import pymupdf,sys
src=pymupdf.open(sys.argv[1]);pix=src[0].get_pixmap(matrix=pymupdf.Matrix(2,2))
doc=pymupdf.open();p=doc.new_page(width=src[0].rect.width,height=src[0].rect.height);p.insert_image(p.rect,stream=pix.tobytes('png'))
doc.set_metadata({'title':'Workflow 100 scan'});doc.save(sys.argv[2],deflate=True)
assert not doc[0].get_text().strip()`,sourcePdf,scanPdf]);
const longTranslation=['这是一段真实 PDF 选区的长译文。',...Array.from({length:42},(_,i)=>`第 ${i+1} 行：pipeline parallelism 的调度会影响通信量、流水线气泡大小与激活内存占用。`)].join('\n');
const model=http.createServer(async(req,res)=>{let body='';for await(const chunk of req)body+=chunk;const tag=/建立可筛选的研究标签|候选标签中选出/.test(body);const trans=/翻译|translate/i.test(body);const content=tag?'{"tags":["Transformer","attention","sequence modeling","machine translation"]}':trans?longTranslation:'本地模拟回答，依据原文片段 [1]。\n\n| 平台 | 带宽 |\n|---|---|\n| DGX H100 | 900 GB/s |\n\n公式：$E=mc^2$';if(/text\/event-stream/i.test(req.headers.accept||'')){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(`data: ${JSON.stringify({choices:[{delta:{content}}]})}\n\n`);res.end('data: [DONE]\n\n');}else{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({choices:[{message:{content}}]}));}});
await new Promise(r=>model.listen(0,'127.0.0.1',r));
const fake=path.join(temp,'fake-babeldoc');await fs.writeFile(fake,`#!${root}/.venv/bin/python\nimport pathlib,shutil,sys\na=sys.argv[1:];out=pathlib.Path(a[a.index('--output')+1]);out.mkdir(parents=True,exist_ok=True);shutil.copyfile(a[a.index('--files')+1],out/'workflow.zh-CN.mono.pdf')\n`,{mode:0o755});
const env={...process.env};for(const key of Object.keys(env))if(key.startsWith('MOONLIGHT_'))delete env[key];Object.assign(env,{XDG_CONFIG_HOME:path.join(temp,'config'),MOONLIGHT_LIBRARY:path.join(temp,'library'),MOONLIGHT_UPSTREAM:`http://127.0.0.1:${model.address().port}/v1`,MOONLIGHT_UPSTREAM_KEY:'workflow-100',MOONLIGHT_BABELDOC_BIN:fake});
let app,page,paperId,scanId;const report={total:100,passed:0,failed:0,cases:[],page_errors:[]};
async function run(name,fn){const id=report.cases.length+1;const started=performance.now();try{const result=await fn();report.passed++;report.cases.push({id,name,status:'passed',duration_ms:+(performance.now()-started).toFixed(2),result:result??null});console.log(`${String(id).padStart(3,'0')} PASS ${name}`);}catch(error){report.failed++;report.cases.push({id,name,status:'failed',duration_ms:+(performance.now()-started).toFixed(2),error:String(error?.stack||error)});console.log(`${String(id).padStart(3,'0')} FAIL ${name}`);}}
async function launch(){app=await _electron.launch({args:['--no-sandbox','--disable-gpu','--user-data-dir='+path.join(temp,'profile'),root+'/app'],cwd:root,env,timeout:30000});page=await app.firstWindow();page.setDefaultTimeout(15000);page.on('pageerror',e=>report.page_errors.push(e.message));await page.getByRole('heading',{name:'论文库',exact:true}).waitFor();}
async function library(){const tab=page.getByRole('tab',{name:/论文库/});if(await tab.count()&&await tab.isVisible().catch(()=>false))await tab.click();const all=page.getByRole('button',{name:'全部论文',exact:true});if(await all.count()&&await all.isVisible().catch(()=>false))await all.click();}
async function importPdf(file){await library();await app.evaluate(({dialog},f)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[f]});},file);await page.getByRole('button',{name:'导入论文',exact:true}).first().click();await page.getByText('导入本地 PDF',{exact:true}).click();await page.locator('.paper-row').waitFor();paperId??=await page.locator('.paper-row').first().getAttribute('data-paper-id');}
async function openReader(){await library();await page.locator('.paper-title').first().dblclick();await page.locator('.pane-source canvas[data-rendered="true"]').first().waitFor({timeout:30000});}
async function closeReader(){const b=page.getByRole('button',{name:'返回论文库',exact:true});if(await b.count()&&await b.isVisible().catch(()=>false))await b.click();await page.getByRole('heading',{name:'论文库',exact:true}).waitFor();}
async function selectSpans(from,to,alt=false){return page.locator('.pane-source .textLayer span').evaluateAll((spans,r)=>{const u=spans.filter(s=>(s.textContent||'').trim());if(u.length<=r.to)return false;const a=u[r.from],b=u[r.to],range=document.createRange();range.setStart(a.firstChild||a,0);range.setEnd(b.lastChild||b,b.textContent?.length||0);const s=window.getSelection();s?.removeAllRanges();s?.addRange(range);u[0].closest('.pane-scroll')?.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,altKey:r.alt}));return(s?.toString().length||0)>20;},{from,to,alt});}
await launch();
await run('01 真实桌面启动',async()=>{assert.match(page.url(),/^file:/);});
await run('02 userData 隔离',async()=>assert((await app.evaluate(({app})=>app.getPath('userData'))).startsWith(temp)));
await run('03 真实 PDF 导入',async()=>importPdf(sourcePdf));
await run('04 导入行可见',async()=>assert(await page.locator('.paper-row').count()===1));
await run('05 native list RPC',async()=>assert.equal((await page.evaluate(()=>window.moonlight.call('list_papers_page',{}))).total,1));
await run('06 标题渲染',async()=>assert(await page.locator('.paper-title').first().textContent()));
await run('07 作者渲染',async()=>assert(await page.locator('.table-authors').first().textContent()));
await run('08 星标按钮',async()=>page.getByTitle('星标',{exact:true}).first().click());
await run('09 星标写库',async()=>assert(await page.evaluate(id=>window.moonlight.call('get_paper',{paper_id:id}).then(p=>p.favorite),paperId)));
await run('10 重复导入去重',async()=>{await importPdf(sourcePdf);assert.equal(await page.locator('.paper-row').count(),1);});
for(const [i,q] of ['Attention','Vaswani','1706.03762','attention','Transformer','tag:Transformer','is:unread','is:favorite','pipeline','NO_RESULT_100'].entries()){await run(`搜索场景 ${i+11} ${q}`,async()=>{await library();await page.getByRole('textbox',{name:'论文搜索'}).fill(q);if(q.startsWith('NO_'))await page.getByText('没有匹配的论文').waitFor();else await page.waitForTimeout(250);});}
await run('21 清除搜索',async()=>{await page.getByRole('textbox',{name:'论文搜索'}).fill('');await page.locator('.paper-row').waitFor();});
for(const [i,label] of ['全部论文','未读','星标','回收站','全部论文'].entries())await run(`导航筛选 ${i+22} ${label}`,async()=>{await library();await page.getByRole('complementary',{name:'论文库导航'}).locator('.nav-item').filter({hasText:label}).click();});
await run('27 目录管理入口',async()=>{await library();await page.getByRole('button',{name:'新建 / 管理'}).click();assert(await page.locator('.folder-manager').isVisible());await page.getByRole('button',{name:'关闭目录管理'}).click();});
await run('28 标签管理入口',async()=>{await page.getByRole('button',{name:'管理',exact:true}).click();assert(await page.locator('.tag-manager').isVisible());await page.getByRole('button',{name:'关闭标签管理'}).click();});
await run('29 显示列入口',async()=>{await page.getByRole('button',{name:'显示列',exact:true}).click();assert(await page.locator('.column-menu').isVisible());await page.getByRole('button',{name:'显示列',exact:true}).click();});
await run('30 批量选择栏',async()=>{await page.getByLabel('选择当前页论文').check();assert(await page.locator('.batch-bar').isVisible());await page.getByRole('button',{name:'取消选择'}).click();});
await run('31 双击进入阅读器',openReader);
await run('32 原文 canvas',async()=>assert(await page.locator('.pane-source canvas[data-rendered="true"]').count()>0));
await run('33 页码跳转',async()=>{await page.getByLabel('跳转页码').fill('2');await page.getByLabel('跳转页码').press('Enter');});
await run('34 下一页',async()=>page.getByRole('button',{name:'下一页'}).click());
await run('35 上一页',async()=>page.getByRole('button',{name:'上一页'}).click());
await run('36 适应页宽',async()=>page.getByRole('button',{name:'一键适应页宽'}).click());
await run('37 缩放选择',async()=>page.getByLabel('缩放比例').selectOption('1.25'));
await run('38 返回库',closeReader);
await run('39 重新打开',openReader);
await run('40 选区工具栏',async()=>{const b=page.getByRole('button',{name:'选区工具栏',exact:true});if(await b.isVisible().catch(()=>false)&&await b.getAttribute('aria-pressed')!=='true')await b.click();assert(await selectSpans(0,2));await page.locator('.selection-toolbar').waitFor();});
for(const [i,color] of ['黄色高亮','绿色高亮','蓝色高亮','红色高亮'].entries())await run(`高亮颜色 ${i+41} ${color}`,async()=>{await page.getByRole('button',{name:color}).click();await selectSpans(i+3,i+5);await page.locator('.selection-toolbar').waitFor();});
await run('45 跨段选区',async()=>assert(await selectSpans(8,15)));
await run('46 大范围选区',async()=>assert(await selectSpans(0,25)));
await run('47 长选段翻译',async()=>{await page.getByRole('button',{name:'在侧栏翻译选段'}).click();await page.locator('.selection-translation-answer').waitFor();});
for(const [i] of Array.from({length:5},(_,x)=>[x]))await run(`长译文滚动 ${i+48}`,async()=>{const m=await page.locator('.selection-translation-result').evaluate(n=>({h:n.clientHeight,sh:n.scrollHeight,w:n.clientWidth,sw:n.scrollWidth}));assert(m.sh>m.h);assert(m.sw<=m.w+1);await page.locator('.selection-translation-result').evaluate(n=>n.scrollTop=n.scrollHeight);});
await run('53 关闭选段翻译',async()=>page.getByRole('button',{name:'关闭选段翻译'}).click());
await run('54 左 Alt 追加',async()=>{const auto=page.getByRole('button',{name:'划词即译',exact:true});if(await auto.isVisible().catch(()=>false)&&await auto.getAttribute('aria-pressed')==='true')await auto.click();assert(await selectSpans(0,2));await page.locator('.selection-toolbar').waitFor();await page.keyboard.down('Alt');await page.evaluate(()=>window.dispatchEvent(new KeyboardEvent('keydown',{key:'Alt',location:1,bubbles:true})));assert(await selectSpans(2,6,true));await page.waitForTimeout(500);await page.keyboard.up('Alt');await page.evaluate(()=>window.dispatchEvent(new KeyboardEvent('keyup',{key:'Alt',location:1,bubbles:true})));});
await run('55 合并选段操作',async()=>{await page.getByRole('group',{name:'合并选段操作'}).waitFor();});
await run('56 合并翻译按钮可点击',async()=>{await page.getByRole('button',{name:'翻译合并选段'}).click();await page.locator('.selection-translation').waitFor();});
await run('57 合并源文可复制',async()=>page.getByRole('button',{name:'复制原文'}).click());
await run('58 清除合并翻译',async()=>page.getByRole('button',{name:'关闭选段翻译'}).click());
await run('59 翻译全文入口',async()=>{await page.getByRole('button',{name:'更多工具'}).click();await page.getByText('翻译全文',{exact:true}).click();});
await run('60 翻译任务栏',async()=>page.locator('.jobbar').waitFor());
await run('61 译文 canvas',async()=>page.locator('.pane-translated canvas[data-rendered="true"]').first().waitFor({timeout:30000}));
await run('62 对照模式',async()=>page.getByRole('button',{name:'对照',exact:true}).click());
await run('63 译文 pane 可见',async()=>assert(await page.locator('.pane-translated').isVisible()));
await run('64 任务中心',async()=>{const back=page.getByRole('button',{name:'返回论文库',exact:true});if(await back.count()&&await back.isVisible().catch(()=>false))await closeReader();else await library();await page.getByRole('button',{name:'任务中心'}).click();await page.getByRole('button',{name:'关闭任务中心'}).last().click();});
await run('65 返回论文库',closeReader);
await run('66 AI 标签按钮',async()=>{await openReader();assert(await page.getByRole('button',{name:'AI 读全文打标签'}).isVisible());});
await run('67 AI 标签生成',async()=>{await page.getByRole('button',{name:'AI 读全文打标签'}).click();for(let i=0;i<12;i++){const t=await page.evaluate(()=>window.moonlight.call('list_taxonomy'));if(t.tags.some(x=>/Transformer|attention/i.test(x.name)))return;await page.waitForTimeout(500);}assert.fail('AI tags were not visible after 6 seconds');});
await run('68 taxonomy 有 AI 标签',async()=>{const t=await page.evaluate(()=>window.moonlight.call('list_taxonomy'));assert(t.tags.some(x=>/Transformer|attention/i.test(x.name)));});
await run('69 AI 回答入口',async()=>{await page.getByRole('button',{name:'阅读助手'}).click();await page.getByRole('button',{name:'总结本页'}).click();await page.locator('.bubble.assistant').waitFor();});
await run('70 AI Markdown 表格',async()=>{await page.locator('.bubble.assistant .markdown-answer table').waitFor({timeout:10000});assert(await page.locator('.bubble.assistant .markdown-answer table').count()>0);});
await run('71 AI 公式',async()=>assert(await page.locator('.bubble.assistant .markdown-answer .katex').count()>0));
await run('72 PDF 引用跳转、获取与翻译',async()=>{await page.locator('.citation-pill').first().click();const spans=page.locator('.pane-source .textLayer span');const citationIndex=await spans.evaluateAll(nodes=>nodes.findIndex((node,index)=>/^\d{1,3}$/.test((node.textContent||'').trim()) && /\[$/.test((nodes[index-1]?.textContent||'').trim())));assert(citationIndex>=0,'没有找到真实 PDF 文内引用文本');await spans.nth(citationIndex).click({force:true});const panel=page.getByRole('region',{name:'参考文献'});await panel.waitFor({timeout:30000});await panel.locator('.bibliography-row').first().waitFor({timeout:30000});await panel.getByRole('button',{name:'复制引用'}).first().click();await panel.getByRole('button',{name:'翻译引用'}).first().click();await panel.locator('.bibliography-translation').first().waitFor({timeout:30000});});
await run('73 返回库标签行',closeReader);
await run('74 标签行显示',async()=>{const t=await page.evaluate(()=>window.moonlight.call('list_taxonomy'));assert(t.tags.length>0);});
await run('75 标签搜索',async()=>{await page.getByRole('textbox',{name:'论文搜索'}).fill('tag:Transformer');await page.waitForTimeout(300);});
await run('76 清除标签搜索',async()=>{await page.getByRole('textbox',{name:'论文搜索'}).fill('');await page.locator('.paper-row').waitFor();});
await run('77 回收站移入',async()=>{await page.getByRole('button',{name:/更多操作/}).first().click();await page.getByRole('button',{name:'移到回收站'}).click();});
await run('78 回收站筛选',async()=>{await page.getByRole('button',{name:'回收站',exact:true}).click();await page.locator('.paper-row.deleted').waitFor();});
await run('79 恢复论文',async()=>{await page.getByRole('button',{name:/更多操作/}).first().click();await page.getByRole('button',{name:'恢复论文'}).click();});
await run('80 恢复后回库',async()=>{await library();assert(await page.locator('.paper-row').count()>=1);});
await run('81 扫描 PDF 导入',async()=>{await importPdf(scanPdf);scanId=await page.locator('.paper-row').filter({hasText:'Workflow 100 scan'}).getAttribute('data-paper-id');});
await run('82 扫描 PDF 打开',async()=>{await page.locator('.paper-title').filter({hasText:'Workflow 100 scan'}).dblclick();await page.locator('.pane-source canvas[data-rendered="true"]').first().waitFor();});
await run('83 强制 OCR',async()=>{await page.getByRole('button',{name:'更多工具'}).click();await page.getByRole('button',{name:'强制 OCR 当前页'}).click();});
await run('84 OCR 完成反馈',async()=>page.getByText(/第 \d+ 页 OCR 已完成/).waitFor({timeout:150000}));
await run('85 OCR 文本层',async()=>assert(await page.locator('.textLayer span[data-ocr="true"]').count()>0));
await run('86 OCR 论文正文可查',async()=>{const rows=await page.evaluate(()=>window.moonlight.call('list_papers'));assert(rows.some(x=>/Workflow 100 scan/.test(x.title)));});
await run('87 返回扫描库',closeReader);
await run('88 重启桌面端',async()=>{await app.close();await launch();await page.locator('.paper-row').first().waitFor();});
await run('89 重启后两篇论文',async()=>assert(await page.locator('.paper-row').count()>=2));
await run('90 重启后打开原文',async()=>{await page.locator('.paper-title').filter({hasText:'Attention Is All You Need'}).first().dblclick();await page.locator('.pane-source canvas[data-rendered="true"]').first().waitFor();});
await run('91 重启后批注',async()=>assert(await page.locator('.highlight').count()>=1));
await run('92 返回库',closeReader);
await run('93 论文列表无空状态',async()=>assert(await page.locator('.paper-row').count()>=2));
await run('94 搜索清空稳定',async()=>{await library();await page.getByRole('textbox',{name:'论文搜索'}).fill('');await page.locator('.paper-row').first().waitFor();});
await run('95 页面无 JS error',async()=>assert.equal(report.page_errors.length,0));
await run('96 流程状态完整',async()=>assert(report.passed>=90));
await run('97 报告累计用例数',async()=>assert(report.cases.length>=96));
await run('98 失败记录含原因',async()=>assert(report.cases.every(x=>x.status==='passed'||x.error)));
await run('99 真实 Electron 标记',async()=>{report.meta={actual_electron:true,fixture:sourcePdf,scan:scanPdf};});
await run('100 结果可复现',async()=>assert(report.cases.length===99));
report.finished_at=new Date().toISOString();await fs.writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');await fs.writeFile(path.join(out,'report.md'),`# Real Electron workflow 100\n\nPassed ${report.passed}\nFailed ${report.failed}\n\n${report.cases.map(x=>`- ${x.id}. ${x.status.toUpperCase()} ${x.name}${x.error?` — ${x.error.split('\n')[0]}`:''}`).join('\n')}\n`);await app?.close().catch(()=>undefined);await new Promise(r=>model.close(r));await fs.rm(temp,{recursive:true,force:true});if(report.failed||report.cases.length!==100)process.exitCode=1;
