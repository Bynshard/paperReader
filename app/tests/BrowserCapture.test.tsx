import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {describe,it,expect,vi} from 'vitest';
import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import BrowserConnectorSettings from '../src/BrowserConnectorSettings';
const {action}=vi.hoisted(()=>({action:vi.fn()}));
vi.mock('../src/api',()=>({api:{connectorAction:action}}));
const extractor=readFileSync(resolve('../browser-extension/extract.js'),'utf8');
function extract(html:string,url='https://example.org/paper'){
 const doc=new DOMParser().parseFromString(html,'text/html');
 const target={};new Function('globalThis','document','location',extractor)(target,doc,new URL(url));
 return (target as {moonlightExtract:()=>any[]}).moonlightExtract();
}
describe('browser paper capture',()=>{
 it('extracts publisher citation metadata and resolves relative PDF links',()=>{
  const [paper]=extract(`<base href="https://publisher.example/articles/1/"><meta name="citation_title" content=" A paper "><meta name="citation_author" content="Alice"><meta name="citation_author" content="Bob"><meta name="citation_doi" content="https://doi.org/10.1234/ABC"><meta name="citation_publication_date" content="2025/02/01"><meta name="citation_pdf_url" content="paper.pdf">`);
  expect(paper).toMatchObject({title:'A paper',authors:'Alice; Bob',doi:'10.1234/ABC',year:'2025',pdf_url:'https://publisher.example/articles/1/paper.pdf'});
 });
 it('recognizes arXiv pages and direct PDF URLs',()=>{
  expect(extract('<h1>Attention paper</h1>','https://arxiv.org/abs/1706.03762v7')[0]).toMatchObject({arxiv:'1706.03762',pdf_url:'https://arxiv.org/pdf/1706.03762'});
  expect(extract('<title>PDF</title>','https://example.org/paper.pdf')[0].pdf_url).toBe('https://example.org/paper.pdf');
 });
 it('reads JSON-LD article lists without treating scripts as HTML and ignores unsafe URLs',()=>{
  const data={'@graph':[{'@type':'ScholarlyArticle',headline:'Paper A',url:'https://example.org/a',author:[{name:'Alice'}],identifier:{value:'10.1234/a'},encoding:{encodingFormat:'application/pdf',contentUrl:'javascript:bad()'}},{'@type':'ScholarlyArticle',headline:'Paper B',url:'https://example.org/b'}]};
  const papers=extract(`<script type="application/ld+json">${JSON.stringify(data)}</script>`);
  expect(papers).toHaveLength(2);expect(papers[0]).toMatchObject({title:'Paper A',authors:'Alice',doi:'10.1234/a',pdf_url:''});
 });
 it('requires explicit enable and displays the local connection code',async()=>{
  action.mockReset();action.mockImplementation(async(name:string,input:unknown)=>({enabled:name==='configure'&&input===true,token:'a'.repeat(64),port:23129}));
  render(<BrowserConnectorSettings/>);
  const enable=screen.getByRole('button',{name:'启用浏览器采集'});await waitFor(()=>expect((enable as HTMLButtonElement).disabled).toBe(false));
  expect(screen.queryByLabelText('插件连接码')).toBeNull();fireEvent.click(enable);
  await waitFor(()=>expect(action).toHaveBeenCalledWith('configure',true));
  expect((await screen.findByLabelText('插件连接码') as HTMLInputElement).value).toBe('a'.repeat(64));
 });
});
