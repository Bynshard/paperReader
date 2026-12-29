import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';

const mocks = vi.hoisted(() => ({paperPage:vi.fn(),taxonomy:vi.fn(),appInfo:vi.fn(),getPaper:vi.fn(),zoteroProbe:vi.fn(),zoteroImport:vi.fn(),pickDirectory:vi.fn(),saveText:vi.fn(),syncStatus:vi.fn(),listJobs:vi.fn(),onEvent:vi.fn(()=>()=>{}),pickPdfs:vi.fn(),refreshMetadata:vi.fn(),isDesktop:vi.fn()}));
vi.mock('../src/api', () => ({api:mocks}));
vi.mock('../src/Reader', () => ({default:({paper,active}:any) => <div data-active={active !== false}><span>Reading {paper.title}</span><span data-versions={paper.versions?.length ?? 0} /></div>}));
vi.mock('../src/SettingsModal', () => ({default:(props:any) => <div data-testid="settings-modal" data-tab={props.initialTab}>settings:{props.initialTab}</div>}));
const paper = (id:string) => ({id,title:`Paper ${id}`,authors:'Author',imported_at:0,updated_at:0,favorite:false,read_status:'unread',deleted:false,categories:[],tags:[],has_translation:false});
function deferred<T>() {
  let resolve!: (value:T)=>void;
  const promise = new Promise<T>((done)=>{resolve=done;});
  return {promise,resolve};
}
function mount() {
  const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
  return render(<QueryClientProvider client={client}><App/></QueryClientProvider>);
}
beforeEach(()=>{
  vi.clearAllMocks();
  mocks.isDesktop.mockReturnValue(true);
  mocks.taxonomy.mockResolvedValue({categories:[],tags:[]});
  mocks.appInfo.mockResolvedValue({});
  mocks.syncStatus.mockResolvedValue({configured:false,running:false});
  mocks.listJobs.mockResolvedValue([]);
});
describe('library asynchronous requests',()=>{
  it('offers existing taxonomy on LAN while keeping desktop management and sync calls out', async () => {
    mocks.isDesktop.mockReturnValue(false);
    mocks.appInfo.mockResolvedValue({ headless: true });
    mocks.taxonomy.mockResolvedValue({categories:[{id:'c',name:'Existing folder'}],tags:[{id:'t',name:'Existing tag'}]});
    mocks.paperPage.mockResolvedValue({items:[paper('A')],total:1,offset:0,limit:100});
    mount();
    const folder = await screen.findByRole('button', { name: 'Existing folder' });
    expect(screen.queryByRole('button', { name: '新建 / 管理' })).toBeNull();
    expect(screen.queryByRole('button', { name: '管理', exact: true })).toBeNull();
    fireEvent.contextMenu(folder);
    expect(screen.queryByRole('dialog',{name:'目录操作'})).toBeNull();
    fireEvent.click(folder);
    await waitFor(() => expect(mocks.paperPage).toHaveBeenCalledWith(expect.objectContaining({ category: 'c' })));
    expect(mocks.syncStatus).not.toHaveBeenCalled();
  });
  it('allows a custom Zotero directory and passes migration choices to the backend',async()=>{
    mocks.paperPage.mockResolvedValue({items:[],total:0,offset:0,limit:100});
    mocks.zoteroProbe.mockResolvedValueOnce({found:false,collections:[]}).mockResolvedValue({found:true,data_dir:'/custom/Zotero',source:'sqlite',items:20,collections:[{id:1,key:'1:COLL0001',name:'Research',items:20}]});
    mocks.zoteroImport.mockResolvedValue({imported:20,updated:0,duplicates:0,attachments:22,annotations:5,without_pdf:1,missing_attachments:[{item:'A',attachment:'B',path:'attachments:missing.pdf',reason:'linked_base_directory_required'}],errors:[],warnings:[]});
    mocks.saveText.mockResolvedValue({saved:true});
    mount();fireEvent.click(screen.getByRole('button',{name:'导入论文'}));
    fireEvent.click(await screen.findByText('从 Zotero 导入'));
    await screen.findByText(/未找到 Zotero 数据目录/);
    fireEvent.change(screen.getByLabelText('Zotero 数据目录'),{target:{value:'/custom/Zotero'}});
    fireEvent.click(screen.getByText('读取目录'));
    await screen.findByText('Research');
    fireEvent.click(screen.getByLabelText(/Research/));
    fireEvent.change(screen.getByLabelText('外链附件基础目录'),{target:{value:'/papers'}});
    const pageReadsBeforeImport=mocks.paperPage.mock.calls.length;
    const taxonomyReadsBeforeImport=mocks.taxonomy.mock.calls.length;
    fireEvent.click(screen.getByText('开始导入'));
    await waitFor(()=>expect(mocks.zoteroImport).toHaveBeenCalledWith({data_dir:'/custom/Zotero',collections:['1:COLL0001'],copy_attachments:true,linked_base_dir:'/papers'}));
    await waitFor(()=>expect(mocks.paperPage.mock.calls.length).toBeGreaterThan(pageReadsBeforeImport));
    await waitFor(()=>expect(mocks.taxonomy.mock.calls.length).toBeGreaterThan(taxonomyReadsBeforeImport));
    await screen.findByText(/需指定外链基础目录/);
    fireEvent.click(screen.getByText('保存完整迁移报告'));
    expect(mocks.saveText).toHaveBeenCalledWith('zotero-migration-report.json',expect.stringContaining('missing_attachments'));
  });
  it('keeps a late old search from replacing newer results and sends favorite to the backend',async()=>{
    const old=deferred<any>();
    mocks.paperPage.mockImplementation((opts)=>opts.query==='older' ? old.promise : Promise.resolve({items:[paper(opts.query || 'initial')],total:1,offset:0,limit:100}));
    mount();
    await screen.findByText('Paper initial');
    const input=screen.getByRole('textbox', { name: '论文搜索' });
    fireEvent.change(input,{target:{value:'older'}});
    await waitFor(()=>expect(mocks.paperPage).toHaveBeenCalledWith(expect.objectContaining({query:'older'})));
    fireEvent.change(input,{target:{value:'newer'}});
    await screen.findByText('Paper newer');
    await act(async()=>{old.resolve({items:[paper('older')],total:1,offset:0,limit:100});});
    expect(screen.queryByText('Paper older')).toBeNull();
    expect(screen.getByText('Paper newer')).toBeTruthy();
    // Batch G5 added a 星标 quick-filter pill, so scope the sidebar click.
    fireEvent.click(within(screen.getByRole('complementary',{name:'论文库导航'})).getByText('星标'));
    await waitFor(()=>expect(mocks.paperPage).toHaveBeenCalledWith(expect.objectContaining({favorite:true,limit:100,offset:0})));
  });
  it('parses search operators while preserving the remaining full-text query', async () => {
    mocks.paperPage.mockResolvedValue({items:[paper('A')],total:1,offset:0,limit:100});
    mount();
    const input = await screen.findByRole('textbox', { name: '论文搜索' });
    fireEvent.change(input, { target: { value: 'tag:MoE is:unread memory' } });
    await waitFor(() => expect(mocks.paperPage).toHaveBeenCalledWith(expect.objectContaining({ query: 'memory', tag: 'MoE', status: 'unread', limit: 100, offset: 0 })));
  });
  it('opens the most recently selected paper when detail requests resolve out of order',async()=>{
    const first=deferred<any>(),second=deferred<any>();
    mocks.paperPage.mockResolvedValue({items:[paper('A'),paper('B')],total:2,offset:0,limit:100});
    mocks.getPaper.mockImplementation((id)=>id==='A'?first.promise:second.promise);
    mount();
    // Single click previews (Inspector); double click opens the reader.
    fireEvent.doubleClick(await screen.findByText('Paper A'));
    fireEvent.doubleClick(screen.getByText('Paper B'));
    await act(async()=>{second.resolve({...paper('B'),versions:[]});});
    await screen.findByText('Reading Paper B');
    await act(async()=>{first.resolve({...paper('A'),versions:[]});});
    expect(screen.queryByText('Reading Paper A')).toBeNull();
    expect(screen.getByText('Reading Paper B')).toBeTruthy();
  });
  it('keeps multiple readers mounted and switches between workspace tabs without unloading them',async()=>{
    mocks.paperPage.mockResolvedValue({items:[paper('A'),paper('B')],total:2,offset:0,limit:100});
    mocks.getPaper.mockImplementation(async(id:string)=>({...paper(id),versions:[]}));
    mount();
    fireEvent.doubleClick(await screen.findByText('Paper A'));
    await screen.findByText('Reading Paper A');
    fireEvent.click(screen.getByRole('tab',{name:/论文库/}));
    fireEvent.doubleClick(await screen.findByText('Paper B'));
    await screen.findByText('Reading Paper B');
    // Both readers stay mounted; only the active pane is visible.
    expect(screen.getByText('Reading Paper A')).toBeTruthy();
    expect(screen.getByText('Reading Paper A').closest('.workspace-pane')?.hasAttribute('hidden')).toBe(true);
    expect(screen.getByText('Reading Paper A').parentElement?.getAttribute('data-active')).toBe('false');
    fireEvent.click(screen.getByRole('tab',{name:/Paper A/}));
    expect(screen.getByText('Reading Paper A').closest('.workspace-pane')?.hasAttribute('hidden')).toBe(false);
    expect(screen.getByText('Reading Paper A').parentElement?.getAttribute('data-active')).toBe('true');
    fireEvent.keyDown(window,{key:'w',ctrlKey:true});
    await waitFor(()=>expect(screen.queryByText('Reading Paper A')).toBeNull());
    expect(screen.getByText('Reading Paper B')).toBeTruthy();
    expect(screen.getByRole('tab',{name:/Paper B/}).getAttribute('aria-selected')).toBe('true');
  });
  it('refreshes every open tab when a background job completes',async()=>{
    let listener:(event:any)=>void=()=>undefined;
    mocks.onEvent.mockImplementation((callback:any)=>{listener=callback;return ()=>undefined;});
    mocks.paperPage.mockResolvedValue({items:[paper('A'),paper('B')],total:2,offset:0,limit:100});
    let aVersions=0;
    mocks.getPaper.mockImplementation(async(id:string)=>id==='A'
      ? {...paper('A'),versions:aVersions?[{id:'t',paper_id:'A',kind:'translated',sha256:'x',rel_path:'x',pages:1,bytes:1,lang:'zh',created_at:1}]:[]}
      : {...paper('B'),versions:[]});
    mount();
    fireEvent.doubleClick(await screen.findByText('Paper A'));
    await screen.findByText('Reading Paper A');
    fireEvent.click(screen.getByRole('tab',{name:/论文库/}));
    fireEvent.doubleClick(await screen.findByText('Paper B'));
    await screen.findByText('Reading Paper B');
    aVersions=1;
    await act(async()=>{listener({event:'job',jobId:'j1',status:'completed'});});
    await waitFor(()=>expect(screen.getByText('Reading Paper A').closest('.workspace-pane')?.querySelector('[data-versions="1"]')).toBeTruthy());
  });
});

describe('Batch G5 quick filters + onboarding (library-ui)', () => {
  it('sends has_translation and reading-status filters to the backend', async () => {
    mocks.paperPage.mockResolvedValue({items:[paper('A')],total:1,offset:0,limit:100});
    mount();
    await screen.findByText('Paper A');
    const pills = () => screen.getByRole('group',{name:'快捷筛选'});
    fireEvent.click(within(pills()).getByRole('button',{name:'已有译文'}));
    await waitFor(()=>expect(mocks.paperPage).toHaveBeenCalledWith(expect.objectContaining({has_translation:true,limit:100,offset:0})));
    fireEvent.click(within(pills()).getByRole('button',{name:'在读'}));
    await waitFor(()=>expect(mocks.paperPage).toHaveBeenCalledWith(expect.objectContaining({status:'reading'})));
    fireEvent.click(within(pills()).getByRole('button',{name:'已读'}));
    await waitFor(()=>expect(mocks.paperPage).toHaveBeenCalledWith(expect.objectContaining({status:'read'})));
    expect(within(pills()).getByRole('button',{name:'已读'}).getAttribute('aria-pressed')).toBe('true');
  });

  it('routes the onboarding API-key CTA to the translation settings pane', async () => {
    mocks.paperPage.mockResolvedValue({items:[],total:0,offset:0,limit:100});
    mocks.appInfo.mockResolvedValue({version:'0.1.0',library:'/tmp/lib',headless:false,model:'deepseek-flash',credentialConfigured:false});
    mount();
    await screen.findByLabelText('新手引导');
    fireEvent.click(screen.getByRole('button',{name:'立即配置'}));
    expect((await screen.findByTestId('settings-modal')).getAttribute('data-tab')).toBe('translation');
  });
});

describe('Batch G6 job progress badges (library-ui)', () => {
  it('shows list-row capsules and workspace-tab percentage badges from list_jobs', async () => {
    mocks.paperPage.mockResolvedValue({items:[paper('A')],total:1,offset:0,limit:100});
    mocks.getPaper.mockResolvedValue({...paper('A'),versions:[]});
    mocks.listJobs.mockResolvedValue([{id:'j1',paper_id:'A',status:'running',progress:42,created_at:1}]);
    mount();
    // Row capsule in the library table.
    expect((await screen.findByLabelText('翻译进度 42%')).textContent).toContain('42%');
    fireEvent.doubleClick(await screen.findByText('Paper A'));
    await screen.findByText('Reading Paper A');
    const badge = await screen.findByLabelText('Paper A 翻译进度 42%');
    expect(badge.textContent).toBe('42%');
    expect(document.querySelector('.workspace-tab-progress-line')).toBeTruthy();
  });

  it('applies finer progress from job events to the same paper', async () => {
    let listener:(event:any)=>void = () => undefined;
    mocks.onEvent.mockImplementation((callback:any)=>{listener=callback;return ()=>undefined;});
    mocks.paperPage.mockResolvedValue({items:[paper('A')],total:1,offset:0,limit:100});
    mocks.listJobs.mockResolvedValue([{id:'j1',paper_id:'A',status:'running',created_at:1}]);
    mount();
    await screen.findByLabelText('翻译状态 翻译中');
    await act(async()=>{listener({event:'job',jobId:'j1',status:'running',progress:57});});
    await screen.findByLabelText('翻译进度 57%');
    // A terminal event clears the badge again.
    await act(async()=>{listener({event:'job',jobId:'j1',status:'completed'});});
    await waitFor(()=>expect(screen.queryByLabelText('翻译进度 57%')).toBeNull());
  });
});

describe('Batch H review fixes (library/app)', () => {
  it('routes a rejected translation key to the translation settings pane', async () => {
    mocks.paperPage.mockResolvedValue({items:[],total:0,offset:0,limit:100});
    mocks.listJobs.mockResolvedValue([{id:'j1',paper_id:'A',status:'failed',error:'401 Unauthorized: invalid api key',created_at:1,title:'Paper A'}]);
    mount();
    fireEvent.click(await screen.findByRole('button',{name:/任务中心/}));
    fireEvent.click(await screen.findByRole('button',{name:'前往设置填写 Key'}));
    expect((await screen.findByTestId('settings-modal')).getAttribute('data-tab')).toBe('translation');
  });

  it('TR-02: wires the BabelDOC check action to the translation settings pane', async () => {
    mocks.paperPage.mockResolvedValue({items:[],total:0,offset:0,limit:100});
    mocks.listJobs.mockResolvedValue([{id:'j1',paper_id:'A',status:'failed',error:'babeldoc binary not found',created_at:1,title:'Paper A'}]);
    mount();
    fireEvent.click(await screen.findByRole('button',{name:/任务中心/}));
    fireEvent.click(await screen.findByRole('button',{name:'检查翻译引擎'}));
    expect((await screen.findByTestId('settings-modal')).getAttribute('data-tab')).toBe('translation');
  });

  it('PAD-02: hides the desktop-only import entry in the browser/LAN (headless) client', async () => {
    mocks.appInfo.mockResolvedValue({version:'0.1.0',library:'/srv/lib',headless:true,model:'deepseek-flash',credentialConfigured:true});
    mocks.paperPage.mockResolvedValue({items:[paper('A')],total:1,offset:0,limit:100});
    mount();
    await screen.findByText('Paper A');
    await waitFor(()=>expect(screen.queryByRole('button',{name:'导入论文'})).toBeNull());
  });

  it('PAD-02: hides the desktop-only import entry on an unpaired browser view', async () => {
    const pairingError = new Error('平板端尚未配对：请用桌面端显示的带 token 链接重新打开');
    mocks.appInfo.mockRejectedValue(pairingError);
    mocks.paperPage.mockRejectedValue(pairingError);
    mount();
    await screen.findByText(/加载失败：平板端尚未配对/);
    expect(screen.queryByRole('button',{name:'导入论文'})).toBeNull();
    expect(screen.queryByRole('button',{name:'导入 PDF'})).toBeNull();
    expect(screen.queryByRole('button',{name:'拖入或选择 PDF'})).toBeNull();
  });

  it('LOCAL-03: does not send a references-only DOI to the online registry', async () => {
    mocks.paperPage.mockResolvedValue({items:[],total:0,offset:0,limit:100});
    mocks.pickPdfs.mockResolvedValue([
      {status:'imported',paper_id:'A'},
      {status:'imported',paper_id:'B'},
      {status:'imported',paper_id:'C'},
    ]);
    mocks.refreshMetadata.mockResolvedValue({metadata_source:'Crossref',updated_fields:['venue']});
    const base = {...paper('x'),venue:null,year:null,abstract:null};
    mocks.getPaper.mockImplementation(async (id:string) => {
      if (id === 'A') return {...base,id:'A',doi:'10.1000/trusted',is_doi_verified:true};
      if (id === 'B') return {...base,id:'B',doi:'10.1000/references-only',is_doi_verified:false};
      return {...base,id:'C',doi:'10.1000/scraped',doi_source:'references'};
    });
    mount();
    fireEvent.click(screen.getByRole('button',{name:'导入论文'}));
    fireEvent.click(await screen.findByRole('button',{name:'导入本地 PDF'}));
    await waitFor(()=>expect(mocks.refreshMetadata).toHaveBeenCalledTimes(1));
    expect(mocks.refreshMetadata).toHaveBeenCalledWith('A', false);
  });
});
