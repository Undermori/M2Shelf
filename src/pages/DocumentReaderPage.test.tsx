// @vitest-environment jsdom
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {DocumentReaderPage} from './DocumentReaderPage';
import {I18nProvider,useI18n} from '../lib/i18n';
import {defaultTextReaderSettings} from '../types/textReader';
import type {ComicOpenResult} from '../types/comic';

const mocks=vi.hoisted(()=>({
 read:vi.fn(),
 readIllu:vi.fn(),
 readPdfRange:vi.fn(),
 progress:vi.fn(),
 add:vi.fn(),
 remove:vi.fn(),
 textGet:vi.fn(),
 textSave:vi.fn(),
 listHighlights:vi.fn(),
 addHighlight:vi.fn(),
 removeHighlight:vi.fn(),
 getNote:vi.fn(),
 saveNote:vi.fn(),
 pdfConfig:{
  numPages:3,
  pages:[
   {width:600,height:800},
   {width:600,height:800},
   {width:600,height:800},
  ],
  outline:[] as {title:string;dest:number[]}[],
 },
 pdfGetDocArgs:null as Record<string,unknown>|null,
 pdfRenderCalls:[] as {page:number;offsetY:number;scale:number;width:number;height:number}[],
 pdfRangeCalls:[] as {begin:number;chunk:Uint8Array|null}[],
}));
vi.mock('../lib/api',()=>({api:{readBookDocument:mocks.read,readEpubIllustration:mocks.readIllu,readPdfRange:mocks.readPdfRange,updateComicProgress:mocks.progress,addComicBookmark:mocks.add,removeComicBookmark:mocks.remove,getTextReaderSettings:mocks.textGet,updateTextReaderSettings:mocks.textSave,listSystemFonts:async()=>['Yu Mincho','LXGW WenKai','Microsoft YaHei'],listBookHighlights:mocks.listHighlights,addBookHighlight:mocks.addHighlight,removeBookHighlight:mocks.removeHighlight,getNote:mocks.getNote,saveNote:mocks.saveNote}}));
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url',()=>({default:'mock-worker.mjs'}));
vi.mock('pdfjs-dist',()=>{
 class MockPDFDataRangeTransport {
  private listener:((args:unknown)=>void)|null=null;
  constructor(public length:number,public initialData:Uint8Array|null,public progressiveDone=false){}
  transportReady(listener:(args:unknown)=>void){this.listener=listener;}
  onDataRange(begin:number,chunk:Uint8Array|null){mocks.pdfRangeCalls.push({begin,chunk});this.listener?.({type:'range',begin,chunk});}
  requestDataRange(_begin:number,_end:number){}
  abort(){}
 }
 return {
  PDFDataRangeTransport:MockPDFDataRangeTransport,
  GlobalWorkerOptions:{workerSrc:''},
  getDocument(params:Record<string,unknown>){
   mocks.pdfGetDocArgs=params;
   return {
    promise:Promise.resolve({
     numPages:mocks.pdfConfig.numPages,
     async getOutline(){return mocks.pdfConfig.outline;},
     async getDestination(){return null;},
     async getPageIndex(ref:{num:number}){return ref.num;},
     async getPage(oneBased:number){
      const dims=mocks.pdfConfig.pages[oneBased-1]??{width:600,height:800};
      return {
       getViewport({scale,offsetX=0,offsetY=0}:{scale:number;offsetX?:number;offsetY?:number}){
        return {width:dims.width*scale,height:dims.height*scale,scale,offsetX,offsetY};
       },
       async getTextContent(){return {items:[]};},
       render({viewport,canvas}:{viewport:{scale:number;offsetY?:number};canvas:HTMLCanvasElement}){
        mocks.pdfRenderCalls.push({page:oneBased-1,offsetY:viewport.offsetY??0,scale:viewport.scale,width:canvas.width,height:canvas.height});
        return {promise:Promise.resolve(),cancel(){}};
       },
       cleanup(){},
      };
     },
    }),
    async destroy(){},
   };
  },
 };
});
const opened:ComicOpenResult={book:{id:3,nodeId:7,revision:'epub-revision',sourceKind:'ZIP_ARCHIVE',documentFormat:'EPUB',displayName:'EPUB fixture',pageCount:3,modifiedAt:'2026-01-01',indexError:null,progress:{comicBookId:3,lastPageIndex:1,lastReadAt:'2026-01-01'}},pages:Array.from({length:3},(_,pageIndex)=>({pageIndex,pageName:`Chapter ${pageIndex+1}`})),bookmarks:[]};
beforeEach(()=>{
 vi.resetAllMocks();mocks.textGet.mockResolvedValue({...defaultTextReaderSettings,mode:"SCROLL"});mocks.textSave.mockImplementation(async settings=>settings);
 mocks.read.mockImplementation(async(_id,index)=>new TextEncoder().encode(JSON.stringify([{kind:'text',text:`Chapter ${index+1} <script>literal only</script>`}])).buffer);
 mocks.readIllu.mockResolvedValue(new ArrayBuffer(8));
 mocks.progress.mockResolvedValue(undefined);mocks.add.mockResolvedValue([1]);mocks.remove.mockResolvedValue([]);
 mocks.listHighlights.mockResolvedValue([]);mocks.addHighlight.mockImplementation(async input=>({id:99,comicBookId:input.bookId,pageIndex:input.pageIndex,blockIndex:input.blockIndex,startOffset:input.startOffset,endOffset:input.endOffset,selectedText:input.selectedText,note:input.note??'',color:input.color??'yellow',createdAt:'2026-12-26T00:00:00Z'}));mocks.removeHighlight.mockResolvedValue([]);
 mocks.getNote.mockResolvedValue({body:'',revision:0});mocks.saveNote.mockImplementation(async(_target,body,rev)=>({body,revision:rev+1}));
 vi.stubGlobal('ResizeObserver',class{observe(){}disconnect(){}});
});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
const reader=(onBack=vi.fn())=>render(<I18nProvider><DocumentReaderPage opened={opened} onBack={onBack} onProgress={vi.fn()}/></I18nProvider>);
describe('local EPUB reader',()=>{
 it('changes interface language without rereading or losing the current position',async()=>{
  function Locale(){const {setLanguage}=useI18n();return <button onClick={()=>setLanguage('en-US')}>Change locale</button>;}
  render(<I18nProvider><Locale/><DocumentReaderPage opened={opened} onBack={vi.fn()} onProgress={vi.fn()}/></I18nProvider>);
  await screen.findByText('Chapter 2 <script>literal only</script>');await new Promise(resolve=>setTimeout(resolve,35));const viewport=document.querySelector('.document-viewport')!;viewport.scrollTop=185;
  fireEvent.click(screen.getByRole('button',{name:'Change locale'}));await screen.findByRole('button',{name:'Back to library'});
  expect(mocks.read).toHaveBeenCalledTimes(1);expect(viewport.scrollTop).toBe(185);
 });
 it.each(['MOBI','AZW3'] as const)('reuses text preferences, directory jumping and bookmarks for %s',async format=>{
  render(<I18nProvider><DocumentReaderPage opened={{...opened,book:{...opened.book,documentFormat:format}}} onBack={vi.fn()} onProgress={vi.fn()}/></I18nProvider>);
  await screen.findByText('Chapter 2 <script>literal only</script>');
  fireEvent.click(screen.getByRole('button',{name:'目录'}));chooseOption(screen.getByRole('combobox',{name:'目录'}),'page-2');await screen.findByText('Chapter 3 <script>literal only</script>');
  fireEvent.click(screen.getByRole('button',{name:'阅读设置'}));fireEvent.change(screen.getByRole('slider',{name:'字号'}),{target:{value:'26'}});
  expect((document.querySelector('.epub-chapter') as HTMLElement).style.fontSize).toBe('26px');
  expect(mocks.read).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button',{name:'添加书签'}));await waitFor(()=>expect(mocks.add).toHaveBeenCalledWith(3,2,'epub-revision',{blockIndex:0,characterOffset:0}));
 });
 it('changes text typography without re-reading a chapter or resetting scroll',async()=>{
  reader();await screen.findByText('Chapter 2 <script>literal only</script>');
  const viewport=document.querySelector('.document-viewport')!;viewport.scrollTop=250;
  fireEvent.click(screen.getByRole('button',{name:'阅读设置'}));
  fireEvent.change(screen.getByRole('slider',{name:'字号'}),{target:{value:'27'}});
  expect(mocks.read).toHaveBeenCalledTimes(1);expect(viewport.scrollTop).toBe(250);
  expect((document.querySelector('.epub-chapter') as HTMLElement).style.fontSize).toBe('27px');
 });
 it('preserves safe headings and inline emphasis and ignores external images',async()=>{
  mocks.read.mockResolvedValueOnce(new TextEncoder().encode(JSON.stringify([{kind:'text',tag:'h2',text:'Heading'},{kind:'text',tag:'p',text:'Bold prose',runs:[{text:'Bold',bold:true},{text:' prose',italic:true}]},{kind:'image',data_url:'https://example.org/remote.jpg'},{kind:'text',tag:'script',text:'literal script'}])).buffer);
  reader();await screen.findByRole('heading',{name:'Heading'});
  expect(document.querySelector('.epub-chapter strong')?.textContent).toBe('Bold');
  expect(document.querySelector('.epub-chapter em')?.textContent).toBe(' prose');
  expect(document.querySelector('.epub-chapter script,.epub-chapter img')).toBeNull();
 });
 it('jumps to a saved chapter from the sole lower bookmark control',async()=>{
  reader();await screen.findByText('Chapter 2 <script>literal only</script>');
  fireEvent.click(screen.getByRole('button',{name:'添加书签'}));
  fireEvent.click(screen.getByRole('button',{name:'目录'}));
  await waitFor(()=>expect(screen.getByRole('combobox',{name:'跳转到书签'}).getAttribute('disabled')).toBeNull());
  fireEvent.click(screen.getByRole('button',{name:'下一页'}));await screen.findByText('Chapter 3 <script>literal only</script>');
  chooseOption(screen.getByRole('combobox',{name:'跳转到书签'}),'1');await screen.findByText('Chapter 2 <script>literal only</script>');
  expect(document.querySelectorAll('.reader-topbar [aria-label="书签"]')).toHaveLength(0);
 });
 it('keeps zoom inside the shared settings panel and exposes a selected bookmark',async()=>{
  reader();await screen.findByText('Chapter 2 <script>literal only</script>');
  expect(screen.queryByRole('slider')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'阅读设置'}));expect(screen.getByRole('slider',{name:'字号'})).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'添加书签'}));
  await waitFor(()=>expect(screen.getByRole('button',{name:'移除书签'}).getAttribute('aria-pressed')).toBe('true'));
 });
 it('restores a chapter, renders safe text, bookmarks and flushes on leave',async()=>{
  const back=vi.fn();reader(back);await screen.findByText('Chapter 2 <script>literal only</script>');
  expect(document.querySelector('.epub-chapter script')).toBeNull();
  expect(mocks.read).toHaveBeenCalledWith(3,1,'epub-revision');
  fireEvent.click(screen.getByRole('button',{name:'添加书签'}));await waitFor(()=>expect(mocks.add).toHaveBeenCalledWith(3,1,'epub-revision',{blockIndex:0,characterOffset:0}));
  await new Promise(resolve=>setTimeout(resolve,30));
  fireEvent.click(screen.getByRole('button',{name:'返回作品'}));await waitFor(()=>expect(back).toHaveBeenCalledOnce());
  expect(mocks.progress).toHaveBeenCalledWith(3,1,'epub-revision',{blockIndex:0,characterOffset:0});
 });
 it('moves LTR and does not hijack an input key',async()=>{
  reader();await screen.findByText('Chapter 2 <script>literal only</script>');
  fireEvent.click(screen.getByRole('button',{name:'目录'}));
  fireEvent.keyDown(screen.getByRole('spinbutton'),{key:'ArrowRight'});expect(mocks.read).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(window,{key:'ArrowRight'});await screen.findByText('Chapter 3 <script>literal only</script>');
  fireEvent.keyDown(window,{key:'ArrowRight'});expect(mocks.read).toHaveBeenCalledTimes(2);
 });
 it('does not record a failed chapter as read',async()=>{
  mocks.read.mockRejectedValueOnce(new Error('COMIC_PAGE_CHANGED'));reader();await screen.findByRole('alert');
  await new Promise(resolve=>setTimeout(resolve,750));expect(mocks.progress).not.toHaveBeenCalled();
 });
 it('applies validated eye-care reading skins across reader chrome and keeps skin and notes separated from settings',async()=>{
  reader();await screen.findByText('Chapter 2 <script>literal only</script>');
  fireEvent.click(screen.getByRole('button',{name:'阅读皮肤'}));
  expect(screen.getByRole('dialog',{name:'阅读皮肤'})).toBeTruthy();
  fireEvent.click(screen.getByRole('radio',{name:'日光学术'}));
  const shell=document.querySelector('.document-reader') as HTMLElement;
  expect(shell.classList.contains('has-reading-skin')).toBe(true);
  expect(shell.getAttribute('data-reading-skin')).toBe('SOLARIZED');
  expect(shell.style.getPropertyValue('--reading-bg')).toBe('#fdf6e3');
  fireEvent.click(screen.getByRole('radio',{name:'羊皮暖棕'}));
  expect(shell.getAttribute('data-reading-skin')).toBe('SEPIA');
  expect(shell.style.getPropertyValue('--reading-bg')).toBe('#f4ecd8');
  fireEvent.click(screen.getByRole('button',{name:'阅读设置'}));
  expect(screen.queryByRole('radiogroup',{name:'阅读皮肤'})).toBeNull();
  expect(document.querySelector('.reader-panel .private-note')).toBeNull();
 });
 it('switches EPUB writing direction to vertical-rl and applies installed local system font',async()=>{
  reader();await screen.findByText('Chapter 2 <script>literal only</script>');
  fireEvent.click(screen.getByRole('button',{name:'阅读设置'}));
  chooseOption(screen.getByRole('combobox',{name:'排版方向'}),'VERTICAL_RL');
  await waitFor(()=>expect(Array.from(screen.getByRole('combobox',{name:'本机已装字体'}).parentElement!.querySelector('select')!.options).some(o=>o.value==='LXGW WenKai')).toBe(true));
  chooseOption(screen.getByRole('combobox',{name:'本机已装字体'}),'LXGW WenKai');
  const article=document.querySelector('.epub-chapter') as HTMLElement;
  expect(article.classList.contains('is-vertical-rl')).toBe(true);
  expect(article.style.fontFamily).toContain('LXGW WenKai');
 });
 it('decouples note sending with undo from highlighting and lets clicking highlights remove or recolor them',async()=>{
  reader();const paragraph=await screen.findByText('Chapter 2 <script>literal only</script>');
  const selectRange=()=>{
   const textNode=paragraph.firstChild!;
   const range=document.createRange();
   range.setStart(textNode,0);range.setEnd(textNode,9);
   range.getBoundingClientRect=()=>({left:120,right:260,top:180,bottom:200,width:140,height:20,x:120,y:180,toJSON:()=>{}}) as DOMRect;
   const sel=window.getSelection()!;
   sel.removeAllRanges();sel.addRange(range);
   fireEvent.mouseUp(document.querySelector('.document-viewport')!);
  };
  // 1. 写入笔记不再自动把文字标黄，落盘后依然支持一键撤销还原
  selectRange();
  expect(await screen.findByRole('button',{name:'复制纯文本'})).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'写入笔记'}));
  expect(mocks.addHighlight).not.toHaveBeenCalled();
  await waitFor(()=>expect(mocks.saveNote).toHaveBeenCalledWith(expect.anything(),expect.stringContaining('Chapter 2'),expect.any(Number)),{timeout:2000});
  const undoBtn=await screen.findByRole('button',{name:'撤销写入'});
  fireEvent.click(undoBtn);
  await waitFor(()=>expect(mocks.saveNote).toHaveBeenCalledWith(expect.anything(),'',expect.any(Number)));

  // 2. 点彩色圆点仅标高亮，点击正文高亮可直接取消
  selectRange();
  fireEvent.click(await screen.findByRole('button',{name:'高亮划线 (yellow)'}));
  await waitFor(()=>expect(mocks.addHighlight).toHaveBeenCalledWith(expect.objectContaining({bookId:3,pageIndex:1,selectedText:'Chapter 2',color:'yellow'})));
  const mark=document.querySelector<HTMLElement>('mark.book-user-highlight.hl-yellow')!;
  expect(mark?.textContent).toBe('Chapter 2');
  mark.getBoundingClientRect=()=>({left:120,right:220,top:180,bottom:200,width:100,height:20,x:120,y:180,toJSON:()=>{}}) as DOMRect;
  fireEvent.click(mark);
  fireEvent.click(await screen.findByRole('button',{name:'取消高亮'}));
  await waitFor(()=>expect(mocks.removeHighlight).toHaveBeenCalledWith(3,opened.book.revision,99));
  expect(document.querySelector('mark.book-user-highlight')).toBeNull();
 });
 it('loads trailing illustrations on scroll and paged turns without overflowing the queue or yanking scrollTop',async()=>{
  vi.stubGlobal('Image',class{src='';naturalWidth=800;naturalHeight=1200;decode(){return Promise.resolve();}});
  Object.defineProperty(URL,'createObjectURL',{configurable:true,value:vi.fn(()=>`blob:illu-${Math.random()}`)});
  Object.defineProperty(URL,'revokeObjectURL',{configurable:true,value:vi.fn()});
  const count=45;
  const webtoonBlocks=Array.from({length:count},(_,i)=>({kind:'imageReference',locator:`Images/p_${i}.png`,size:1024,crc32:i+1,width:800,height:1200}));
  mocks.read.mockResolvedValue(new TextEncoder().encode(JSON.stringify(webtoonBlocks)).buffer);
  const loadedIndices=new Set<number>();
  mocks.readIllu.mockImplementation(async(_id,_chapter,_rev,blockIndex:number)=>{
   loadedIndices.add(blockIndex);
   return new ArrayBuffer(16);
  });
  let pagedMode=false;
  const origRect=Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect=function(){
   if(this.classList?.contains('reader-viewport')||this.classList?.contains('text-page-frame')){
    return {left:0,top:0,right:800,bottom:800,width:800,height:800,x:0,y:0,toJSON:()=>{}} as DOMRect;
   }
   if(this.classList?.contains('epub-lazy-image')){
    const holder=this.closest('[data-book-block]');
    const idx=Number(holder?.getAttribute('data-book-block')??0);
    const vp=this.closest('.reader-viewport') as HTMLElement|null;
    const frame=this.closest('.text-page-frame') as HTMLElement|null;
    if(pagedMode){
     const scrollLeft=frame?.scrollLeft??0;
     return {left:idx*848-scrollLeft,top:0,right:idx*848+800-scrollLeft,bottom:800,width:800,height:800,x:idx*848-scrollLeft,y:0,toJSON:()=>{}} as DOMRect;
    }
    const scrollTop=vp?.scrollTop??0;
    return {left:0,top:idx*1200-scrollTop,right:800,bottom:(idx+1)*1200-scrollTop,width:800,height:1200,x:0,y:idx*1200-scrollTop,toJSON:()=>{}} as DOMRect;
   }
   return origRect.call(this);
  };
  try{
   const oneChapter:ComicOpenResult={...opened,book:{...opened.book,pageCount:1,progress:null},pages:[{pageIndex:0,pageName:'Ch1'}]};
   render(<I18nProvider><DocumentReaderPage opened={oneChapter} onBack={vi.fn()} onProgress={vi.fn()}/></I18nProvider>);
   await waitFor(()=>expect(document.querySelectorAll('.epub-lazy-image img').length).toBeGreaterThanOrEqual(1));
   // Only initial viewport + lookahead window should be requested, never all 45 images at once.
   expect(loadedIndices.size).toBeLessThanOrEqual(12);
   expect(loadedIndices.has(44)).toBe(false);

   const vp=document.querySelector('.reader-viewport') as HTMLElement;
   for(const targetScroll of [20*1200,35*1200,43*1200]){
    vp.scrollTop=targetScroll;
    fireEvent.scroll(vp);
   }
   await waitFor(()=>expect(loadedIndices.has(44)).toBe(true),{timeout:3000});
   const lastBlock=document.querySelector('[data-book-block="44"] img');
   expect(lastBlock).toBeTruthy();
   // Decoding later images must not yank user's scroll position backward.
   expect(vp.scrollTop).toBe(43*1200);

   // Verify PAGED mode also loads images cleanly when switching or advancing columns.
   pagedMode=true;
   fireEvent.click(screen.getByRole('button',{name:'阅读设置'}));
   chooseOption(screen.getByRole('combobox',{name:'阅读模式'}),'PAGED');
   await waitFor(()=>expect(document.querySelector('.epub-chapter.is-paged')).toBeTruthy());
   await new Promise(resolve=>setTimeout(resolve,40));
   loadedIndices.clear();
   const frame=document.querySelector('.text-page-frame') as HTMLElement;
   frame.scrollLeft=25*848;
   fireEvent.scroll(frame);
   await waitFor(()=>expect(loadedIndices.has(25)).toBe(true),{timeout:3000});
  }finally{
   Element.prototype.getBoundingClientRect=origRect;
  }
 });
 it('keeps PAGED multi-column comic chapters with leading headings on the same chapter and excludes cross-column text from bookmarks',async()=>{
  vi.stubGlobal('Image',class{src='';naturalWidth=1713;naturalHeight=2481;decode(){return Promise.resolve();}});
  Object.defineProperty(URL,'createObjectURL',{configurable:true,value:vi.fn(()=>`blob:paged-${Math.random()}`)});
  Object.defineProperty(URL,'revokeObjectURL',{configurable:true,value:vi.fn()});
  mocks.textGet.mockResolvedValue({...defaultTextReaderSettings,mode:'PAGED'});
  const blocks=[
   {kind:'text',tag:'h1',text:'〇〇 序章'},
   {kind:'text',tag:'p',text:'〇〇 序章'},
   ...Array.from({length:12},(_,i)=>({kind:'imageReference' as const,locator:`images/ch000${i+1}.jpg`,size:1024,crc32:i+1,width:1713,height:2481})),
  ];
  mocks.read.mockImplementation(async(_id,ch)=>new TextEncoder().encode(JSON.stringify(ch===0?blocks:[{kind:'text',text:'Next chapter'}])).buffer);
  mocks.readIllu.mockResolvedValue(new ArrayBuffer(16));
  const origRect=Element.prototype.getBoundingClientRect;
  const frameProto=HTMLElement.prototype;
  const origScrollWidth=Object.getOwnPropertyDescriptor(frameProto,'scrollWidth');
  const origClientWidth=Object.getOwnPropertyDescriptor(frameProto,'clientWidth');
  Object.defineProperty(frameProto,'scrollWidth',{configurable:true,get(){return this.classList?.contains('text-page-frame')?blocks.filter(b=>b.kind==='imageReference').length*(800+48)+800:0;}});
  Object.defineProperty(frameProto,'clientWidth',{configurable:true,get(){return this.classList?.contains('text-page-frame')?800:0;}});
  Element.prototype.getBoundingClientRect=function(){
   if(this.classList?.contains('reader-viewport')||this.classList?.contains('text-page-frame')){
    return {left:0,top:0,right:800,bottom:600,width:800,height:600,x:0,y:0,toJSON:()=>{}} as DOMRect;
   }
   const holder=this.closest?.('[data-book-block]')??(this.hasAttribute?.('data-book-block')?this:null);
   if(holder){
    const idx=Number(holder.getAttribute('data-book-block')??0);
    const frame=this.closest('.text-page-frame') as HTMLElement|null;
    const scrollLeft=frame?.scrollLeft??0;
    const colLeft=idx<=1?0:(idx-1)*(800+48);
    return {left:colLeft-scrollLeft,top:0,right:colLeft+800-scrollLeft,bottom:550,width:800,height:550,x:colLeft-scrollLeft,y:0,toJSON:()=>{}} as DOMRect;
   }
   return origRect.call(this);
  };
  const origGetClientRects=Element.prototype.getClientRects;
  Element.prototype.getClientRects=function(){
   const r=this.getBoundingClientRect();
   return [r] as unknown as DOMRectList;
  };
  const origCaret=document.caretRangeFromPoint;
  (document as Document & {caretRangeFromPoint?:(x:number,y:number)=>Range|null}).caretRangeFromPoint=()=>{
   const p=document.querySelector('[data-book-block="1"]');
   if(!p||!p.firstChild)return null;
   const r=document.createRange();r.setStart(p.firstChild,0);r.setEnd(p.firstChild,1);
   r.getBoundingClientRect=()=>({left:-3000,top:0,right:-2900,bottom:20,width:100,height:20,x:-3000,y:0,toJSON:()=>{}} as DOMRect);
   return r;
  };
  try{
   const twoChapter:ComicOpenResult={...opened,book:{...opened.book,pageCount:2,progress:null},pages:[{pageIndex:0,pageName:'Ch1'},{pageIndex:1,pageName:'Ch2'}]};
   render(<I18nProvider><DocumentReaderPage opened={twoChapter} onBack={vi.fn()} onProgress={vi.fn()}/></I18nProvider>);
   await screen.findByRole('heading',{name:'〇〇 序章'});
   // Advance across several screens within chapter 0 and verify it stays on chapter 0 and loads images.
   for(let s=0;s<6;s++){
    fireEvent.click(screen.getByRole('button',{name:'下一页'}));
   }
   await waitFor(()=>expect(document.querySelector('[data-book-block="7"] img')).toBeTruthy(),{timeout:3000});
   expect(screen.getByText(/第 1 章 \/ 共 2 章/)).toBeTruthy();
   fireEvent.click(screen.getByRole('button',{name:'添加书签'}));
   await waitFor(()=>expect(mocks.add).toHaveBeenCalled());
   // Bookmark on column 6 (image block 7) must not be hijacked back to heading text block 0/1.
   expect(mocks.add.mock.calls[0][3].blockIndex).toBeGreaterThanOrEqual(2);
  }finally{
   if(origScrollWidth)Object.defineProperty(frameProto,'scrollWidth',origScrollWidth);
   if(origClientWidth)Object.defineProperty(frameProto,'clientWidth',origClientWidth);
   Element.prototype.getBoundingClientRect=origRect;
   Element.prototype.getClientRects=origGetClientRects;
   (document as Document & {caretRangeFromPoint?:(x:number,y:number)=>Range|null}).caretRangeFromPoint=origCaret;
  }
 });
});


function chooseOption(control: HTMLElement, value: string) {
 const option=Array.from(control.parentElement!.querySelector('select')!.options).find(option=>option.value===value)!;
 fireEvent.click(control);fireEvent.click(screen.getByRole('option',{name:option.textContent!}));
}

describe('local PDF webtoon and range reader',()=>{
 it('stitches >2 MiB PDF range requests into one onDataRange call without splitting reader callbacks',async()=>{
  mocks.pdfGetDocArgs=null;
  mocks.pdfRangeCalls=[];
  mocks.pdfConfig={numPages:1,pages:[{width:600,height:800}],outline:[]};
  mocks.readPdfRange.mockImplementation(async(_id:number,begin:number,end:number)=>{
   const len=end-begin;
   const out=new Uint8Array(len);
   out.fill((begin>>>16)&0xff);
   return out.buffer;
  });
  const origGetContext=HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext=(()=>({}) as never);
  try{
   const pdfOpened:ComicOpenResult={book:{id:42,nodeId:9,revision:'pdf-rev-1',sourceKind:'ZIP_ARCHIVE',documentFormat:'PDF',sourceSize:8*1024*1024,displayName:'Large PDF',pageCount:1,modifiedAt:'2026-11-27',indexError:null,progress:null},pages:[{pageIndex:0,pageName:'1.pdf'}],bookmarks:[]};
   render(<I18nProvider><DocumentReaderPage opened={pdfOpened} onBack={vi.fn()} onProgress={vi.fn()}/></I18nProvider>);
   await waitFor(()=>expect(mocks.pdfGetDocArgs).toBeTruthy());
   const docArgs=mocks.pdfGetDocArgs!;
   expect(docArgs.disableAutoFetch).toBe(true);
   expect(docArgs.maxImageSize).toBe(-1);
   const transport=docArgs.range as {progressiveDone:boolean;requestDataRange:(b:number,e:number)=>void;transportReady:(fn:unknown)=>void};
   expect(transport.progressiveDone).toBe(false);

   const received:{begin:number;length:number}[]=[];
   transport.transportReady((msg:{type:string;begin:number;chunk:Uint8Array})=>{
    if(msg.type==='range')received.push({begin:msg.begin,length:msg.chunk.byteLength});
   });
   transport.requestDataRange(256*1024,256*1024+2_800_000);
   await waitFor(()=>expect(received).toHaveLength(1));
   expect(received[0]).toEqual({begin:256*1024,length:2_800_000});
  }finally{
   HTMLCanvasElement.prototype.getContext=origGetContext;
  }
 });

 it('auto-switches tall comic PDFs to WEBTOON mode, renders vertical tiles, and supports outline TOC jumping',async()=>{
  mocks.pdfGetDocArgs=null;
  mocks.pdfRenderCalls=[];
  mocks.pdfConfig={
   numPages:3,
   pages:[
    {width:506.25,height:30},
    {width:675,height:9537},
    {width:750,height:1050},
   ],
   outline:[
    {title:'第0001话 入谷',dest:[0]},
    {title:'第0002话 缘起',dest:[2]},
   ],
  };
  mocks.readPdfRange.mockImplementation(async(_id:number,begin:number,end:number)=>new Uint8Array(end-begin).buffer);
  const origGetContext=HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext=(()=>({}) as never);
  try{
   const webtoonOpened:ComicOpenResult={book:{id:9260,nodeId:134672,revision:'lanxi-pdf-rev',sourceKind:'ZIP_ARCHIVE',documentFormat:'PDF',sourceSize:512*1024*1024,displayName:'蓝溪镇(139话高清).pdf',pageCount:3,modifiedAt:'2026-11-27',indexError:null,progress:null},pages:Array.from({length:3},(_,pageIndex)=>({pageIndex,pageName:`${pageIndex+1}.pdf`})),bookmarks:[]};
   render(<I18nProvider><DocumentReaderPage opened={webtoonOpened} onBack={vi.fn()} onProgress={vi.fn()}/></I18nProvider>);
   await waitFor(()=>expect(document.querySelector('.pdf-scroll-pages.is-webtoon')).toBeTruthy());
   // Offscreen engine pre-renders visible + ahead tiles using <=2048px vertical slices and mounts completed canvases.
   await waitFor(()=>expect(document.querySelectorAll('[data-pdf-page="1"] .pdf-tile-slot.is-ready').length).toBeGreaterThanOrEqual(2));
   const p1Calls=mocks.pdfRenderCalls.filter(call=>call.page===1);
   expect(p1Calls.some(call=>call.offsetY<0)).toBe(true);
   expect(p1Calls.every(call=>call.height<=2048)).toBe(true);
   expect(document.querySelectorAll('[data-pdf-page="1"] canvas').length).toBeGreaterThanOrEqual(2);

   // PDF outline TOC becomes available and jumps to selected chapter page.
   await waitFor(()=>expect(screen.getByRole('button',{name:'目录'}).getAttribute('disabled')).toBeNull());
   fireEvent.click(screen.getByRole('button',{name:'目录'}));
   chooseOption(screen.getByRole('combobox',{name:'目录'}),'outline-1');
   await waitFor(()=>expect(screen.getByText(/第 3 \/ 3 页/)).toBeTruthy());
  }finally{
   HTMLCanvasElement.prototype.getContext=origGetContext;
  }
 });

 it('keeps PDF comic artwork untouched when switching skins or backdrop colors unless page color adaptation is explicitly enabled',async()=>{
  mocks.pdfGetDocArgs=null;
  mocks.pdfRenderCalls=[];
  mocks.pdfConfig={numPages:1,pages:[{width:600,height:800}],outline:[]};
  mocks.readPdfRange.mockImplementation(async(_id:number,begin:number,end:number)=>new Uint8Array(end-begin).buffer);
  const origGetContext=HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext=(()=>({}) as never);
  try{
   const pdfOpened:ComicOpenResult={book:{id:77,nodeId:12,revision:'pdf-skin-rev',sourceKind:'ZIP_ARCHIVE',documentFormat:'PDF',sourceSize:1024*1024,displayName:'Comic.pdf',pageCount:1,modifiedAt:'2026-12-26',indexError:null,progress:null},pages:[{pageIndex:0,pageName:'1.pdf'}],bookmarks:[]};
   render(<I18nProvider><DocumentReaderPage opened={pdfOpened} onBack={vi.fn()} onProgress={vi.fn()}/></I18nProvider>);
   await waitFor(()=>expect(document.querySelector('[data-pdf-page="0"]')).toBeTruthy());

   fireEvent.click(screen.getByRole('button',{name:'阅读皮肤'}));
   fireEvent.click(screen.getByRole('radio',{name:'暗夜柔墨'}));
   const shell=document.querySelector('.document-reader') as HTMLElement;
   expect(shell.classList.contains('has-reading-skin')).toBe(true);
   expect(shell.classList.contains('is-pdf-dark-skin')).toBe(false);
   expect(document.querySelector('.pdf-paper-tint')).toBeNull();

   fireEvent.click(screen.getByRole('radio',{name:'羊皮暖棕'}));
   expect(shell.classList.contains('is-pdf-dark-skin')).toBe(false);
   expect(document.querySelector('.pdf-paper-tint')).toBeNull();

   // Opt-in checkbox explicitly enables tint/invert for text-only PDFs.
   fireEvent.click(screen.getByRole('checkbox',{name:/页面本体适配纸色/}));
   expect(document.querySelector('.pdf-paper-tint')).toBeTruthy();
   fireEvent.click(screen.getByRole('radio',{name:'暗夜柔墨'}));
   expect(shell.classList.contains('is-pdf-dark-skin')).toBe(true);

   // Changing backdrop color in settings resets skin back to ORIGINAL without inverting artwork.
   fireEvent.click(screen.getByRole('button',{name:'阅读设置'}));
   chooseOption(screen.getByRole('combobox',{name:'阅读背景'}),'BLACK');
   expect(shell.classList.contains('reader-bg-black')).toBe(true);
   expect(shell.classList.contains('is-pdf-dark-skin')).toBe(false);
   expect(document.querySelector('.pdf-paper-tint')).toBeNull();
  }finally{
   HTMLCanvasElement.prototype.getContext=origGetContext;
  }
 });

 it('turns PDF pages via left/right pointer hot-zones and preserves existing highlights when recolor fails',async()=>{
  mocks.pdfGetDocArgs=null;
  mocks.pdfRenderCalls=[];
  mocks.pdfConfig={numPages:2,pages:[{width:600,height:800},{width:600,height:800}],outline:[]};
  mocks.readPdfRange.mockImplementation(async(_id:number,begin:number,end:number)=>new Uint8Array(end-begin).buffer);
  const origGetContext=HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext=(()=>({}) as never);
  try{
   const pdfOpened:ComicOpenResult={book:{id:78,nodeId:12,revision:'pdf-hotzone-rev',sourceKind:'ZIP_ARCHIVE',documentFormat:'PDF',sourceSize:1024*1024,displayName:'TwoPage.pdf',pageCount:2,modifiedAt:'2026-12-26',indexError:null,progress:null},pages:[{pageIndex:0,pageName:'1.pdf'},{pageIndex:1,pageName:'2.pdf'}],bookmarks:[]};
   render(<I18nProvider><DocumentReaderPage opened={pdfOpened} onBack={vi.fn()} onProgress={vi.fn()}/></I18nProvider>);
   await waitFor(()=>expect(document.querySelector('[data-pdf-page="0"]')).toBeTruthy());
   const vp=document.querySelector('.document-viewport') as HTMLElement;
   vp.getBoundingClientRect=()=>({left:0,top:0,right:1000,bottom:800,width:1000,height:800,x:0,y:0,toJSON:()=>{}}) as DOMRect;

   // Clicking the right 30% hot-zone must advance to page 2 (not swallowed by a duplicate onClick handler).
   fireEvent.click(vp,{button:0,clientX:900,clientY:400});
   await waitFor(()=>expect(screen.getByText(/第 2 \/ 2 页/)).toBeTruthy());

   // Clicking the left 30% hot-zone must return to page 1.
   fireEvent.click(vp,{button:0,clientX:100,clientY:400});
   await waitFor(()=>expect(screen.getByText(/第 1 \/ 2 页/)).toBeTruthy());
  }finally{
   HTMLCanvasElement.prototype.getContext=origGetContext;
  }

  cleanup();
  // Verify recolorHighlight adds the replacement before removing the original so a failure keeps the original intact.
  mocks.listHighlights.mockResolvedValueOnce([
   {id:55,comicBookId:3,pageIndex:1,blockIndex:0,startOffset:0,endOffset:9,selectedText:'Chapter 2',note:'保留批注',color:'yellow',createdAt:'2026-12-26T00:00:00Z'},
  ]);
  mocks.addHighlight.mockRejectedValueOnce(new Error('COMIC_PAGE_CHANGED'));
  reader();
  await screen.findByText('Chapter 2');
  const mark=document.querySelector<HTMLElement>('mark.book-user-highlight.hl-yellow')!;
  mark.getBoundingClientRect=()=>({left:120,right:220,top:180,bottom:200,width:100,height:20,x:120,y:180,toJSON:()=>{}}) as DOMRect;
  fireEvent.click(mark);
  fireEvent.click(await screen.findByRole('button',{name:'更换高亮颜色 (green)'}));
  await screen.findByRole('alert');
  expect(mocks.removeHighlight).not.toHaveBeenCalled();
  expect(document.querySelector('mark.book-user-highlight.hl-yellow')).toBeTruthy();
 });
});
