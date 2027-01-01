import { useEffect } from 'react';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Reader, {claimVerdictLabel, pickReferenceBlock, listNoteDrafts, readNoteDraft, writeNoteDraft} from '../src/Reader';
import ReaderNav from '../src/ReaderNav';
import * as clipboard from '../src/clipboard';
import { getRectOverlapArea } from '../src/popoverPosition';
import type { JobEvent, Paper } from '../src/types';
const {mocks, panes}=vi.hoisted(()=>({mocks:{pdf:vi.fn(),annotations:vi.fn(),zoteroFiles:vi.fn(),addAnnotation:vi.fn(),setBlocks:vi.fn(),textStatus:vi.fn(),blocks:vi.fn(),aiRun:vi.fn(),aiHistory:vi.fn(),listJobs:vi.fn(),aiPreferences:vi.fn(),aiAction:vi.fn(),startTranslate:vi.fn(),onEvent:vi.fn(),setReadingPosition:vi.fn(),translateText:vi.fn(),quickExplain:vi.fn(),updatePaper:vi.fn(),updateAnnotation:vi.fn(),saveText:vi.fn(),deleteAnnotation:vi.fn(),aiDigest:vi.fn(),searchBlocks:vi.fn(),claimVerify:vi.fn(),exportPdf:vi.fn(),revealVersion:vi.fn(),appendNote:vi.fn(),exportAnnotatedPdf:vi.fn(),translationAction:vi.fn(),getPaper:vi.fn(),onFlushDrafts:vi.fn(),resolveReference:vi.fn()},panes:{current:{} as Record<string,any>}}));
const {ids}=vi.hoisted(()=>({ids:{n:0}}));
vi.mock('../src/api',()=>({api:{...mocks,taxonomy:async()=>({categories:[],tags:[]})},newRequestId:()=>`req-test-${++ids.n}`}));
vi.mock('../src/PdfPane',()=>({default:(props:any)=>{
  panes.current[props.side]=props;
  useEffect(()=>{const a={goTo:vi.fn(),parsePage:vi.fn().mockResolvedValue([{bbox:[1,2,3,4],text:'Page source text for summary',kind:'text'}]),getPosition:()=>({page:3,fraction:0.2}),find:vi.fn().mockResolvedValue([{page:2,bbox:[1,2,3,4]}]),getOutline:vi.fn().mockResolvedValue([{title:'Introduction',page:1,fraction:0,children:[{title:'Motivation',page:2,fraction:.1,children:[]}]}]),fit:vi.fn(()=>1.2),thumbnail:vi.fn().mockResolvedValue(''),renderRegion:vi.fn().mockResolvedValue('data:image/png;base64,AAAA'),pageSize:vi.fn(()=>({w:600,h:800})),prepareZoom:vi.fn(),extractFigures:vi.fn().mockResolvedValue([{label:'Figure 1',caption:'Figure 1: Overview of the pipeline',page:4,fraction:.5},{label:'Table 2',caption:'Table 2: Ablation results',page:6,fraction:.25}])};panes.current[`${props.side}Api`]=a;props.registerApi(a);return()=>props.registerApi(null);},[props.registerApi]);
  return <button onClick={()=>props.onSelect({page:3,rects:[{x:.1,y:.1,w:.1,h:.1}],quote:'selected words',side:props.side})}>select {props.side}</button>;
}}));
const paper:Paper={id:'paper',title:'Example',authors:'Author',imported_at:0,updated_at:0,favorite:false,read_status:'unread',deleted:false,notes:'',categories:[],tags:[],versions:[{id:'src',paper_id:'paper',kind:'source',sha256:'x',rel_path:'x',pages:10,bytes:1,lang:'en',created_at:0},{id:'trans',paper_id:'paper',kind:'translated',sha256:'y',rel_path:'y',pages:10,bytes:1,lang:'zh',created_at:1}]};
// 局部译文：只译源第 3–5 页（page_map 为 0-based 源页索引），译文自身共 3 页。
const scopedPaper:Paper={...paper,versions:[...paper.versions,{id:'trans-partial',paper_id:'paper',kind:'translated',sha256:'z',rel_path:'z',pages:3,bytes:1,lang:'zh',created_at:2,task_pages:'3-5',page_map:[2,3,4]}]};
beforeEach(()=>{
  vi.clearAllMocks();panes.current={};
  // Most cases exercise explicit annotation and translation commands.
  localStorage.setItem('moonlight-auto-translate-selection','0');
  localStorage.setItem('moonlight-selection-toolbar','1');
  mocks.textStatus.mockResolvedValue({indexed_pages:1,pages:10});mocks.blocks.mockResolvedValue([]);
  mocks.listJobs.mockResolvedValue([]);mocks.aiHistory.mockResolvedValue([]);mocks.aiPreferences.mockResolvedValue({provider:'codex'});mocks.aiAction.mockResolvedValue({});mocks.startTranslate.mockResolvedValue({job_id:'job-1'});
  mocks.zoteroFiles.mockResolvedValue([]);
  mocks.pdf.mockImplementation((_id,kind,version)=>Promise.resolve({bytes:new Uint8Array([1]),versionId:version || (kind==='source'?'src':'trans'),pages:10}));
  mocks.annotations.mockResolvedValue([]);mocks.addAnnotation.mockResolvedValue({id:'a'});mocks.setBlocks.mockResolvedValue({});mocks.aiRun.mockResolvedValue({answer:'answer',sources:[]});mocks.onEvent.mockReturnValue(()=>{});
  mocks.setReadingPosition.mockResolvedValue({ok:true});
  mocks.translateText.mockResolvedValue({text:'译文内容'});mocks.quickExplain.mockResolvedValue({answer:'释义内容',sources:[]});
  mocks.updatePaper.mockImplementation(async(_id:string,fields:Record<string,unknown>)=>({...paper,notes:String(fields.notes??paper.notes),updated_at:paper.updated_at+1}));
  mocks.getPaper.mockImplementation(async()=>({...paper,updated_at:paper.updated_at+1}));
  mocks.onFlushDrafts.mockReturnValue(()=>undefined);
  localStorage.removeItem('moonlight-note-draft:paper');
  localStorage.removeItem('pos:paper');
  mocks.updateAnnotation.mockResolvedValue({});mocks.saveText.mockResolvedValue({saved:true});mocks.deleteAnnotation.mockResolvedValue({});
  mocks.aiDigest.mockResolvedValue({markdown:'## 一句话总结\n用缓存层解决显存瓶颈 [p.2]',generated_at:1,model:'test'});
  mocks.searchBlocks.mockResolvedValue([]);mocks.claimVerify.mockResolvedValue({verdict:'supported',answer:'原文支持该说法 [1]。',sources:[]});
  mocks.resolveReference.mockResolvedValue({title:'Resolved paper',authors:'A. Author',year:'2024',venue:'NeurIPS',abstract:'We present a method that improves throughput and reduces memory use.',citation_count:42,citation_source:'Crossref',citation_url:'https://doi.org/10.1000/example'});
  mocks.exportPdf.mockResolvedValue({saved:true,path:'/tmp/Example-译文.pdf'});mocks.revealVersion.mockResolvedValue({ok:true});mocks.appendNote.mockImplementation(async(_id:string,text:string)=>({...paper,notes:`${paper.notes}${text}`}));mocks.exportAnnotatedPdf.mockResolvedValue({saved:true,path:'/tmp/Example-批注.pdf',count:2});mocks.translationAction.mockImplementation(async(action:string)=>action==='status'?{presets:[],qa_preset_id:''}:{});
});
const mount=()=>render(<Reader paper={paper} onBack={vi.fn()} onChanged={vi.fn()} onToast={vi.fn()}/>);
describe('reader regression',()=>{
  it('opens and activates the cited sidebar rows without moving the main PDF', async () => {
    mount();
    await screen.findByText('select source');
    await waitFor(() => expect(panes.current.sourceApi).toBeTruthy());
    const pane = panes.current.sourceApi;
    pane.extractReferences = vi.fn().mockResolvedValue([
      { id: 'r12', number: '12', text: 'The cited paper', page: 8, x: 60, y: 230, destinations: ['cite.example'] },
      { id: 'r13', number: '13', text: 'A second cited paper', page: 8, x: 60, y: 260, destinations: [] },
    ]);
    pane.goTo.mockClear();
    await act(async () => {
      await panes.current.source.onInternalLink(8, 0.25, { x: 200, y: 300 }, { page: 8, fraction: 0.25, name: 'cite.example' });
    });
    const panel = await screen.findByRole('region', { name: '参考文献' });
    expect(within(panel).getByText('The cited paper').closest('li')?.classList.contains('on')).toBe(true);
    expect(pane.goTo).not.toHaveBeenCalled();
    pane.goTo.mockClear();
    await act(async () => {
      await panes.current.source.onTextReference({ kind: 'citation', label: '[12–13]', number: '12–13', queries: ['[12]', '[13]'], text: '[12–13]', index: 0, length: 7 });
    });
    expect(within(panel).getByText('A second cited paper').closest('li')?.classList.contains('on')).toBe(true);
    expect(pane.goTo).not.toHaveBeenCalled();
    expect(pane.renderRegion).not.toHaveBeenCalled();
    fireEvent.click(within(panel).getAllByRole('button', { name: '翻译引用' })[0]);
    await waitFor(() => expect(mocks.translateText).toHaveBeenCalledWith('The cited paper', expect.any(String)));
    expect(await within(panel).findByText('译文内容')).toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { name: /The cited paper/ }));
    expect(pane.goTo).toHaveBeenCalledWith(8, 0, undefined);
  });

  it('shows citation count, translates an English abstract, and offers academic search when resolution fails', async () => {
    mount();
    await screen.findByText('select source');
    const pane = panes.current.sourceApi;
    pane.extractReferences = vi.fn().mockResolvedValue([{ id: 'r5', number: '5', text: 'A paper about efficient training', page: 8, x: 60, y: 230, destinations: [] }]);
    await act(async () => { await panes.current.source.onTextReference({ kind: 'citation', label: '[5]', number: '5', queries: ['[5]'], text: '[5]', index: 0, length: 3 }); });
    const panel = await screen.findByRole('region', { name: '参考文献' });
    await waitFor(() => expect(mocks.resolveReference).toHaveBeenCalled());
    expect(within(panel).getByText(/引用量 42/)).toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { name: '翻译摘要' }));
    await waitFor(() => expect(mocks.translateText).toHaveBeenCalledWith(expect.stringContaining('We present a method'), expect.any(String)));
    expect(await within(panel).findByText('译文内容')).toBeTruthy();

    mocks.resolveReference.mockRejectedValueOnce(new Error('Crossref 未找到与该标题完全一致的条目'));
    await act(async () => { await panes.current.source.onTextReference({ kind: 'citation', label: '[5]', number: '5', queries: ['[5]'], text: '[5]', index: 0, length: 3 }); });
    const scholar = await within(panel).findByRole('link', { name: 'Google Scholar' });
    expect((scholar as HTMLAnchorElement).href).toContain('scholar.google.com/scholar?q=');
    expect(within(panel).getByRole('link', { name: 'Semantic Scholar' })).toBeTruthy();
  });

  it('renders large citation counts with separators and an OpenAlex source link', async () => {
    mocks.resolveReference.mockResolvedValueOnce({title:'Highly cited paper',authors:'A. Author',year:'2024',venue:'Nature',abstract:'We present a method that improves throughput and reduces memory use.',citation_count:13599,citation_source:'OpenAlex',citation_url:'https://openalex.org/W4387321091'});
    mount();
    await screen.findByText('select source');
    const pane = panes.current.sourceApi;
    pane.extractReferences = vi.fn().mockResolvedValue([{ id: 'r6', number: '6', text: 'A highly cited paper', page: 8, x: 60, y: 230, destinations: [] }]);
    await act(async () => { await panes.current.source.onTextReference({ kind: 'citation', label: '[6]', number: '6', queries: ['[6]'], text: '[6]', index: 0, length: 3 }); });
    const panel = await screen.findByRole('region', { name: '参考文献' });
    await waitFor(() => expect(mocks.resolveReference).toHaveBeenCalled());
    const badge = await within(panel).findByText('引用量 13,599 · OpenAlex');
    expect(badge.className).toContain('bibliography-citation-badge');
    const link = within(panel).getByRole('link', { name: '查看引用数据' });
    expect((link as HTMLAnchorElement).href).toBe('https://openalex.org/W4387321091');
  });

  it('shows a muted badge and quick Google Scholar link when citation count is missing', async () => {
    mocks.resolveReference.mockResolvedValueOnce({title:'Uncounted paper',authors:'A. Author',year:'2024',venue:'NeurIPS',abstract:'We present a method that improves throughput and reduces memory use.',citation_count:null,citation_source:null,citation_url:null});
    mount();
    await screen.findByText('select source');
    const pane = panes.current.sourceApi;
    pane.extractReferences = vi.fn().mockResolvedValue([{ id: 'r7', number: '7', text: 'An uncounted paper', page: 8, x: 60, y: 230, destinations: [] }]);
    await act(async () => { await panes.current.source.onTextReference({ kind: 'citation', label: '[7]', number: '7', queries: ['[7]'], text: '[7]', index: 0, length: 3 }); });
    const panel = await screen.findByRole('region', { name: '参考文献' });
    await waitFor(() => expect(mocks.resolveReference).toHaveBeenCalled());
    const badge = await within(panel).findByText('引用量暂未收录');
    expect(badge.className).toContain('muted');
    const link = within(panel).getByRole('link', { name: '去 Google Scholar 查看' });
    expect((link as HTMLAnchorElement).href).toContain('scholar.google.com/scholar?q=');
  });

  it('matches author–year citations to an unnumbered bibliography row without moving the main PDF', async () => {
    mount();
    await screen.findByText('select source');
    const pane = panes.current.sourceApi;
    pane.extractReferences = vi.fn().mockResolvedValue([
      { id: 'wang-2019', number: '', text: 'Wang, Y. et al. 2019. A cited paper.', page: 8, fraction: .42 },
    ]);
    pane.goTo.mockClear();
    await act(async () => {
      await panes.current.source.onTextReference({
        kind: 'citation', label: '(Wang et al., 2019)', number: '2019', queries: [],
        text: '(Wang et al., 2019)', index: 0, length: 19, citationAuthor: 'Wang', citationYear: '2019',
      });
    });
    const panel = await screen.findByRole('region', { name: '参考文献' });
    expect(within(panel).getByText('Wang, Y. et al. 2019. A cited paper.').closest('li')?.classList.contains('on')).toBe(true);
    expect(pane.goTo).not.toHaveBeenCalled();
  });

  it('prioritises the first-author row for author–year citations and jumps from 定位原文', async () => {
    mount();
    await screen.findByText('select source');
    const pane = panes.current.sourceApi;
    const firstAuthorText = 'Ruizhe Wang, Yeyun Gong, Peng Cheng. Optimizing large language model training using fp4 quantization, 2025.';
    const coAuthorText = 'Alice Smith, Ruizhe Wang, and Bob Jones. Another efficient training paper, 2025.';
    pane.extractReferences = vi.fn().mockResolvedValue([
      { id: 'wang-first', number: '', text: firstAuthorText, page: 8, fraction: .5, destinations: [] },
      { id: 'wang-coauthor', number: '', text: coAuthorText, page: 8, fraction: .7, destinations: [] },
    ]);
    pane.goTo.mockClear();
    await act(async () => {
      await panes.current.source.onTextReference({
        kind: 'citation', label: '(Wang et al., 2025)', number: '2025', queries: [],
        text: '(Wang et al., 2025)', index: 0, length: 19, citationAuthor: 'Wang', citationYear: '2025',
      });
    });
    const panel = await screen.findByRole('region', { name: '参考文献' });
    expect(within(panel).getByText(firstAuthorText).closest('li')?.classList.contains('on')).toBe(true);
    expect(within(panel).getByText(coAuthorText).closest('li')?.classList.contains('on')).toBe(false);
    fireEvent.click(within(within(panel).getByText(firstAuthorText).closest('li') as HTMLElement).getByRole('button', { name: '定位原文' }));
    expect(pane.goTo).toHaveBeenCalledWith(8, .5, undefined);
  });

  it('opens a captured paper’s web sources from the reader without a PDF and from its metadata editor',async()=>{
    const urls = ['https://example.org/article', 'http://example.org/list', 'file:///private.pdf'];
    render(<Reader paper={{...paper,versions:[],source_urls:urls}} onBack={vi.fn()} onChanged={vi.fn()} onToast={vi.fn()}/>);
    const assertLinks = (section: HTMLElement) => {
      const links = within(section).getAllByRole<HTMLAnchorElement>('link');
      expect(links.map((link) => link.href)).toEqual(urls.slice(0, 2));
      expect(links.every((link) => link.target === '_blank')).toBe(true);
    };
    assertLinks(await screen.findByRole('region', {name:'论文来源网页'}));
    fireEvent.click(screen.getByRole('button', {name:'编辑资料'}));
    const editor = await screen.findByRole('dialog', {name:'编辑论文资料'});
    assertLinks(within(editor).getByRole('region', {name:'论文来源网页'}));
  });
  it('shows migrated notes in the live note editor for a metadata-only item',async()=>{
    mocks.zoteroFiles.mockResolvedValue([{id:'missing',title:'Uncached.pdf',content_type:'application/pdf',status:'missing'}]);
    render(<Reader paper={{...paper,versions:[],notes:'Migrated standalone note'}} onBack={vi.fn()} onChanged={vi.fn()} onToast={vi.fn()}/>);
    await screen.findByLabelText('整篇阅读笔记');
    expect((screen.getByLabelText('整篇阅读笔记') as HTMLTextAreaElement).value).toBe('Migrated standalone note');
    expect(screen.getByText('Uncached.pdf')).toBeTruthy();
    expect(mocks.pdf).not.toHaveBeenCalled();
  });
  it('reads a secondary PDF and binds AI and annotations to that version',async()=>{
    const multi={...paper,versions:[...paper.versions,{...paper.versions[0],id:'supplement',created_at:2}]};
    render(<Reader paper={multi} onBack={vi.fn()} onChanged={vi.fn()} onToast={vi.fn()}/>);
    await screen.findByText('select source');
    fireEvent.change(screen.getByLabelText('原文附件'),{target:{value:'supplement'}});
    await waitFor(()=>expect(panes.current.source.annotations).toBeTruthy());
    await waitFor(()=>expect((screen.getByLabelText('原文附件') as HTMLSelectElement).value).toBe('supplement'));
    fireEvent.click(screen.getByText('select source'));
    fireEvent.click(screen.getByText('黄色高亮'));
    await waitFor(()=>expect(mocks.addAnnotation).toHaveBeenCalled());
    expect(mocks.addAnnotation.mock.calls[0][0].version_id).toBe('supplement');
    fireEvent.click(screen.getByText('阅读助手'));
    fireEvent.click(screen.getByText('总结本页'));
    await waitFor(()=>expect(mocks.aiRun).toHaveBeenCalled());
    expect(mocks.aiRun.mock.calls[0][0].version_id).toBe('supplement');
    const translateButton = screen.getByText(/重新翻译|翻译全文/) as HTMLButtonElement;
    expect(translateButton.disabled).toBe(false);
  });
  it('saves translated highlights with their actual document version',async()=>{
    mount();fireEvent.click(await screen.findByText('select translated'));
    fireEvent.click(screen.getByText('黄色高亮'));
    await waitFor(()=>expect(mocks.addAnnotation).toHaveBeenCalled());
    expect(mocks.addAnnotation.mock.calls[0][0]).toMatchObject({page:2,version_kind:'translated',version_id:'trans'});
  });
  it('uses zero-based block pages and summary page consistently',async()=>{
    mount();await screen.findByText('select source');
    panes.current.source.onBlocks(2,[{bbox:[1,2,3,4],text:'page three'}]);
    expect(mocks.setBlocks).toHaveBeenCalledWith('paper','src',2,expect.any(Array));
    fireEvent.click(screen.getByText('select source'));
    panes.current.source.onScrollFraction(3,0.2);
    fireEvent.click(screen.getByText('阅读助手'));
    fireEvent.click(screen.getByText('总结本页'));
    await waitFor(()=>expect(mocks.aiRun).toHaveBeenCalled());
    expect(mocks.aiRun.mock.calls[0][0].page).toBe(2);
  });
  it('restores the server-backed reading position and persists page turns',async()=>{
    const restored={...paper,last_read_page:6,last_read_fraction:.4,last_read_mode:'source'};
    const view=render(<Reader paper={restored} onBack={vi.fn()} onChanged={vi.fn()} onToast={vi.fn()}/>);
    await screen.findByText('select source');
    // Zero-based page 6 + fraction .4 resumes as one-based page 7, and the
    // stored mode wins over the implicit "dual when a translation exists".
    expect(panes.current.sourceApi.goTo).toHaveBeenCalledWith(7,.4);
    act(()=>{panes.current.source.onScrollFraction(3,.2);});
    await waitFor(()=>expect(mocks.setReadingPosition).toHaveBeenCalledWith('paper',2,.2,'source','src'),{timeout:2000});
    // The legacy localStorage copy must be gone for good.
    expect(localStorage.getItem('pos:paper')).toBeNull();
    view.unmount();
    expect(localStorage.getItem('pos:paper')).toBeNull();
  });
  it('reopens the last read attachment and restores each attachment position independently', async () => {
    const multi: Paper = {
      ...paper,
      versions: [...paper.versions, { ...paper.versions[0], id: 'supplement', created_at: 2 }],
      last_read_version_id: 'supplement', last_read_page: 7,
      reading_positions: [
        { version_id: 'src', page: 2, fraction: .2, mode: 'source', read_at: 10 },
        { version_id: 'supplement', page: 7, fraction: .6, mode: 'source', read_at: 20 },
      ],
    };
    render(<Reader paper={multi} onBack={vi.fn()} onChanged={vi.fn()} onToast={vi.fn()}/>);
    const attachment = await screen.findByLabelText('原文附件');
    expect(attachment).toHaveProperty('value', 'supplement');
    expect(panes.current.sourceApi.goTo).toHaveBeenCalledWith(8, .6);
    act(() => panes.current.source.onScrollFraction(6, .4));
    fireEvent.change(attachment, { target: { value: 'src' } });
    await waitFor(() => expect(attachment).toHaveProperty('value', 'src'));
    expect(panes.current.sourceApi.goTo).toHaveBeenCalledWith(3, .2);
    expect(mocks.setReadingPosition).toHaveBeenCalledWith('paper', 5, .4, 'source', 'supplement');
    fireEvent.change(attachment, { target: { value: 'supplement' } });
    await waitFor(() => expect(attachment).toHaveProperty('value', 'supplement'));
    expect(panes.current.sourceApi.goTo).toHaveBeenCalledWith(6, .4);
  });
  it('keeps AI and copy actions available after an area (marquee) selection',async()=>{
    render(<Reader paper={paper} onBack={vi.fn()} onChanged={vi.fn()} onToast={vi.fn()}/>);
    await screen.findByText('select source');
    act(()=>{panes.current.source.onAreaSelect({page:3,rects:[{x:.1,y:.1,w:.2,h:.2}],quote:'figure caption',areaText:'figure caption',side:'source',area:true,imageDataUrl:'data:image/png;base64,AAAA'});});
    const ask=await screen.findByLabelText('AI 解读图表');
    expect(screen.getByLabelText('复制选区文本')).toHaveProperty('disabled',false);
    expect(within(screen.getByRole('dialog', {name:'选区操作'})).queryByText('翻译')).toBeNull();
    fireEvent.click(ask);
    await waitFor(()=>expect(mocks.quickExplain).toHaveBeenCalled());
    expect(mocks.quickExplain.mock.calls[0][0]).toMatchObject({paper_id:'paper',image_data_url:'data:image/png;base64,AAAA'});
    expect(String(mocks.quickExplain.mock.calls[0][0].question)).toContain('解读这个框选区域');
    expect(await screen.findByText('多模态解读')).toBeTruthy();
  });
  it('applies a committed pinch scale through the existing zoom pipeline',async()=>{
    mount();await screen.findByText('select source');
    act(()=>{panes.current.source.onPinchScale(2.4,{clientX:120,clientY:240});});
    await waitFor(()=>expect(panes.current.source.scale).toBe(2.4));
    expect(panes.current.sourceApi.prepareZoom).toHaveBeenCalledWith({clientX:120,clientY:240});
  });
  it('does not synchronize in response to programmatic page callbacks',async()=>{
    mount();await screen.findByText('select source');
    expect(panes.current.source.onPageChange).toBeUndefined();
    expect(panes.current.translated.onPageChange).toBeUndefined();
  });
  it('finds text in the document with Ctrl+F and jumps to a match',async()=>{
    mount();await screen.findByText('select source');
    fireEvent.keyDown(window,{key:'f',ctrlKey:true});
    const input=await screen.findByLabelText('文内查找关键词');
    fireEvent.change(input,{target:{value:'memory'}});
    fireEvent.keyDown(input,{key:'Enter'});
    await waitFor(()=>expect(panes.current.sourceApi.find).toHaveBeenCalledWith('memory',expect.any(Object)));
    await waitFor(()=>expect(panes.current.sourceApi.goTo).toHaveBeenCalledWith(2,0,[1,2,3,4]));
    expect(await screen.findByText('1/1')).toBeTruthy();
  });
  it('ignores results for a query replaced during the debounce',async()=>{
    const {container}=mount();
    await screen.findByText('select source');
    let resolveOld!: (matches:{page:number;bbox:number[]}[])=>void;
    let oldSignal:AbortSignal|undefined;
    panes.current.sourceApi.find.mockImplementationOnce((_term:string,options:{signal:AbortSignal})=>new Promise((resolve)=>{oldSignal=options.signal;resolveOld=resolve;}));
    fireEvent.keyDown(window,{key:'f',ctrlKey:true});
    const input=await screen.findByLabelText('文内查找关键词');
    fireEvent.change(input,{target:{value:'old term'}});
    fireEvent.keyDown(input,{key:'Enter'});
    fireEvent.change(input,{target:{value:'new term'}});
    expect(oldSignal?.aborted).toBe(true);
    await act(async()=>resolveOld([{page:9,bbox:[1,2,3,4]}]));
    expect(panes.current.sourceApi.goTo).not.toHaveBeenCalledWith(9,0,expect.any(Array));
    expect(container.querySelector('.find-count .spin')).toBeNull();
    await waitFor(()=>expect(panes.current.sourceApi.find).toHaveBeenCalledWith('new term',expect.any(Object)));
  });
  it('reopens the same search hit in an existing tab and searches the explicitly linked source',async()=>{
    const props={paper,initialPage:3,initialSearch:'显存瓶颈',initialVersionId:'src',onBack:vi.fn(),onChanged:vi.fn(),onToast:vi.fn()};
    const view=render(<Reader {...props} jumpId={1}/>);
    await screen.findByLabelText('文内查找关键词');
    await waitFor(()=>expect(panes.current.sourceApi.find).toHaveBeenCalledWith('显存瓶颈',expect.any(Object)));
    expect(panes.current.translatedApi.find).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'关闭查找'}));
    view.rerender(<Reader {...props} jumpId={2}/>);
    expect((await screen.findByLabelText('文内查找关键词') as HTMLInputElement).value).toBe('显存瓶颈');
    expect(mocks.pdf.mock.calls.filter(([,kind])=>kind==='source')).toHaveLength(1);
  });
  it('binds Ctrl-wheel zoom after the PDF viewport mounts',async()=>{
    const view=mount();
    await screen.findByText('select source');
    const previous=panes.current.source.scale;
    const wheel=new WheelEvent('wheel',{bubbles:true,cancelable:true,ctrlKey:true,deltaY:-120,clientX:40,clientY:50});
    act(()=>{view.container.querySelector('.panes')!.dispatchEvent(wheel);});
    expect(wheel.defaultPrevented).toBe(true);
    expect(panes.current.source.scale).toBeGreaterThan(previous);
    expect(panes.current.sourceApi.prepareZoom).toHaveBeenCalledWith({clientX:40,clientY:50});
  });
  it('retries an unreadable translation and preserves the selected history after a paper refresh',async()=>{
    const versions=[...paper.versions,{...paper.versions[1],id:'old-trans',created_at:0}];
    let attempts=0;
    mocks.pdf.mockImplementation(async(_id,kind,version)=>{
      if (version==='old-trans' && ++attempts===1) throw new Error('临时读取失败');
      return {bytes:new Uint8Array([1]),versionId:version || (kind==='source'?'src':'trans'),pages:10};
    });
    const props={paper:{...paper,versions},onBack:vi.fn(),onChanged:vi.fn(),onToast:vi.fn()};
    const view=render(<Reader {...props}/>);
    await screen.findByText('select translated');
    fireEvent.change(screen.getByLabelText('译文版本'),{target:{value:'old-trans'}});
    expect(await screen.findByText(/打开译文失败：临时读取失败/)).toBeTruthy();
    expect(screen.queryByText('select translated')).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'重新打开译文'}));
    await screen.findByText('select translated');
    view.rerender(<Reader {...props} paper={{...props.paper,versions:[...versions],updated_at:2}}/>);
    expect((screen.getByLabelText('译文版本') as HTMLSelectElement).value).toBe('old-trans');
    expect(attempts).toBe(2);
  });
  it('loads the PDF outline beside the pages',async()=>{
    mount();await screen.findByText('select source');
    fireEvent.click(screen.getByRole('button',{name:'目录与页面导航'}));
    await screen.findByText('Introduction');
    expect(panes.current.sourceApi.getOutline).toHaveBeenCalled();
    fireEvent.click(screen.getByText('Motivation'));
    expect(panes.current.sourceApi.goTo).toHaveBeenCalledWith(2,.1,undefined);
  });
  it('searches the translated pane when it is the active side',async()=>{
    mount();await screen.findByText('select translated');
    fireEvent.click(screen.getByText('select translated'));
    fireEvent.keyDown(window,{key:'f',ctrlKey:true});
    const input=await screen.findByLabelText('文内查找关键词');
    fireEvent.change(input,{target:{value:'显存'}});
    fireEvent.keyDown(input,{key:'Enter'});
    await waitFor(()=>expect(panes.current.translatedApi.find).toHaveBeenCalled());
    expect(panes.current.sourceApi.find).not.toHaveBeenCalled();
  });
  it('persists translated text blocks so cross-language retrieval can use them',async()=>{
    mount();await screen.findByText('select translated');
    act(()=>{panes.current.translated.onBlocks(2,[{bbox:[1,2,3,4],text:'译文段落'}]);});
    await waitFor(()=>expect(mocks.setBlocks).toHaveBeenCalledWith('paper','trans',2,expect.any(Array)));
  });
  it('starts a translation for the selected supplementary source attachment',async()=>{
    const multi={...paper,versions:[...paper.versions,{...paper.versions[0],id:'supplement',created_at:2}]};
    render(<Reader paper={multi} onBack={vi.fn()} onChanged={vi.fn()} onToast={vi.fn()}/>);
    await screen.findByText('select source');
    fireEvent.change(screen.getByLabelText('原文附件'),{target:{value:'supplement'}});
    await waitFor(()=>expect((screen.getByLabelText('原文附件') as HTMLSelectElement).value).toBe('supplement'));
    fireEvent.click(await screen.findByText(/翻译全文|重新翻译/));
    await waitFor(()=>expect(mocks.startTranslate).toHaveBeenCalledWith('paper',undefined,'supplement',false));
  });
  it('opens the new translation when completion arrives before the start reply', async () => {
    let listener: ((event: JobEvent) => void) | undefined;
    mocks.onEvent.mockImplementation((callback: (event: JobEvent) => void) => {
      listener = callback;
      return () => { if (listener === callback) listener = undefined; };
    });
    mocks.startTranslate.mockImplementationOnce(async () => {
      listener?.({ event: 'job', jobId: 'job-1', status: 'completed', outputVersionId: 'trans' });
      return { job_id: 'job-1' };
    });
    const initial = { ...paper, versions: [paper.versions[0]], reading_mode: 'source' as const };
    const refreshed = { ...paper, updated_at: 1 };
    mocks.getPaper.mockResolvedValueOnce(refreshed);
    const onChanged = vi.fn();
    const onToast = vi.fn();
    const view = render(<Reader paper={initial} onBack={vi.fn()} onChanged={onChanged} onToast={onToast} />);
    await screen.findByText('select source');
    fireEvent.click(screen.getByRole('button', { name: '翻译全文' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith(refreshed));
    view.rerender(<Reader paper={refreshed} onBack={vi.fn()} onChanged={onChanged} onToast={onToast} />);
    await screen.findByText('select translated');
    expect(screen.getByText('select source')).toBeTruthy();
    expect(onToast).toHaveBeenCalledWith('译文已生成');
  });
  it('synchronizes dual-pane scrolling by the nearest paragraph instead of raw fractions',async()=>{
    mocks.blocks.mockImplementation(async(_paper:string,version:string)=>version==='src'
      ? [{id:'b1',page:2,block_index:0,kind:'text',bbox:[0,10,120,30],text:'source first'},{id:'b2',page:2,block_index:1,kind:'text',bbox:[0,80,120,100],text:'source second'}]
      : [{id:'t1',page:2,block_index:0,kind:'text',bbox:[0,12,130,34],text:'译文第一段'}]);
    mount();await screen.findByText('select source');
    panes.current.source.onScrollFraction(3,0.1);
    await waitFor(()=>expect(panes.current.translatedApi.goTo).toHaveBeenCalled());
    const calls=panes.current.translatedApi.goTo.mock.calls;
    const last=calls[calls.length-1];
    expect(last[0]).toBe(3);
    expect(last[1]).toBeLessThan(0.05);
  });
  it('applies fit-width to the active pane and keeps the zoom mode responsive',async()=>{
    mount();await screen.findByText('select source');
    // Batch G3: the reader already opens in fit-width, so the capsule is pressed.
    const fitButton=screen.getByRole('button',{name:'一键适应页宽'});
    expect(fitButton.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('适配页宽')).toBeTruthy();
    fireEvent.click(fitButton);
    await waitFor(()=>expect(panes.current.sourceApi.fit).toHaveBeenCalledWith('width'));
    await waitFor(()=>expect(panes.current.source.scale).toBe(1.2));
  });
  it('fits dual panes to the narrower column and keeps the index capsule out of the header',async()=>{
    mount();await screen.findByText('select translated');
    // A healthy, already-indexed PDF must not park “已索引 x/y” in the top bar.
    expect(document.querySelector('.parse-status')).toBeNull();
    panes.current.sourceApi.fit.mockReturnValue(1.35);
    panes.current.translatedApi.fit.mockReturnValue(0.85);
    // Leave fit-width, then ask for it again: the dual measurement must pick min().
    fireEvent.change(screen.getByLabelText('缩放比例'),{target:{value:'2'}});
    await waitFor(()=>expect(panes.current.source.scale).toBe(2));
    fireEvent.click(screen.getByRole('button',{name:'一键适应页宽'}));
    await waitFor(()=>expect(panes.current.source.scale).toBe(0.85));
  });
  it('fits the translated pane in translated-only mode even though the source pane is unmounted',async()=>{
    mount();await screen.findByText('select source');
    fireEvent.click(screen.getByRole('button',{name:'译文'}));
    await waitFor(()=>expect(screen.queryByText('select source')).toBeNull());
    panes.current.translatedApi.fit.mockReturnValue(0.92);
    fireEvent.change(screen.getByLabelText('缩放比例'),{target:{value:'2'}});
    await waitFor(()=>expect(panes.current.translated.scale).toBe(2));
    panes.current.translatedApi.fit.mockClear();
    fireEvent.click(screen.getByRole('button',{name:'一键适应页宽'}));
    // Regression: translatedFit used to be measured only in "dual" mode, so the
    // 适配页宽 button was a no-op in pure 译文 mode.
    await waitFor(()=>expect(panes.current.translatedApi.fit).toHaveBeenCalledWith('width'));
    await waitFor(()=>expect(panes.current.translated.scale).toBe(0.92));
  });
  it('aligns a source paragraph with its translated counterpart in dual mode',async()=>{
    mocks.blocks.mockImplementation(async(_paper:string,version:string)=>version==='src'
      ? [{id:'b1',page:2,block_index:0,kind:'text',bbox:[0,10,120,30],text:'source first'},{id:'b2',page:2,block_index:1,kind:'text',bbox:[0,80,120,100],text:'source second'}]
      : [{id:'t1',page:2,block_index:0,kind:'text',bbox:[0,12,130,34],text:'译文第一段'}]);
    mount();await screen.findByText('select source');
    panes.current.source.onScrollFraction(3,0.2);
    await waitFor(()=>expect(mocks.blocks).toHaveBeenCalledWith('paper','trans',2));
    await new Promise((resolve)=>setTimeout(resolve,60));
    act(()=>{panes.current.source.onParagraphPoint({page:3,x:10,y:20},'click');});
    await waitFor(()=>expect(panes.current.source.alignedBox).toEqual({page:3,bbox:[0,10,120,30]}));
    expect(panes.current.translated.alignedBox).toEqual({page:3,bbox:[0,12,130,34]});
  });
  it('offers current page, custom range and full-text translation before any translation exists',async()=>{
    const untranslated={...paper,versions:[paper.versions[0]]};
    render(<Reader paper={untranslated} onBack={vi.fn()} onChanged={vi.fn()} onToast={vi.fn()}/>);
    await screen.findByText('select source');
    fireEvent.click(screen.getByLabelText('翻译选项'));
    expect(await screen.findByText('只翻译当前页（第 1 页）')).toBeTruthy();
    fireEvent.click(screen.getByText('翻译指定页码范围…'));
    fireEvent.change(screen.getByLabelText('翻译页码范围'),{target:{value:'1-3, 5'}});
    fireEvent.click(screen.getByText('开始'));
    await waitFor(()=>expect(mocks.startTranslate).toHaveBeenCalledWith('paper','1-3, 5','src',false));
  });
  it('rejects an invalid custom translation range without starting a job',async()=>{
    mount();await screen.findByText('select source');
    fireEvent.click(screen.getByLabelText('翻译选项'));
    fireEvent.click(screen.getByText('翻译指定页码范围…'));
    fireEvent.change(screen.getByLabelText('翻译页码范围'),{target:{value:'9-3'}});
    fireEvent.click(screen.getByText('开始'));
    expect((await screen.findByRole('alert')).textContent).toContain('起始页不大于结束页');
    expect(mocks.startTranslate).not.toHaveBeenCalled();
  });
  it('returns to one-finger scrolling after a one-shot marquee',async()=>{
    mount();await screen.findByText('select source');
    fireEvent.click(screen.getByLabelText('框选模式'));
    await waitFor(()=>expect(panes.current.source.areaMode).toBe(true),{timeout:1500});
    act(()=>{panes.current.source.onAreaSelect({page:3,rects:[{x:.1,y:.1,w:.2,h:.2}],quote:'figure',side:'source',area:true});});
    await waitFor(()=>expect(panes.current.source.areaMode).toBe(false));
  });
  it('keeps drawing when a double tap locks the continuous marquee and Esc exits',async()=>{
    mount();await screen.findByText('select source');
    fireEvent.click(screen.getByLabelText('框选模式'));
    fireEvent.click(screen.getByLabelText('框选模式'));
    await waitFor(()=>expect(panes.current.source.areaMode).toBe(true));
    expect(screen.getByLabelText('连续框选已锁定')).toBeTruthy();
    act(()=>{panes.current.source.onAreaSelect({page:3,rects:[{x:.1,y:.1,w:.2,h:.2}],quote:'figure',side:'source',area:true});});
    await waitFor(()=>expect(panes.current.source.areaMode).toBe(true));
    fireEvent.keyDown(window,{key:'Escape'});
    await waitFor(()=>expect(panes.current.source.areaMode).toBe(false));
  });
  it('shows the selected text and its translation together in the sidebar without writing chat history',async()=>{
    mount();await screen.findByText('select source');
    fireEvent.click(screen.getByText('笔记'));
    fireEvent.click(screen.getByText('select source'));
    fireEvent.click(screen.getByTitle(/在侧栏翻译选段/));
    expect(await screen.findByRole('region', {name:'选段翻译'})).toBeTruthy();
    expect(await screen.findByText('译文内容')).toBeTruthy();
    expect(mocks.translateText).toHaveBeenCalledWith('selected words',expect.any(String));
    expect(screen.queryByLabelText('整篇阅读笔记')).toBeNull();
    expect(document.querySelector('.quick-answer')).toBeNull();
    expect(mocks.aiRun).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('存入高亮批注'));
    await waitFor(()=>expect(mocks.addAnnotation).toHaveBeenCalledWith(expect.objectContaining({quote:'selected words',comment:'译文内容'})));
  });
  it('offers Codex for questions without changing the translation preset',async()=>{
    mocks.aiPreferences.mockResolvedValue({provider:'api',model:'codex-mini'});
    mount();
    await screen.findByText('select source');
    fireEvent.click(screen.getByRole('button',{name:'AI 问答模型'}));
    fireEvent.click(screen.getByRole('button',{name:'Codex 账号额度'}));
    await waitFor(()=>expect(mocks.aiAction).toHaveBeenCalledWith('configure',{provider:'codex',model:'codex-mini'}));
    await waitFor(()=>expect(screen.getByRole('button',{name:'AI 问答模型'}).textContent).toContain('Codex'));
    expect(mocks.translationAction).not.toHaveBeenCalledWith('setRolePreset',expect.anything());
    fireEvent.click(screen.getByText('select source'));
    fireEvent.click(screen.getByRole('button',{name:'在侧栏翻译选段'}));
    expect(await screen.findByText('译文内容')).toBeTruthy();
    expect(mocks.translateText).toHaveBeenCalledWith('selected words',expect.any(String));
  });
  it('uses an ephemeral explain call for the in-place explanation bubble',async()=>{    mount();await screen.findByText('select source');
    fireEvent.click(screen.getByText('select source'));
    fireEvent.click(screen.getByTitle('AI 就地解释选段'));
    await waitFor(()=>expect(mocks.quickExplain).toHaveBeenCalled());
    expect(mocks.quickExplain.mock.calls[0][0]).toMatchObject({paper_id:'paper',page:2,kind:'explain',include_history:false});
    expect(await screen.findByText('释义内容')).toBeTruthy();
  });
  it('autosaves the whole-paper Markdown note after the 600ms debounce',async()=>{
    mount();await screen.findByText('select source');
    fireEvent.click(screen.getByText('笔记'));
    const editor=screen.getByLabelText('整篇阅读笔记');
    vi.useFakeTimers();
    try {
      fireEvent.change(editor,{target:{value:'# 结论\n值得复现'}});
      expect(mocks.updatePaper).not.toHaveBeenCalled();
      await act(async()=>{await vi.advanceTimersByTimeAsync(650);});
      expect(mocks.updatePaper).toHaveBeenCalledWith('paper',{notes:'# 结论\n值得复现'},0,'');
    } finally { vi.useRealTimers(); }
    expect(await screen.findByText('已保存')).toBeTruthy();
  });
  it('inserts the close-reading template and current page reference into the note',async()=>{
    mount();await screen.findByText('select source');
    fireEvent.click(screen.getByText('笔记'));
    fireEvent.click(screen.getByText('+ 套用精读模板'));
    const editor=screen.getByLabelText('整篇阅读笔记') as HTMLTextAreaElement;
    expect(editor.value).toContain('## 一句话总结 (TL;DR)');
    fireEvent.click(screen.getByText('+ 引用当前页 p.1'));
    expect(editor.value).toContain('[p.1]');
  });
  it('filters annotations by academic colour and edits a comment inline',async()=>{
    mocks.annotations.mockResolvedValue([
      {id:'a1',paper_id:'paper',version_kind:'source',page:1,rects:[{x:.1,y:.1,w:.1,h:.1}],quote:'yellow quote',color:'yellow',comment:'',created_at:1},
      {id:'a2',paper_id:'paper',version_kind:'source',page:2,rects:[{x:.1,y:.1,w:.1,h:.1}],quote:'red quote',color:'red',comment:'old doubt',created_at:2},
    ]);
    mount();await screen.findByText('select source');
    fireEvent.click(screen.getByText('笔记'));
    expect(await screen.findByText('yellow quote')).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'核心结论',exact:true}));
    expect(screen.queryByText('red quote')).toBeNull();
    fireEvent.click(screen.getByText('＋ 添加批注'));
    fireEvent.change(screen.getByLabelText('编辑批注'),{target:{value:'我的批注'}});
    fireEvent.click(screen.getByText('保存批注'));
    await waitFor(()=>expect(mocks.updateAnnotation).toHaveBeenCalledWith('a1',{comment:'我的批注'}));
  });
  it('exports the whole-paper note plus colour-grouped annotations as markdown',async()=>{
    mocks.annotations.mockResolvedValue([
      {id:'a1',paper_id:'paper',version_kind:'source',page:1,rects:[{x:.1,y:.1,w:.1,h:.1}],quote:'yellow quote',color:'yellow',comment:'must cite',created_at:1},
    ]);
    mount();await screen.findByText('select source');
    fireEvent.click(screen.getByText('笔记'));
    fireEvent.change(screen.getByLabelText('整篇阅读笔记'),{target:{value:'# 我的总结\n贡献很清晰'}});
    fireEvent.click(screen.getByText('导出精读笔记 .md'));
    await waitFor(()=>expect(mocks.saveText).toHaveBeenCalled());
    const [name,text]=mocks.saveText.mock.calls[0];
    expect(name).toContain('精读笔记.md');
    expect(text).toContain('# 我的总结');
    expect(text).toContain('yellow quote');
    expect(text).toContain('核心结论');
    expect(text).toContain('must cite');
  });
  it('generates a cached structured digest and follows [p.X] page references',async()=>{
    mount();await screen.findByText('select source');
    fireEvent.click(await screen.findByText(/生成结构化导读/));
    await waitFor(()=>expect(mocks.aiDigest).toHaveBeenCalledWith('paper','src',false));
    expect(await screen.findByText('一页纸导读')).toBeTruthy();
    fireEvent.click(await screen.findByText('p.2'));
    await waitFor(()=>expect(panes.current.sourceApi.goTo).toHaveBeenLastCalledWith(2,0,undefined));
  });
  it('restores a resizable dual-pane split from storage and resets it on double click',async()=>{
    localStorage.setItem('moonlight-reader-split','0.7');
    const view=mount();await screen.findByText('select source');
    const slot=view.container.querySelector('.pane-slot') as HTMLElement;
    expect(slot.style.flex).toContain('70%');
    fireEvent.doubleClick(screen.getByRole('separator',{name:'拖动调整原文与译文宽度'}));
    await waitFor(()=>expect((view.container.querySelector('.pane-slot') as HTMLElement).style.flex).toContain('50%'));
  });
  it('navigates an internal destination directly without rendering a preview',async()=>{
    mount();await screen.findByText('select source');
    act(()=>{void panes.current.source.onInternalLink(4,0.5,{x:200,y:200});});
    await waitFor(()=>expect(panes.current.sourceApi.goTo).toHaveBeenCalledWith(4,0.5,undefined));
    expect(screen.queryByText('第 4 页 · 位置预览')).toBeNull();
    expect(panes.current.sourceApi.renderRegion).not.toHaveBeenCalled();
  });
  it('keeps direct navigation on the latest internal destination', async () => {
    mount();
    await screen.findByText('select source');
    act(() => { void panes.current.source.onInternalLink(2, 0.1); });
    act(() => { void panes.current.source.onInternalLink(6, 0.2); });
    await waitFor(()=>expect(panes.current.sourceApi.goTo).toHaveBeenLastCalledWith(6,0.2,undefined));
    expect(screen.queryByText('第 6 页 · 位置预览')).toBeNull();
  });

  it('keeps ambiguous legacy notes in the list without painting or navigating a guessed attachment', async () => {
    const orphan = { id: 'old', page: 2, rects: [], color: 'yellow', quote: 'legacy fragment', comment: '', version_kind: 'source' };
    mocks.annotations.mockResolvedValue([orphan]);
    const onToast = vi.fn();
    render(<Reader paper={{...paper,versions:[...paper.versions,{...paper.versions[0],id:'supplement'}]}} onBack={vi.fn()} onChanged={vi.fn()} onToast={onToast}/>);
    await screen.findByText('select source');
    fireEvent.click(screen.getByText('笔记'));
    const item = (await screen.findByText(/legacy fragment/)).closest('.note-item')!;
    expect(panes.current.source.annotations).toEqual([]);
    fireEvent.click(within(item as HTMLElement).getByRole('button', {name:'跳转'}));
    expect(onToast).toHaveBeenCalledWith(expect.stringContaining('无法定位'));
  });

  it('saves every page fragment of a cross-page selection',async()=>{
    mount();await screen.findByText('select source');
    act(()=>{panes.current.source.onSelect({page:3,rects:[{x:.1,y:.1,w:.3,h:.1}],quote:'cross page words',side:'source',anchor:{x:10,y:10},extraSlices:[{page:4,rects:[{x:.1,y:.1,w:.3,h:.1}]}]});});
    fireEvent.click(screen.getByText('黄色高亮'));
    await waitFor(()=>expect(mocks.addAnnotation).toHaveBeenCalledTimes(1));
    expect(mocks.addAnnotation.mock.calls[0][0]).toMatchObject({
      page:2,quote:'cross page words',version_id:'src',
      extra_slices:[{page:3,rects:[{x:.1,y:.1,w:.3,h:.1}]}],
    });
  });
  it('keeps a new annotation draft when a double-clicked earlier save finishes', async () => {
    let finish!: () => void;
    mocks.addAnnotation.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    mount();
    fireEvent.click(await screen.findByText('select source'));
    fireEvent.click(screen.getByRole('button', { name: '写批注' }));
    fireEvent.change(screen.getByLabelText('批注内容'), { target: { value: 'first note' } });
    const save = screen.getByRole('button', { name: '保存批注' });
    fireEvent.click(save);
    fireEvent.click(save);
    expect(mocks.addAnnotation).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText('select translated'));
    fireEvent.click(screen.getByRole('button', { name: '写批注' }));
    const next = screen.getByLabelText('批注内容') as HTMLTextAreaElement;
    expect(next.value).toBe('');
    fireEvent.change(next, { target: { value: 'second note' } });
    await act(async () => finish());
    expect((screen.getByLabelText('批注内容') as HTMLTextAreaElement).value).toBe('second note');
  });

  it('keeps the selection after a rejected annotation write and allows a retry', async () => {
    mocks.addAnnotation.mockRejectedValueOnce(new Error('disk full'));
    mount();
    fireEvent.click(await screen.findByText('select source'));
    fireEvent.click(screen.getByRole('button', { name: '黄色高亮' }));
    expect((await screen.findByRole('alert')).textContent).toContain('disk full');
    fireEvent.click(screen.getByRole('button', { name: '黄色高亮' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '选区操作' })).toBeNull());
    expect(mocks.addAnnotation).toHaveBeenCalledTimes(2);
  });

  it('preserves a new question even when the user retypes the same text during a reply', async () => {
    let finish!: (result: { answer: string; sources: never[] }) => void;
    mocks.aiRun.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    mount();
    await screen.findByText('select source');
    const field = screen.getByLabelText('论文提问') as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: '继续' } });
    fireEvent.click(screen.getByRole('button', { name: '发送问题' }));
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.change(field, { target: { value: '继续' } });
    await act(async () => finish({ answer: '回答', sources: [] }));
    expect(field.value).toBe('继续');
  });

  it('shows BabelDOC numeric progress, detail and elapsed time in the job bar',async()=>{
    const listeners:Array<(message:any)=>void>=[];
    mocks.onEvent.mockImplementation((callback:any)=>{listeners.push(callback);return ()=>undefined;});
    mount();await screen.findByText('select source');
    fireEvent.click(screen.getByText('重新翻译'));
    fireEvent.click(await screen.findByText('翻译全文'));
    await waitFor(()=>expect(mocks.startTranslate).toHaveBeenCalled());
    act(()=>{ for (const notify of listeners) notify({event:'job',jobId:'job-1',status:'translating',phase:'translating',progress:42,detail:'Translating 42%'}); });
    expect(await screen.findByText(/42%/)).toBeTruthy();
    expect(screen.getByText(/Translating 42%/)).toBeTruthy();
    expect(screen.getByText(/已用时/)).toBeTruthy();
  });
  it('pauses reader shortcuts while its tab is inactive',async()=>{
    const view=render(<Reader paper={paper} active={false} onBack={vi.fn()} onChanged={vi.fn()} onToast={vi.fn()}/>);
    await screen.findByText('select source');
    const calls=panes.current.sourceApi.goTo.mock.calls.length;
    fireEvent.keyDown(window,{key:'PageDown'});
    expect(panes.current.sourceApi.goTo.mock.calls.length).toBe(calls);
    view.unmount();
  });
  it('syncs external notes only when the editor has no unsaved draft',async()=>{
    const view=render(<Reader paper={{...paper,notes:'old note'}} onBack={vi.fn()} onChanged={vi.fn()} onToast={vi.fn()}/>);
    await screen.findByText('select source');
    fireEvent.click(screen.getByText('笔记'));
    expect((screen.getByLabelText('整篇阅读笔记') as HTMLTextAreaElement).value).toBe('old note');
    view.rerender(<Reader paper={{...paper,notes:'old note\n\nAI appended'}} onBack={vi.fn()} onChanged={vi.fn()} onToast={vi.fn()}/>);
    await waitFor(()=>expect((screen.getByLabelText('整篇阅读笔记') as HTMLTextAreaElement).value).toContain('AI appended'));
    const editor=screen.getByLabelText('整篇阅读笔记');
    fireEvent.change(editor,{target:{value:'my unsaved draft'}});
    view.rerender(<Reader paper={{...paper,notes:'another external'}} onBack={vi.fn()} onChanged={vi.fn()} onToast={vi.fn()}/>);
    await waitFor(()=>expect((screen.getByLabelText('整篇阅读笔记') as HTMLTextAreaElement).value).toBe('my unsaved draft'));
  });
  it('renders clickable page references in the note preview',async()=>{
    mount();await screen.findByText('select source');
    fireEvent.click(screen.getByText('笔记'));
    fireEvent.change(screen.getByLabelText('整篇阅读笔记'),{target:{value:'see [p.3] for details'}});
    fireEvent.click(screen.getByText('预览'));
    const ref=await screen.findByText('p.3');
    // Batch G3 opens in fit-width, so the reader commits an automatic scale
    // update right after mount; wait for it to settle before clicking the freshly
    // rendered reference (react-markdown recreates its nodes on that re-render).
    await new Promise((resolve)=>setTimeout(resolve,150));
    fireEvent.click(screen.queryByText('p.3') ?? ref);
    await waitFor(()=>expect(panes.current.sourceApi.goTo).toHaveBeenLastCalledWith(3,0,undefined));
  });
  it('navigates internal links from the pane that was clicked',async()=>{
    mount();await screen.findByText('select translated');
    act(()=>{void panes.current.translated.onInternalLink(3,0.25,{x:10,y:10});});
    await waitFor(()=>expect(panes.current.translatedApi.goTo).toHaveBeenCalledWith(3,0.25));
    expect(panes.current.sourceApi.goTo).not.toHaveBeenCalledWith(3,0.25,undefined);
    expect(screen.queryByText('第 3 页 · 位置预览')).toBeNull();
  });
  it('searches the translated pane for a Chinese library hit',async()=>{
    render(<Reader paper={paper} initialPage={3} initialSearch="显存瓶颈" onBack={vi.fn()} onChanged={vi.fn()} onToast={vi.fn()}/>);
    await waitFor(()=>expect(panes.current.translatedApi.find).toHaveBeenCalledWith('显存瓶颈',expect.any(Object)),{timeout:2500});
    expect(panes.current.sourceApi.find).not.toHaveBeenCalled();
  });
  it('searches the translated pane when the hit is bound to a translated version',async()=>{
    render(<Reader paper={paper} initialPage={3} initialSearch="attention" initialVersionId="trans" onBack={vi.fn()} onChanged={vi.fn()} onToast={vi.fn()}/>);
    await waitFor(()=>expect(panes.current.translatedApi.find).toHaveBeenCalledWith('attention',expect.any(Object)),{timeout:2500});
  });
  it('maps source pages onto a partial translation and shows a translate-this-page mask',async()=>{
    const partial={...paper,versions:[paper.versions[0],{...paper.versions[1],pages:1,page_map:[4]}]};
    render(<Reader paper={partial} initialPage={5} onBack={vi.fn()} onChanged={vi.fn()} onToast={vi.fn()}/>);
    await screen.findByText('select source');
    await waitFor(()=>expect(panes.current.translatedApi.goTo).toHaveBeenLastCalledWith(1,0),{timeout:3000});
    act(()=>{panes.current.source.onScrollFraction(6,0.1);});
    expect(await screen.findByText('第 6 页尚未翻译')).toBeTruthy();
    expect(screen.getByText('翻译当前页')).toBeTruthy();
  });
  it('stores a highlight from a partial translated pane on its source page',async()=>{
    const partial={...paper,versions:[paper.versions[0],{...paper.versions[1],pages:1,page_map:[4]}]};
    render(<Reader paper={partial} initialPage={5} onBack={vi.fn()} onChanged={vi.fn()} onToast={vi.fn()}/>);
    await screen.findByText('select translated');
    act(()=>{panes.current.translated.onSelect({page:1,rects:[{x:.1,y:.1,w:.2,h:.2}],quote:'translated words',side:'translated',anchor:{x:10,y:10}});});
    fireEvent.click(screen.getByText('黄色高亮'));
    await waitFor(()=>expect(mocks.addAnnotation).toHaveBeenCalledWith(expect.objectContaining({page:4,version_kind:'translated',version_id:'trans'})));
  });
  it('lists figures and tables, jumps to a caption and pins it into the corner portal',async()=>{
    mount();await screen.findByText('select source');
    fireEvent.click(screen.getByRole('button',{name:'目录与页面导航'}));
    fireEvent.click(await screen.findByText('图表'));
    expect(await screen.findByText('Figure 1')).toBeTruthy();
    expect(await screen.findByText('Overview of the pipeline')).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'跳转到 Figure 1（第 4 页）'}));
    await waitFor(()=>expect(panes.current.sourceApi.goTo).toHaveBeenCalledWith(4,.5,undefined));
    fireEvent.click(screen.getByRole('button',{name:'钉选 Figure 1'}));
    expect(await screen.findByText('p.4 · 钉选')).toBeTruthy();
    expect(screen.getByAltText('第 4 页钉选区域')).toBeTruthy();
  });
  it('offers a one-click settings entry from the AI empty state',async()=>{
    const open=vi.fn();
    render(<Reader paper={paper} onBack={vi.fn()} onChanged={vi.fn()} onToast={vi.fn()} onOpenSettings={open}/>);
    await screen.findByText('select source');
    fireEvent.click(screen.getByRole('button',{name:'前往配置 API 或登录 Codex'}));
    expect(open).toHaveBeenCalledWith('ai');
  });
  it('routes credential errors to the AI settings tab',async()=>{
    mocks.aiRun.mockRejectedValueOnce(new Error('尚未配置模型凭据，请先填写 API Key 或登录 Codex'));
    const open=vi.fn();
    render(<Reader paper={paper} onBack={vi.fn()} onChanged={vi.fn()} onToast={vi.fn()} onOpenSettings={open}/>);
    await screen.findByText('select source');
    fireEvent.click(screen.getByText('总结本页'));
    const alert=await screen.findByRole('alert');
    expect(alert.textContent).toContain('凭据');
    const cta=screen.getAllByText('前往配置 API / 登录 Codex →').at(-1)!;
    fireEvent.click(cta);
    expect(open).toHaveBeenCalledWith('ai');
  });
  it('routes a missing BabelDOC translation failure to the translation settings tab',async()=>{
    mocks.startTranslate.mockRejectedValueOnce(new Error('未安装 BabelDOC，请先在翻译设置中安装'));
    const open=vi.fn();
    render(<Reader paper={{...paper,versions:[paper.versions[0]]}} onBack={vi.fn()} onChanged={vi.fn()} onToast={vi.fn()} onOpenSettings={open}/>);
    await screen.findByText('select source');
    fireEvent.click(screen.getByText('翻译全文'));
    const banner=await waitFor(()=>{
      const element=document.querySelector('.reader-settings-banner');
      expect(element).not.toBeNull();
      return element as HTMLElement;
    });
    await waitFor(()=>expect(banner.textContent).toContain('BabelDOC'));
    fireEvent.click(within(banner).getByText('打开翻译设置 →'));
    expect(open).toHaveBeenCalledWith('translation');
  });
  it('keeps a BabelDOC crash visible without offering a settings shortcut',async()=>{
    let listener: ((event: JobEvent) => void) | undefined;
    mocks.onEvent.mockImplementation((callback: (event: JobEvent) => void) => {
      listener = callback;
      return () => { if (listener === callback) listener = undefined; };
    });
    mocks.startTranslate.mockResolvedValueOnce({job_id:'job-1'});
    const toast=vi.fn();
    const open=vi.fn();
    render(<Reader paper={{...paper,versions:[paper.versions[0]]}} onBack={vi.fn()} onChanged={vi.fn()} onToast={toast} onOpenSettings={open}/>);
    await screen.findByText('select source');
    fireEvent.click(screen.getByText('翻译全文'));
    await screen.findByRole('button',{name:'取消',exact:true});
    const error='engine exited with exit code: 1\nBabelDOC 日志（截断）\nImportError: sys.meta_path is None, Python is likely shutting down';
    act(()=>listener?.({event:'job',jobId:'job-1',status:'failed',error}));
    expect(toast).toHaveBeenLastCalledWith(`翻译失败：${error}`);
    expect(document.querySelector('.reader-settings-banner')).toBeNull();
  });
  it('maps every backend verdict onto the three-state claim badge',()=>{
    expect(claimVerdictLabel('supported')).toBe('支持');
    expect(claimVerdictLabel('Conditional')).toBe('部分支持');
    expect(claimVerdictLabel('unsupported')).toBe('未提及或矛盾');
    expect(claimVerdictLabel(undefined)).toBe('未判定');
  });
  it.each([
    ['在侧栏翻译选段', 'translateText', 1],
    ['核查原文依据', 'claimVerify', 3],
  ] as const)('cancels the specific in-flight sidecar call for %s', async (label, method, idIndex) => {
    mocks[method].mockImplementationOnce(() => new Promise(() => {}));
    mount();
    fireEvent.click(await screen.findByText('select source'));
    fireEvent.click(screen.getByRole('button', { name: label }));
    await waitFor(() => expect(mocks[method]).toHaveBeenCalledTimes(1));
    const request = mocks[method].mock.calls[0][idIndex];
    expect(typeof request).toBe('string');
    fireEvent.click(screen.getByRole('button', { name: method === 'translateText' ? '停止翻译' : '关闭浮窗' }));
    expect(mocks.aiAction).toHaveBeenCalledWith('cancel', { request_id: request });
  });
  it('picks the canonical caption / right-aligned equation / reference entry block',()=>{
    const block=(page:number,text:string)=>({id:`b-${page}-${text.length}`,page,block_index:0,kind:'text',bbox:[40,100,560,120],text});
    const reference=(kind:any,number='2'):any=>({kind,label:'x',number,queries:[],text:'x',index:0,length:1});
    const figure=pickReferenceBlock(reference('figure'),[
      block(2,'as shown in Figure 2, the trend is clear'),
      block(4,'Figure 2: Overview of the proposed pipeline'),
    ],10);
    expect(figure?.page).toBe(4);
    expect(pickReferenceBlock(reference('figure'), [block(8, 'Figure 20: unrelated')])).toBeNull();
    const equation=pickReferenceBlock(reference('equation','3'),[
      block(3,'the loss equals (3) plus a regularizer'),
      block(5,'L = sum_i w_i * (3)'),
    ],10);
    expect(equation?.page).toBe(5);
    const citation=pickReferenceBlock(reference('citation','12'),[
      block(1,'prior work [12] studies this claim'),
      block(9,'[12] Smith et al. Attention is all you need.'),
    ],10);
    expect(citation?.page).toBe(9);
  });
  it('resolves a Fig. text reference through the block index and jumps to the caption',async()=>{
    mocks.searchBlocks.mockResolvedValueOnce([]).mockResolvedValueOnce([
      {id:'b1',page:3,block_index:0,kind:'text',bbox:[40,200,560,214],text:'Fig. 2. Ablation results'},
      {id:'b2',page:5,block_index:0,kind:'text',bbox:[40,600,560,614],text:'as shown in Fig. 2, the trend is clear'},
    ]);
    mount();await screen.findByText('select source');
    act(()=>{void panes.current.source.onTextReference({kind:'figure',label:'Figure 2',number:'2',queries:['Figure 2','Fig. 2'],text:'Fig. 2',index:0,length:6},{x:200,y:300});});
    await waitFor(()=>expect(mocks.searchBlocks).toHaveBeenCalledWith('paper','Figure 2',30,'src',true));
    expect(mocks.searchBlocks).toHaveBeenCalledWith('paper','Fig. 2',30,'src',true);
    await waitFor(()=>expect(panes.current.sourceApi.goTo).toHaveBeenCalledWith(4,207/800,undefined));
    expect(screen.queryByText('第 4 页 · 位置预览')).toBeNull();
    expect(panes.current.sourceApi.renderRegion).not.toHaveBeenCalled();
  });
  it('toasts when the clicked text reference has no matching block',async()=>{
    mocks.searchBlocks.mockResolvedValue([]);
    const toast=vi.fn();
    render(<Reader paper={paper} onBack={vi.fn()} onChanged={vi.fn()} onToast={toast}/>);
    await screen.findByText('select source');
    act(()=>{void panes.current.source.onTextReference({kind:'table',label:'Table 9',number:'9',queries:['Table 9'],text:'Table 9',index:0,length:7},{x:1,y:2});});
    await waitFor(()=>expect(toast).toHaveBeenCalledWith(expect.stringContaining('未在原文中找到')));
  });
  it('verifies a selected claim and shows the verdict plus answer in the quick bubble',async()=>{
    mocks.claimVerify.mockResolvedValue({verdict:'conditional',answer:'原文仅在消融实验中部分支持该说法 [2]。',sources:[]});
    mount();await screen.findByText('select source');
    fireEvent.click(screen.getByText('select source'));
    fireEvent.click(await screen.findByRole('button',{name:'核查原文依据'}));
    await waitFor(()=>expect(mocks.claimVerify).toHaveBeenCalledWith('paper','selected words','src',expect.any(String)));
    const bubble=await waitFor(()=>{
      const element=document.querySelector('.quick-answer');
      expect(element).not.toBeNull();
      return element as HTMLElement;
    });
    expect(within(bubble).getByText('部分支持')).toBeTruthy();
    expect(within(bubble).getByText(/部分支持该说法/)).toBeTruthy();
    for(const label of ['复制','存入高亮批注','转入深聊']) expect(within(bubble).getByText(label)).toBeTruthy();
  });
  it('anchors the translate menu to its button and forwards the per-request thinking flag',async()=>{
    mount();await screen.findByText('select source');
    fireEvent.click(screen.getByLabelText('翻译选项'));
    // The menu is now anchored to translateBtnRef instead of the screen corner.
    const menu=await waitFor(()=>{
      const element=document.querySelector('.translate-floating');
      expect(element).not.toBeNull();
      return element as HTMLElement;
    });
    expect(parseFloat(menu.style.left)).toBeLessThan(1024);
    expect(parseFloat(menu.style.top)).toBeGreaterThanOrEqual(56);
    const thinking=within(menu).getByLabelText('深度思考模式（更准但较慢）') as HTMLInputElement;
    expect(thinking.checked).toBe(false);
    fireEvent.click(thinking);
    expect(thinking.checked).toBe(true);
    fireEvent.click(within(menu).getByText('翻译全文'));
    await waitFor(()=>expect(mocks.startTranslate).toHaveBeenCalledWith('paper',undefined,'src',true));
  });
  it('offers translated-PDF export and reveal once a translation exists',async()=>{
    mount();await screen.findByText('select translated');
    fireEvent.click(screen.getByLabelText('翻译选项'));
    const menu=await waitFor(()=>{
      const element=document.querySelector('.translate-floating');
      expect(element).not.toBeNull();
      return element as HTMLElement;
    });
    fireEvent.click(within(menu).getByText('导出译文 PDF'));
    await waitFor(()=>expect(mocks.exportPdf).toHaveBeenCalledWith(expect.objectContaining({paperId:'paper',kind:'translated',versionId:'trans'})));
    fireEvent.click(screen.getByLabelText('翻译选项'));
    const reopened=await waitFor(()=>{
      const element=document.querySelector('.translate-floating');
      expect(element).not.toBeNull();
      return element as HTMLElement;
    });
    fireEvent.click(within(reopened).getByText('在文件夹中显示译文'));
    await waitFor(()=>expect(mocks.revealVersion).toHaveBeenCalledWith(expect.objectContaining({paperId:'paper',kind:'translated'})));
  });
  it('labels every selection-toolbar action with an icon plus short Chinese text',async()=>{
    mount();await screen.findByText('select source');
    fireEvent.click(screen.getByText('select source'));
    const bar=await waitFor(()=>{
      const element=document.querySelector('.selection-toolbar');
      expect(element).not.toBeNull();
      return element as HTMLElement;
    });
    for(const label of ['批注','翻译','解释','核查','引用','复制']) expect(within(bar).getByText(label)).toBeTruthy();
    // Titles/aria-labels the existing contract tests rely on are preserved.
    expect(within(bar).getByTitle(/在侧栏翻译选段/)).toBeTruthy();
    expect(within(bar).getByTitle('AI 就地解释选段')).toBeTruthy();
  });
  it('shows the selection toolbar by default without auto-translating, and persists both toggles',async()=>{
    localStorage.removeItem('moonlight-auto-translate-selection');
    localStorage.removeItem('moonlight-selection-toolbar');
    const view=mount();await screen.findByText('select source');
    expect(screen.getByRole('button',{name:'选区工具栏'}).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button',{name:'划词即译'}).getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(screen.getByText('select source'));
    expect(document.querySelector('.selection-toolbar')).not.toBeNull();
    expect(screen.queryByRole('region', {name:'选段翻译'})).toBeNull();
    expect(mocks.translateText).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'选区工具栏'}));
    fireEvent.click(screen.getByText('select source'));
    expect(document.querySelector('.quick-answer,.selection-toolbar')).toBeNull();
    expect(mocks.translateText).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'划词即译'}));
    fireEvent.click(screen.getByText('select source'));
    await screen.findByRole('region', {name:'选段翻译'});
    expect(mocks.translateText).toHaveBeenCalledTimes(1);
    view.unmount();
    mount();await screen.findByText('select source');
    expect(screen.getByRole('button',{name:'划词即译'}).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button',{name:'选区工具栏'}).getAttribute('aria-pressed')).toBe('false');
  });
  it('exposes 选区工具栏 inside the 更多工具 menu and toggles it',async()=>{
    mount();await screen.findByText('select source');
    fireEvent.click(screen.getByRole('button',{name:'更多工具'}));
    const menu=within(await screen.findByRole('dialog',{name:'更多工具菜单'}));
    const item=menu.getByRole('button',{name:'选区工具栏'});
    expect(item.className).toContain('reader-compact-tool');
    expect(item.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(item);
    expect(screen.getByRole('button',{name:'选区工具栏'}).getAttribute('aria-pressed')).toBe('false');
  });
  it('copies the whole combined selection on document Ctrl+C and leaves text editors alone',async()=>{
    mount();
    await screen.findByText('select source');
    const select=(quote:string,page:number)=>act(()=>panes.current.source.onSelect(
      {page,rects:[{x:.1,y:.2,w:.3,h:.04}],quote,side:'source'},{append:true,altHeld:true},
    ));
    select('first part',2);
    select('second part',3);
    fireEvent.keyUp(window,{key:'Alt'});
    const setData=vi.fn();
    const copyEvent=()=>{
      const event=new Event('copy',{bubbles:true,cancelable:true});
      Object.defineProperty(event,'clipboardData',{value:{setData}});
      return event;
    };
    expect(document.dispatchEvent(copyEvent())).toBe(false);
    expect(setData).toHaveBeenCalledExactlyOnceWith('text/plain','first part\nsecond part');

    fireEvent.click(screen.getByRole('button',{name:'写批注'}));
    const annotation=screen.getByRole('textbox',{name:'批注内容'});
    annotation.focus();
    expect(annotation.dispatchEvent(copyEvent())).toBe(true);
    expect(setData).toHaveBeenCalledTimes(1);
  });
  it('shows friendly Chinese credential guidance and settings CTA for unconfigured translate and quick explain',async()=>{
    const raw=new Error("Error invoking remote method 'ai:action': Error: model credential is not configured");
    mocks.translateText.mockRejectedValueOnce(raw);
    mocks.quickExplain.mockRejectedValueOnce(raw);
    const openSettings=vi.fn();
    render(<Reader paper={paper} onBack={vi.fn()} onChanged={vi.fn()} onToast={vi.fn()} onOpenSettings={openSettings}/>);
    fireEvent.click(await screen.findByText('select source'));
    fireEvent.click(screen.getByRole('button',{name:'在侧栏翻译选段'}));
    const panel=within(await screen.findByRole('region',{name:'选段翻译'}));
    const transAlert=await panel.findByRole('alert');
    expect(transAlert.textContent).not.toContain('Error invoking remote method');
    expect(transAlert.textContent).not.toContain('model credential is not configured');
    expect(transAlert.textContent).toContain('API Key');
    fireEvent.click(panel.getByRole('button',{name:'前往配置 API / 登录 Codex →'}));
    expect(openSettings).toHaveBeenCalledWith('ai');

    fireEvent.click(screen.getByTitle('AI 就地解释选段'));
    const bubble=within(await screen.findByRole('dialog',{name:/就地释义|解释/}));
    const explainAlert=await bubble.findByRole('alert');
    expect(explainAlert.textContent).not.toContain('Error invoking remote method');
    expect(explainAlert.textContent).not.toContain('model credential is not configured');
    expect(explainAlert.textContent).toContain('API Key');
    fireEvent.click(bubble.getByRole('button',{name:'前往配置 API / 登录 Codex →'}));
    expect(openSettings).toHaveBeenCalledTimes(2);
    expect(openSettings).toHaveBeenLastCalledWith('ai');
  });
  it('auto-translates a selection once when 划词即译 is on and remembers the switch',async()=>{
    mount();await screen.findByText('select source');
    fireEvent.click(screen.getByRole('button',{name:'划词即译'}));
    expect(localStorage.getItem('moonlight-auto-translate-selection')).toBe('1');
    fireEvent.click(screen.getByText('select source'));
    await waitFor(()=>expect(mocks.translateText).toHaveBeenCalledWith('selected words',expect.any(String)));
    expect(await screen.findByRole('region', {name:'选段翻译'})).toBeTruthy();
    // The same selection must never re-fire (autoTranslatedSelectionKeyRef dedupe).
    fireEvent.click(screen.getByText('select source'));
    await new Promise((resolve)=>setTimeout(resolve,30));
    expect(mocks.translateText).toHaveBeenCalledTimes(1);
  });
  it.each([false, true])('retries a failed selection without selecting the text again (automatic=%s)', async automatic => {
    localStorage.setItem('moonlight-auto-translate-selection', automatic ? '1' : '0');
    mocks.translateText
      .mockRejectedValueOnce(new Error("Error invoking remote method 'api:call': Error: 模型返回错误 400 Bad Request"))
      .mockResolvedValueOnce({ text:'重新生成的译文' });
    mount();
    fireEvent.click(await screen.findByText('select source'));
    if (!automatic) fireEvent.click(screen.getByRole('button', { name:'在侧栏翻译选段' }));

    const panel = within(await screen.findByRole('region', { name:'选段翻译' }));
    const alert = await panel.findByRole('alert');
    expect(alert.textContent).toContain('翻译服务拒绝了这次请求');
    expect(alert.textContent).not.toContain('api:call');
    expect(panel.getByText('selected words')).toBeTruthy();
    expect(panel.getByRole('button', { name:'复制译文' })).toHaveProperty('disabled', true);

    fireEvent.click(panel.getByRole('button', { name:'重试翻译' }));
    expect(await panel.findByText('重新生成的译文')).toBeTruthy();
    expect(panel.queryByRole('alert')).toBeNull();
    expect(mocks.translateText.mock.calls.map(([text]) => text)).toEqual(['selected words', 'selected words']);
    expect(mocks.translateText.mock.calls[0][1]).not.toBe(mocks.translateText.mock.calls[1][1]);
  });
  it('does not show a failed result under identical words selected in another location', async () => {
    mocks.translateText.mockResolvedValueOnce({ text:' ' });
    mount();
    fireEvent.click(await screen.findByText('select source'));
    fireEvent.click(screen.getByRole('button', { name:'在侧栏翻译选段' }));
    const panel = within(await screen.findByRole('region', { name:'选段翻译' }));
    expect((await panel.findByRole('alert')).textContent).toContain('未能翻译所选文字');

    act(() => panes.current.source.onSelect({
      page:4, rects:[{x:.2,y:.2,w:.1,h:.1}], quote:'selected words', side:'source',
    }));
    expect(panel.queryByRole('alert')).toBeNull();
    expect(panel.queryByRole('button', { name:'重试翻译' })).toBeNull();
    fireEvent.click(panel.getByRole('button', { name:'翻译选段' }));
    expect(await panel.findByText('译文内容')).toBeTruthy();
  });
  it('retains a failed clipboard selection so its text can be copied manually or retried', async ({onTestFinished}) => {
    const copy = vi.spyOn(clipboard, 'writeClipboard').mockRejectedValueOnce(new Error('permission denied')).mockResolvedValueOnce(undefined);
    onTestFinished(() => { copy.mockRestore(); });
    mount();
    fireEvent.click(await screen.findByText('select source'));

    fireEvent.click(screen.getByRole('button', { name:'复制选段' }));
    const fallback = await screen.findByRole<HTMLTextAreaElement>('textbox', { name:'手动复制选段' });
    expect(fallback.value).toBe('selected words');
    fallback.focus();
    expect(fallback.selectionEnd).toBe(fallback.value.length);

    fireEvent.click(screen.getByRole('button', { name:'复制选段' }));
    await waitFor(() => expect(screen.queryByRole('button', { name:'复制选段' })).toBeNull());
    expect(copy.mock.calls).toEqual([['selected words'], ['selected words']]);
  });
  it('copies the whole combined selection from the toolbar and leaves text-editor copy alone', async () => {
    mount();
    await screen.findByText('select source');
    const select = (quote: string, page: number) => act(() => panes.current.source.onSelect(
      {page, rects:[{x:.1,y:.2,w:.3,h:.04}], quote, side:'source'}, {append:true, altHeld:true},
    ));
    select('first part', 2);
    select('second part', 3);
    fireEvent.keyUp(window, {key:'Alt'});
    const trigger = screen.getByRole('button', {name:'复制选段'});
    trigger.focus();
    const setData = vi.fn();
    const copyEvent = () => {
      const event = new Event('copy', { bubbles:true, cancelable:true });
      Object.defineProperty(event, 'clipboardData', { value:{setData} });
      return event;
    };
    expect(trigger.dispatchEvent(copyEvent())).toBe(false);
    expect(setData).toHaveBeenCalledExactlyOnceWith('text/plain', 'first part\nsecond part');

    fireEvent.click(screen.getByRole('button', {name:'写批注'}));
    const annotation = screen.getByRole('textbox', {name:'批注内容'});
    annotation.focus();
    expect(annotation.dispatchEvent(copyEvent())).toBe(true);
    expect(setData).toHaveBeenCalledTimes(1);
  });
  it('combines noncontiguous PDF selections and translates once when Alt is released', async ({onTestFinished}) => {
    const copy = vi.spyOn(clipboard, 'writeClipboard').mockResolvedValue(undefined);
    onTestFinished(() => { copy.mockRestore(); });
    let resolveTranslation!: (result: {text:string}) => void;
    mocks.translateText.mockImplementationOnce(() => new Promise(resolve => { resolveTranslation = resolve; }));
    localStorage.setItem('moonlight-auto-translate-selection', '1');
    localStorage.setItem('moonlight-selection-toolbar', '0');
    mount();
    await screen.findByText('select source');
    const first = {x:.1, y:.1, w:.2, h:.03};
    const second = {x:.15, y:.4, w:.3, h:.03};
    const append = {append:true, altHeld:true};
    act(() => panes.current.source.onSelect({page:3, rects:[first], quote:'This meth\u00ad\nod', side:'source'}, append));
    act(() => panes.current.source.onSelect({page:4, rects:[second], quote:'works across\nlines.', side:'source'}, append));
    expect(panes.current.source.combinedSelection).toMatchObject({page:3, rects:[first], extraSlices:[{page:4, rects:[second]}]});
    expect(mocks.translateText).not.toHaveBeenCalled();

    fireEvent.keyUp(window, {key:'Alt'});
    await screen.findByText('正在翻译…');
    fireEvent.click(screen.getByRole('button', {name:'复制原文'}));
    expect(copy).toHaveBeenCalledExactlyOnceWith('This method works across lines.');
    act(() => resolveTranslation({text:'译文内容'}));
    await screen.findByText('译文内容');
    expect(mocks.translateText).toHaveBeenCalledExactlyOnceWith('This method works across lines.', expect.any(String));
    expect(screen.getByText('This method works across lines.')).toBeTruthy();
    expect(screen.getByRole('button', {name:'复制译文'})).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name:'清空译文'}));
    expect(panes.current.source.combinedSelection).toBeUndefined();
  });
  it('offers manual translation of merged selections when auto-translation and the toolbar are off', async () => {
    localStorage.setItem('moonlight-selection-toolbar', '0');
    mount();
    fireEvent.click(await screen.findByText('select source'));
    act(() => panes.current.source.onSelect({page:3, rects:[{x:.3,y:.5,w:.2,h:.03}], quote:'next phrase', side:'source'}, {append:true, altHeld:true}));
    fireEvent.keyUp(window, {key:'Alt'});
    expect(mocks.translateText).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', {name:'翻译合并选段'}));
    expect(mocks.translateText).toHaveBeenCalledExactlyOnceWith('selected words next phrase', expect.any(String));
  });
  it('quotes all Alt selections in the question draft without sending it', async () => {
    localStorage.setItem('moonlight-selection-toolbar', '0');
    mount();
    await screen.findByText('select source');
    const first = 'First part '.repeat(20).trim();
    act(() => {
      panes.current.source.onSelect({page:3, rects:[{x:.1,y:.1,w:.2,h:.03}], quote:first, side:'source'}, {append:true, altHeld:true});
      panes.current.source.onSelect({page:4, rects:[{x:.2,y:.3,w:.2,h:.03}], quote:'Last part', side:'source'}, {append:true, altHeld:true});
    });
    fireEvent.keyUp(window,{key:'Alt'});
    fireEvent.click(screen.getByRole('button',{name:'引用合并选段提问'}));
    expect(screen.getByLabelText('论文提问')).toHaveProperty('value', `关于以下合并选段：\n${first}\nLast part\n\n问题：`);
    expect(mocks.aiRun).not.toHaveBeenCalled();
  });
  it('WIDE-16: a late error from a stopped translation never reaches the next sidebar result',async()=>{
    let rejectFirst!: (reason?: unknown)=>void;
    let resolveSecond!: (value:{text:string})=>void;
    mocks.translateText
      .mockImplementationOnce(()=>new Promise((_resolve,reject)=>{rejectFirst=reject;}))
      .mockImplementationOnce(()=>new Promise((resolve)=>{resolveSecond=resolve;}));
    mount();await screen.findByText('select source');
    fireEvent.click(screen.getByText('select source'));
    fireEvent.click(screen.getByRole('button',{name:'在侧栏翻译选段'}));
    await waitFor(()=>expect(mocks.translateText).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole('region', {name:'选段翻译'})).toBeTruthy();
    fireEvent.click(screen.getByLabelText('停止翻译'));
    await waitFor(()=>expect(document.querySelector('.selection-translation-result')).toBeNull());

    // Same quote on purpose: only request ownership, not quote equality, can
    // distinguish the closed request from the new bubble.
    fireEvent.click(screen.getByRole('button',{name:'在侧栏翻译选段'}));
    await waitFor(()=>expect(mocks.translateText).toHaveBeenCalledTimes(2));
    const bubble=document.querySelector('.selection-translation-result') as HTMLElement;
    expect(bubble).not.toBeNull();

    // The first request fails late: it must not paint an error into bubble 2.
    await act(async()=>{rejectFirst(new Error('第一段请求失败'));await Promise.resolve();});
    expect(document.querySelector('.selection-translation-result')?.textContent).not.toContain('第一段请求失败');
    expect(document.querySelector('.selection-translation-result [role="alert"]')).toBeNull();

    // The second request succeeds and shows its translation with no stale error.
    await act(async()=>{resolveSecond({text:'第二段译文'});await Promise.resolve();});
    await waitFor(()=>expect(screen.getByText(/第二段译文/)).toBeTruthy());
    const finalBubble=document.querySelector('.selection-translation-result') as HTMLElement;
    expect(finalBubble.textContent).not.toContain('第一段请求失败');
    expect(finalBubble.querySelector('[role="alert"]')).toBeNull();
  });
  it('places the quick bubble clear of the selection and renders answers as Markdown',async()=>{
    mount();await screen.findByText('select source');
    const anchorRect={left:100,top:60,width:800,height:20};
    act(()=>{panes.current.source.onSelect({page:3,rects:[{x:.1,y:.1,w:.1,h:.1}],quote:'selected words',side:'source',anchor:{x:500,y:70},anchorRect});});
    fireEvent.click(screen.getByTitle('AI 就地解释选段'));
    const bubble=await waitFor(()=>{
      const element=document.querySelector('.quick-answer');
      expect(element).not.toBeNull();
      return element as HTMLElement;
    });
    await waitFor(()=>expect(within(bubble).getByText('释义内容')).toBeTruthy());
    expect(bubble.querySelector('.markdown-answer')).not.toBeNull();
    // Zero overlap with the selected line: the bubble starts below the rect.
    const left=parseFloat(bubble.style.left);
    const top=parseFloat(bubble.style.top);
    expect(top).toBeGreaterThanOrEqual(anchorRect.top+anchorRect.height);
    expect(getRectOverlapArea(left,top,420,120,anchorRect)).toBe(0);
    expect(left).toBeGreaterThanOrEqual(16);
    expect(left+420).toBeLessThanOrEqual(1024-16);
    // The selection toolbar flips below a top-edge selection instead of covering it.
    const toolbar=document.querySelector('.selection-toolbar') as HTMLElement;
    expect(parseFloat(toolbar.style.top)).toBeGreaterThanOrEqual(anchorRect.top+anchorRect.height);
  });

  it('streams the reasoning block before the answer and keeps it collapsible afterwards',async()=>{
    const listeners:Array<(message:any)=>void>=[];
    let finish:(value:any)=>void=()=>undefined;
    mocks.onEvent.mockImplementation((callback:any)=>{listeners.push(callback);return ()=>undefined;});
    mocks.aiRun.mockImplementation(()=>new Promise((resolve)=>{finish=resolve;}));
    mocks.aiHistory.mockResolvedValueOnce([]).mockResolvedValue([{id:'c1',kind:'ask',question:'总结第 1 页的主要内容，并列出关键结论。',answer:'结论：混合并行更优。',sources:[],reasoning:'先核对公式 (3)，再比较消融实验。',created_at:1}]);
    mount();await screen.findByText('select source');
    fireEvent.click(screen.getByText('总结本页'));
    await waitFor(()=>expect(mocks.aiRun).toHaveBeenCalled());
    const requestId=mocks.aiRun.mock.calls[0][0].request_id;
    act(()=>{ for (const notify of listeners) notify({event:'ai_delta',request_id:requestId,answer:'',reasoning:'先核对公式 (3)，再比较消融实验。'}); });
    expect(await screen.findByText('思考中…')).toBeTruthy();
    expect(screen.getByText(/先核对公式/)).toBeTruthy();
    await act(async()=>{finish({answer:'结论：混合并行更优。',sources:[],warnings:[]});});
    expect(await screen.findByText('思考过程')).toBeTruthy();
    expect(screen.getByText('结论：混合并行更优。')).toBeTruthy();
  });

  it('toggles dual-pane scroll sync without leaving the reader',async()=>{
    mount();await screen.findByText('select translated');
    const lock=screen.getByRole('button',{name:'同步滚动'});
    expect(lock.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(lock);
    await waitFor(()=>expect(lock.getAttribute('aria-pressed')).toBe('false'));
  });

  it('supports R rotate, H hand, F zen, Esc exit and the ? cheat-sheet',async()=>{
    mount();await screen.findByText('select source');
    fireEvent.keyDown(window,{key:'r'});
    await waitFor(()=>expect(panes.current.source.rotation).toBe(90));
    fireEvent.keyDown(window,{key:'h'});
    await waitFor(()=>expect(panes.current.source.handMode).toBe(true));
    fireEvent.keyDown(window,{key:'f'});
    await waitFor(()=>expect(document.querySelector('.reader')?.getAttribute('data-zen')).toBe('true'));
    fireEvent.keyDown(window,{key:'Escape'});
    await waitFor(()=>expect(document.querySelector('.reader')?.getAttribute('data-zen')).toBe('false'));
    fireEvent.keyDown(window,{key:'?'});
    expect(await screen.findByRole('dialog',{name:'键盘快捷键'})).toBeTruthy();
    fireEvent.click(screen.getByLabelText('关闭快捷键面板'));
    await waitFor(()=>expect(screen.queryByRole('dialog',{name:'键盘快捷键'})).toBeNull());
  });

  it('saves the chosen underline style and can insert an annotation into the close-reading note',async()=>{
    mocks.annotations.mockResolvedValue([
      {id:'a1',paper_id:'paper',version_kind:'source',page:1,rects:[{x:.1,y:.1,w:.1,h:.1}],quote:'关键定义',color:'yellow',style:'underline',comment:'这条要背',created_at:1},
    ]);
    mount();await screen.findByText('select source');
    fireEvent.click(screen.getByText('select source'));
    fireEvent.click(screen.getByLabelText('批注样式：下划线'));
    fireEvent.click(screen.getByText('黄色高亮'));
    await waitFor(()=>expect(mocks.addAnnotation).toHaveBeenCalledWith(expect.objectContaining({style:'underline'})));
    fireEvent.click(screen.getByRole('button',{name:'目录与页面导航'}));
    fireEvent.click(await screen.findByText(/^批注/));
    fireEvent.click(await screen.findByText('插入精读笔记'));
    await waitFor(()=>expect(mocks.appendNote).toHaveBeenCalled());
    expect(mocks.appendNote.mock.calls[0][1]).toContain('[p.2](#p-2)');
    expect(mocks.appendNote.mock.calls[0][1]).toContain('这条要背');
  });

  it('exports a standard annotated PDF from the more-tools menu',async()=>{
    mount();await screen.findByText('select source');
    fireEvent.click(screen.getByLabelText('更多工具'));
    fireEvent.click(await screen.findByText('导出带批注 PDF…'));
    await waitFor(()=>expect(mocks.exportAnnotatedPdf).toHaveBeenCalledWith(expect.objectContaining({paperId:'paper',kind:'source',versionId:'src'})));
  });
});

describe('repository review fixes: reader / notes / tablet',()=>{
  const partialPaper=()=>({...paper,versions:[paper.versions[0],{...paper.versions[1],pages:3,page_map:[3,4,5]}]});

  it('READ-01: gives the zoom zone its own header area so zoom clicks never hit 翻译全文',async()=>{
    const view=mount();
    await screen.findByText('select source');
    const head=view.container.querySelector('.reader-head.head-3') as HTMLElement;
    expect(head).toBeTruthy();
    const zones=Array.from(head.children).filter((child)=>(child as HTMLElement).classList.contains('head-zone')) as HTMLElement[];
    expect(zones.map((zone)=>zone.className)).toEqual([
      'head-zone head-left','head-zone head-center','head-zone head-right',
    ]);
    const center=head.querySelector('.head-center') as HTMLElement;
    const right=head.querySelector('.head-right') as HTMLElement;
    expect(center.querySelector('.zoom-group')).not.toBeNull();
    expect(right.querySelector('.zoom-group')).toBeNull();
    // The centre zone must not be an absolute overlay painted below the tools.
    expect(center.style.position).not.toBe('absolute');
    expect(right.style.position).not.toBe('absolute');
    expect(center.contains(screen.getByText(/重新翻译|翻译全文/))).toBe(false);
    await waitFor(()=>expect(panes.current.source.scale).toBe(1.2));
    fireEvent.click(screen.getByRole('button',{name:'放大'}));
    await waitFor(()=>expect(panes.current.source.scale).toBeCloseTo(1.44,5));
    expect(mocks.startTranslate).not.toHaveBeenCalled();
  });

  it('READ-02: keeps the source page when switching back from a partial translated pane',async()=>{
    render(<Reader paper={partialPaper()} initialPage={5} onBack={vi.fn()} onChanged={vi.fn()} onToast={vi.fn()}/>);
    await screen.findByText('select translated');
    fireEvent.click(screen.getByText('select translated'));
    // This pane reports translated-subset page 2, which is source page 5.
    panes.current.translatedApi.getPosition=vi.fn(()=>({page:2,fraction:0.1}));
    fireEvent.click(screen.getAllByRole('button',{name:'原文'})[0]);
    await waitFor(()=>expect(panes.current.sourceApi.goTo).toHaveBeenLastCalledWith(5,0.1));
    // The cursor stored for cross-device resume is also source-page space, so
    // the return trip maps source page 5 back onto translated subset page 2.
    panes.current.sourceApi.goTo.mockClear();
    panes.current.sourceApi.getPosition=vi.fn(()=>({page:5,fraction:0.1}));
    fireEvent.click(screen.getAllByRole('button',{name:'译文'})[0]);
    await waitFor(()=>expect(panes.current.translatedApi.goTo).toHaveBeenLastCalledWith(2,0.1));
  });

  it('READ-05: OCRs the translated subset page and indexes it there, never "Invalid page"',async()=>{
    const toast=vi.fn();
    render(<Reader paper={partialPaper()} initialPage={5} onBack={vi.fn()} onChanged={vi.fn()} onToast={toast}/>);
    await screen.findByText('select translated');
    fireEvent.click(screen.getByText('select translated'));
    fireEvent.click(screen.getByLabelText('更多工具'));
    fireEvent.click(await screen.findByText('强制 OCR 当前页'));
    await waitFor(()=>expect(panes.current.translatedApi.parsePage).toHaveBeenCalledWith(2,{forceOcr:true}));
    await waitFor(()=>expect(mocks.setBlocks).toHaveBeenCalledWith('paper','trans',1,expect.any(Array)));
    expect(toast.mock.calls.some(([message])=>String(message).includes('OCR 失败'))).toBe(false);
  });

  it('NOTE-01: autosave compares the note base and preserves a draft on conflict',async()=>{
    mocks.updatePaper.mockRejectedValueOnce(new Error('内容已在其他窗口更新，已保留最新版本，请重新编辑'));
    mocks.getPaper.mockResolvedValueOnce({...paper,notes:'远端最新笔记',updated_at:41});
    const toast=vi.fn();
    render(<Reader paper={{...paper,notes:'旧笔记'}} onBack={vi.fn()} onChanged={vi.fn()} onToast={toast}/>);
    await screen.findByText('select source');
    fireEvent.click(screen.getByText('笔记'));
    const editor=screen.getByLabelText('整篇阅读笔记') as HTMLTextAreaElement;
    fireEvent.change(editor,{target:{value:'我本地的旧草稿'}});
    await waitFor(()=>expect(mocks.updatePaper).toHaveBeenCalledWith('paper',{notes:'我本地的旧草稿'},0,'旧笔记'),{timeout:2500});
    await waitFor(()=>expect(mocks.getPaper).toHaveBeenCalledWith('paper'),{timeout:2500});
    // DS-02: a real concurrent note edit never replaces the local draft; the
    // editor keeps what the user typed and the conflict is surfaced.
    await waitFor(()=>expect(toast.mock.calls.some(([message])=>String(message).includes('其他窗口'))).toBe(true));
    expect((screen.getByLabelText('整篇阅读笔记') as HTMLTextAreaElement).value).toBe('我本地的旧草稿');
  });

  it('NOTE-07: waits for the live note write in its flush callback',async()=>{
    let flush:()=>void=()=>undefined;
    mocks.onFlushDrafts.mockImplementation((callback:()=>void)=>{flush=callback;return()=>undefined;});
    mount();await screen.findByText('select source');
    fireEvent.click(screen.getByText('笔记'));
    fireEvent.change(screen.getByLabelText('整篇阅读笔记'),{target:{value:'退出前最后一段'}});
    act(()=>{flush();});
    await waitFor(()=>expect(mocks.updatePaper).toHaveBeenCalledWith('paper',{notes:'退出前最后一段'},0,''));
  });

  it('NOTE-06: exports the currently viewed translated version with annotations',async()=>{
    mount();await screen.findByText('select translated');
    fireEvent.click(screen.getByText('select translated'));
    fireEvent.click(screen.getByLabelText('更多工具'));
    fireEvent.click(await screen.findByText('导出带批注 PDF…'));
    await waitFor(()=>expect(mocks.exportAnnotatedPdf).toHaveBeenCalledWith(expect.objectContaining({paperId:'paper',kind:'translated',versionId:'trans'})));
  });

  it('READ-03: shows the truthful total for every find hit instead of stopping at 20',async()=>{
    mount();await screen.findByText('select source');
    panes.current.sourceApi.find.mockResolvedValue(Array.from({length:30},(_,index)=>({page:1+Math.floor(index/10),bbox:[1,2,3,4]})));
    fireEvent.keyDown(window,{key:'f',ctrlKey:true});
    const input=await screen.findByLabelText('文内查找关键词');
    fireEvent.change(input,{target:{value:'memory'}});
    fireEvent.keyDown(input,{key:'Enter'});
    expect(await screen.findByText('1/30',undefined,{timeout:2500})).toBeTruthy();
  });

  it('PAD-01: routes AI request ids through the safe requestId helper',async()=>{
    mount();await screen.findByText('select source');
    fireEvent.click(screen.getByText('总结本页'));
    await waitFor(()=>expect(mocks.aiRun).toHaveBeenCalled());
    expect(String(mocks.aiRun.mock.calls[0][0].request_id)).toMatch(/^req-test-/);
  });

  it('READ-06: reloads page thumbnails when the source version key changes',async()=>{
    const thumbnail=vi.fn().mockResolvedValue('data:image/png;base64,AA');
    const pane={current:{getOutline:vi.fn().mockResolvedValue([]),thumbnail} as any};
    const view=render(<ReaderNav pane={pane} pages={3} current={1} versionKey="src-a" onJump={vi.fn()} onClose={vi.fn()}/>);
    fireEvent.click(screen.getByText('页面'));
    await waitFor(()=>expect(thumbnail).toHaveBeenCalled());
    const before=thumbnail.mock.calls.length;
    view.rerender(<ReaderNav pane={pane} pages={3} current={1} versionKey="src-b" onJump={vi.fn()} onClose={vi.fn()}/>);
    await waitFor(()=>expect(thumbnail.mock.calls.length).toBeGreaterThan(before));
  });

  it('DS-11: a supplementary source hit opens that attachment version',async()=>{
    const supplementary={...paper,versions:[paper.versions[0],{...paper.versions[0],id:'src2',created_at:2},paper.versions[1]]};
    render(<Reader paper={supplementary} initialPage={2} initialVersionId="src2" onBack={vi.fn()} onChanged={vi.fn()} onToast={vi.fn()}/>);
    await screen.findByText('select source');
    await waitFor(()=>expect(mocks.pdf).toHaveBeenCalledWith('paper','source','src2'));
  });

  it('DS-16: ignores a cached digest generated from another source attachment',async()=>{
    const otherDigest={...paper,digest:{markdown:'补充附件专属导读',generated_at:1,model:'m',version_id:'src2'},digest_version_id:'src2'};
    render(<Reader paper={otherDigest} onBack={vi.fn()} onChanged={vi.fn()} onToast={vi.fn()}/>);
    await screen.findByText('select source');
    await waitFor(()=>expect(screen.queryByText(/补充附件专属导读/)).toBeNull());
    expect(screen.getByText(/生成结构化导读/)).toBeTruthy();
  });

  it('DS-18: translated navigation lists subset pages and maps clicks back to source',async()=>{
    render(<Reader paper={partialPaper()} initialPage={5} onBack={vi.fn()} onChanged={vi.fn()} onToast={vi.fn()}/>);
    await screen.findByText('select translated');
    fireEvent.click(screen.getByText('select translated'));
    fireEvent.click(within(document.querySelector('.mode-switch') as HTMLElement).getByText('译文'));
    fireEvent.click(screen.getByLabelText('目录与页面导航'));
    fireEvent.click(await screen.findByText('页面'));
    const thumbs=await waitFor(()=>{
      const rows=document.querySelectorAll('.thumb');
      expect(rows.length).toBe(3);
      return Array.from(rows) as HTMLElement[];
    },{timeout:3000});
    expect(thumbs.map((thumb)=>thumb.getAttribute('aria-label'))).toEqual(['跳转到第 4 页','跳转到第 5 页','跳转到第 6 页']);
    fireEvent.click(thumbs[1]);
    await waitFor(()=>expect(panes.current.sourceApi.goTo).toHaveBeenLastCalledWith(5,0,undefined));
  });

  it('offers another document’s draft and waits for confirmation before saving it',async()=>{
    const key='moonlight-note-draft:paper';
    writeNoteDraft(key,'','Draft from another document','other-document');
    const view=mount();
    await screen.findByText('select source');
    fireEvent.click(screen.getByText('笔记'));
    expect((screen.getByLabelText('整篇阅读笔记') as HTMLTextAreaElement).value).toBe('');
    fireEvent.click(screen.getByText(/可恢复草稿/));
    fireEvent.click(screen.getByRole('button',{name:'恢复为草稿'}));
    expect((screen.getByLabelText('整篇阅读笔记') as HTMLTextAreaElement).value).toBe('Draft from another document');
    expect(mocks.updatePaper).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'用我的草稿覆盖'}));
    await waitFor(()=>expect(mocks.updatePaper).toHaveBeenCalledWith('paper',{notes:'Draft from another document'},0,''));
    view.unmount();
    localStorage.removeItem(key+':owner:other-document');
  });

  it('R-01: one tab saving its draft never clears another tab’s draft',()=>{
    localStorage.clear();
    const key='moonlight-note-draft:shared-paper';
    writeNoteDraft(key,'Common saved note','Draft from first browser tab','tab-a');
    writeNoteDraft(key,'Common saved note','Different draft from second tab','tab-b');
    // B succeeds and clears only its own entry.
    writeNoteDraft(key,'Common saved note','Common saved note','tab-b');
    expect(readNoteDraft(key,'tab-a')?.text).toBe('Draft from first browser tab');
    // A fresh document offers the old draft for explicit recovery.
    expect(readNoteDraft(key,'tab-new')).toBeNull();
    expect(listNoteDrafts(key).map(draft=>draft.text)).toEqual(['Draft from first browser tab']);
    // A's own successful save removes its entry without touching others.
    writeNoteDraft(key,'Common saved note','Common saved note','tab-a');
    expect(listNoteDrafts(key)).toEqual([]);
    localStorage.clear();
  });
  it('summarizes the source page after the translated pane scrolls a partial translation',async()=>{
    render(<Reader paper={scopedPaper} onBack={vi.fn()} onChanged={vi.fn()} onToast={vi.fn()}/>);
    await screen.findByText('select source');
    const before=panes.current.translated?.bytes;
    fireEvent.change(screen.getByLabelText('译文版本'),{target:{value:'trans-partial'}});
    await waitFor(()=>expect(panes.current.translated?.bytes).not.toBe(before));
    // 译文第 1 页对应源第 3 页（page_map[0]=2）。
    act(()=>{panes.current.translated.onScrollFraction(1,0.2);});
    fireEvent.click(screen.getByText('阅读助手'));
    fireEvent.click(screen.getByText('总结本页'));
    await waitFor(()=>expect(mocks.aiRun).toHaveBeenCalled());
    expect(mocks.aiRun.mock.calls[0][0].page).toBe(2);
  });
  it('parses the source page after the translated pane scrolls a partial translation',async()=>{
    render(<Reader paper={scopedPaper} onBack={vi.fn()} onChanged={vi.fn()} onToast={vi.fn()}/>);
    await screen.findByText('select source');
    const before=panes.current.translated?.bytes;
    fireEvent.change(screen.getByLabelText('译文版本'),{target:{value:'trans-partial'}});
    await waitFor(()=>expect(panes.current.translated?.bytes).not.toBe(before));
    act(()=>{panes.current.translated.onScrollFraction(1,0.2);});
    fireEvent.click(screen.getByLabelText('更多工具'));
    fireEvent.click(screen.getByRole('button',{name:'显示索引状态胶囊'}));
    fireEvent.click(screen.getByLabelText('更多解析选项'));
    fireEvent.click(screen.getByText('解析当前页'));
    await waitFor(()=>expect(panes.current.sourceApi.parsePage).toHaveBeenCalled());
    expect(panes.current.sourceApi.parsePage.mock.calls[0][0]).toBe(3);
  });
  it('keeps building the index after an individual page fails', async () => {
    render(<Reader paper={paper} showIndex onBack={vi.fn()} onChanged={vi.fn()} onToast={vi.fn()}/>);
    await screen.findByText('select source');
    panes.current.sourceApi.parsePage.mockRejectedValueOnce(new Error('无法读取页面文字'));
    fireEvent.click(screen.getByRole('button', { name: '更多解析选项' }));
    fireEvent.click(screen.getByRole('button', { name: '解析全文（10 页）' }));
    expect((await screen.findByRole('alert')).textContent).toContain('1 页解析失败。首个错误在第 1 页');
    expect(mocks.setBlocks).toHaveBeenCalledTimes(9);
    expect(mocks.setBlocks).toHaveBeenLastCalledWith('paper', 'src', 9, expect.any(Array));
  });
  it('shows the OCR entry for a scanned page and hides it for pages with native text',async()=>{
    mount();await screen.findByText('select source');
    // 未上报过文字层状态时不应误判为扫描页。
    expect(screen.queryByText('扫描页 · 一键 OCR')).toBeNull();
    // PdfPane 上报的是 0-based 页索引：第 1 页（index 0）没有文字层。
    act(()=>{panes.current.source.onNativeText(0,false);});
    expect(screen.getByText('扫描页 · 一键 OCR')).toBeTruthy();
    act(()=>{panes.current.source.onNativeText(0,true);});
    expect(screen.queryByText('扫描页 · 一键 OCR')).toBeNull();
  });
  it('requires confirmation before permanently deleting an annotation', async () => {
    const base = {paper_id:'paper', version_kind:'source', version_id:'src', page:2, rects:[], quote:'Important finding', comment:'Keep?', color:'yellow', created_at:0, updated_at:0};
    mocks.annotations.mockResolvedValue([{...base,id:'ann-1'}]);
    mount(); await screen.findByText('select source');
    fireEvent.click(screen.getByRole('button',{name:/^笔记/}));
    fireEvent.click(await screen.findByRole('button',{name:'删除'}));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('删除这条批注');
    expect(mocks.deleteAnnotation).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button',{name:'保留'}));
    await waitFor(()=>expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(mocks.deleteAnnotation).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'删除'}));
    const confirmDialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(confirmDialog).getByRole('button',{name:'删除批注'}));
    await waitFor(()=>expect(mocks.deleteAnnotation).toHaveBeenCalledWith('ann-1'));
  });
  it('keeps annotations on an older translation accessible after a retranslation', async () => {
    const oldTranslation = {...paper.versions[1], id:'old-trans', created_at:0};
    const multi = {...paper, versions:[paper.versions[0], paper.versions[1], oldTranslation]};
    mocks.annotations.mockResolvedValue([{
      id:'old-ann', paper_id:'paper', version_kind:'translated', version_id:'old-trans', page:2,
      rects:[{x:.1,y:.2,w:.2,h:.03}], quote:'旧译文里的高亮', comment:'历史批注保留', color:'yellow', created_at:0, updated_at:0,
    }]);
    render(<Reader paper={multi} onBack={vi.fn()} onChanged={vi.fn()} onToast={vi.fn()}/>);
    await screen.findByText('select source');
    fireEvent.click(screen.getByRole('button',{name:/^笔记/}));
    expect(await screen.findByText('旧译文里的高亮')).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'跳转'}));
    await waitFor(()=>expect((screen.getByLabelText('译文版本') as HTMLSelectElement).value).toBe('old-trans'));
    await waitFor(()=>expect(panes.current.translatedApi.goTo).toHaveBeenCalledWith(3,.2));
  });
  it('searches highlights and comments together with the color filter', async () => {
    const base = {paper_id:'paper', version_kind:'source', version_id:'src', rects:[], created_at:0, updated_at:0};
    mocks.annotations.mockResolvedValue([
      {...base,id:'a',page:2,color:'yellow',quote:'Memory reuse',comment:'Use in appendix'},
      {...base,id:'b',page:4,color:'green',quote:'Background detail',comment:'Confirm memory cost'},
    ]);
    mount(); await screen.findByText('select source');
    fireEvent.click(screen.getByRole('button',{name:/^笔记/}));
    fireEvent.change(await screen.findByRole('searchbox',{name:'搜索批注'}),{target:{value:'MEMORY'}});
    expect(screen.getByText('Memory reuse')).toBeTruthy();
    expect(screen.getByText('Background detail')).toBeTruthy();
    fireEvent.change(screen.getByRole('searchbox',{name:'搜索批注'}),{target:{value:'appendix'}});
    expect(screen.getByText('Memory reuse')).toBeTruthy();
    expect(screen.queryByText('Background detail')).toBeNull();
  });
  it('keeps legacy translations on the source page instead of pinning page one',async()=>{
    // 旧库里的历史译文只有 task_pages='legacy'，没有 page_map：应按 1:1 跟随源页。
    const legacy={...paper,versions:[paper.versions[0],{...paper.versions[1],id:'trans-legacy',task_pages:'legacy'}]};
    localStorage.setItem('pos:paper',JSON.stringify({page:7,fraction:.4}));
    render(<Reader paper={legacy} onBack={vi.fn()} onChanged={vi.fn()} onToast={vi.fn()}/>);
    await screen.findByText('select source');
    await waitFor(()=>expect(panes.current.translated?.bytes).toBeTruthy());
    expect(panes.current.translated.initialPage).toBe(7);
    await waitFor(()=>expect(panes.current.translatedApi.goTo).toHaveBeenCalledWith(7,.4));
    // 译文侧滚动到第 4 页仍对应源第 4 页，总结用 0-based 的 3。
    act(()=>{panes.current.translated.onScrollFraction(4,.3);});
    fireEvent.click(screen.getByText('阅读助手'));
    fireEvent.click(screen.getByText('总结本页'));
    await waitFor(()=>expect(mocks.aiRun).toHaveBeenCalled());
    expect(mocks.aiRun.mock.calls[0][0].page).toBe(3);
  });

  it('fast-paths structural internal links without scanning bibliography references',async()=>{
    mount();
    await screen.findByText('select source');
    const pane=panes.current.sourceApi;
    pane.extractReferences=vi.fn().mockResolvedValue([]);
    pane.goTo.mockClear();
    await act(async()=>{
      await panes.current.source.onInternalLink(2,0.1,{x:100,y:100},{page:2,fraction:0.1,name:'figure.1'});
      await panes.current.source.onInternalLink(3,0.2,{x:100,y:120},{page:3,fraction:0.2,name:'section.2'});
    });
    expect(pane.extractReferences).not.toHaveBeenCalled();
    expect(pane.goTo).toHaveBeenCalledWith(2,0.1,undefined);
    expect(pane.goTo).toHaveBeenCalledWith(3,0.2,undefined);
  });

  it('does not toast success or close quick explain bubble when saving annotation fails',async()=>{
    mocks.addAnnotation.mockRejectedValueOnce(new Error('disk full'));
    const toast=vi.fn();
    render(<Reader paper={paper} onBack={vi.fn()} onChanged={vi.fn()} onToast={toast}/>);
    fireEvent.click(await screen.findByText('select source'));
    fireEvent.click(screen.getByTitle('AI 就地解释选段'));
    const bubble=within(await screen.findByRole('dialog',{name:/就地释义|解释/}));
    await bubble.findByText('释义内容');
    fireEvent.click(bubble.getByRole('button',{name:'存入高亮批注'}));
    await screen.findByText('disk full');
    expect(toast).not.toHaveBeenCalledWith('已存入高亮批注');
    expect(bubble.getByText('释义内容')).toBeTruthy();
  });

  it('attaches active quote-bar selection to composer questions and context preview',async()=>{
    mocks.aiAction.mockImplementation(async(action:string)=>action==='preview'?{prompt:'p',context_info:{pages:[3],characters:10,indexed_pages:1,total_pages:10}}:({}));
    mount();
    fireEvent.click(await screen.findByText('select source'));
    expect(document.querySelector('.quote-bar')?.textContent).toContain('selected words');
    const field=screen.getByLabelText('论文提问') as HTMLTextAreaElement;
    fireEvent.change(field,{target:{value:'这是什么意思？'}});

    // Context preview also includes the quoted passage.
    fireEvent.click(screen.getByRole('button',{name:'上下文设置'}));
    fireEvent.click(screen.getByRole('button',{name:'查看将发送的上下文'}));
    await waitFor(()=>expect(mocks.aiAction).toHaveBeenCalledWith('preview',expect.objectContaining({
      question:expect.stringContaining('selected words'),
    })));

    // Submitting a typed question sends both the quote and the question, then clears the quote-bar.
    fireEvent.click(screen.getByRole('button',{name:'发送问题'}));
    await waitFor(()=>expect(mocks.aiRun).toHaveBeenCalled());
    const sent=mocks.aiRun.mock.calls[0][0].question as string;
    expect(sent).toContain('第 3 页');
    expect(sent).toContain('selected words');
    expect(sent).toContain('这是什么意思？');
    await waitFor(()=>expect(document.querySelector('.quote-bar')).toBeNull());

    // Explicit quick prompts are never wrapped with an active selection.
    fireEvent.click(screen.getByText('select source'));
    mocks.aiRun.mockClear();
    fireEvent.click(screen.getByRole('button',{name:'提炼核心贡献'}));
    await waitFor(()=>expect(mocks.aiRun).toHaveBeenCalled());
    expect(mocks.aiRun.mock.calls[0][0].question).toBe('提炼这篇论文的核心贡献与创新点。');

    // Dismissing the quote-bar stops attaching the quote on the next question.
    fireEvent.click(screen.getByRole('button',{name:'取消引用'}));
    expect(document.querySelector('.quote-bar')).toBeNull();
    mocks.aiRun.mockClear();
    fireEvent.change(field,{target:{value:'只问这个问题'}});
    fireEvent.click(screen.getByRole('button',{name:'发送问题'}));
    await waitFor(()=>expect(mocks.aiRun).toHaveBeenCalled());
    expect(mocks.aiRun.mock.calls[0][0].question).toBe('只问这个问题');
  });

  it('switches away from 选段翻译 when clicking the 笔记 or 阅读助手 tabs', async () => {
    mount();
    await screen.findByText('select source');
    fireEvent.click(screen.getByText('select source'));
    fireEvent.click(screen.getByTitle(/在侧栏翻译选段/));
    expect(await screen.findByRole('region', { name: '选段翻译' })).toBeTruthy();
    await screen.findByText('译文内容');
    const tabs = document.querySelector('.side-tabs') as HTMLElement;
    fireEvent.click(within(tabs).getByText('笔记'));
    await waitFor(() => expect(screen.queryByRole('region', { name: '选段翻译' })).toBeNull());
    expect(screen.getByLabelText('整篇阅读笔记')).toBeTruthy();

    fireEvent.click(screen.getByText('select source'));
    fireEvent.click(screen.getByTitle(/在侧栏翻译选段/));
    expect(await screen.findByRole('region', { name: '选段翻译' })).toBeTruthy();
    fireEvent.click(within(tabs).getByText('阅读助手'));
    await waitFor(() => expect(screen.queryByRole('region', { name: '选段翻译' })).toBeNull());
    expect(screen.getByText('总结本页')).toBeTruthy();
  });

  it('keeps 选段翻译 available after opening a citation and restores it from its tab or close button', async () => {
    mount();
    await screen.findByText('select source');
    const pane = panes.current.sourceApi;
    pane.extractReferences = vi.fn().mockResolvedValue([
      { id: 'r12', number: '12', text: 'The cited paper', page: 8, x: 60, y: 230, destinations: ['cite.12'] },
    ]);
    fireEvent.click(screen.getByText('select source'));
    fireEvent.click(screen.getByTitle(/在侧栏翻译选段/));
    expect(await screen.findByRole('region', { name: '选段翻译' })).toBeTruthy();
    await screen.findByText('译文内容');
    expect(mocks.translateText).toHaveBeenCalledTimes(1);

    await act(async () => {
      await panes.current.source.onTextReference({ kind: 'citation', label: '[12]', number: '12', queries: ['[12]'], text: '[12]', index: 0, length: 4 });
    });
    const panel = await screen.findByRole('region', { name: '参考文献' });
    expect(within(panel).getByText('The cited paper')).toBeTruthy();
    expect(screen.queryByRole('region', { name: '选段翻译' })).toBeNull();
    const tabs = document.querySelector('.side-tabs') as HTMLElement;
    const translationTab = within(tabs).getByRole('button', { name: /选段翻译/ });

    fireEvent.click(translationTab);
    const restored = await screen.findByRole('region', { name: '选段翻译' });
    expect(within(restored).getByText('selected words')).toBeTruthy();
    expect(within(restored).getByText('译文内容')).toBeTruthy();
    expect(mocks.translateText).toHaveBeenCalledTimes(1);

    fireEvent.click(within(document.querySelector('.side-tabs') as HTMLElement).getByRole('button', { name: /参考文献/ }));
    await screen.findByRole('region', { name: '参考文献' });
    fireEvent.click(screen.getByRole('button', { name: '关闭参考文献' }));
    const restoredAgain = await screen.findByRole('region', { name: '选段翻译' });
    expect(within(restoredAgain).getByText('selected words')).toBeTruthy();
    expect(within(restoredAgain).getByText('译文内容')).toBeTruthy();
    expect(mocks.translateText).toHaveBeenCalledTimes(1);
  });

  it('preserves 选段翻译 across tab switches and clears it from its own close and clear controls', async () => {
    mount();
    await screen.findByText('select source');
    fireEvent.click(screen.getByText('select source'));
    fireEvent.click(screen.getByTitle(/在侧栏翻译选段/));
    expect(await screen.findByRole('region', { name: '选段翻译' })).toBeTruthy();
    await screen.findByText('译文内容');
    const tabs = () => document.querySelector('.side-tabs') as HTMLElement;

    fireEvent.click(within(tabs()).getByText('笔记'));
    await waitFor(() => expect(screen.queryByRole('region', { name: '选段翻译' })).toBeNull());
    expect(screen.getByLabelText('整篇阅读笔记')).toBeTruthy();
    expect(within(tabs()).getByRole('button', { name: /选段翻译/ })).toBeTruthy();

    fireEvent.click(within(tabs()).getByRole('button', { name: /选段翻译/ }));
    const restored = await screen.findByRole('region', { name: '选段翻译' });
    expect(within(restored).getByText('selected words')).toBeTruthy();
    expect(within(restored).getByText('译文内容')).toBeTruthy();
    expect(mocks.translateText).toHaveBeenCalledTimes(1);

    fireEvent.click(within(tabs()).getByText('阅读助手'));
    await waitFor(() => expect(screen.queryByRole('region', { name: '选段翻译' })).toBeNull());
    expect(screen.getByText('总结本页')).toBeTruthy();
    expect(within(tabs()).getByRole('button', { name: /选段翻译/ })).toBeTruthy();
    fireEvent.click(within(tabs()).getByRole('button', { name: /选段翻译/ }));
    expect(await screen.findByRole('region', { name: '选段翻译' })).toBeTruthy();

    fireEvent.click(screen.getByLabelText('清空译文'));
    await waitFor(() => expect(screen.queryByRole('region', { name: '选段翻译' })).toBeNull());
    expect(within(tabs()).queryByRole('button', { name: /选段翻译/ })).toBeNull();
    expect(screen.getByText('总结本页')).toBeTruthy();

    fireEvent.click(screen.getByText('select source'));
    fireEvent.click(screen.getByTitle(/在侧栏翻译选段/));
    expect(await screen.findByRole('region', { name: '选段翻译' })).toBeTruthy();
    fireEvent.click(screen.getByLabelText('关闭选段翻译'));
    await waitFor(() => expect(screen.queryByRole('region', { name: '选段翻译' })).toBeNull());
    expect(within(tabs()).queryByRole('button', { name: /选段翻译/ })).toBeNull();
    expect(screen.getByText('总结本页')).toBeTruthy();
  });

  it('keeps a completed background 选段翻译 when selecting new text while parked on 参考文献', async () => {
    mount();
    await screen.findByText('select source');
    const pane = panes.current.sourceApi;
    pane.extractReferences = vi.fn().mockResolvedValue([
      { id: 'r12', number: '12', text: 'The cited paper', page: 8, x: 60, y: 230, destinations: [] },
    ]);
    fireEvent.click(screen.getByText('select source'));
    fireEvent.click(screen.getByTitle(/在侧栏翻译选段/));
    expect(await screen.findByRole('region', { name: '选段翻译' })).toBeTruthy();
    await screen.findByText('译文内容');

    await act(async () => {
      await panes.current.source.onTextReference({ kind: 'citation', label: '[12]', number: '12', queries: ['[12]'], text: '[12]', index: 0, length: 4 });
    });
    await screen.findByRole('region', { name: '参考文献' });

    act(() => {
      panes.current.source.onSelect({ page: 4, rects: [{ x: .2, y: .2, w: .1, h: .1 }], quote: 'another passage', side: 'source' });
    });
    const tabs = document.querySelector('.side-tabs') as HTMLElement;
    fireEvent.click(within(tabs).getByRole('button', { name: /选段翻译/ }));
    const restored = await screen.findByRole('region', { name: '选段翻译' });
    expect(within(restored).getByText('selected words')).toBeTruthy();
    expect(within(restored).getByText('译文内容')).toBeTruthy();
    expect(within(restored).queryByText('another passage')).toBeNull();
    expect(mocks.translateText).toHaveBeenCalledTimes(1);
  });

  it('clamps jumpTo targets to the valid source page range', async () => {
    mount();
    await screen.findByText('select source');
    act(() => { void panes.current.source.onInternalLink(999, 0); });
    await waitFor(() => expect(panes.current.sourceApi.goTo).toHaveBeenLastCalledWith(10, 0, undefined));
    expect((screen.getByLabelText('跳转页码') as HTMLInputElement).value).toBe('10');
  });

  it('cancels a superseded in-flight selection translation request',async()=>{
    let resolveFirst!:(value:{text:string})=>void;
    let resolveSecond!:(value:{text:string})=>void;
    mocks.translateText
      .mockImplementationOnce(()=>new Promise((resolve)=>{resolveFirst=resolve;}))
      .mockImplementationOnce(()=>new Promise((resolve)=>{resolveSecond=resolve;}));
    mount();
    await screen.findByText('select source');
    act(()=>panes.current.source.onSelect({page:3,rects:[{x:.1,y:.1,w:.1,h:.1}],quote:'first text',side:'source'}));
    fireEvent.click(screen.getByRole('button',{name:'在侧栏翻译选段'}));
    await waitFor(()=>expect(mocks.translateText).toHaveBeenCalledTimes(1));
    const firstRequestId=mocks.translateText.mock.calls[0][1];

    act(()=>panes.current.source.onSelect({page:4,rects:[{x:.2,y:.2,w:.1,h:.1}],quote:'second text',side:'source'}));
    fireEvent.click(screen.getByRole('button',{name:'翻译选段'}));
    await waitFor(()=>expect(mocks.translateText).toHaveBeenCalledTimes(2));
    expect(mocks.aiAction).toHaveBeenCalledWith('cancel',{request_id:firstRequestId});

    await act(async()=>{resolveFirst({text:'旧译文'});resolveSecond({text:'新译文'});await Promise.resolve();});
    expect(await screen.findByText('新译文')).toBeTruthy();
    expect(screen.queryByText('旧译文')).toBeNull();
  });

  it('resizes, keyboard-adjusts, persists and resets the 选段翻译 source/translation splitter',async()=>{
    localStorage.removeItem('moonlight-selection-translation-split');
    mount();
    fireEvent.click(await screen.findByText('select source'));
    fireEvent.click(screen.getByRole('button',{name:'在侧栏翻译选段'}));
    await screen.findByRole('region',{name:'选段翻译'});
    const panesEl=document.querySelector('.selection-translation-panes') as HTMLElement;
    const topEl=document.querySelector('.selection-translation-top') as HTMLElement;
    const splitter=screen.getByRole('separator',{name:'拖动调整原文与译文高度'});
    Object.defineProperty(panesEl,'getBoundingClientRect',{value:()=>({left:0,top:100,right:360,bottom:600,width:360,height:500}),configurable:true});

    fireEvent.pointerDown(splitter,{clientY:250});
    act(()=>{window.dispatchEvent(new MouseEvent('pointermove',{clientY:350,bubbles:true}));});
    act(()=>{window.dispatchEvent(new MouseEvent('pointerup',{clientY:350,bubbles:true}));});
    expect(topEl.style.flex).toBe('0 0 50%');
    expect(Number(localStorage.getItem('moonlight-selection-translation-split'))).toBeCloseTo(0.5,2);

    fireEvent.keyDown(splitter,{key:'ArrowDown'});
    expect(Number(localStorage.getItem('moonlight-selection-translation-split'))).toBeCloseTo(0.55,2);

    fireEvent.doubleClick(splitter);
    expect(topEl.style.flex).toBe('');
    expect(localStorage.getItem('moonlight-selection-translation-split')).toBeNull();
  });

  it('applies Zotero-style eye-care green PDF paper tint from the reader header menu',async()=>{
    localStorage.removeItem('moonlight-pdf-paper');
    localStorage.removeItem('moonlight-theme-mode');
    mount();
    await screen.findByText('select source');
    fireEvent.click(screen.getByRole('button',{name:'护眼纸色'}));
    const menu=within(await screen.findByRole('dialog',{name:'护眼纸面底色'}));
    fireEvent.click(menu.getByRole('button',{name:'豆沙绿'}));
    expect(document.documentElement.dataset.pdfTint).toBe('true');
    expect(document.documentElement.dataset.pdfPaper).toBe('green');
    expect(document.documentElement.style.getPropertyValue('--pdf-paper-bg')).toBe('#c7edcc');
    expect(localStorage.getItem('moonlight-pdf-paper')).toBe('green');
    // Reset cleanly so subsequent tests don't inherit tint state.
    fireEvent.click(menu.getByRole('button',{name:'原始白底'}));
    expect(document.documentElement.dataset.pdfTint).toBe('false');
  });
});
