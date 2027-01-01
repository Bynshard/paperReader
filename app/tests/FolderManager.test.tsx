import {render,screen,fireEvent,waitFor,within} from '@testing-library/react';
import {describe,it,expect,vi} from 'vitest';
import FolderManager from '../src/FolderManager';
import OrganizePapers from '../src/OrganizePapers';
import {folderRows,canParent} from '../src/folders';
const {saveCategory,bulkAssign,bulkUnassign,folderDelete,folderMerge}=vi.hoisted(()=>({saveCategory:vi.fn(),bulkAssign:vi.fn(),bulkUnassign:vi.fn(),folderDelete:vi.fn(),folderMerge:vi.fn()}));
vi.mock('../src/api',()=>({api:{saveCategory,bulkAssign,bulkUnassign,folderDelete,folderMerge}}));
const folders=[{id:'parent',name:'强化学习'},{id:'child',name:'RLHF',parent_id:'parent'}];
describe('library organization',()=>{
 it('shows real paths and prevents assigning a descendant as parent',()=>{expect(folderRows(folders).map(c=>c.path)).toEqual(['强化学习','强化学习 / RLHF']);expect(canParent(folders,'child','parent')).toBe(false);});
 it('creates a subfolder using its actual parent ID',async()=>{
  saveCategory.mockResolvedValue({id:'new',name:'性能',parent_id:'child'});const changed=vi.fn().mockResolvedValue(undefined);
  render(<FolderManager items={folders} onChanged={changed} onClose={vi.fn()}/>);
  fireEvent.change(screen.getByLabelText('目录名称'),{target:{value:'性能'}});fireEvent.change(screen.getByLabelText('上级目录'),{target:{value:'child'}});fireEvent.click(screen.getByRole('button',{name:'新建目录'}));
  await waitFor(()=>expect(saveCategory).toHaveBeenCalledWith({id:undefined,name:'性能',parent_id:'child'}));await screen.findByText('目录已保存');
  expect((screen.getByLabelText('编辑目录') as HTMLSelectElement).value).toBe('');
 });
 it('excludes the current folder and its descendants from merge targets', () => {
  render(<FolderManager items={folders} onChanged={vi.fn()} onClose={vi.fn()}/>);
  fireEvent.change(screen.getByLabelText('编辑目录'),{target:{value:'parent'}});
  const options = Array.from((screen.getByLabelText('合并目标目录') as HTMLSelectElement).options).map((option) => option.textContent);
  expect(options).not.toContain('强化学习 / RLHF');
  expect(options).not.toContain('强化学习');
 });
 it('adds tags and a directory to exactly the selected papers',async()=>{
  bulkAssign.mockResolvedValue({updated:2});const close=vi.fn();render(<OrganizePapers ids={['a','b']} categories={folders} tags={[]} onSaved={vi.fn().mockResolvedValue(undefined)} onClose={close}/>);
  fireEvent.change(screen.getByLabelText('添加到目录'),{target:{value:'child'}});fireEvent.change(screen.getByLabelText('批量标签'),{target:{value:'待读，方法,待读'}});fireEvent.click(screen.getByRole('button',{name:'保存分类与标签'}));
  await waitFor(()=>expect(bulkAssign).toHaveBeenCalledWith({paper_ids:['a','b'],category_id:'child',tags:['待读','方法']}));await waitFor(()=>expect(close).toHaveBeenCalled());
 });
 it('removes an assignment in bulk without deleting the papers',async()=>{
  bulkUnassign.mockResolvedValue({updated:2,removed:3});const close=vi.fn();render(<OrganizePapers ids={['a','b']} categories={folders} tags={[]} onSaved={vi.fn().mockResolvedValue(undefined)} onClose={close}/>);
  fireEvent.click(screen.getByRole('button',{name:'移除归类'}));
  fireEvent.change(screen.getByLabelText('添加到目录'),{target:{value:'child'}});fireEvent.change(screen.getByLabelText('批量标签'),{target:{value:'待读'}});
  fireEvent.click(screen.getByRole('button',{name:'移除所选归类'}));
  await waitFor(()=>expect(bulkUnassign).toHaveBeenCalledWith({paper_ids:['a','b'],category_id:'child',tags:['待读']}));
  expect(bulkAssign).not.toHaveBeenCalled();await waitFor(()=>expect(close).toHaveBeenCalled());
 });
 it('clears every tag from the selected papers in one operation',async()=>{
  bulkUnassign.mockResolvedValue({updated:2,removed:4});const close=vi.fn();render(<OrganizePapers ids={['a','b']} categories={folders} tags={[{id:'t1',name:'待读'},{id:'t2',name:'方法'}]} onSaved={vi.fn().mockResolvedValue(undefined)} onClose={close}/>);
  fireEvent.click(screen.getByRole('button',{name:'移除归类'}));
  fireEvent.click(screen.getByRole('button',{name:'清空所选论文的全部标签'}));
  expect(screen.getByLabelText('批量标签')).toHaveProperty('disabled', true);
  fireEvent.click(screen.getByRole('button',{name:'移除所选归类'}));
  const dialog=await waitFor(()=>{const card=document.querySelector('.confirm-card');expect(card).not.toBeNull();return card as HTMLElement;});
  expect(bulkUnassign).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button',{name:'清空全部标签'}));
  await waitFor(()=>expect(bulkUnassign).toHaveBeenCalledWith({paper_ids:['a','b'],category_id:undefined,tags:[],all_tags:true}));
  await waitFor(()=>expect(close).toHaveBeenCalled());
 });
 it('finds later tags by name and keeps selected tags when the picker search changes', async () => {
  bulkAssign.mockResolvedValue({ updated: 2 });
  const tags = Array.from({ length: 45 }, (_, index) => ({ id: String(index), name: `Topic ${index}` }));
  render(<OrganizePapers ids={['a', 'b']} categories={folders} tags={tags} onSaved={vi.fn()} onClose={vi.fn()} />);
  const existing = screen.getByLabelText('搜索已有标签');
  fireEvent.change(existing, { target: { value: '#topic 44' } });
  fireEvent.click(screen.getByRole('checkbox', { name: '#Topic 44' }));
  fireEvent.change(existing, { target: { value: 'Topic 99' } });
  expect(screen.queryByRole('checkbox', { name: '#Topic 44' })).toBeNull();
  expect(screen.getByRole('button', { name: '取消选择标签 Topic 44' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '保存分类与标签' }));
  await waitFor(() => expect(bulkAssign).toHaveBeenCalledWith({ paper_ids: ['a', 'b'], category_id: undefined, tags: ['Topic 44'] }));
 });
 it('deletes a directory through the backend and keeps the papers',async()=>{
  folderDelete.mockResolvedValue({ok:true,deleted:'child',parent_id:'parent',reparented:0,papers_unassigned:3});
  const changed=vi.fn().mockResolvedValue(undefined);render(<FolderManager items={folders} onChanged={changed} onClose={vi.fn()}/>);
  fireEvent.change(screen.getByLabelText('编辑目录'),{target:{value:'child'}});fireEvent.click(screen.getByRole('button',{name:'删除目录'}));
  // Batch G4: the in-app dialog owns the destructive confirmation.
  const dialog=await waitFor(()=>{const card=document.querySelector('.confirm-card');expect(card).not.toBeNull();return card as HTMLElement;});
  fireEvent.click(within(dialog).getByRole('button',{name:'删除目录'}));
  await waitFor(()=>expect(folderDelete).toHaveBeenCalledWith('child'));expect(changed).toHaveBeenCalled();await screen.findByText(/目录已删除/);
 });
});
