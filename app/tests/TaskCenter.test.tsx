import { StrictMode } from 'react';
import {act,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {beforeEach,describe,expect,it,vi} from 'vitest';
import type {JobEvent,LibraryJob} from '../src/types';

vi.mock('../src/api',()=>({
  api:{
    listJobs:vi.fn(),
    onEvent:vi.fn(()=>()=>undefined),
    startTranslate:vi.fn(async()=>({job_id:'new-job'})),
    cancelJob:vi.fn(async()=>({ok:true})),
  },
}));

import {api} from '../src/api';
import TaskCenter from '../src/TaskCenter';

const listJobs=vi.mocked(api.listJobs);
const onEvent=vi.mocked(api.onEvent);
const startTranslate=vi.mocked(api.startTranslate);

const job=(overrides:Partial<LibraryJob>&{thinking?:boolean}={}):LibraryJob&{thinking?:boolean}=>({
  id:'j1',
  paper_id:'p1',
  status:'failed',
  created_at:Date.now()-6000,
  updated_at:Date.now(),
  title:'注意力机制',
  pages:'1-3',
  error:'401 Unauthorized: invalid_api_key Incorrect API key',
  thinking:true,
  ...overrides,
});

beforeEach(()=>{
  vi.clearAllMocks();
  listJobs.mockResolvedValue([job()]);
  onEvent.mockReturnValue(()=>undefined);
  startTranslate.mockResolvedValue({job_id:'new-job'});
});

describe('TaskCenter humanised failures',()=>{
  it('applies the initial list after StrictMode replays its effect', async () => {
    render(<StrictMode><TaskCenter onClose={vi.fn()} onOpen={vi.fn()}/></StrictMode>);
    expect(await screen.findByText('注意力机制')).toBeTruthy();
    expect(listJobs).toHaveBeenCalledTimes(1);
  });

  it('shows the human card, the suggested action and a collapsed raw-log details block',async()=>{
    render(<TaskCenter onClose={vi.fn()} onOpen={vi.fn()}/>);
    expect(await screen.findByText('API Key 无效或未配置')).toBeTruthy();
    expect(screen.getByText(/请前往「设置 → 模型与 API/)).toBeTruthy();
    const summary=screen.getByText('查看原始技术日志');
    const details=summary.closest('details');
    expect(details).toBeTruthy();
    expect(details?.open).toBe(false);
    expect(details?.querySelector('pre')?.textContent).toContain('invalid_api_key');
    expect(screen.getByRole('button',{name:/前往设置填写 Key/})).toBeTruthy();
    expect(screen.getByRole('button',{name:/关闭思考快速重试/})).toBeTruthy();
  });

  it('opens the document translation settings when its key is rejected',async()=>{
    const onOpenSettings=vi.fn();
    render(<TaskCenter onClose={vi.fn()} onOpen={vi.fn()} onOpenSettings={onOpenSettings}/>);
    fireEvent.click(await screen.findByRole('button',{name:/前往设置填写 Key/}));
    expect(onOpenSettings).toHaveBeenCalledWith('translation');
  });

  it('quick-retries a thinking job with thinking disabled',async()=>{
    render(<TaskCenter onClose={vi.fn()} onOpen={vi.fn()}/>);
    fireEvent.click(await screen.findByRole('button',{name:/关闭思考快速重试/}));
    await waitFor(()=>expect(startTranslate).toHaveBeenCalledWith('p1','1-3',undefined,false));
  });

  it('keeps the original thinking choice on a normal retry',async()=>{
    render(<TaskCenter onClose={vi.fn()} onOpen={vi.fn()}/>);
    fireEvent.click(await screen.findByRole('button',{name:'重试'}));
    await waitFor(()=>expect(startTranslate).toHaveBeenCalledWith('p1','1-3',undefined,true));
  });

  it('shows running progress badges and a progress bar from job events',async()=>{
    const callbacks:Array<(msg:JobEvent|{event:string;[k:string]:unknown})=>void>=[];
    onEvent.mockImplementation((callback)=>{callbacks.push(callback);return ()=>undefined;});
    listJobs.mockResolvedValue([job({status:'translating',error:undefined,thinking:false})]);
    render(<TaskCenter onClose={vi.fn()} onOpen={vi.fn()}/>);
    await waitFor(()=>expect(callbacks).toHaveLength(1));
    act(()=>{callbacks[0]({event:'job',jobId:'j1',status:'translating',phase:'translating',progress:42,detail:'Translating 42%'} as JobEvent);});
    expect(await screen.findByText('42%')).toBeTruthy();
    expect(screen.getByRole('progressbar',{name:'翻译进度'}).getAttribute('aria-valuenow')).toBe('42');
    expect(screen.getByText('Translating 42%')).toBeTruthy();
    act(()=>{callbacks[0]({event:'job',jobId:'j1',phase:'typesetting'} as JobEvent);});
    expect(screen.getByRole('progressbar',{name:'翻译进度'}).getAttribute('aria-valuenow')).toBe('42');
    expect(screen.getByText('Translating 42%')).toBeTruthy();
  });

  it('ignores an older job list that resolves after the completion refresh',async()=>{
    let listener!: Parameters<typeof api.onEvent>[0];
    let finishOld!: (rows:LibraryJob[])=>void;
    listJobs.mockImplementationOnce(()=>new Promise((resolve)=>{finishOld=resolve;}))
      .mockResolvedValue([job({status:'completed',error:undefined})]);
    onEvent.mockImplementation((callback)=>{listener=callback;return ()=>undefined;});
    render(<TaskCenter onClose={vi.fn()} onOpen={vi.fn()}/>);
    act(()=>listener({event:'job',jobId:'j1',status:'completed'}));
    expect(await screen.findByText('已完成')).toBeTruthy();
    await act(async()=>finishOld([job({status:'translating',error:undefined})]));
    expect(screen.getByText('已完成')).toBeTruthy();
    expect(screen.queryByRole('button',{name:'停止'})).toBeNull();
  });

  it('keeps the legacy onClose / onOpen contract without the new callbacks',async()=>{
    const onClose=vi.fn();
    const onOpen=vi.fn();
    render(<TaskCenter onClose={onClose} onOpen={onOpen}/>);
    fireEvent.click(await screen.findByRole('button',{name:/打开论文/}));
    expect(onOpen).toHaveBeenCalledWith('p1');
    // Header × and footer button share the accessible label.
    fireEvent.click(screen.getAllByRole('button',{name:'关闭任务中心'}).at(-1)!);
    expect(onClose).toHaveBeenCalled();
  });

  it('uses job progress and phase from listJobs before any live event arrives',async()=>{
    const running={...job({status:'translating',error:undefined,thinking:false}),progress:37,phase:'typesetting'} as unknown as LibraryJob;
    listJobs.mockResolvedValue([running]);
    render(<TaskCenter onClose={vi.fn()} onOpen={vi.fn()}/>);
    expect(await screen.findByText('37%')).toBeTruthy();
    expect(screen.getByRole('progressbar',{name:'翻译进度'}).getAttribute('aria-valuenow')).toBe('37');
    expect(screen.getByText('排版中')).toBeTruthy();
  });

  it('shows a reload button when the initial job list fails',async()=>{
    listJobs.mockRejectedValueOnce(new Error('网络连接失败')).mockResolvedValue([job()]);
    render(<TaskCenter onClose={vi.fn()} onOpen={vi.fn()}/>);
    fireEvent.click(await screen.findByRole('button',{name:'重新加载'}));
    expect(await screen.findByText('注意力机制')).toBeTruthy();
    expect(listJobs).toHaveBeenCalledTimes(2);
  });
});
