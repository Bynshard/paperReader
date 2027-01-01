import { memo, useDeferredValue, useMemo } from 'react';
import ReactMarkdown,{type Components} from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import type { Source } from './types';
import 'katex/dist/katex.min.css';
const rehypePlugins:NonNullable<React.ComponentProps<typeof ReactMarkdown>['rehypePlugins']>=[[rehypeKatex,{trust:false,throwOnError:false,maxExpand:1000,maxSize:20}]];
function safeUrl(url:string){
  if(url.startsWith('#'))return url;
  try{const parsed=new URL(url);return ['https:','http:','mailto:'].includes(parsed.protocol)?url:'';}catch{return '';}
}
const baseComponents:Components={
  table:({node:_,...props})=><div className="markdown-table-scroll" tabIndex={0} role="region" aria-label="回答表格"><table {...props}/></div>,
  // Keep model-generated image URLs from issuing automatic network requests.
  img:({alt})=><span className="markdown-image-alt">{alt?`[图片：${alt}]`:'[图片]'}</span>,
};

/**
 * Citation linkification (Batch G6).
 *
 * `[p.12]` and `[1]` must only become links in *plain prose*.  Doing this with a
 * raw regexp over the source text would corrupt fenced code, inline code and
 * LaTeX (`$a[1]$`, `$$...$$`), where brackets are ordinary math/code tokens.
 * We therefore post-process the mdast produced by remark-gfm/remark-math: by
 * that point math is already `math`/`inlineMath` and code is `code`/
 * `inlineCode`, so only real `text` nodes are rewritten.  Text inside an
 * existing link is left alone to avoid nested anchors.
 */
type MarkdownNode = { type?: string; value?: string; url?: string; children?: MarkdownNode[] };
type CitationOptions = { numbers?: number[] };
const CITATION_RE = /\[(p\.\s*(\d+)|(\d+))\]/g;
const SKIP_CHILDREN = new Set(['code', 'inlineCode', 'math', 'inlineMath', 'link', 'linkReference', 'image', 'imageReference', 'html', 'definition']);

function splitCitationText(value: string, numbers: Set<number>): MarkdownNode[] {
  const out: MarkdownNode[] = [];
  CITATION_RE.lastIndex = 0;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = CITATION_RE.exec(value))) {
    const page = match[2];
    const sourceNumber = match[3];
    // A page reference always links; a numeric source citation only links when
    // the answer actually carries that source number (matrix dimensions like
    // `[1]` in prose must stay plain text otherwise). Page/source 0 is not a
    // valid target and stays plain text instead of producing a dead link.
    let target: string | null = null;
    if (page) {
      const pageNumber = Number(page);
      if (!Number.isFinite(pageNumber) || pageNumber < 1) continue;
      target = `#p-${pageNumber}`;
    } else if (sourceNumber) {
      const sourceIndex = Number(sourceNumber);
      if (!Number.isFinite(sourceIndex) || sourceIndex < 1 || !numbers.has(sourceIndex)) continue;
      target = `#src-${sourceIndex}`;
    }
    if (!target) continue;
    if (match.index > last) out.push({ type: 'text', value: value.slice(last, match.index) });
    out.push({ type: 'link', url: target, children: [{ type: 'text', value: match[0] }] });
    last = match.index + match[0].length;
  }
  return out.length ? [...out, ...(last < value.length ? [{ type: 'text' as const, value: value.slice(last) }] : [])] : [{ type: 'text', value }];
}

function linkifyTree(node: MarkdownNode, numbers: Set<number>) {
  if (!node.children) return;
  const next: MarkdownNode[] = [];
  for (const child of node.children) {
    if (child.type === 'text' && typeof child.value === 'string') { next.push(...splitCitationText(child.value, numbers)); continue; }
    if (!child.type || !SKIP_CHILDREN.has(child.type)) linkifyTree(child, numbers);
    next.push(child);
  }
  node.children = next;
}

function remarkCitations(this: unknown, options?: CitationOptions) {
  const numbers = new Set(options?.numbers || []);
  return (tree: MarkdownNode) => linkifyTree(tree, numbers);
}

/**
 * Markdown renderer shared by AI answers and the paper digest.  `[p.3]` links
 * become in-reader jumps instead of opening a new tab; `[N]` citations become
 * source jumps through `onSourceRef` when `sources` contains N.
 */
export default memo(function MarkdownAnswer({text,onPageRef,sources,onSourceRef,compactPageRefs}:{
  text:string;
  onPageRef?:(page:number)=>void;
  compactPageRefs?:boolean;
  /** Batch G6: sources of this answer; only numbers present here are clickable. */
  sources?:Source[];
  /** Batch G6: called with the citation number (`[N]` → N). */
  onSourceRef?:(n:number)=>void;
}){
  const deferred=useDeferredValue(text);
  const sourceNumbers=useMemo(()=>new Set((sources||[]).map((source)=>source.n)),[sources]);
  const pluginList=useMemo(()=>[remarkGfm,remarkMath,[remarkCitations,{numbers:[...sourceNumbers]}] as const] as NonNullable<React.ComponentProps<typeof ReactMarkdown>['remarkPlugins']>,[sourceNumbers]);
  const components=useMemo<Components>(()=>({
    ...baseComponents,
    a:({node:_,href,children,...props})=>{
      const page=href?.match(/^#p-(\d+)$/);
      if(page){
        const target=Number(page[1]);
        const label = compactPageRefs && typeof children === "string" ? children.replace(/^\[(p\.\s*\d+)\]$/, "$1") : children;
        return onPageRef
          ?<button type="button" className="page-ref" title="跳转到原文对应页" onClick={()=>onPageRef(target)}>{label}</button>
          :<span className="page-ref">{children}</span>;
      }
      const source=href?.match(/^#src-(\d+)$/);
      if(source){
        const n=Number(source[1]);
        return onSourceRef
          ?<button type="button" className="source-ref" title={`查看原文引用 [${n}]`} onClick={()=>onSourceRef(n)}>{children}</button>
          :<span className="source-ref">{children}</span>;
      }
      if (href?.startsWith("#")) return <a {...props} href={href}>{children}</a>;
      return href?<a {...props} href={href} target="_blank" rel="noopener noreferrer">{children}</a>:<span>{children}</span>;
    },
  }),[onPageRef,onSourceRef,compactPageRefs]);
  return <div className="answer-text markdown-answer"><ReactMarkdown remarkPlugins={pluginList} rehypePlugins={rehypePlugins} components={components} urlTransform={safeUrl} skipHtml>{deferred}</ReactMarkdown></div>;
});
