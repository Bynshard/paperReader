import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PdfPane, {extractFiguresFromPage, getEffectiveViewport, matchTextReference, resolvePdfDestination, rotateRectFromDisplay, rotateRectToDisplay, type PaneApi, pixelBudget} from '../src/PdfPane';
const {pdf,nativeLink,textLayer}=vi.hoisted(()=>({pdf:{getPage:vi.fn(),destroy:vi.fn(),cancel:vi.fn(),cleanup:vi.fn(),textCancel:vi.fn(),getDocument:vi.fn(),numPages:500},nativeLink:{current:null as any},textLayer:{current:'see Fig. 2'}}));
vi.mock('pdfjs-dist',()=>({
  GlobalWorkerOptions:{},Util:{transform:(_a:any,b:any)=>b},
  getDocument:(options:any)=>pdf.getDocument(options) ?? {promise:Promise.resolve({numPages:pdf.numPages,getPage:pdf.getPage}),destroy:pdf.destroy},
  TextLayer:class {
    private options:any;
    constructor(options:any){this.options=options;}
    async render(){
      // Minimal text layer: one span so click-to-reference can be exercised.
      const container:HTMLElement|undefined=this.options?.container;
      if(container&&!container.querySelector('span')){
        const span=document.createElement('span');
        span.textContent=textLayer.current;
        container.append(span);
      }
    }
    cancel(){pdf.textCancel();}
  },
}));
beforeEach(()=>{
  vi.clearAllMocks();
  nativeLink.current=null;
  textLayer.current='see Fig. 2';
  pdf.numPages=500;
  vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({} as CanvasRenderingContext2D);
  pdf.getPage.mockImplementation(async()=>({
    getViewport:({scale}:any)=>({width:600*scale,height:800*scale,transform:[scale,0,0,-scale,0,800*scale],convertToViewportRectangle:(rect:number[])=>rect}),
    render:()=>({promise:Promise.resolve(),cancel:pdf.cancel}),
    getTextContent:async()=>({items:[{str:textLayer.current,transform:[1,0,0,10,10,700],width:80}]}),
    getAnnotations:async()=>nativeLink.current ? [nativeLink.current] : [],
    cleanup:pdf.cleanup,
  }));
});
describe('virtual PDF pages',()=>{
  it('adds the PDF.js end-of-content marker to keep native drags inside the text layer',async()=>{
    const view=render(<PdfPane bytes={new Uint8Array([1])} scale={1} annotations={[]} side="source"/>);
    try {
      await waitFor(()=>expect(view.container.querySelector('.textLayer .endOfContent')).not.toBeNull());
    } finally { view.unmount(); }
  });
  it('retries a document whose first load failed',async()=>{
    pdf.getDocument.mockImplementationOnce(()=>({promise:Promise.reject(new Error('临时读取失败')),destroy:pdf.destroy}));
    const view=render(<PdfPane url="http://localhost/test.pdf" scale={1} annotations={[]} side="source"/>);
    await view.findByText('无法载入 PDF：临时读取失败');
    fireEvent.click(view.getByRole('button',{name:'重新加载 PDF'}));
    await waitFor(()=>expect(view.container.querySelector('canvas[data-rendered=true]')).not.toBeNull());
    expect(view.queryByRole('alert')).toBeNull();
  });
  it('renders a readable page when loading its text or cached OCR fails', async () => {
    const loadPage = pdf.getPage.getMockImplementation()!;
    pdf.getPage.mockImplementation(async (page) => ({
      ...await loadPage(page),
      getTextContent: async () => { throw new Error('unavailable text layer'); },
    }));
    const view = render(<PdfPane bytes={new Uint8Array([1])} scale={1} annotations={[]} side="source"
      loadOcr={async () => { throw new Error('unavailable OCR cache'); }} />);
    await waitFor(() => expect(view.container.querySelector('canvas[data-rendered=true]')).not.toBeNull());
    expect(view.queryByRole('alert')).toBeNull();
  });
  it('still opens later pages when the first page cannot be read', async () => {
    const loadPage = pdf.getPage.getMockImplementation()!;
    pdf.getPage.mockImplementation(async (page) => {
      if (page === 1) throw new Error('first page unavailable');
      return loadPage(page);
    });
    let api:PaneApi|null = null;
    const view = render(<PdfPane bytes={new Uint8Array([1])} scale={1} annotations={[]} side="source"
      registerApi={(value) => { api = value; }} />);
    await waitFor(() => expect(api).not.toBeNull());
    act(() => api!.goTo(2, 0));
    await waitFor(() => expect(view.container.querySelector('[data-page="2"] canvas[data-rendered=true]')).not.toBeNull());
  });
  it('resolves zero-based and named PDF destinations using the cropped page viewport',async()=>{
    const document={
      numPages:10,
      getDestination:vi.fn(async()=>[5,{name:'FitH'},680]),
      getPage:vi.fn(async()=>({getViewport:()=>({
        viewBox:[12,20,612,820],height:800,
        convertToViewportPoint:(x:number,y:number)=>[x-12,820-y],
      })})),
    } as unknown as Parameters<typeof resolvePdfDestination>[0];
    expect(await resolvePdfDestination(document,[3,{name:'XYZ'},null,null,null])).toEqual({page:4,fraction:0});
    expect(await resolvePdfDestination(document,'chapter-two')).toEqual({page:6,fraction:0.175,x:0,y:140});
    expect(await resolvePdfDestination(document,[4,{name:'FitR'},20,400,420,620])).toEqual({page:5,fraction:0.25,x:8,y:200});
    expect(await resolvePdfDestination(document,[10,{name:'Fit'}])).toBeNull();
  });
  it('bounds backing pixels at high zoom on a HiDPI screen without changing layout size',async()=>{
    const old=window.devicePixelRatio;
    Object.defineProperty(window,'devicePixelRatio',{value:2,configurable:true});
    const view=render(<PdfPane bytes={new Uint8Array([1])} scale={3} annotations={[]} side="source"/>);
    try {
      await waitFor(()=>expect(view.container.querySelector('canvas[data-rendered="true"]')).not.toBeNull());
      for(const canvas of view.container.querySelectorAll('canvas')){
        expect(canvas.width*canvas.height).toBeLessThanOrEqual(8_388_608);
        expect(canvas.style.width).toBe('1800px');
        expect(canvas.style.height).toBe('2400px');
      }
    } finally {
      view.unmount();
      Object.defineProperty(window,'devicePixelRatio',{value:old,configurable:true});
    }
  });
  it('streams a range-capable URL instead of copying the whole file',async()=>{
    const view=render(<PdfPane url="http://localhost/pdf/v-1" scale={1} annotations={[]} side="source"/>);
    try {
      await waitFor(()=>expect(view.container.querySelector('canvas')).not.toBeNull());
      const options=pdf.getDocument.mock.calls[0][0];
      expect(options).toEqual(expect.objectContaining({url:'http://localhost/pdf/v-1',rangeChunkSize:65536,
        cMapUrl:expect.stringContaining('pdfjs/cmaps/'),cMapPacked:true}));
      expect(options.data).toBeUndefined();
    } finally { view.unmount(); }
  });
  it('keeps the in-memory bytes path for legacy/desktop fallback',async()=>{
    const bytes=new Uint8Array([1,2,3]);
    const view=render(<PdfPane bytes={bytes} scale={1} annotations={[]} side="source"/>);
    try {
      await waitFor(()=>expect(view.container.querySelector('canvas')).not.toBeNull());
      const options=pdf.getDocument.mock.calls[0][0];
      expect(options.data).toBeInstanceOf(Uint8Array);
      expect(options.url).toBeUndefined();
    } finally { view.unmount(); }
  });
  it('returns 0 when a hidden pane cannot be measured for fit',async()=>{
    let api:PaneApi|null=null;
    const view=render(<PdfPane bytes={new Uint8Array([1])} scale={1.15} annotations={[]} side="source" registerApi={(value)=>{api=value;}}/>);
    try {
      await waitFor(()=>expect(view.container.querySelector('canvas')).not.toBeNull());
      const scroll=view.container.querySelector<HTMLElement>('.pane-scroll')!;
      Object.defineProperty(scroll,'clientWidth',{value:0,configurable:true});
      Object.defineProperty(scroll,'clientHeight',{value:0,configurable:true});
      // Batch G3 contract: 0 = "cannot measure yet"; the reader then keeps its
      // current scale and `Math.min` skips this pane in dual mode.
      expect(api!.fit('width')).toBe(0);
    } finally { view.unmount(); }
  });
  it('restores a distant initial page without emitting a user scroll',async()=>{
    const changed=vi.fn();
    const view=render(<PdfPane bytes={new Uint8Array([1])} scale={1} annotations={[]} initialPage={120} initialFraction={.25} side="source" onScrollFraction={changed}/>);
    await waitFor(()=>expect(view.container.querySelector('[data-page="120"] canvas')).not.toBeNull());
    expect(changed).not.toHaveBeenCalled();
  });
  it('mounts only visible pages, navigates silently and sends zero-based block pages',async()=>{
    let api:PaneApi|null=null;
    const register=(value:PaneApi|null)=>{api=value;};
    const pageChanged=vi.fn();const scrolled=vi.fn();const blocks=vi.fn();
    const view=render(<PdfPane bytes={new Uint8Array([1])} scale={1} annotations={[]} side="source" registerApi={register} onPageChange={pageChanged} onScrollFraction={scrolled} onBlocks={blocks}/>);
    await waitFor(()=>expect(view.container.querySelectorAll('canvas').length).toBeGreaterThan(0));
    expect(view.container.querySelectorAll('.page-holder').length).toBeLessThan(8);
    expect(pdf.getPage.mock.calls.length).toBeLessThan(10);
    expect(blocks).toHaveBeenCalledWith(0,expect.any(Array));
    act(()=>{api!.goTo(250,0);});
    await waitFor(()=>expect(view.container.querySelector('[data-page="250"]')).not.toBeNull());
    expect(pageChanged).not.toHaveBeenCalled();expect(scrolled).not.toHaveBeenCalled();
    expect(view.container.querySelectorAll('canvas').length).toBeLessThan(8);
    await waitFor(()=>expect(blocks).toHaveBeenCalledWith(249,expect.any(Array)));
    view.unmount();expect(pdf.cancel).toHaveBeenCalled();expect(pdf.destroy).toHaveBeenCalled();expect(api).toBeNull();
  });
  it('cancels old drawing tasks on zoom and preserves a bounded page set',async()=>{
    const bytes=new Uint8Array([1]);
    const view=render(<PdfPane bytes={bytes} scale={1} annotations={[]} side="source"/>);
    await waitFor(()=>expect(view.container.querySelector('canvas')).not.toBeNull());
    view.rerender(<PdfPane bytes={bytes} scale={2} annotations={[]} side="source"/>);
    await waitFor(()=>expect(pdf.cancel).toHaveBeenCalled());
    await waitFor(()=>expect(view.container.querySelector('canvas[data-scale="2"]')).not.toBeNull());
    expect(pdf.textCancel).not.toHaveBeenCalled();
    expect(view.container.querySelectorAll('.page-holder').length).toBeLessThan(8);
  });
  it('does not continue scanning pages when in-document find is cancelled',async()=>{
    const controller=new AbortController();
    let pane:PaneApi|null=null;
    const view=render(<PdfPane bytes={new Uint8Array([1])} scale={1} annotations={[]} side="source" registerApi={(api)=>{pane=api;}}/>);
    await waitFor(()=>expect(view.container.querySelector('canvas[data-rendered=true]')).not.toBeNull());
    const callsBefore=pdf.getPage.mock.calls.length;
    pdf.getPage.mockImplementationOnce(async()=>{
      controller.abort();
      return {cleanup:pdf.cleanup};
    });
    expect(await pane!.find('needle',{signal:controller.signal})).toEqual([]);
    expect(pdf.getPage.mock.calls.length).toBe(callsBefore+1);
  });
  it('draws a marquee from a single finger without an Alt key in area mode',async()=>{
    const onArea=vi.fn();
    const view=render(<PdfPane bytes={new Uint8Array([1])} scale={1} annotations={[]} side="source" areaMode onAreaSelect={onArea}/>);
    await waitFor(()=>expect(view.container.querySelector('.page-holder')).not.toBeNull());
    const holder=view.container.querySelector<HTMLElement>('.page-holder')!;
    const send=(type:string,x:number,y:number)=>act(()=>{holder.dispatchEvent(pointerEvent(type,{clientX:x,clientY:y,pointerId:7}));});
    send('pointerdown',100,100);
    send('pointermove',220,240);
    send('pointerup',220,240);
    expect(onArea).toHaveBeenCalledTimes(1);
    const selection=onArea.mock.calls[0][0];
    expect(selection.area).toBe(true);
    expect(selection.rects).toHaveLength(1);
    expect(selection.rects[0].w).toBeGreaterThan(0);
    expect(selection.rects[0].h).toBeGreaterThan(0);
  });
  it('keeps Alt drag available for native text selection instead of starting a marquee',async()=>{
    const onArea=vi.fn();
    const view=render(<PdfPane bytes={new Uint8Array([1])} scale={1} annotations={[]} side="source" onAreaSelect={onArea}/>);
    await waitFor(()=>expect(view.container.querySelector('.page-holder')).not.toBeNull());
    const holder=view.container.querySelector<HTMLElement>('.page-holder')!;
    const send=(type:string,x:number,y:number)=>act(()=>{holder.dispatchEvent(pointerEvent(type,{clientX:x,clientY:y,pointerId:8,altKey:true}));});
    send('pointerdown',100,100);
    send('pointermove',220,240);
    send('pointerup',220,240);
    expect(onArea).not.toHaveBeenCalled();
  });
  it('previews with a CSS transform and commits a two-finger pinch once',async()=>{
    const onPinchScale=vi.fn();
    const view=render(<PdfPane bytes={new Uint8Array([1])} scale={1} annotations={[]} side="source" onPinchScale={onPinchScale}/>);
    await waitFor(()=>expect(view.container.querySelector('.page-holder')).not.toBeNull());
    const holder=view.container.querySelector<HTMLElement>('.page-holder')!;
    const send=(type:string,x:number,y:number,id:number)=>act(()=>{holder.dispatchEvent(pointerEvent(type,{clientX:x,clientY:y,pointerId:id}));});
    send('pointerdown',100,100,1);
    send('pointerdown',200,100,2);
    send('pointermove',300,100,2);
    // Live preview must stay on the compositor (inline transform, no React state).
    const stage=view.container.querySelector<HTMLElement>('.pane-scroll > div')!;
    expect(stage.style.transform).toBe('scale(2)');
    expect(onPinchScale).not.toHaveBeenCalled();
    send('pointerup',300,100,2);
    expect(onPinchScale).toHaveBeenCalledTimes(1);
    expect(onPinchScale.mock.calls[0][0]).toBeCloseTo(2,2);
    expect(stage.style.transform).toBe('');
  });
  it('clips page margins with autoCrop, keeps 0-1 coordinates and fits the body width',async()=>{
    pdf.getPage.mockImplementation(async()=>({
      getViewport:({scale}:any)=>({width:600*scale,height:800*scale,transform:[scale,0,0,-scale,0,800*scale]}),
      render:()=>({promise:Promise.resolve(),cancel:pdf.cancel}),
      getTextContent:async()=>({items:[
        {str:'Body line one',transform:[1,0,0,10,10,700],width:500},
        {str:'Body line two',transform:[1,0,0,10,10,300],width:500},
      ]}),
      cleanup:pdf.cleanup,
    }));
    let api:PaneApi|null=null;
    const view=render(<PdfPane bytes={new Uint8Array([1])} scale={1} annotations={[]} side="source" autoCrop registerApi={(value)=>{api=value;}}/>);
    await waitFor(()=>expect(view.container.querySelector('.page-holder')).not.toBeNull());
    const holder=view.container.querySelector<HTMLElement>('.page-holder')!;
    await waitFor(()=>expect(holder.style.width).not.toBe('600px'));
    // The holder is clipped...
    expect(parseFloat(holder.style.width)).toBeLessThan(600);
    expect(parseFloat(holder.style.height)).toBeLessThan(800);
    // ...while the page layer keeps the full page, so annotation rects (x*100%)
    // and pdf.js coordinates never move.
    const inner=view.container.querySelector<HTMLElement>('.page-inner')!;
    expect(inner.classList.contains('cropped')).toBe(true);
    expect(inner.style.width).toBe('600px');
    expect(inner.style.height).toBe('800px');
    // fit-width uses the cropped body width, so the body text really gets bigger.
    expect(api!.fit('width')).toBeCloseTo((900-36)/parseFloat(holder.style.width),2);
  });
});
describe('figure caption extraction',()=>{
  it('matches Figure / Fig. / Table / Algorithm captions and computes page fractions',()=>{
    const rows=extractFiguresFromPage(3,[
      {text:'Figure 1: Overview of the proposed pipeline',bbox:[40,200,560,214]},
      {text:'Fig. 2. Ablation results',bbox:[40,400,560,414]},
      {text:'Table 3：主实验结果',bbox:[40,600,560,614]},
      {text:'Algorithm 1: Training loop',bbox:[40,700,560,714]},
      {text:'Figures 4 and 5 are discussed below.',bbox:[40,720,560,734]},
      {text:'Table of contents',bbox:[40,740,560,754]},
      {text:'as shown in Figure 6, the trend is clear',bbox:[40,760,560,774]},
    ],800);
    expect(rows.map((row)=>row.label)).toEqual(['Figure 1','Figure 2','Table 3','Algorithm 1']);
    expect(rows[0]).toMatchObject({page:3,fraction:0.25,caption:'Figure 1: Overview of the proposed pipeline'});
    expect(rows[3].fraction).toBeCloseTo(0.875,3);
  });
  it('deduplicates repeated labels on a page and tolerates missing geometry',()=>{
    const rows=extractFiguresFromPage(2,[
      {text:'Table 1: Results',bbox:[10,80,300,94]},
      {text:'Table 1: Results (repeated running header)',bbox:[10,90,300,104]},
      {text:'   Figure    7:   Sparse view  ',bbox:[] as number[]},
      {text:'',bbox:[0,0,10,10]},
    ],1000);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({label:'Table 1',page:2,fraction:0.08});
    expect(rows[1]).toMatchObject({label:'Figure 7',caption:'Figure 7: Sparse view',fraction:0});
    expect(extractFiguresFromPage(0,rows.map((row)=>({text:row.caption,bbox:[0,0,1,1]})),800)).toEqual([]);
    expect(extractFiguresFromPage(1,[],0)).toEqual([]);
  });
  it('scans every page once and caches the caption list per document',async()=>{
    pdf.numPages=3;
    const captions:Record<number,string[]>={
      1:['Figure 1: Overview','Body paragraph'],
      2:['Table 1: Baseline results'],
      3:['Algorithm 1: Inference'],
    };
    pdf.getPage.mockImplementation(async(pageNumber:number)=>({
      getViewport:({scale}:any)=>({width:600*scale,height:800*scale,transform:[scale,0,0,-scale,0,800*scale]}),
      render:()=>({promise:Promise.resolve(),cancel:pdf.cancel}),
      getTextContent:async()=>({items:(captions[pageNumber]??[]).map((str,index)=>({str,transform:[1,0,0,10,10,760-index*20],width:120}))}),
      cleanup:pdf.cleanup,
    }));
    let api:PaneApi|null=null;
    const view=render(<PdfPane bytes={new Uint8Array([1])} scale={1} annotations={[]} side="source" registerApi={(value)=>{api=value;}}/>);
    try {
      await waitFor(()=>expect(view.container.querySelector('canvas')).not.toBeNull());
      const rows=await api!.extractFigures();
      expect(rows.map((row)=>row.label)).toEqual(['Figure 1','Table 1','Algorithm 1']);
      expect(rows.map((row)=>row.page)).toEqual([1,2,3]);
      const calls=pdf.getPage.mock.calls.length;
      const cached=await api!.extractFigures();
      expect(cached).toBe(rows);
      expect(pdf.getPage.mock.calls.length).toBe(calls);
    } finally { view.unmount(); }
  });
});
describe('in-text reference matching (FEAT-AI-01)',()=>{
  it('recognises every supported reference kind with a canonical label and block queries',()=>{
    expect(matchTextReference('as shown in Figure 2, the trend is clear')).toMatchObject({
      kind:'figure',label:'Figure 2',number:'2',text:'Figure 2',
      queries:['Figure 2','Fig. 2','Fig 2','Fig.2'],
    });
    expect(matchTextReference('see Fig. 3 for details')).toMatchObject({kind:'figure',label:'Figure 3',number:'3',text:'Fig. 3'});
    expect(matchTextReference('Table 4：主实验结果')).toMatchObject({kind:'table',label:'Table 4',number:'4'});
    expect(matchTextReference('Equation (5) defines the loss')).toMatchObject({
      kind:'equation',label:'Eq. (5)',number:'5',queries:['(5)','Eq. 5','Equation 5'],
    });
    expect(matchTextReference('Section 4.2 explains why')).toMatchObject({kind:'section',label:'Section 4.2',number:'4.2'});
    expect(matchTextReference('Algorithm 2: Inference loop')).toMatchObject({kind:'algorithm',label:'Algorithm 2',number:'2'});
    expect(matchTextReference('prior work [12] shows this')).toMatchObject({kind:'citation',label:'[12]',number:'12',queries:['[12]']});
    expect(matchTextReference('multi [3, 4] citations')).toMatchObject({kind:'citation',label:'[3, 4]',number:'3, 4',queries:['[3]','[4]']});
    expect(matchTextReference('prior work [ 12 ] shows this')).toMatchObject({kind:'citation',label:'[12]',number:'12',queries:['[12]']});
    expect(matchTextReference('Tofu (Wang et al., 2019) utilizes a fused kernel')).toMatchObject({
      kind:'citation',label:'(Wang et al., 2019)',citationAuthor:'Wang',citationYear:'2019',
    });
    expect(matchTextReference('Wang et al. (2019) report the same result')).toMatchObject({
      kind:'citation',label:'Wang et al. (2019)',citationAuthor:'Wang',citationYear:'2019',
    });
    expect(matchTextReference('(Wang & Li, 2019)')).toMatchObject({kind:'citation',citationAuthor:'Wang',citationYear:'2019'});
  });
  it('rejects prose, plural captions, tables of contents and bare numbers',()=>{
    const prose=[
      'Figure out how to train the model',
      'Table of contents',
      'Figures 4 and 5 are related',
      'the value is 3.14 and the model has 12 layers',
      'Section shortcuts are configured below',
      'configure 2 servers before running',
      '[2024] was a good year',
      'Figure 1st place',
    ];
    for(const line of prose) expect(matchTextReference(line)).toBeNull();
    expect(matchTextReference('')).toBeNull();
    expect(matchTextReference(undefined as unknown as string)).toBeNull();
  });
  it('leaves numeric intervals alone while resolving nearby unlinked citations',()=>{
    const line = 'Measurement interval of [2, 3] seconds. Reports include: [1, 2].';
    expect(matchTextReference(line, line.indexOf('[2, 3]') + 2)).toBeNull();
    expect(matchTextReference(line, line.indexOf('[1, 2]') + 2)).toMatchObject({ kind: 'citation', queries: ['[1]', '[2]'] });
    expect(matchTextReference('x ∈ [0, 1]')).toBeNull();
    expect(matchTextReference('4 samples taken [3, 5] minutes apart')).toBeNull();
    expect(matchTextReference('Prior work [2–4] reports the baseline')).toMatchObject({ kind: 'citation', queries: ['[2]', '[3]', '[4]'] });
  });
  it('resolves a click on a text-layer span into a reference with its click anchor',async()=>{
    const found=vi.fn();
    const view=render(<PdfPane bytes={new Uint8Array([1])} scale={1} annotations={[]} side="source" onTextReference={found}/>);
    try {
      await waitFor(()=>expect(view.container.querySelector('.textLayer span')).not.toBeNull());
      const span=view.container.querySelector<HTMLElement>('.textLayer span')!;
      fireEvent.mouseUp(span,{clientX:120,clientY:340});
      expect(found).toHaveBeenCalledTimes(1);
      expect(found.mock.calls[0][0]).toMatchObject({kind:'figure',label:'Figure 2',number:'2',text:'Fig. 2'});
      expect(found.mock.calls[0][1]).toEqual({x:120,y:340});
    } finally { view.unmount(); }
  });
  it('routes a native PDF citation annotation to the bibliography instead of a location preview',async()=>{
    nativeLink.current={subtype:'Link',rect:[10,700,90,720],dest:[0,{name:'Fit'}]};
    textLayer.current='prior work [5]';
    const found=vi.fn();
    const view=render(<PdfPane bytes={new Uint8Array([1])} scale={1} annotations={[]} side="source" onTextReference={found}/>);
    try {
      await waitFor(()=>expect(view.container.querySelector('.pdf-link')).not.toBeNull());
      const link=view.container.querySelector<HTMLButtonElement>('.pdf-link')!;
      Object.defineProperty(link,'getBoundingClientRect',{value:()=>({left:10,top:10,right:90,bottom:30,width:80,height:20})});
      const span=view.container.querySelector<HTMLElement>('.textLayer span')!;
      Object.defineProperty(span,'getBoundingClientRect',{value:()=>({left:10,top:10,right:90,bottom:30,width:80,height:20})});
      fireEvent.click(link,{clientX:40,clientY:20});
      expect(found).toHaveBeenCalledWith(expect.objectContaining({kind:'citation',number:'5'}),{x:40,y:20});
    } finally { view.unmount(); }
  });
  it('routes a native author–year citation annotation to the bibliography',async()=>{
    nativeLink.current={subtype:'Link',rect:[10,700,90,720],dest:[0,{name:'Fit'}]};
    textLayer.current='Tofu (Wang et al., 2019) utilizes a fused kernel';
    const found=vi.fn();
    const view=render(<PdfPane bytes={new Uint8Array([1])} scale={1} annotations={[]} side="source" onTextReference={found}/>);
    try {
      await waitFor(()=>expect(view.container.querySelector('.pdf-link')).not.toBeNull());
      const link=view.container.querySelector<HTMLButtonElement>('.pdf-link')!;
      Object.defineProperty(link,'getBoundingClientRect',{value:()=>({left:10,top:10,right:90,bottom:30,width:80,height:20})});
      const span=view.container.querySelector<HTMLElement>('.textLayer span')!;
      Object.defineProperty(span,'getBoundingClientRect',{value:()=>({left:10,top:10,right:90,bottom:30,width:80,height:20})});
      fireEvent.click(link,{clientX:40,clientY:20});
      expect(found).toHaveBeenCalledWith(expect.objectContaining({kind:'citation',citationAuthor:'Wang',citationYear:'2019'}),{x:40,y:20});
    } finally { view.unmount(); }
  });
  it('routes a named citation destination to the bibliography with its authoritative name',async()=>{
    textLayer.current='Tofu (Wang et al., 2025) utilizes a fused kernel';
    const custom={numPages:1,getPage:async()=>({
      getViewport:({scale}:any)=>({width:600*scale,height:800*scale,viewBox:[0,0,600,800],transform:[scale,0,0,-scale,0,800*scale],
        convertToViewportPoint:(x:number,y:number)=>[x,800-y],convertToViewportRectangle:(rect:number[])=>rect}),
      render:()=>({promise:Promise.resolve(),cancel:pdf.cancel}),
      getTextContent:async()=>({items:[{str:textLayer.current,transform:[1,0,0,10,10,760],width:220}]}),
      getAnnotations:async()=>[{subtype:'Link',rect:[10,700,90,720],dest:'cite.msfp4'}],
      cleanup:pdf.cleanup,
    }),getDestination:vi.fn(async(name:string)=>name==='cite.msfp4'?[0,{name:'XYZ'},315,672]:null)};
    pdf.getDocument.mockImplementationOnce(()=>({promise:Promise.resolve(custom),destroy:pdf.destroy}));
    pdf.numPages=1;
    const onInternalLink=vi.fn();const onTextReference=vi.fn();
    const view=render(<PdfPane bytes={new Uint8Array([2])} scale={1} annotations={[]} side="source" onInternalLink={onInternalLink} onTextReference={onTextReference}/>);
    try {
      await waitFor(()=>expect(view.container.querySelector('.pdf-link')).not.toBeNull());
      const link=view.container.querySelector<HTMLButtonElement>('.pdf-link')!;
      Object.defineProperty(link,'getBoundingClientRect',{value:()=>({left:10,top:10,right:90,bottom:30,width:80,height:20})});
      const span=view.container.querySelector<HTMLElement>('.textLayer span')!;
      Object.defineProperty(span,'getBoundingClientRect',{value:()=>({left:10,top:10,right:90,bottom:30,width:80,height:20})});
      fireEvent.click(link,{clientX:40,clientY:20});
      await waitFor(()=>expect(onInternalLink).toHaveBeenCalled());
      const [, , , info]=onInternalLink.mock.calls[0]!;
      expect(info).toMatchObject({name:'cite.msfp4',reference:expect.objectContaining({kind:'citation',citationYear:'2025'})});
      expect(info.page).toBe(1);
      expect(onTextReference).not.toHaveBeenCalled();
    } finally { view.unmount(); }
  });
  it('resolves the clicked citation on a multi-citation line instead of always the first one',async()=>{
    nativeLink.current={subtype:'Link',rect:[130,10,170,30],dest:[0,{name:'Fit'}]};
    textLayer.current='see [1]';
    const found=vi.fn();
    const view=render(<PdfPane bytes={new Uint8Array([1])} scale={1} annotations={[]} side="source" onTextReference={found}/>);
    try {
      await waitFor(()=>expect(view.container.querySelector('.pdf-link')).not.toBeNull());
      const layer=view.container.querySelector('.textLayer')!;
      const first=layer.querySelector<HTMLElement>('span')!;
      first.textContent='see [1]';
      Object.defineProperty(first,'getBoundingClientRect',{value:()=>({left:20,top:10,right:100,bottom:30,width:80,height:20})});
      const second=document.createElement('span');
      second.textContent='[2]';
      Object.defineProperty(second,'getBoundingClientRect',{value:()=>({left:130,top:10,right:170,bottom:30,width:40,height:20})});
      layer.append(second);
      const link=view.container.querySelector<HTMLButtonElement>('.pdf-link')!;
      Object.defineProperty(link,'getBoundingClientRect',{value:()=>({left:130,top:10,right:170,bottom:30,width:40,height:20})});
      fireEvent.click(link,{clientX:150,clientY:20});
      expect(found).toHaveBeenCalledTimes(1);
      expect(found.mock.calls[0][0]).toMatchObject({kind:'citation',number:'2',queries:['[2]']});
    } finally { view.unmount(); }
  });
  it('never resolves a reference while a text selection or a pan gesture is in progress',async()=>{
    const found=vi.fn();
    const view=render(<PdfPane bytes={new Uint8Array([1])} scale={1} annotations={[]} side="source" onTextReference={found}/>);
    try {
      await waitFor(()=>expect(view.container.querySelector('.textLayer span')).not.toBeNull());
      const span=view.container.querySelector<HTMLElement>('.textLayer span')!;
      // A real drag selection leaves a non-collapsed range behind. jsdom has no
      // Range geometry, so stub the selection the browser would expose.
      const selection=vi.spyOn(window,'getSelection').mockReturnValue({isCollapsed:false,rangeCount:0,toString:()=>'selected words'} as unknown as ReturnType<typeof window.getSelection>);
      fireEvent.mouseUp(span,{clientX:120,clientY:340});
      expect(found).not.toHaveBeenCalled();
      selection.mockRestore();
      // A pan drag (> 6 px) must not be mistaken for a reference click.
      const holder=view.container.querySelector<HTMLElement>('.page-holder')!;
      act(()=>{holder.dispatchEvent(pointerEvent('pointerdown',{clientX:100,clientY:100,pointerId:3,pointerType:'mouse'}));});
      act(()=>{holder.dispatchEvent(pointerEvent('pointermove',{clientX:180,clientY:160,pointerId:3,pointerType:'mouse'}));});
      fireEvent.mouseUp(span,{clientX:180,clientY:160});
      expect(found).not.toHaveBeenCalled();
      // A plain click still works after the drag guard reset.
      fireEvent.mouseUp(span,{clientX:120,clientY:340});
      expect(found).toHaveBeenCalledTimes(1);
    } finally { view.unmount(); }
  });
});
describe('tablet canvas budget',()=>{
  it('keeps 8 MP on ordinary desktops and gives 12 MP to 3.1K HiDPI tablets',()=>{
    // Desktop / HiDPI laptop with a 1440 CSS-px wide window.
    expect(pixelBudget(1440,1)).toBe(8_388_608);
    // Small HiDPI window: 1024 CSS px × 2 = 2048 physical px, still 8 MP.
    expect(pixelBudget(1024,2)).toBe(8_388_608);
    // vivo Pad 5 Pro: 3096×2064 physical at 2.75× DPR ≈ 1126 CSS px,
    // or at 3× DPR ≈ 1032 CSS px — both must get the 12 MP budget.
    expect(pixelBudget(1126,2.75)).toBe(12_582_912);
    expect(pixelBudget(1032,3)).toBe(12_582_912);
    expect(pixelBudget(1548,2)).toBe(12_582_912);
  });
});
/** jsdom has no PointerEvent, so build a MouseEvent carrying the pointer props React reads. */
function pointerEvent(type:string,init:{clientX:number;clientY:number;pointerId:number;pointerType?:string;altKey?:boolean}){
  const event=new window.MouseEvent(type,{bubbles:true,cancelable:true,clientX:init.clientX,clientY:init.clientY,button:0,buttons:1,altKey:init.altKey ?? false});
  Object.defineProperties(event,{pointerId:{value:init.pointerId},pointerType:{value:init.pointerType??'touch'},isPrimary:{value:true}});
  return event;
}

describe('rotation, annotation styles and hand tool',()=>{
  it('applies page /Rotate plus the reading rotation through one viewport helper',()=>{
    const calls:any[]=[];
    const page={rotate:90,getViewport:(options:any)=>{calls.push(options);return {width:800*options.scale,height:600*options.scale};}};
    getEffectiveViewport(page as any,1.5,90);
    expect(calls.at(-1)).toEqual({scale:1.5,rotation:180});
    getEffectiveViewport(page as any,1,270);
    expect(calls.at(-1).rotation).toBe(0);
    // Display rects rotate around the page centre: a left/top quarter lands at
    // the top/right quarter for a 90° turn, and the inverse restores it.
    const rotated=rotateRectToDisplay({x:0.1,y:0.2,w:0.2,h:0.1},90);
    expect(rotated.x).toBeCloseTo(0.7,5);
    expect(rotated.y).toBeCloseTo(0.1,5);
  });
  it('renders underline and strikeout annotations with their style class',async()=>{
    const view=render(<PdfPane bytes={new Uint8Array([1])} scale={1} side="source" annotations={[
      {id:'u',paper_id:'p',version_kind:'source',page:0,rects:[{x:.1,y:.1,w:.2,h:.05}],quote:'u',color:'green',comment:'',style:'underline',created_at:1},
      {id:'s',paper_id:'p',version_kind:'source',page:0,rects:[{x:.1,y:.3,w:.2,h:.05}],quote:'s',color:'red',comment:'',style:'strikeout',created_at:2},
    ] as any}/>);
    try {
      await waitFor(()=>expect(view.container.querySelector('canvas')).not.toBeNull());
      await waitFor(()=>expect(view.container.querySelector('.highlight.style-underline')).not.toBeNull());
      expect(view.container.querySelector('.highlight.style-strikeout')).not.toBeNull();
      expect(view.container.querySelector('.highlight.style-underline')?.getAttribute('data-style')).toBe('underline');
    } finally { view.unmount(); }
  });
  it('pans the pane with a pointer drag while the hand tool is active',async()=>{
    const view=render(<PdfPane bytes={new Uint8Array([1])} scale={1} side="source" handMode annotations={[]}/>);
    try {
      await waitFor(()=>expect(view.container.querySelector('canvas')).not.toBeNull());
      const scroll=view.container.querySelector<HTMLElement>('.pane-scroll')!;
      expect(scroll.className).toContain('grab');
      // jsdom clamps scrollLeft to (scrollWidth - clientWidth); give the pane a
      // real scrollable extent so the drag math is observable.
      Object.defineProperty(scroll,'scrollWidth',{value:1200,configurable:true});
      Object.defineProperty(scroll,'clientWidth',{value:800,configurable:true});
      Object.defineProperty(scroll,'scrollHeight',{value:1600,configurable:true});
      Object.defineProperty(scroll,'clientHeight',{value:600,configurable:true});
      scroll.scrollLeft=200; scroll.scrollTop=120;
      act(()=>{scroll.dispatchEvent(pointerEvent('pointerdown',{clientX:300,clientY:300,pointerId:1,pointerType:'mouse'}));});
      act(()=>{scroll.dispatchEvent(pointerEvent('pointermove',{clientX:260,clientY:280,pointerId:1,pointerType:'mouse'}));});
      expect(scroll.scrollLeft).toBe(240);
      expect(scroll.scrollTop).toBe(140);
      act(()=>{scroll.dispatchEvent(pointerEvent('pointerup',{clientX:260,clientY:280,pointerId:1,pointerType:'mouse'}));});
      expect(scroll.className).not.toContain('grabbing');
    } finally { view.unmount(); }
  });
});

describe('repository review fixes: find all hits / OCR / rotated annotation space',()=>{
  it('READ-03: returns every hit on a page instead of silently capping at 20',async()=>{
    pdf.numPages=1;
    pdf.getPage.mockImplementation(async()=>({
      getViewport:({scale}:any)=>({width:600*scale,height:800*scale,transform:[scale,0,0,-scale,0,800*scale]}),
      render:()=>({promise:Promise.resolve(),cancel:pdf.cancel}),
      getTextContent:async()=>({items:Array.from({length:35},(_,index)=>({str:'needle',transform:[1,0,0,10,10,760-index*20],width:80}))}),
      cleanup:pdf.cleanup,
    }));
    let api:PaneApi|null=null;
    const view=render(<PdfPane bytes={new Uint8Array([1])} scale={1} annotations={[]} side="source" registerApi={(value)=>{api=value;}}/>);
    try {
      await waitFor(()=>expect(view.container.querySelector('canvas')).not.toBeNull());
      const rows=await api!.find('needle');
      expect(rows).toHaveLength(35);
      expect(rows.every((row)=>row.page===1)).toBe(true);
    } finally { view.unmount(); }
  });

  it('READ-04: searches indexed OCR blocks when the scanned page has no native text',async()=>{
    pdf.numPages=1;
    pdf.getPage.mockImplementation(async()=>({
      getViewport:({scale}:any)=>({width:600*scale,height:800*scale,transform:[scale,0,0,-scale,0,800*scale]}),
      render:()=>({promise:Promise.resolve(),cancel:pdf.cancel}),
      getTextContent:async()=>({items:[]}),
      cleanup:pdf.cleanup,
    }));
    const loadOcr=vi.fn().mockResolvedValue([{bbox:[10,20,300,40],text:'扫描件 显存瓶颈 显存瓶颈',kind:'ocr'}]);
    // OCR text-layer spans measure their text through a 2D context.
    vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({measureText:()=>({width:10})} as unknown as CanvasRenderingContext2D);
    let api:PaneApi|null=null;
    const view=render(<PdfPane bytes={new Uint8Array([1])} scale={1} annotations={[]} side="source" loadOcr={loadOcr} registerApi={(value)=>{api=value;}}/>);
    try {
      await waitFor(()=>expect(view.container.querySelector('canvas')).not.toBeNull());
      const rows=await api!.find('显存瓶颈');
      expect(loadOcr).toHaveBeenCalledWith(0);
      expect(rows).toHaveLength(2);
      expect(rows[0]).toEqual({page:1,bbox:[10,20,300,40]});
    } finally { view.unmount(); }
  });

  it('NOTE-02: inverse-rotates a text selection rect before it is saved',async()=>{
    const onSelect=vi.fn();
    let api:PaneApi|null=null;
    const view=render(<PdfPane bytes={new Uint8Array([1])} scale={1} rotation={90} annotations={[]} side="source" onSelect={onSelect} registerApi={(value)=>{api=value;}}/>);
    try {
      await waitFor(()=>expect(view.container.querySelector('.textLayer span')).not.toBeNull());
      const span=view.container.querySelector<HTMLElement>('.textLayer span')!;
      const rect={left:100,top:120,right:300,bottom:160,width:200,height:40,x:100,y:120,toJSON:()=>({})};
      const range={startContainer:span,endContainer:span,getClientRects:()=>[rect],getBoundingClientRect:()=>({...rect,left:100,top:120,right:300,bottom:160,width:200,height:40})};
      const selection=vi.spyOn(window,'getSelection').mockReturnValue({isCollapsed:false,rangeCount:1,getRangeAt:()=>range,toString:()=> 'rotated words'} as unknown as ReturnType<typeof window.getSelection>);
      fireEvent.mouseUp(view.container.querySelector('.pane-scroll')!);
      selection.mockRestore();
      expect(onSelect).toHaveBeenCalledTimes(1);
      const display={x:100/900,y:120/600,w:200/900,h:40/600};
      const saved=onSelect.mock.calls[0][0].rects[0];
      expect(saved.x).toBeCloseTo(rotateRectFromDisplay(display,90).x,5);
      expect(saved.y).toBeCloseTo(rotateRectFromDisplay(display,90).y,5);
      expect(saved.w).toBeCloseTo(rotateRectFromDisplay(display,90).w,5);
      expect(saved.h).toBeCloseTo(rotateRectFromDisplay(display,90).h,5);
      // Round-trip restores the painted position (0 displacement at 90°).
      const painted=rotateRectToDisplay(saved,90);
      expect(painted.x).toBeCloseTo(display.x,5);
      expect(painted.y).toBeCloseTo(display.y,5);
      expect(painted.w).toBeCloseTo(display.w,5);
      expect(painted.h).toBeCloseTo(display.h,5);
    } finally { view.unmount(); }
  });

  it('NOTE-02: inverse-rotates a marquee rectangle before it is saved',async()=>{
    const onArea=vi.fn();
    const view=render(<PdfPane bytes={new Uint8Array([1])} scale={1} rotation={90} annotations={[]} side="source" areaMode onAreaSelect={onArea}/>);
    try {
      await waitFor(()=>expect(view.container.querySelector('.page-holder')).not.toBeNull());
      const holder=view.container.querySelector<HTMLElement>('.page-holder')!;
      const send=(type:string,x:number,y:number)=>act(()=>{holder.dispatchEvent(pointerEvent(type,{clientX:x,clientY:y,pointerId:9}));});
      send('pointerdown',100,100);
      send('pointermove',220,240);
      send('pointerup',220,240);
      expect(onArea).toHaveBeenCalledTimes(1);
      const display={x:100/900,y:100/600,w:120/900,h:140/600};
      const expected=rotateRectFromDisplay(display,90);
      const saved=onArea.mock.calls[0][0].rects[0];
      expect(saved.x).toBeCloseTo(expected.x,5);
      expect(saved.y).toBeCloseTo(expected.y,5);
      expect(saved.w).toBeCloseTo(expected.w,5);
      expect(saved.h).toBeCloseTo(expected.h,5);
    } finally { view.unmount(); }
  });

  it('ISS-02: renders combinedSelection draft highlights across pages for the matching side only',async()=>{
    const combined={
      page:1,
      rects:[{x:.1,y:.1,w:.2,h:.03}],
      extraSlices:[{page:2,rects:[{x:.15,y:.2,w:.25,h:.03}]}],
      quote:'first second',
      side:'source' as const,
    };
    const view=render(<PdfPane bytes={new Uint8Array([1])} scale={1} annotations={[]} side="source" combinedSelection={combined}/>);
    try {
      await waitFor(()=>expect(view.container.querySelectorAll('.highlight.draft[data-selection-slice="true"]').length).toBeGreaterThanOrEqual(1));
      const p1=view.container.querySelector('[data-page="1"] .highlight.draft[data-selection-slice="true"]');
      expect(p1).not.toBeNull();
      view.rerender(<PdfPane bytes={new Uint8Array([1])} scale={1} annotations={[]} side="translated" combinedSelection={combined}/>);
      expect(view.container.querySelectorAll('.highlight.draft[data-selection-slice="true"]')).toHaveLength(0);
      view.rerender(<PdfPane bytes={new Uint8Array([1])} scale={1} annotations={[]} side="source" combinedSelection={null}/>);
      expect(view.container.querySelectorAll('.highlight.draft[data-selection-slice="true"]')).toHaveLength(0);
    } finally { view.unmount(); }
  });

  it('ISS-05: opens highlight popover on plain click only, not on drag, double-click, or active selection',async()=>{
    vi.useFakeTimers({shouldAdvanceTime:true});
    const onHighlightClick=vi.fn();
    const ann={id:'h1',paper_id:'p',version_kind:'source',page:0,rects:[{x:.1,y:.1,w:.4,h:.2}],quote:'highlighted',color:'yellow',comment:'',style:'highlight',created_at:1};
    const view=render(<PdfPane bytes={new Uint8Array([1])} scale={1} side="source" annotations={[ann] as any} onHighlightClick={onHighlightClick}/>);
    try {
      await waitFor(()=>expect(view.container.querySelector('.highlight[data-annotation-id="h1"]')).not.toBeNull());
      const holder=view.container.querySelector<HTMLElement>('.page-holder[data-page="1"]')!;
      const scroll=view.container.querySelector<HTMLElement>('.pane-scroll')!;
      Object.defineProperty(holder,'getBoundingClientRect',{value:()=>({left:0,top:0,right:600,bottom:800,width:600,height:800}),configurable:true});
      const inner=holder.querySelector<HTMLElement>('.page-inner')!;
      Object.defineProperty(inner,'getBoundingClientRect',{value:()=>({left:0,top:0,right:600,bottom:800,width:600,height:800}),configurable:true});
      const span=holder.querySelector<HTMLElement>('.textLayer span')!;

      // Drag (>6px) must not open popover.
      act(()=>{span.dispatchEvent(pointerEvent('pointerdown',{clientX:120,clientY:120,pointerId:1,pointerType:'mouse'}));});
      act(()=>{span.dispatchEvent(pointerEvent('pointermove',{clientX:160,clientY:120,pointerId:1,pointerType:'mouse'}));});
      fireEvent.click(span,{clientX:160,clientY:120,detail:1});
      act(()=>{vi.advanceTimersByTime(250);});
      expect(onHighlightClick).not.toHaveBeenCalled();

      // Double click (detail: 2) must not open popover.
      act(()=>{span.dispatchEvent(pointerEvent('pointerdown',{clientX:120,clientY:120,pointerId:2,pointerType:'mouse'}));});
      fireEvent.click(span,{clientX:120,clientY:120,detail:2});
      act(()=>{vi.advanceTimersByTime(250);});
      expect(onHighlightClick).not.toHaveBeenCalled();

      // Active non-collapsed text selection must not open popover.
      const sel=vi.spyOn(window,'getSelection').mockReturnValue({isCollapsed:false,rangeCount:1,toString:()=>'selected text'} as unknown as ReturnType<typeof window.getSelection>);
      act(()=>{span.dispatchEvent(pointerEvent('pointerdown',{clientX:120,clientY:120,pointerId:3,pointerType:'mouse'}));});
      fireEvent.click(span,{clientX:120,clientY:120,detail:1});
      act(()=>{vi.advanceTimersByTime(250);});
      expect(onHighlightClick).not.toHaveBeenCalled();
      sel.mockRestore();

      // Plain click opens popover after debounce.
      act(()=>{scroll.dispatchEvent(pointerEvent('pointerdown',{clientX:120,clientY:120,pointerId:4,pointerType:'mouse'}));});
      fireEvent.click(span,{clientX:120,clientY:120,detail:1});
      act(()=>{vi.advanceTimersByTime(250);});
      expect(onHighlightClick).toHaveBeenCalledTimes(1);
      expect(onHighlightClick.mock.calls[0][0].id).toBe('h1');
      expect(onHighlightClick.mock.calls[0][1]).toEqual({x:120,y:120});
    } finally {
      vi.useRealTimers();
      view.unmount();
    }
  });

  it('ISS-07: keeps scrollTop at 0 on initial page 1 open and across fit-width auto-zoom',async()=>{
    let api:PaneApi|null=null;
    const bytes=new Uint8Array([1]);
    const view=render(<PdfPane bytes={bytes} scale={1.15} annotations={[]} initialPage={1} initialFraction={0} side="source" registerApi={(value)=>{api=value;}}/>);
    try {
      await waitFor(()=>expect(api).not.toBeNull());
      const scroll=view.container.querySelector<HTMLElement>('.pane-scroll')!;
      expect(scroll.scrollTop).toBe(0);
      // Simulate initial fit-width zoom firing when scrollTop sits at 0 (or at paddingStart=18).
      scroll.scrollTop=18;
      act(()=>{api!.prepareZoom?.();});
      view.rerender(<PdfPane bytes={bytes} scale={1.63} annotations={[]} initialPage={1} initialFraction={0} side="source" registerApi={(value)=>{api=value;}}/>);
      expect(scroll.scrollTop).toBe(0);
    } finally { view.unmount(); }
  });

  it('caches extractReferences per document and invalidates when bytes change',async()=>{
    pdf.numPages=2;
    pdf.getPage.mockImplementation(async(pageNumber:number)=>({
      getViewport:({scale}:any)=>({width:600*scale,height:800*scale,transform:[scale,0,0,-scale,0,800*scale]}),
      render:()=>({promise:Promise.resolve(),cancel:pdf.cancel}),
      getTextContent:async()=>({items:pageNumber===2
        ? [{str:'References',transform:[1,0,0,12,40,760],width:80},{str:'[1] First cited paper.',transform:[1,0,0,10,40,730],width:180}]
        : [{str:'Body text',transform:[1,0,0,10,40,760],width:80}]}),
      getAnnotations:async()=>[],
      cleanup:pdf.cleanup,
    }));
    let api:PaneApi|null=null;
    const view=render(<PdfPane bytes={new Uint8Array([1])} scale={1} annotations={[]} side="source" registerApi={(value)=>{api=value;}}/>);
    try {
      await waitFor(()=>expect(api).not.toBeNull());
      const first=await api!.extractReferences!();
      const callsAfterFirst=pdf.getPage.mock.calls.length;
      const second=await api!.extractReferences!();
      expect(second).toBe(first);
      expect(pdf.getPage.mock.calls.length).toBe(callsAfterFirst);

      // Switching document bytes invalidates the cache.
      view.rerender(<PdfPane bytes={new Uint8Array([2])} scale={1} annotations={[]} side="source" registerApi={(value)=>{api=value;}}/>);
      await waitFor(()=>expect(pdf.getPage.mock.calls.length).toBeGreaterThan(callsAfterFirst));
      const nextCalls=pdf.getPage.mock.calls.length;
      const third=await api!.extractReferences!();
      expect(third).not.toBe(first);
      expect(pdf.getPage.mock.calls.length).toBeGreaterThan(nextCalls);
    } finally { view.unmount(); }
  });
});
