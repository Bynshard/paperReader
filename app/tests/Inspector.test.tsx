import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Inspector from '../src/Inspector';
import { ConfirmProvider } from '../src/ConfirmDialog';
import type { Paper } from '../src/types';
const {savePaper,refreshMetadata,getPaper}=vi.hoisted(()=>({savePaper:vi.fn(),refreshMetadata:vi.fn(),getPaper:vi.fn()}));
vi.mock('../src/api',()=>({api:{savePaper,refreshMetadata,getPaper}}));
const paper:Paper={id:'p1',title:'Paper',authors:'A',year:'2024',venue:'ICML',doi:'10.1/x',arxiv:'2409.1',abstract:'abs',imported_at:0,updated_at:5,favorite:false,read_status:'unread',deleted:false,notes:'notes',short_note:'note',categories:[],tags:[],versions:[]};
const categories=[{id:'c1',name:'大模型'},{id:'c2',name:'推理',parent_id:'c1'}];
beforeEach(()=>{vi.resetAllMocks();});
describe('inspector autosave',()=>{
  it('autosaves edits and category changes to the same paper',async()=>{
    savePaper.mockImplementation(async(input)=>Object.assign({},paper,{updated_at:6,fields:input.fields}));
    render(<Inspector paper={paper} loading={false} categories={categories} onClose={vi.fn()} onOpen={vi.fn()} onSaved={vi.fn()} onToast={vi.fn()}/>);
    fireEvent.change(screen.getByLabelText('详情一句话速记'),{target:{value:'新的速记'}});
    fireEvent.click(screen.getByText('大模型 / 推理'));
    await waitFor(()=>expect(savePaper).toHaveBeenCalled(),{timeout:4000});
    const call=savePaper.mock.calls.at(-1)![0];
    expect(call.paper_id).toBe('p1');
    expect(call.fields.short_note).toBe('新的速记');
    expect(call.category_ids).toContain('c2');
  });
  it('saves newer edits after an in-flight save before opening the chosen translated attachment',async()=>{
    const target={id:'v',paper_id:paper.id,kind:'translated' as const,sha256:'x',rel_path:'v.pdf',pages:2,bytes:1,lang:'zh',created_at:1,page_map:[3,4]};
    const withVersion={...paper,versions:[target]};
    let done!: (value:Paper)=>void;
    savePaper.mockImplementationOnce(()=>new Promise((resolve)=>{done=resolve;}))
      .mockResolvedValue({...withVersion,updated_at:7,notes:'newest notes'});
    const onOpen=vi.fn();
    render(<Inspector paper={withVersion} loading={false} onClose={vi.fn()} onOpen={onOpen} onSaved={vi.fn()} onToast={vi.fn()}/>);
    fireEvent.change(screen.getByLabelText('详情笔记'),{target:{value:'first edit'}});
    fireEvent.click(screen.getByRole('button',{name:'保存修改'}));
    await waitFor(()=>expect(savePaper).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByLabelText('详情笔记'),{target:{value:'newest notes'}});
    fireEvent.click(screen.getByRole('button',{name:'阅读',exact:true}));
    expect(onOpen).not.toHaveBeenCalled();
    await act(async()=>done({...withVersion,updated_at:6,notes:'first edit'}));
    await waitFor(()=>expect(onOpen).toHaveBeenCalledWith(withVersion,{page:4,versionId:'v'}));
    expect(savePaper.mock.calls[1][0]).toMatchObject({expected_updated_at:6,fields:{notes:'newest notes'}});
  });
  it('keeps metadata from a previously selected paper out of the active editor',async()=>{
    let complete!: (fresh: Paper) => void;
    refreshMetadata.mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; }));
    const other = {...paper, id:'p2', title:'Second paper', notes:'second note'};
    savePaper.mockResolvedValue({...other, notes:'edited note'});
    const props={loading:false,onClose:vi.fn(),onOpen:vi.fn(),onSaved:vi.fn(),onToast:vi.fn()};
    const view=render(<Inspector {...props} paper={paper}/>);
    fireEvent.click(screen.getByText('自动补全资料'));
    await waitFor(() => expect(refreshMetadata).toHaveBeenCalledWith('p1',false));
    view.rerender(<Inspector {...props} paper={other}/>);
    await act(async () => complete({...paper,title:'Older editor response',updated_at:6}));
    expect((screen.getByLabelText('详情标题') as HTMLInputElement).value).toBe(other.title);
    fireEvent.change(screen.getByLabelText('详情笔记'),{target:{value:'edited note'}});
    fireEvent.click(screen.getByRole('button',{name:'保存修改'}));
    await waitFor(() => expect(savePaper).toHaveBeenCalledWith(expect.objectContaining({
      paper_id:'p2', fields:expect.objectContaining({title:other.title,notes:'edited note'}),
    })));
  });
  it('preserves a rejected draft and does not retry it automatically',async()=>{
    vi.useFakeTimers();
    try {
      savePaper.mockRejectedValue(new Error('资料已在别处更新'));
      const onOpen=vi.fn();
      const props={loading:false,onClose:vi.fn(),onOpen,onSaved:vi.fn(),onToast:vi.fn()};
      const view=render(<Inspector {...props} paper={paper}/>);
      fireEvent.change(screen.getByLabelText('详情笔记'),{target:{value:'my unsaved draft'}});
      view.rerender(<Inspector {...props} paper={{...paper,updated_at:6,notes:'external change'}}/>);
      fireEvent.click(screen.getByRole('button',{name:'打开阅读'}));
      await act(async()=>{await vi.advanceTimersByTimeAsync(10_000);});
      expect(savePaper).toHaveBeenCalledTimes(1);
      expect(savePaper.mock.calls[0][0].expected_updated_at).toBe(5);
      expect(onOpen).not.toHaveBeenCalled();
      expect((screen.getByLabelText('详情笔记') as HTMLTextAreaElement).value).toBe('my unsaved draft');
      expect(screen.getByRole('alert').textContent).toContain('资料已在别处更新');
    } finally { vi.useRealTimers(); }
  });
  it('recovers a stale draft after reopening and merges unrelated updates after confirmation', async () => {
    const latest = { ...paper, updated_at: 7, notes: 'remote note', title: 'remote title' };
    const props = { loading: false, onClose: vi.fn(), onOpen: vi.fn(), onSaved: vi.fn(), onToast: vi.fn() };
    const view = render(<Inspector {...props} paper={paper}/>);
    fireEvent.change(screen.getByLabelText('详情笔记'), { target: { value: 'draft note' } });
    view.unmount();
    getPaper.mockResolvedValue(latest);
    savePaper.mockResolvedValue({ ...latest, updated_at: 8, notes: 'draft note' });
    render(<ConfirmProvider><Inspector {...props} paper={latest}/></ConfirmProvider>);
    expect(screen.getByLabelText('详情笔记')).toHaveProperty('value', 'draft note');
    expect(screen.getByRole('button', { name: '保存修改' })).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByRole('button', { name: '核对最新资料' }));
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '采用草稿值' }));
    await waitFor(() => expect(screen.getByLabelText('详情标题')).toHaveProperty('value', 'remote title'));
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }));
    await waitFor(() => expect(savePaper).toHaveBeenCalledWith(expect.objectContaining({
      expected_updated_at: 7, fields: expect.objectContaining({ title: 'remote title', notes: 'draft note' }),
    })));
    expect(localStorage.getItem('moonlight-inspector-draft:p1')).toBeNull();
  });
  it('keeps the detail panel closable after an optimistic lock conflict',async()=>{
    const onClose=vi.fn();
    savePaper.mockRejectedValue(new Error('资料已在其他位置修改，请重新打开编辑窗口'));
    getPaper.mockResolvedValue({...paper,updated_at:9});
    render(<Inspector paper={paper} loading={false} categories={categories} onClose={onClose} onOpen={vi.fn()} onSaved={vi.fn()} onToast={vi.fn()}/>);
    fireEvent.change(screen.getByLabelText('详情一句话速记'),{target:{value:'冲突中的修改'}});
    await waitFor(()=>expect(savePaper).toHaveBeenCalled(),{timeout:4000});
    expect(await screen.findByText(/资料已在其他位置修改/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'关闭论文详情'}));
    await waitFor(()=>expect(onClose).toHaveBeenCalled());
  });
});
