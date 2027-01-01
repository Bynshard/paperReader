import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import IdentifierImport from '../src/IdentifierImport';
const {importIdentifier,onIdentifierImportTrace,copyIdentifierDiagnostics,attachPdf}=vi.hoisted(()=>({importIdentifier:vi.fn(),onIdentifierImportTrace:vi.fn(),copyIdentifierDiagnostics:vi.fn(),attachPdf:vi.fn()}));
vi.mock('../src/api',()=>({api:{importIdentifier,onIdentifierImportTrace,copyIdentifierDiagnostics,attachPdf},newRequestId:()=> 'test-import-id'}));
describe('identifier import',()=>{
  it('imports an arXiv id, reports success and refreshes the library',async()=>{
    importIdentifier.mockResolvedValue({status:'imported',paper_id:'p1',title:'HybridFlow',source:'arxiv'});
    const imported=vi.fn();
    render(<IdentifierImport open onClose={vi.fn()} onImported={imported}/>);
    fireEvent.change(screen.getByLabelText('DOI 或 arXiv ID'),{target:{value:'2409.19256'}});
    fireEvent.click(screen.getByRole('button',{name:'开始导入'}));
    await waitFor(()=>expect(importIdentifier).toHaveBeenCalledWith('2409.19256','test-import-id'));
    await waitFor(()=>expect(imported).toHaveBeenCalledWith('已导入：HybridFlow'));
    expect(screen.getByText(/已导入《HybridFlow》/)).toBeTruthy();
  });
  it('shows readable backend errors for a DOI without an open PDF',async()=>{
    importIdentifier.mockResolvedValue({status:'error',code:'import-failed',error:'该 DOI 没有可下载的开放 PDF，可在浏览器下载后拖入导入'});
    const onImportLocal = vi.fn();
    render(<IdentifierImport open onClose={vi.fn()} onImported={vi.fn()} onImportLocal={onImportLocal}/>);
    fireEvent.change(screen.getByLabelText('DOI 或 arXiv ID'),{target:{value:'10.1145/3600006.3613139'}});
    fireEvent.click(screen.getByRole('button',{name:'开始导入'}));
    expect(await screen.findByText(/没有可下载的开放 PDF/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '从本地导入 PDF' }));
    expect(onImportLocal).toHaveBeenCalledOnce();
  });
  it('does not duplicate an existing paper',async()=>{
    importIdentifier.mockResolvedValue({status:'duplicate',paper_id:'p2',title:'KV Cache'});
    const imported=vi.fn();
    render(<IdentifierImport open onClose={vi.fn()} onImported={imported}/>);
    fireEvent.change(screen.getByLabelText('DOI 或 arXiv ID'),{target:{value:'arXiv:2502.01111v2'}});
    fireEvent.click(screen.getByRole('button',{name:'开始导入'}));
    await waitFor(()=>expect(imported).toHaveBeenCalledWith('已存在这篇论文：KV Cache'));
    expect(screen.getByText(/已存在《KV Cache》/)).toBeTruthy();
  });

  it('keeps the original destination of a running identifier import after switching folders', async () => {
    let finish!: (result: unknown) => void;
    importIdentifier.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const onImported = vi.fn();
    const renderDialog = (destination: { id: string; name: string }) => <IdentifierImport
      open onClose={vi.fn()} onImported={onImported} destination={destination} />;
    const view = render(renderDialog({ id: 'A', name: 'Source folder' }));
    fireEvent.change(screen.getByLabelText('DOI 或 arXiv ID'), { target: { value: '2410.12247' } });
    fireEvent.click(screen.getByRole('button', { name: '开始导入' }));
    expect(importIdentifier).toHaveBeenLastCalledWith('2410.12247', 'test-import-id', 'A');
    view.rerender(renderDialog({ id: 'B', name: 'Other folder' }));
    expect(screen.getByText('导入到「Source folder」')).toBeTruthy();
    await act(async () => { finish({ status: 'duplicate', title: 'EPS-MoE', paper_id: 'p', category_assigned: true }); });
    expect(screen.getByText('已加入「Source folder」')).toBeTruthy();
    expect(onImported).toHaveBeenCalledWith('已存在这篇论文：EPS-MoE，已加入「Source folder」');
  });

  it('attaches a local PDF to the exact existing record after a failed automatic download', async () => {
    const paper = { id: 'eps-moe', title: 'EPS-MoE' };
    importIdentifier.mockResolvedValueOnce({ status: 'duplicate', paper_id: paper.id, title: paper.title, metadata_only: true, warning: 'arXiv PDF：下载超时' });
    attachPdf.mockRejectedValueOnce(new Error('文件不是有效的 PDF')).mockResolvedValueOnce(paper);
    const onImported = vi.fn();
    render(<IdentifierImport open onClose={vi.fn()} onImported={onImported} />);
    fireEvent.change(screen.getByLabelText('DOI 或 arXiv ID'), { target: { value: 'https://arxiv.org/abs/2410.12247' } });
    fireEvent.click(screen.getByRole('button', { name: '开始导入' }));
    fireEvent.click(await screen.findByRole('button', { name: '选择本地 PDF' }));
    expect((await screen.findByRole('alert')).textContent).toContain('文件不是有效的 PDF');
    fireEvent.click(screen.getByRole('button', { name: '选择本地 PDF' }));
    expect(await screen.findByText(/已添加本地 PDF/)).toBeTruthy();
    expect(attachPdf.mock.calls).toEqual([[paper.id, expect.any(Function)], [paper.id, expect.any(Function)]]);
    expect(onImported).toHaveBeenLastCalledWith('已将 PDF 添加到《EPS-MoE》', paper);
  });

  it('shows live logs only for the current request and copies the completed trace', async () => {
    let finish!: (result: unknown) => void;
    const stop = vi.fn();
    onIdentifierImportTrace.mockReturnValueOnce(stop);
    importIdentifier.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    copyIdentifierDiagnostics.mockResolvedValueOnce(undefined);
    render(<IdentifierImport open onClose={vi.fn()} onImported={vi.fn()}/>);
    fireEvent.change(screen.getByLabelText('DOI 或 arXiv ID'), {target:{value:'2505.11329'}});
    fireEvent.click(screen.getByRole('button',{name:'开始导入'}));
    fireEvent.click(screen.getByText('诊断日志'));
    const trace = onIdentifierImportTrace.mock.lastCall![0];
    act(() => {
      trace('another-request','ignore this');
      trace('test-import-id','[+0 ms] arXiv 元数据 · GET https://export.arxiv.org/api/query?id_list=2505.11329');
    });
    const output = screen.getByLabelText('导入诊断日志');
    expect(output.textContent).toContain('export.arxiv.org');
    expect(output.textContent).not.toContain('ignore this');
    const diagnostics = [output.textContent!, '[+20000 ms] arXiv 元数据 · 达到读取时限'];
    await act(async () => { finish({status:'error',error:'arXiv 元数据超时',diagnostics}); });
    expect(stop).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button',{name:'复制日志'}));
    expect(copyIdentifierDiagnostics).toHaveBeenCalledExactlyOnceWith(diagnostics.join('\n'));
    expect(await screen.findByText('已复制日志')).toBeTruthy();
  });

  it('blocks closing while an import is running and resets stale state when reopened', async () => {
    let finish!: (result: {status: string; error: string}) => void;
    importIdentifier.mockClear().mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const onClose = vi.fn();
    const onImported = vi.fn();
    const dialog = (open: boolean) => <IdentifierImport open={open} onClose={onClose} onImported={onImported}/>;
    const view = render(dialog(true));
    fireEvent.change(screen.getByLabelText('DOI 或 arXiv ID'), {target: {value: 'https://arxiv.org/abs/2505.11329'}});
    fireEvent.click(screen.getByRole('button', {name: '开始导入'}));

    expect(screen.getByRole<HTMLButtonElement>('button', {name: '关闭'}).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', {name: '关闭标识符导入'}).disabled).toBe(true);
    fireEvent.keyDown(window, {key: 'Escape'});
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => { finish({status: 'error', error: 'arXiv 元数据超时'}); });
    expect(screen.getByRole('alert').textContent).toBe('arXiv 元数据超时');
    fireEvent.click(screen.getByRole('button', {name: '关闭'}));
    expect(onClose).toHaveBeenCalledOnce();
    view.rerender(dialog(false));
    expect(screen.queryByLabelText('DOI 或 arXiv ID')).toBeNull();

    view.rerender(dialog(true));
    expect((screen.getByLabelText('DOI 或 arXiv ID') as HTMLInputElement).value).toBe('');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(importIdentifier).toHaveBeenCalledOnce();
  });
});
