import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import {describe,it,expect,vi} from 'vitest';
import MarkdownAnswer from '../src/MarkdownAnswer';
import type { Source } from '../src/types';

const source = (n: number, page = 1): Source => ({ n, block_id: `b-${n}`, page, bbox: [0, 0, 1, 1], text: `source ${n}` });

describe('AI answer Markdown',()=>{
 it('renders the reported table and heading, including an incomplete streaming row',async()=>{
  const prefix='# 2. 原文中的例子说明什么？\n\n| 平台 | 连接方式及规模 | 原文给出的带宽 |\n|---|---|---|\n| NVIDIA DGX H100 | 8';
  const view=render(<MarkdownAnswer text={prefix}/>);
  expect(screen.getByRole('heading',{name:'2. 原文中的例子说明什么？'})).toBeTruthy();
  expect(screen.getAllByRole('columnheader')).toHaveLength(3);
  expect(screen.getByRole('cell',{name:'NVIDIA DGX H100'})).toBeTruthy();
  view.rerender(<MarkdownAnswer text={prefix+' GPUs | 900 GB/s |'}/>);
  await screen.findByRole('cell',{name:'900 GB/s'});
  expect(screen.getByRole('region',{name:'回答表格'})).toBeTruthy();
 });
 it('renders formulas and preserves Markdown examples inside code fences',()=>{
  const view=render(<MarkdownAnswer text={'**结论**：$E=mc^2$\n\n```md\n# literal heading\n| literal | table |\n```'}/>);
  expect(view.container.querySelector('strong')?.textContent).toBe('结论');
  expect(view.container.querySelector('.katex')).toBeTruthy();
  expect(view.container.querySelector('pre code')?.textContent).toContain('# literal heading');
  expect(view.container.querySelector('table')).toBeNull();
 });
 it('blocks raw HTML and executable links and never fetches model-supplied images',async()=>{
  const view=render(<MarkdownAnswer text={'<script>alert(1)</script>\n\n[危险链接](javascript:alert%281%29)\n\n![external](https://example.test/track.png)\n\n[文献](https://example.test/paper)'}/>);
  await waitFor(()=>expect(view.container.querySelector('script,img')).toBeNull());
  expect(screen.getByRole('link',{name:'文献'}).getAttribute('href')).toBe('https://example.test/paper');
  expect(screen.queryByRole('link',{name:'危险链接'})).toBeNull();
 });

 it('linkifies only citations present in sources and always linkifies page refs in prose',()=>{
  const onSourceRef=vi.fn();
  const onPageRef=vi.fn();
  render(<MarkdownAnswer
    text={'结论见 [1]，另见 [2] 与 [p.12]。'}
    sources={[source(1,2)]}
    onSourceRef={onSourceRef}
    onPageRef={onPageRef}
  />);
  const citation=screen.getByRole('button',{name:'[1]'});
  expect(citation.getAttribute('type')).toBe('button');
  fireEvent.click(citation);
  expect(onSourceRef).toHaveBeenCalledWith(1);

  fireEvent.click(screen.getByRole('button',{name:'[p.12]'}));
  expect(onPageRef).toHaveBeenCalledWith(12);

  // `[2]` has no matching source: it must stay plain prose, not a button.
  expect(screen.queryByRole('button',{name:'[2]'})).toBeNull();
  expect(screen.getByText(/另见 \[2\]/)).toBeTruthy();
 });

 it('never linkifies inside code fences, inline code, $...$ or $$...$$ math',()=>{
  const text=[
    '正文引用 [1] 和页码 [p.7]。',
    '',
    '`行内代码 [1] [p.7]`',
    '',
    '```md',
    'fenced [1] [p.7]',
    '```',
    '',
    '$a[1] + b[p.7]$',
    '',
    '$$',
    'x[1] + y[p.7]',
    '$$',
  ].join('\n');
  const view=render(<MarkdownAnswer text={text} sources={[source(1)]} onSourceRef={vi.fn()} onPageRef={vi.fn()} />);

  // Exactly the two citations in the opening prose line became buttons.
  expect(screen.getAllByRole('button',{name:'[1]'})).toHaveLength(1);
  expect(screen.getAllByRole('button',{name:'[p.7]'})).toHaveLength(1);
  expect(view.container.querySelectorAll('.katex button')).toHaveLength(0);

  const code=Array.from(view.container.querySelectorAll('code')).map((node)=>node.textContent || '');
  expect(code.some((value)=>value.includes('行内代码 [1] [p.7]'))).toBe(true);
  expect(code.some((value)=>value.includes('fenced [1] [p.7]'))).toBe(true);

  // KaTeX received the brackets untouched (and the math nodes exist at all).
  const math=Array.from(view.container.querySelectorAll('.katex')).map((node)=>node.textContent || '').join(' ');
  expect(math).toContain('[1]');
  expect(math).toContain('[p.7]');
 });

 it('accepts pre-linked page references from Reader without nesting anchors',()=>{
  const onPageRef=vi.fn();
  const view=render(<MarkdownAnswer text={'[p.3](#p-3)'} onPageRef={onPageRef}/>);
  expect(view.container.querySelectorAll('a')).toHaveLength(0);
  fireEvent.click(screen.getByRole('button',{name:'p.3'}));
  expect(onPageRef).toHaveBeenCalledWith(3);
 });

 it('renders citations as plain text when no click handler is supplied',()=>{
  render(<MarkdownAnswer text={'见 [1] 与 [p.2]。'} sources={[source(1)]}/>);
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.getByText('[1]')).toBeTruthy();
 });
});
