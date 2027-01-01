import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import Library from '../src/Library';
import type { PaperSummary } from '../src/types';function paper(index: number): PaperSummary {
  return {id:String(index),title:`Paper ${index}`,authors:'Author',imported_at:index,updated_at:index,favorite:false,read_status:'unread',deleted:false,categories:[],tags:[],has_translation:false};
}
function props(papers: PaperSummary[]) {
  return {papers,total:papers.length,loading:false,sort:'recent' as const,onSort:vi.fn(),offset:0,pageSize:100,onOffset:vi.fn(),query:'',onQuery:vi.fn(),onOpen:vi.fn(),onInspect:vi.fn(),onCycleStatus:vi.fn(),onImport:vi.fn(),onZotero:vi.fn(),onToggleFavorite:vi.fn(),onTrash:vi.fn(),onRestore:vi.fn(),onPurge:vi.fn(),onExport:vi.fn(),onBulkExport:vi.fn(),importing:false};
}
describe('virtual paper library',()=>{
  it('bounds DOM nodes for 100,000 supplied rows and previews then opens the actual row',async()=>{
    const p=props(Array.from({length:100000},(_,i)=>paper(i)));
    const {container}=render(<Library {...p}/>);
    await waitFor(()=>expect(container.querySelectorAll('.paper-row').length).toBeGreaterThan(0));
    expect(container.querySelectorAll('.paper-row').length).toBeLessThan(30);
    fireEvent.click(screen.getByText('Paper 0'));
    await waitFor(()=>expect(p.onInspect).toHaveBeenCalledWith(p.papers[0]));
    expect(p.onOpen).not.toHaveBeenCalled();
    fireEvent.doubleClick(screen.getByText('Paper 0'));
    expect(p.onOpen).toHaveBeenCalledWith(p.papers[0]);
  });
  it('passes sorting and pagination to the server query owner',()=>{
    const p={...props([paper(99)]),total:100000};
    render(<Library {...p}/>);
    fireEvent.change(screen.getByLabelText('论文排序'),{target:{value:'title'}});
    expect(p.onSort).toHaveBeenCalledWith('title');
    fireEvent.click(screen.getByText('下一页'));
    expect(p.onOffset).toHaveBeenCalledWith(100);
  });
});

describe('library organization controls',()=>{
  it('selects the current page for classification and edits a short note without opening a PDF',async()=>{
    const first={...paper(1),short_note:'旧速记',citation_count:0,citation_source:'Crossref'},second=paper(2);
    const p={...props([first,second]),onOrganize:vi.fn(),onOrganizeRemove:vi.fn(),onShortNote:vi.fn().mockResolvedValue(undefined)};
    render(<Library {...p}/>);
    fireEvent.click(screen.getByRole('button',{name:'卡片',exact:true}));
    await screen.findByText('Paper 1');
    fireEvent.click(screen.getByLabelText('选择当前页论文'));
    fireEvent.click(within(screen.getByRole('toolbar',{name:'批量操作'})).getByRole('button',{name:'分类 / 标签',exact:true}));expect(p.onOrganize).toHaveBeenCalledWith(['1','2']);
    fireEvent.click(within(screen.getByRole('toolbar',{name:'批量操作'})).getByRole('button',{name:'移除分类 / 标签',exact:true}));expect(p.onOrganizeRemove).toHaveBeenCalledWith(['1','2']);
    fireEvent.click(screen.getAllByRole('button',{name:'速记',exact:true})[0]);
    fireEvent.change(screen.getByLabelText('一句话速记 Paper 1'),{target:{value:'一句话记住关键贡献'}});fireEvent.click(screen.getByRole('button',{name:'保存速记'}));
    await waitFor(()=>expect(p.onShortNote).toHaveBeenCalledWith(expect.objectContaining({id:'1',updated_at:1}),'一句话记住关键贡献'));
    expect(p.onOpen).not.toHaveBeenCalled();expect(screen.getByText(/引用 0/)).toBeTruthy();expect(screen.getByText('引用量未知')).toBeTruthy();
  });
});

describe('Style-inspired table view',()=>{
  it('selects trashed papers for bulk restore and purge',async()=>{
    const p={...props([{...paper(1),deleted:true},{...paper(2),deleted:true}]),trashed:true,onRestoreMany:vi.fn(),onPurgeMany:vi.fn(),onEmptyTrash:vi.fn()};
    render(<Library {...p}/>);
    fireEvent.click(await screen.findByLabelText('选择当前页论文'));
    fireEvent.click(within(screen.getByRole('toolbar',{name:'批量操作'})).getByRole('button',{name:'恢复所选'}));
    expect(p.onRestoreMany).toHaveBeenCalledWith(['1','2']);
    expect(screen.getByRole('toolbar',{name:'批量操作'}).textContent).toContain('已选 2 篇');
    fireEvent.click(within(screen.getByRole('toolbar',{name:'批量操作'})).getByRole('button',{name:'永久删除'}));
    expect(p.onPurgeMany).toHaveBeenCalledWith(['1','2']);
  });
  it('uses the applied search term when a new term is still being typed',async()=>{
    const result={...paper(1),match_snippet:{page:4,text:'previous query results',version_id:'v'}};
    const p=props([result]);
    render(<Library {...p} query="new term" resultQuery="previous"/>);
    fireEvent.click(await screen.findByText('p.5 直达'));
    expect(p.onOpen).toHaveBeenCalledWith(result,{page:5,query:'previous',versionId:'v'});
  });
  it('routes Delete in the trash to the permanent-delete handler and leaves the selection intact',async()=>{
    const result={...paper(1),deleted:true};
    const p={...props([result]),onPurgeMany:vi.fn()};
    const {rerender}=render(<Library {...p} trashed/>);
    fireEvent.click(await screen.findByLabelText('选择论文 Paper 1'));
    fireEvent.keyDown(await screen.findByRole('table',{name:'论文增强列表'}),{key:'Delete'});
    expect(p.onPurge).toHaveBeenCalledWith(result);
    expect(p.onTrash).not.toHaveBeenCalled();
    expect((screen.getByLabelText('选择论文 Paper 1') as HTMLInputElement).checked).toBe(true);
    rerender(<Library {...p} trashed onPurge={undefined} onPurgeMany={undefined}/>);
    fireEvent.click(screen.getByRole('button',{name:'更多操作 Paper 1'}));
    expect(screen.getByRole('button',{name:'恢复论文'})).toBeTruthy();
    expect(screen.queryByRole('button',{name:'永久删除'})).toBeNull();
  });
  it('sorts via the server callback and persists visible columns and display mode',async()=>{
    const p={...props([paper(0),paper(1)]),onOrganize:vi.fn(),onShortNote:vi.fn()};
    render(<Library {...p}/>);
    await screen.findByRole('table',{name:'论文增强列表'});
    fireEvent.click(screen.getByRole('button',{name:'引用量',exact:true}));expect(p.onSort).toHaveBeenCalledWith('citations');
    fireEvent.click(screen.getByRole('button',{name:'显示列',exact:true}));
    // G5: the compact default table hides 速记/期刊/目录/标签 behind 显示列.
    const hidden=screen.getByRole('checkbox',{name:'一句话速记',exact:true}) as HTMLInputElement;
    expect(hidden.checked).toBe(false);
    expect(screen.queryByRole('columnheader',{name:'一句话速记'})).toBeNull();
    fireEvent.click(hidden);
    await waitFor(()=>expect(JSON.parse(localStorage.getItem('moonlight-library-columns-v1')||'{}').visibility.short_note).toBe(true));
    expect(screen.getByRole('columnheader',{name:'一句话速记'})).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox',{name:'一句话速记',exact:true}));
    await waitFor(()=>expect(JSON.parse(localStorage.getItem('moonlight-library-columns-v1')||'{}').visibility.short_note).toBe(false));
    expect(screen.queryByRole('columnheader',{name:'一句话速记'})).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'卡片',exact:true}));await waitFor(()=>expect(localStorage.getItem('moonlight-library-view-v1')).toBe('cards'));
  });
  it('shows the venue column with an offline CCF badge',async()=>{
    const p=props([{...paper(1),venue:'Proceedings of the IEEE/CVF Conference on Computer Vision and Pattern Recognition (CVPR)'}]);
    render(<Library {...p}/>);
    // G5: venue is hidden by default to keep the table narrow; re-enable it.
    fireEvent.click(await screen.findByRole('button',{name:'显示列',exact:true}));
    fireEvent.click(await screen.findByRole('checkbox',{name:'期刊 / 会议',exact:true}));
    expect(await screen.findByRole('columnheader',{name:'期刊 / 会议'})).toBeTruthy();
    expect(screen.getByText('CCF-A')).toBeTruthy();
  });
  it('shows a full-text match snippet and opens the reader at the matching page',async()=>{
    const p=props([{...paper(1),match_snippet:{page:4,text:'…attention is all you need…',version_id:'v'}}]);
    render(<Library {...p}/>);
    expect(await screen.findByText(/attention is all you need/)).toBeTruthy();
    fireEvent.click(screen.getByText('p.5 直达'));
    expect(p.onOpen).toHaveBeenCalledWith(expect.objectContaining({id:'1'}),{page:5,query:'',versionId:'v'});
  });
  it('labels the match source and renders note/annotation hits without a page jump',async()=>{
    const p=props([
      {...paper(1),title:'Note hit',match_source:'notes',match_snippet:{page:null,text:'…实验笔记命中…',source:'notes'}},
      {...paper(2),title:'Annotation hit',match_source:'annotation',match_snippet:{page:2,text:'…批注命中…',version_id:'v',source:'annotation'}},
    ]);
    render(<Library {...p}/>);
    expect(await screen.findByText('笔记')).toBeTruthy();
    expect(screen.getByText('批注')).toBeTruthy();
    // The note hit has no page to jump to, while the annotation hit does.
    expect(screen.getAllByText('p.3 直达')).toHaveLength(1);
  });
  it('moves inspection with arrow keys, opens with Enter and shift-selects a range',async()=>{
    const p=props([paper(0),paper(1),paper(2)]);
    render(<Library {...p}/>);
    const table=await screen.findByRole('table',{name:'论文增强列表'});
    fireEvent.keyDown(table,{key:'ArrowDown'});
    await waitFor(()=>expect(p.onInspect).toHaveBeenCalledWith(p.papers[0]));
    fireEvent.keyDown(table,{key:'Enter'});
    await waitFor(()=>expect(p.onOpen).toHaveBeenCalledWith(p.papers[0]));
    fireEvent.click(screen.getByLabelText('选择论文 Paper 0'));
    fireEvent.click(screen.getByLabelText('选择论文 Paper 2'),{shiftKey:true});
    const bar=await screen.findByRole('toolbar',{name:'批量操作'});
    expect(bar.textContent).toContain('已选 3 篇');
  });
});

describe('Batch G5 quick filters and onboarding',()=>{
  it('renders the six quick-filter pills and reports the active one',async()=>{
    const onFilter=vi.fn();
    render(<Library {...props([paper(1)])} filterKind="unread" onFilter={onFilter}/>);
    const group=await screen.findByRole('group',{name:'快捷筛选'});
    expect(within(group).getAllByRole('button').map((button)=>button.textContent)).toEqual(['全部','未读','在读','已读','已有译文','星标']);
    expect(within(group).getByRole('button',{name:'未读'}).getAttribute('aria-pressed')).toBe('true');
    expect(within(group).getByRole('button',{name:'全部'}).getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(within(group).getByRole('button',{name:'已有译文'}));
    expect(onFilter).toHaveBeenCalledWith('has_translation');
    fireEvent.click(within(group).getByRole('button',{name:'星标'}));
    expect(onFilter).toHaveBeenCalledWith('favorite');
  });

  it('shows the 3-step onboarding only for an empty unfiltered library and wires the API-key CTA',async()=>{
    const onConfigureApiKey=vi.fn(),onImport=vi.fn(),onZotero=vi.fn();
    const {rerender}=render(<Library {...props([])} appInfo={{credentialConfigured:false} as never} onConfigureApiKey={onConfigureApiKey} onImport={onImport} onZotero={onZotero}/>);
    expect(await screen.findByLabelText('新手引导')).toBeTruthy();
    expect(screen.getByText('配置 DeepSeek API Key')).toBeTruthy();
    expect(screen.getByText('导入第一篇论文')).toBeTruthy();
    expect(screen.getByText('体验原位翻译与 AI 伴读')).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'立即配置'}));
    expect(onConfigureApiKey).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button',{name:'拖入或选择 PDF'}));
    expect(onImport).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button',{name:'从 Zotero 迁移'}));
    expect(onZotero).toHaveBeenCalledTimes(1);

    // A configured key turns step 1 into a green 「已完成」 check.
    rerender(<Library {...props([])} appInfo={{credentialConfigured:true} as never} onConfigureApiKey={onConfigureApiKey}/>);
    expect(screen.getByText('已完成')).toBeTruthy();
    expect(screen.queryByRole('button',{name:'立即配置'})).toBeNull();

    // Search, trash and a non-default filter must never show onboarding.
    rerender(<Library {...props([])} query="transformer"/>);
    expect(screen.queryByLabelText('新手引导')).toBeNull();
    rerender(<Library {...props([])} trashed/>);
    expect(screen.queryByLabelText('新手引导')).toBeNull();
    rerender(<Library {...props([])} filterKind="favorite"/>);
    expect(screen.queryByLabelText('新手引导')).toBeNull();
  });

  it('collapses the bulk bar to four primaries plus a 更多 overflow menu',async()=>{
    const p={...props([paper(1),paper(2)]),onOrganize:vi.fn(),onMarkMany:vi.fn(),onTranslateMany:vi.fn(),onTrashMany:vi.fn(),onSynthesize:vi.fn(),onAgent:vi.fn(),onBulkExport:vi.fn(),onRefreshCitations:vi.fn().mockResolvedValue(false)};
    render(<Library {...p}/>);
    fireEvent.click(await screen.findByLabelText('选择当前页论文'));
    const bar=await screen.findByRole('toolbar',{name:'批量操作'});
    expect(within(bar).getByRole('button',{name:'批量翻译'})).toBeTruthy();
    expect(within(bar).getByRole('button',{name:'分类 / 标签'})).toBeTruthy();
    expect(within(bar).getByRole('button',{name:'移到回收站'})).toBeTruthy();
    expect(within(bar).queryByRole('button',{name:/跨论文提问/})).toBeNull();

    // 标记状态 ▾ dropdown keeps the two status actions one click away.
    fireEvent.click(within(bar).getByRole('button',{name:'标记状态'}));
    const statusMenu=await screen.findByRole('dialog',{name:'标记状态'});
    fireEvent.click(within(statusMenu).getByRole('button',{name:'标记已读'}));
    expect(p.onMarkMany).toHaveBeenCalledWith(['1','2'],'read');

    fireEvent.click(within(bar).getByRole('button',{name:'更多批量操作'}));
    const more=await screen.findByRole('dialog',{name:'更多批量操作'});
    fireEvent.click(within(more).getByRole('button',{name:/生成对比矩阵/}));
    expect(p.onSynthesize).toHaveBeenCalledWith(['1','2'],'matrix');

    fireEvent.click(within(bar).getByRole('button',{name:'更多批量操作'}));
    const moreAgain=await screen.findByRole('dialog',{name:'更多批量操作'});
    fireEvent.click(within(moreAgain).getByRole('button',{name:'导出 BibTeX'}));
    expect(p.onBulkExport).toHaveBeenCalledWith(['1','2'],'bibtex');
  });
});

describe('Batch G6 reading and translation progress',()=>{
  it('shows clamped reading progress with a 3px bar and an inline job capsule',async()=>{
    const p={...props([{...paper(1),last_read_page:11,total_pages:24},{...paper(2),last_read_page:0,total_pages:5}]),jobProgress:{'1':{status:'running',progress:42}}};
    render(<Library {...p}/>);
    await screen.findByRole('table',{name:'论文增强列表'});
    expect(screen.getByText('在读 p.12/24')).toBeTruthy();
    expect(screen.getByText('在读 p.1/5')).toBeTruthy();
    const progress=screen.getByRole('progressbar',{name:'阅读进度 12/24'});
    expect(progress.getAttribute('aria-valuenow')).toBe('12');
    expect(progress.getAttribute('aria-valuemax')).toBe('24');
    const capsule=screen.getByLabelText('翻译进度 42%');
    expect(capsule.textContent).toContain('42%');
    expect(capsule.closest('.paper-table-row')).toBeTruthy();
  });

  it('clamps out-of-range pages and hides progress without page counts',async()=>{
    const p=props([{...paper(1),last_read_page:99,total_pages:10},{...paper(2)}]);
    render(<Library {...p}/>);
    await screen.findByRole('table',{name:'论文增强列表'});
    expect(screen.getByText('在读 p.10/10')).toBeTruthy();
    expect(screen.getAllByRole('progressbar')).toHaveLength(1);
  });

  it('renders the job capsule in cards view too',async()=>{
    const p={...props([paper(1)]),jobProgress:{'1':{status:'queued'}}};
    render(<Library {...p}/>);
    fireEvent.click(screen.getByRole('button',{name:'卡片',exact:true}));
    const capsule=await screen.findByLabelText('论文 1 排队中');
    expect(capsule.textContent).toBe('排队中');
  });
});

describe('Batch G5 row menu quick actions',()=>{
  it('offers 翻译全文（快速）/ 打开文件位置 and only offers translated export when a translation exists',async()=>{
    const onTranslateQuick=vi.fn(),onReveal=vi.fn(),onExportTranslated=vi.fn();
    const p={...props([{...paper(1),has_translation:true}]),onTranslateQuick,onReveal,onExportTranslated};
    const {rerender}=render(<Library {...p}/>);
    fireEvent.click((await screen.findAllByLabelText(/更多操作/))[0]);
    fireEvent.click(await screen.findByRole('button',{name:'翻译全文（快速）'}));
    expect(onTranslateQuick).toHaveBeenCalledWith(expect.objectContaining({id:'1'}));

    fireEvent.click(screen.getAllByLabelText(/更多操作/)[0]);
    fireEvent.click(await screen.findByRole('button',{name:'导出译文 PDF'}));
    expect(onExportTranslated).toHaveBeenCalledWith(expect.objectContaining({id:'1'}));

    fireEvent.click(screen.getAllByLabelText(/更多操作/)[0]);
    fireEvent.click(await screen.findByRole('button',{name:'打开文件位置'}));
    expect(onReveal).toHaveBeenCalledWith(expect.objectContaining({id:'1'}));

    // No translation → no translated-PDF entry at all.
    rerender(<Library {...p} papers={[{...paper(1),has_translation:false}]}/>);
    fireEvent.click(screen.getAllByLabelText(/更多操作/)[0]);
    expect(screen.getByRole('button',{name:'翻译全文（快速）'})).toBeTruthy();
    expect(screen.queryByRole('button',{name:'导出译文 PDF'})).toBeNull();
  });
});

describe('Browser/LAN import gating (PAD-02)',()=>{
  it('hides the desktop import entry and onboarding import CTAs when local import is unavailable',async()=>{
    const p={...props([]),localImport:false};
    render(<Library {...p}/>);
    expect(await screen.findByLabelText('新手引导')).toBeTruthy();
    expect(screen.queryByRole('button',{name:'导入论文'})).toBeNull();
    expect(screen.queryByRole('button',{name:'拖入或选择 PDF'})).toBeNull();
    expect(screen.queryByRole('button',{name:'粘贴 DOI 或 arXiv'})).toBeNull();
    expect(screen.queryByRole('button',{name:'从 Zotero 迁移'})).toBeNull();
    expect(screen.queryByRole('button',{name:'导入 PDF'})).toBeNull();
    expect(screen.getByText(/伴读端不能打开本机文件选择器/)).toBeTruthy();
  });

  it('still shows the import entry by default for desktop embeddings',async()=>{
    render(<Library {...props([paper(1)])}/>);
    await screen.findByRole('table',{name:'论文增强列表'});
    expect(screen.getByRole('button',{name:'导入论文'})).toBeTruthy();
  });
});

describe('library editing and batch limits', () => {
  it('keeps a note across search, reports a concurrent edit and saves with its new revision', async () => {
    const row = paper(1);
    const onShortNote = vi.fn().mockRejectedValueOnce(new Error('资料已修改')).mockResolvedValueOnce(undefined);
    const p = { ...props([row]), onShortNote, onLoadShortNote: vi.fn().mockResolvedValue({ short_note: '远端速记', updated_at: 9 }) };
    const view = render(<Library {...p} />);
    fireEvent.click(screen.getByRole('button', { name: '卡片', exact: true }));
    fireEvent.click(await screen.findByRole('button', { name: '速记', exact: true }));
    fireEvent.change(screen.getByLabelText('一句话速记 Paper 1'), { target: { value: '草稿' } });
    view.rerender(<Library {...p} papers={[]} query="other" />);
    view.rerender(<Library {...p} query="Paper" />);
    expect((await screen.findByLabelText<HTMLInputElement>('一句话速记 Paper 1')).value).toBe('草稿');
    fireEvent.click(screen.getByText('保存速记'));
    await screen.findByText(/当前已保存的速记：远端速记/);
    expect(onShortNote).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('用草稿覆盖当前速记'));
    await waitFor(() => expect(onShortNote).toHaveBeenLastCalledWith(expect.objectContaining({ updated_at: 9 }), '草稿'));
  });
  it('keeps a stop control after clearing the selection during citation refresh', async () => {
    let done!: () => void;
    const pending = new Promise<void>((resolve) => { done = resolve; });
    const onRefreshCitations = vi.fn().mockReturnValue(pending);
    render(<Library {...props([paper(1), paper(2)])} onRefreshCitations={onRefreshCitations} />);
    fireEvent.click(await screen.findByLabelText('选择当前页论文'));
    fireEvent.click(screen.getByLabelText('更多批量操作')); fireEvent.click(await screen.findByText('更新引用量'));
    fireEvent.click(screen.getByRole('button', { name: '取消选择' }));
    fireEvent.click(screen.getByText('停止更新'));
    await act(async () => done());
    expect(onRefreshCitations).toHaveBeenCalledTimes(1);
  });
  it('reports missing identifiers separately from lookup failures and cache hits', async () => {
    const refresh = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error('HTTP 429')).mockRejectedValueOnce(new Error('缺少 DOI/arXiv ID，请先编辑资料'));
    render(<Library {...props([paper(1), paper(2), paper(3), paper(4)])} onRefreshCitations={refresh} />);
    fireEvent.click(await screen.findByLabelText('选择当前页论文'));
    fireEvent.click(screen.getByLabelText('更多批量操作'));
    fireEvent.click(await screen.findByText('更新引用量'));
    expect(await screen.findByText('2 篇成功（1 篇使用近期缓存），1 篇缺少 DOI/arXiv ID，1 篇失败：HTTP 429')).toBeTruthy();
  });
  it('explains the 50-paper limit before opening the organizing Agent', async () => {
    const onAgent = vi.fn();
    render(<Library {...props(Array.from({ length: 51 }, (_, index) => paper(index)))} onAgent={onAgent} />);
    fireEvent.click(await screen.findByLabelText('选择当前页论文'));
    fireEvent.click(screen.getByLabelText('更多批量操作'));
    expect((await screen.findByRole<HTMLButtonElement>('button', { name: /整理 Agent.*最多 50 篇/ })).disabled).toBe(true);
    expect(onAgent).not.toHaveBeenCalled();
  });
  it('confirms before moving selected rows to trash from the batch bar', async () => {
    const p = { ...props([paper(1), paper(2)]), onTrashMany: vi.fn() };
    render(<Library {...p} />);
    fireEvent.click(await screen.findByLabelText('选择当前页论文'));
    const bar = await screen.findByRole('toolbar', { name: '批量操作' });
    fireEvent.click(within(bar).getByRole('button', { name: '移到回收站' }));
    const dialog = await waitFor(() => {
      const card = document.querySelector('.confirm-card');
      expect(card).not.toBeNull();
      return card as HTMLElement;
    });
    expect(p.onTrashMany).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: '移到回收站' }));
    await waitFor(() => expect(p.onTrashMany).toHaveBeenCalledWith(['1', '2']));
  });
  it('shows contextual empty states for trash, zero-hit search and errors', async () => {
    const p = props([]);
    const { rerender } = render(<Library {...p} trashed />);
    expect(screen.getByText('回收站是空的')).toBeTruthy();
    expect(screen.queryByLabelText('新手引导')).toBeNull();

    const onQuery = vi.fn();
    rerender(<Library {...p} query="missing" onQuery={onQuery} />);
    fireEvent.click(screen.getByRole('button', { name: '清空搜索' }));
    expect(onQuery).toHaveBeenCalledWith('');

    const onRetry = vi.fn();
    rerender(<Library {...p} error="网络连接失败" onRetry={onRetry} />);
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
