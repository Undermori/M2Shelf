import {useReadingSequence} from '../hooks/useReadingSequence';
import {ReaderPageThumbnails} from '../components/ReaderPageThumbnails';
import {createPdfThumbnailSource,PdfPageScheduler} from '../lib/pageThumbnails';
import {PdfRenderEngine,type PdfTileRequest} from '../lib/pdfRenderEngine';
import {buildTileRequests,computePdfPageMetrics,isTallComicPage,PdfPageView,type PdfNaturalSize,type PdfPageMetrics,type PdfReadingMode} from '../components/PdfReaderCanvas';
import {ReaderEndPrompt} from '../components/ReaderEndPrompt';
import {useNextVolume} from '../hooks/useNextVolume';
import type {ComicBook} from '../types/comic';
import type {ReaderSessionPreferences} from '../types/readerFeatures';
import {CoverButton} from '../components/CoverSelector';
import {useBookFind} from '../hooks/useBookFind';
import type {SearchSection} from '../lib/bookFind';
import {ReaderFindBar} from '../components/ReaderFindBar';
import {PrivateNote, appendToPrivateNote} from '../components/PrivateNote';
import {notifyToast} from '../lib/toast';
import type {BookHighlight, HighlightColor} from '../types/comic';
import {ReaderShell,ReaderHeader,ReaderFooter} from '../components/ReaderShell';
import {TextReaderControls} from '../components/TextReaderControls';
import {ReadingSkinPicker} from '../components/ReadingSkinPicker';
import {defaultTextReaderSettings, type TextReaderSettings} from '../types/textReader';
import {Select} from '../components/Select';
import {BookmarkSelect} from '../components/BookmarkSelect';
import {EpubContent,isLocalBookImage,type EpubBlock} from '../components/EpubContent';
import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import type {ComicOpenResult,TextPosition} from '../types/comic';
import {captureTextPosition,positionRect,friendlyChapterTitle} from '../lib/textPosition';
import {api} from '../lib/api';
import {errorMessage} from '../lib/format';
import {useI18n, type MessageKey} from '../lib/i18n';
import {loadPdfPageColorAdapt, loadPdfReaderSkin, PDF_READER_SKIN_ORDER, READING_SKIN_CHANGE_EVENT, readingSkinCssVars, savePdfPageColorAdapt, savePdfReaderSkin, TEXT_READER_THEME_ORDER, type PdfReaderSkinId} from '../lib/readingSkins';
import {workbenchV2Copy} from '../lib/workbenchV2Copy';
import {Icon} from '../components/Icon';
import {useReaderPointerNav} from '../hooks/useReaderPointerNav';
import type {ReaderMenuActions} from '../types/readerMenu';
type Block=EpubBlock;
interface PdfOutlineEntry {title:string;pageIndex:number;depth:number}

const PDF_INITIAL_RANGE_BYTES=512*1024;
const PDF_MAX_IPC_RANGE_BYTES=2*1024*1024;
const PDF_BUSY_RETRY_DELAYS_MS=[20,50,110,220,400];

/** Keep PDF single-page fit contract explicit alongside tiled scroll sizing. */
export function pdfFitPageScale(availableWidth:number,availableHeight:number,natural:{width:number;height:number}):number {
 return Math.min(availableWidth/natural.width,availableHeight/natural.height);
}

/** PDF pages and safe EPUB chapter blocks share application-owned progress and bookmarks. */
function measureColumns(element:HTMLElement):{stride:number;total:number}{
 const rectWidth=element.getBoundingClientRect().width;
 const width=rectWidth>0?rectWidth:element.clientWidth;
 const stride=Math.max(1,width+48);
 const raw=(element.scrollWidth+48)/stride;
 let total=Math.max(1,Math.round(raw));
 if(element.scrollWidth>total*stride-48+width*0.15)total+=1;
 return{stride,total};
}
export function DocumentReaderPage({opened,initialPage,onBack,onProgress,onMenuActions,onNextBook,preferences,readingList}:{opened:ComicOpenResult;readingList?:readonly ComicBook[];initialPage?:number;onBack:()=>void;onProgress:()=>void;onMenuActions?:(actions:ReaderMenuActions|null)=>void;onNextBook?:(book:ComicBook,preferences:ReaderSessionPreferences)=>void;preferences?:ReaderSessionPreferences}){
 const {t,language}=useI18n();const v2=workbenchV2Copy[language];const {book}=opened;const count=book.pageCount;const epub=book.documentFormat!=='PDF';const chapters=epub&&book.documentFormat!=='TXT';
 const errorTranslation=useRef(t);errorTranslation.current=t;
 // Localized controls must not destroy the active PDF document or chapter.
 const documentError=useCallback((value:unknown)=>value instanceof Error&&value.name==='M2ShelfError'?errorMessage(value):errorTranslation.current('comic.error'),[]);
 const initialStartPage=Math.max(0,Math.min(count-1,initialPage??book.progress?.lastPageIndex??0));
 const [page,setPage]=useState(initialStartPage);
 const [zoom,setZoom]=useState(preferences?.zoom??1);const [fit,setFit]=useState<'PAGE'|'WIDTH'|'NATIVE'>(preferences?.fit??'PAGE');
 const [pdfMode,setPdfMode]=useState<PdfReadingMode>(preferences?.comicSettings?.mode??'PAGED');
 const userChosePdfMode=useRef(Boolean(preferences?.comicSettings?.mode));
 const [panel,setPanel]=useState<'SKIN'|'NOTE'|'SETTINGS'|null>(null);const [background,setBackground]=useState(preferences?.background??'GRAY');const [pdfSkin,setPdfSkin]=useState<PdfReaderSkinId>(()=>preferences?.pdfSkin??loadPdfReaderSkin());const [pdfPageAdapt,setPdfPageAdapt]=useState<boolean>(()=>loadPdfPageColorAdapt());const changePdfSkin=(next:PdfReaderSkinId)=>{setPdfSkin(next);savePdfReaderSkin(next);};const changePdfPageAdapt=(next:boolean)=>{setPdfPageAdapt(next);savePdfPageColorAdapt(next);};
 const skinPanelRef=useRef<HTMLElement>(null),skinTriggerRef=useRef<HTMLButtonElement>(null);
 useEffect(()=>{const sync=()=>{setPdfSkin(loadPdfReaderSkin());setPdfPageAdapt(loadPdfPageColorAdapt());};window.addEventListener(READING_SKIN_CHANGE_EVENT,sync);return()=>window.removeEventListener(READING_SKIN_CHANGE_EVENT,sync);},[]);
 useEffect(()=>{if(panel!=='SKIN')return;const close=(event:PointerEvent)=>{const target=event.target as Node|null;if(!skinPanelRef.current?.contains(target)&&!skinTriggerRef.current?.contains(target))setPanel(null);};document.addEventListener('pointerdown',close);return()=>document.removeEventListener('pointerdown',close);},[panel]);
 const [error,setError]=useState('');const [exitFailed,setExitFailed]=useState(false);const [readyPage,setReadyPage]=useState<number|null>(null);const [pdfReady,setPdfReady]=useState(false);
 const [pdfSizes,setPdfSizes]=useState<Record<number,PdfNaturalSize>>({});
 const [pdfOutline,setPdfOutline]=useState<PdfOutlineEntry[]>([]);
 const [renderedPdfPages,setRenderedPdfPages]=useState<Set<number>>(()=>new Set());
 const [textSettings,setTextSettings]=useState<TextReaderSettings>({...defaultTextReaderSettings});const [textSettingsReady,setTextSettingsReady]=useState(false);const [screen,setScreen]=useState(0);const [screens,setScreens]=useState(1);const textFrame=useRef<HTMLDivElement>(null);const textSaveChain=useRef(Promise.resolve());const textSaved=useRef('');const textLatest=useRef(textSettings);textLatest.current=textSettings;
 const saveText=useCallback(()=>{if(!epub||!textSettingsReady)return textSaveChain.current.then(()=>true);const current=textLatest.current;const key=JSON.stringify(current);if(key===textSaved.current)return textSaveChain.current.then(()=>!textSaveFailed.current);textSaveChain.current=textSaveChain.current.catch(()=>undefined).then(()=>api.updateTextReaderSettings(current)).then(()=>{textSaved.current=key;textSaveFailed.current=false;}).catch(e=>{textSaveFailed.current=true;if(alive.current)setError(errorMessage(e));});return textSaveChain.current.then(()=>!textSaveFailed.current);},[epub,textSettingsReady]);
 useEffect(()=>{if(!epub)return;let active=true;void Promise.resolve().then(()=>api.getTextReaderSettings()).then(saved=>{if(active){if(saved){textSaved.current=JSON.stringify(saved);setTextSettings(saved);}setTextSettingsReady(true);}}).catch(()=>{if(active)setTextSettingsReady(true);});return()=>{active=false;};},[epub]);
 useEffect(()=>{if(!textSettingsReady)return;const timer=window.setTimeout(()=>void saveText(),500);return()=>{clearTimeout(timer);};},[textSettings,textSettingsReady,saveText]);
 useEffect(()=>()=>{void saveText();},[saveText]);
 const textSaveFailed=useRef(false),progressSaveFailed=useRef(false);
 const [overview,setOverview]=useState(false),[endSeen,setEndSeen]=useState(false),[endDismissed,setEndDismissed]=useState(false),[textAtEnd,setTextAtEnd]=useState(false);
 const pdfScheduler=useMemo(()=>new PdfPageScheduler(),[book.id,book.revision]);
 useEffect(()=>()=>pdfScheduler.dispose(),[pdfScheduler]);
 const [imageLayout,setImageLayout]=useState(0);
 const [tocOpen,setTocOpen]=useState(false);
 const [verticalBounds,setVerticalBounds]=useState({start:true,end:false});
 const position=useRef<TextPosition>(book.progress?.textPosition??{blockIndex:0,characterOffset:0});
 const intent=useRef<{page:number;position?:TextPosition;end?:boolean;fragment?:string}>({page:initialStartPage,position:initialPage===undefined||initialPage===book.progress?.lastPageIndex?book.progress?.textPosition??undefined:opened.bookmarkPositions?.[initialPage]});
 const bookmarkPositions=useRef({...opened.bookmarkPositions});
 const onImageLayout=useCallback(()=>setImageLayout(value=>value+1),[]);
 const [blocks,setBlocks]=useState<Block[]>([]);const [bookmarks,setBookmarks]=useState(opened.bookmarks);const [bookmarkBusy,setBookmarkBusy]=useState(false);
 const [highlights,setHighlights]=useState<BookHighlight[]>([]);
 const [selectionDraft,setSelectionDraft]=useState<{text:string;pageIndex:number;blockIndex:number;startOffset:number;endOffset:number;x:number;y:number}|null>(null);
 const [activeHighlight,setActiveHighlight]=useState<{highlight:BookHighlight;x:number;y:number}|null>(null);
 const [noteUndo,setNoteUndo]=useState<{undo:()=>void}|null>(null);
 const noteUndoTimer=useRef<number|null>(null);
 useEffect(()=>()=>{if(noteUndoTimer.current!==null)window.clearTimeout(noteUndoTimer.current);},[]);
 useEffect(()=>{setSelectionDraft(null);setActiveHighlight(null);},[page]);
 useEffect(()=>{
  if(!selectionDraft&&!activeHighlight)return;
  const onKey=(e:KeyboardEvent)=>{if(e.key==='Escape'){setSelectionDraft(null);setActiveHighlight(null);}};
  window.addEventListener('keydown',onKey);
  return()=>window.removeEventListener('keydown',onKey);
 },[selectionDraft,activeHighlight]);
 useEffect(()=>{
  let active=true;
  if(typeof api.listBookHighlights!=='function'){setHighlights([]);return;}
  void api.listBookHighlights(book.id).then(rows=>{if(active&&Array.isArray(rows))setHighlights(rows);}).catch(()=>undefined);
  return()=>{active=false;};
 },[book.id,book.revision]);
 const captureSelection=useCallback(()=>{
  const vp=viewport.current;
  if(!vp||typeof window==='undefined'||typeof window.getSelection!=='function')return;
  const sel=window.getSelection();
  if(!sel||sel.isCollapsed||sel.rangeCount===0){setSelectionDraft(null);return;}
  const text=sel.toString().trim().replace(/\s+/g,' ');
  if(!text||text.length>4000){setSelectionDraft(null);return;}
  const range=sel.getRangeAt(0);
  if(!vp.contains(range.commonAncestorContainer)){setSelectionDraft(null);return;}
  const rect=range.getBoundingClientRect();
  const anchorEl=range.startContainer instanceof Element?range.startContainer:range.startContainer.parentElement;
  let pageIndex=page;
  let blockIndex=0;
  let startOffset=0;
  let endOffset=text.length;
  if(epub){
   const blockEl=anchorEl?.closest<HTMLElement>('[data-book-block]');
   if(blockEl){
    blockIndex=Number(blockEl.dataset.bookBlock??0)||0;
    const pre=document.createRange();
    pre.selectNodeContents(blockEl);
    pre.setEnd(range.startContainer,range.startOffset);
    startOffset=pre.toString().length;
    endOffset=startOffset+sel.toString().length;
   }
  }else{
   const pdfPageEl=anchorEl?.closest<HTMLElement>('[data-pdf-text-page]');
   if(pdfPageEl){
    const idx=Number(pdfPageEl.dataset.pdfTextPage);
    if(Number.isFinite(idx))pageIndex=idx;
   }
  }
  const x=Math.max(120,Math.min((window.innerWidth||900)-120,(rect.left+rect.right)/2||300));
  const y=Math.max(76,(rect.top||120)-10);
  setActiveHighlight(null);
  setSelectionDraft({text,pageIndex,blockIndex,startOffset,endOffset,x,y});
 },[epub,page]);
 const formatHighlightExcerpt=useCallback((selectedText:string,pageIndex:number)=>{
  const locationLabel=epub&&chapters?t('reader.chapterName',{page:pageIndex+1}):t('highlight.pageRef',{page:pageIndex+1});
  const quoted=selectedText.split(/\r?\n/).map(line=>`> ${line}`).join('\n');
  return `${quoted}\n> —— 《${book.displayName}》 ${locationLabel}\n`;
 },[book.displayName,chapters,epub,t]);
 const sendExcerptToNote=useCallback((selectedText:string,pageIndex:number)=>{
  const snippet=formatHighlightExcerpt(selectedText,pageIndex);
  const handles=[appendToPrivateNote({kind:'BOOK',id:book.id},snippet)];
  if(book.nodeId>0)handles.push(appendToPrivateNote({kind:'NODE',id:book.nodeId},snippet));
  if(noteUndoTimer.current!==null)window.clearTimeout(noteUndoTimer.current);
  setNoteUndo({undo:()=>{handles.forEach(h=>h.undo());}});
  noteUndoTimer.current=window.setTimeout(()=>{noteUndoTimer.current=null;setNoteUndo(null);},6500);
 },[book.id,book.nodeId,formatHighlightExcerpt]);
 const undoLastNoteAppend=useCallback(()=>{
  if(!noteUndo)return;
  if(noteUndoTimer.current!==null){window.clearTimeout(noteUndoTimer.current);noteUndoTimer.current=null;}
  const action=noteUndo;
  setNoteUndo(null);
  action.undo();
  notifyToast('info',t('highlight.undoneNote'));
 },[noteUndo,t]);
 const saveHighlight=useCallback(async(color:HighlightColor)=>{
  const draft=selectionDraft;
  if(!draft)return;
  setSelectionDraft(null);
  window.getSelection?.()?.removeAllRanges();
  try{
   if(typeof api.addBookHighlight==='function'){
    const created=await api.addBookHighlight({
     bookId:book.id,
     revision:book.revision,
     pageIndex:draft.pageIndex,
     blockIndex:draft.blockIndex,
     startOffset:draft.startOffset,
     endOffset:draft.endOffset,
     selectedText:draft.text,
     color,
    });
    if(alive.current)setHighlights(prev=>[...prev,created]);
   }
  }catch(e){
   if(alive.current)setError(errorMessage(e));
  }
 },[book.id,book.revision,selectionDraft]);
 const deleteHighlight=useCallback(async(id:number)=>{
  setActiveHighlight(curr=>curr?.highlight.id===id?null:curr);
  if(typeof api.removeBookHighlight!=='function')return;
  try{
   const remaining=await api.removeBookHighlight(book.id,book.revision,id);
   if(alive.current)setHighlights(remaining);
  }catch(e){
   if(alive.current)setError(errorMessage(e));
  }
 },[book.id,book.revision]);
 const recolorHighlight=useCallback(async(hl:BookHighlight,color:HighlightColor)=>{
  if(hl.color===color){setActiveHighlight(null);return;}
  setActiveHighlight(null);
  if(typeof api.removeBookHighlight!=='function'||typeof api.addBookHighlight!=='function')return;
  try{
   // Create the recolored highlight before deleting the previous one so a write failure never drops the existing highlight.
   let created:BookHighlight;
   let remaining:BookHighlight[];
   try{
    created=await api.addBookHighlight({
     bookId:book.id,
     revision:book.revision,
     pageIndex:hl.pageIndex,
     blockIndex:hl.blockIndex,
     startOffset:hl.startOffset,
     endOffset:hl.endOffset,
     selectedText:hl.selectedText,
     note:hl.note,
     color,
    });
    remaining=await api.removeBookHighlight(book.id,book.revision,hl.id);
    if(alive.current)setHighlights(remaining.some(item=>item.id===created.id)?remaining:[...remaining,created]);
   }catch(firstError){
    if(String(firstError).includes('COMIC_PAGE_LIMIT')){
     remaining=await api.removeBookHighlight(book.id,book.revision,hl.id);
     created=await api.addBookHighlight({
      bookId:book.id,
      revision:book.revision,
      pageIndex:hl.pageIndex,
      blockIndex:hl.blockIndex,
      startOffset:hl.startOffset,
      endOffset:hl.endOffset,
      selectedText:hl.selectedText,
      note:hl.note,
      color,
     });
     if(alive.current)setHighlights([...remaining,created]);
    }else{
     throw firstError;
    }
   }
  }catch(e){
   if(alive.current)setError(errorMessage(e));
  }
 },[book.id,book.revision]);
 const handleHighlightClick=useCallback((hl:BookHighlight,rect:DOMRect)=>{
  setSelectionDraft(null);
  const x=Math.max(120,Math.min(window.innerWidth-120,rect.left+rect.width/2));
  const y=Math.max(56,rect.top-10);
  setActiveHighlight({highlight:hl,x,y});
 },[]);
 const root=useRef<HTMLElement>(null);const viewport=useRef<HTMLDivElement>(null);const pdf=useRef<PDFDocumentProxy|null>(null);
 const [size,setSize]=useState({width:900,height:600,top:0});const generation=useRef(0);const pendingProgress=useRef<{page:number;position?:TextPosition}|null>(null);const timer=useRef<number|null>(null);const saveChain=useRef<Promise<void>>(Promise.resolve());const alive=useRef(true);const onProgressRef=useRef(onProgress);onProgressRef.current=onProgress;
 const pdfDesiredScroll=useRef<number|null>(initialStartPage);const pdfAnchor=useRef({index:initialStartPage,offset:0});
 const findReading=useRef({open:false,jumped:false});
 const chapterReads=useRef(Promise.resolve());
 const handlePdfDimensions=useCallback((idx:number,dims:PdfNaturalSize)=>{
  setPdfSizes(prev=>{
   const old=prev[idx];
   if(old&&Math.abs(old.width-dims.width)<0.5&&Math.abs(old.height-dims.height)<0.5)return prev;
   return {...prev,[idx]:dims};
  });
 },[]);
 const pageRef=useRef(page);pageRef.current=page;
 const handlePdfRendered=useCallback((idx:number)=>{
  setRenderedPdfPages(prev=>{if(prev.has(idx))return prev;const next=new Set(prev);next.add(idx);return next;});
  if(idx===pageRef.current)setReadyPage(idx);
 },[]);
 const handlePdfError=useCallback((e:unknown)=>{setError(documentError(e));},[documentError]);

 const pdfEngine=useMemo(()=>{
  if(epub||!pdfReady||!pdf.current)return null;
  const engine=new PdfRenderEngine(pdf.current,pdfScheduler,{
   onDimensions:handlePdfDimensions,
   onPageRendered:handlePdfRendered,
   onError:handlePdfError,
  });
  engine.seedKnownSizePages(Object.keys(pdfSizes).map(Number));
  return engine;
 // One stable offscreen render engine per loaded PDF document.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[epub,pdfReady,book.id,book.revision,pdfScheduler]);
 useEffect(()=>()=>{pdfEngine?.dispose();},[pdfEngine]);

 const emptySubscribe=useCallback(()=>()=>{},[]);
 const zeroSnapshot=useCallback(()=>0,[]);
 const tileVersion=useSyncExternalStore(
  pdfEngine?pdfEngine.tileCache.subscribe:emptySubscribe,
  pdfEngine?pdfEngine.tileCache.snapshot:zeroSnapshot,
  zeroSnapshot,
 );
 const currentPdfHasTile=useMemo(
  ()=>!epub&&pdfReady&&Boolean(pdfEngine?.tileCache.hasPageAnyTile(page)),
  // Re-evaluate whenever offscreen tile cache updates.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [epub,pdfReady,pdfEngine,page,tileVersion],
 );
 const currentPdfReady=!epub&&pdfReady&&(renderedPdfPages.has(page)||currentPdfHasTile||(pdfMode==='PAGED'&&readyPage===page));
 const currentPageReady=epub?readyPage===page:currentPdfReady;

 const flush=useCallback(()=>{if(timer.current!==null){clearTimeout(timer.current);timer.current=null;}const current=pendingProgress.current;pendingProgress.current=null;if(current!==null)saveChain.current=saveChain.current.catch(()=>undefined).then(()=>current.position?api.updateComicProgress(book.id,current.page,book.revision,current.position):api.updateComicProgress(book.id,current.page,book.revision)).then(()=>{progressSaveFailed.current=false;onProgressRef.current();}).catch(e=>{progressSaveFailed.current=true;if(pendingProgress.current===null)pendingProgress.current=current;if(alive.current)setError(errorMessage(e));});return saveChain.current.then(()=>!progressSaveFailed.current);},[book.id,book.revision]);
 const remember=useCallback(()=>{if(!currentPageReady||findReading.current.open&&!findReading.current.jumped)return;if(epub&&viewport.current){const v=viewport.current;const next={start:v.scrollTop<=2,end:v.scrollTop>=v.scrollHeight-v.clientHeight-2};setVerticalBounds(previous=>previous.start===next.start&&previous.end===next.end?previous:next);}if(epub&&textFrame.current&&viewport.current){const frame=textFrame.current,v=viewport.current,all=[...frame.querySelectorAll<HTMLElement>('[data-book-block]:not([data-book-anchor])')],last=all[all.length-1];const rects=last?[...last.getClientRects()]:[],tail=rects[rects.length-1],bounds=(textLatest.current.mode==='PAGED'?frame:v).getBoundingClientRect();const pending=last?.querySelector('.epub-lazy-image [role=status]')||last instanceof HTMLImageElement&&(!last.complete||!last.naturalWidth);setTextAtEnd(!!tail&&bounds.width>0&&tail.width>0&&tail.right<=bounds.right+3&&tail.left>=bounds.left-3&&tail.bottom<=bounds.bottom+3&&tail.bottom>=bounds.top&&!pending);}const next=epub&&textFrame.current&&viewport.current?captureTextPosition(textFrame.current,viewport.current,textLatest.current.mode==='PAGED'):null;if(next)position.current=next;pendingProgress.current={page,position:epub?{...position.current}:undefined};if(timer.current===null)timer.current=window.setTimeout(()=>void flush(),700);},[epub,page,currentPageReady,flush]);
 const changeTextSettings=useCallback((next:TextReaderSettings)=>{remember();setTextSettings(next);},[remember]);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;void flush();};},[flush]);
 useEffect(()=>{if(!viewport.current)return;const element=viewport.current;const update=()=>setSize(prev=>({...prev,width:element.clientWidth||900,height:element.clientHeight||600}));update();const observer=new ResizeObserver(update);observer.observe(element);return()=>observer.disconnect();},[]);
 useEffect(()=>{
  if(epub)return;let active=true;let destroy:(()=>Promise<void>)|undefined;
  setPdfReady(false);setPdfSizes({});setPdfOutline([]);setRenderedPdfPages(new Set());
  void (async()=>{
   const module=await import('pdfjs-dist');const {default:workerUrl}=await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
   module.GlobalWorkerOptions.workerSrc=workerUrl;
   const readRangeWithRetry=async(begin:number,end:number):Promise<ArrayBuffer>=>{
    for(let attempt=0;;attempt++){
     try{return await api.readPdfRange(book.id,begin,end,book.revision);}
     catch(e){
      const text=e instanceof Error?`${e.name}:${e.message}`:String(e);
      if(active&&text.includes('COMIC_READER_BUSY')&&attempt<PDF_BUSY_RETRY_DELAYS_MS.length){
       await new Promise<void>(resolve=>setTimeout(resolve,PDF_BUSY_RETRY_DELAYS_MS[attempt]));
       continue;
      }
      throw e;
     }
    }
   };
   let range:InstanceType<typeof module.PDFDataRangeTransport>|undefined;let data:Uint8Array|undefined;
   if(book.sourceSize){
    const length=book.sourceSize;const initial=new Uint8Array(await readRangeWithRetry(0,Math.min(length,PDF_INITIAL_RANGE_BYTES)));if(!active)return;
    class NativePdfTransport extends module.PDFDataRangeTransport {
     private stopped=false;
     private queue:{begin:number;end:number}[]=[];
     private running=0;
     override requestDataRange(begin:number,end:number){
      if(this.stopped||!active)return;
      this.queue.push({begin,end});
      this.pump();
     }
     private pump(){
      while(!this.stopped&&active&&this.running<2&&this.queue.length>0){
       const nextRange=this.queue.shift()!;
       this.running+=1;
       void this.fetchRange(nextRange.begin,nextRange.end).finally(()=>{
        this.running-=1;
        this.pump();
       });
      }
     }
     private async fetchRange(begin:number,end:number){
      try{
       const total=end-begin;if(total<=0||this.stopped||!active)return;
       if(total<=PDF_MAX_IPC_RANGE_BYTES){
        const bytes=new Uint8Array(await readRangeWithRetry(begin,end));
        if(!this.stopped&&active)this.onDataRange(begin,bytes);
        return;
       }
       // PDF.js registers one RangeReader per begin offset, so stitch >2 MiB chunks into a single onDataRange callback.
       const combined=new Uint8Array(total);
       for(let offset=begin,pos=0;offset<end&&!this.stopped&&active;){
        const next=Math.min(end,offset+PDF_MAX_IPC_RANGE_BYTES);
        const bytes=new Uint8Array(await readRangeWithRetry(offset,next));
        combined.set(bytes,pos);pos+=bytes.byteLength;offset=next;
       }
       if(!this.stopped&&active)this.onDataRange(begin,combined);
      }catch(e){
       if(!this.stopped&&active){this.stopped=true;setError(documentError(e));void destroy?.();}
      }
     }
     override abort(){this.stopped=true;this.queue=[];}
    }
    range=new NativePdfTransport(length,initial,initial.byteLength>=length);
   }else{data=new Uint8Array(await api.readBookDocument(book.id,0,book.revision));if(!active)return;}
   const loading=module.getDocument({data,range,rangeChunkSize:PDF_INITIAL_RANGE_BYTES,useSystemFonts:true,disableAutoFetch:true,disableStream:true,maxImageSize:-1,canvasMaxAreaInBytes:256*1024*1024,cMapUrl:new URL('/pdf-resources/cmaps/',window.location.href).href,cMapPacked:true,wasmUrl:new URL('/pdf-resources/wasm/',window.location.href).href});
   destroy=()=>loading.destroy();const document=await loading.promise;
   if(!active){await loading.destroy();return;}
   if(document.numPages!==count)throw new Error('COMIC_PAGE_CHANGED');
   // Inspect initial pages in parallel before surfacing so tall webtoons open directly in strip mode.
   const sampleCount=Math.min(count,4);
   const sampledSizes:Record<number,PdfNaturalSize>={};
   let tallDetected=false;
   const sampleResults=await Promise.all(Array.from({length:sampleCount},(_,idx)=>document.getPage(idx+1).then(source=>{
    try{
     const natural=source.getViewport({scale:1});
     return {idx,dims:{width:natural.width,height:natural.height}};
    }finally{source.cleanup();}
   }).catch(()=>null)));
   for(const item of sampleResults){
    if(!item)continue;
    sampledSizes[item.idx]=item.dims;
    if(isTallComicPage(item.dims.width,item.dims.height,count))tallDetected=true;
   }
   if(!active){await loading.destroy();return;}
   pdf.current=document;
   if(Object.keys(sampledSizes).length)setPdfSizes(prev=>({...sampledSizes,...prev}));
   if(tallDetected&&!userChosePdfMode.current){
    pdfDesiredScroll.current=initialStartPage;
    setPdfMode('WEBTOON');
   }
   setPdfReady(true);
   // Load embedded PDF bookmarks/outlines without blocking first render.
   void (async()=>{
    try{
     const rawOutline=await document.getOutline();
     if(!active||!rawOutline?.length)return;
     const entries:PdfOutlineEntry[]=[];
     const walk=async(items:typeof rawOutline,depth:number)=>{
      for(const item of items){
       if(!active||entries.length>=500)return;
       const destArray=typeof item.dest==='string'?await document.getDestination(item.dest).catch(()=>null):item.dest;
       if(!active)return;
       let pageIndex:number|null=null;
       if(Array.isArray(destArray)&&destArray.length>0){
        const ref=destArray[0];
        if(typeof ref==='number'&&Number.isInteger(ref)){pageIndex=ref;}
        else if(ref&&typeof ref==='object'){pageIndex=await document.getPageIndex(ref).catch(()=>null);}
       }
       if(pageIndex!==null&&pageIndex>=0&&pageIndex<count&&item.title?.trim()){
        entries.push({title:item.title.trim(),pageIndex,depth});
       }
       if(item.items?.length&&entries.length<500)await walk(item.items,depth+1);
      }
     };
     await walk(rawOutline,0);
     if(active&&entries.length)setPdfOutline(entries);
    }catch{undefined;}
   })();
  })().catch(e=>{if(active)setError(documentError(e));});
  return()=>{active=false;pdf.current=null;void destroy?.();};
 },[book.id,book.revision,book.sourceSize,count,epub,documentError,initialStartPage]);

 // Handle EPUB chapter loading separately from PDF offscreen bitmap rendering.
 useEffect(()=>{
  if(!epub)return;
  const token=++generation.current;let active=true;setReadyPage(null);setScreen(0);viewport.current?.scrollTo?.({top:0});
  setError('');setBlocks([]);chapterReads.current=chapterReads.current.catch(()=>undefined).then(async()=>{if(!active)return;const bytes=await api.readBookDocument(book.id,page,book.revision);if(!active)return;
   const chapter:Block[]=JSON.parse(new TextDecoder().decode(bytes));
   await Promise.all(chapter.filter((b):b is Extract<Block,{kind:'image'}>=>b.kind==='image'&&isLocalBookImage(b.data_url)).map(async b=>{const image=new Image();image.src=b.data_url;await image.decode().catch(()=>undefined);}));
   if(active&&token===generation.current){setBlocks(chapter);setReadyPage(page);}
  }).catch(e=>{if(active)setError(documentError(e));});return()=>{active=false;};
 },[book.id,book.revision,epub,page,documentError]);

 useEffect(()=>{
  if(epub||!pdfReady)return;
  if(pdfMode==='PAGED'){
   setReadyPage(currentPdfHasTile?page:null);
   viewport.current?.scrollTo?.({top:0});
  }
 },[epub,pdfReady,page,pdfMode,currentPdfHasTile]);

 const availablePdfWidth=Math.max(1,size.width-48);
 const availablePdfHeight=Math.max(1,size.height-48);
 const dpr=typeof window!=='undefined'?Math.min(2,window.devicePixelRatio||1):1;

 const fallbackPdfNatural=useMemo<PdfNaturalSize>(()=>{
  const samples=Object.values(pdfSizes);
  const nonBanner=samples.find(s=>s.width>0&&s.height>0&&!(s.height<96&&s.width>=s.height*4));
  const base=nonBanner??samples[0]??{width:750,height:1050};
  const safeW=Math.max(1,base.width);
  return {width:safeW,height:Math.min(Math.max(base.height,safeW*0.8),safeW*2)};
 },[pdfSizes]);

 const pdfScrollLayout=useMemo(()=>{
  if(epub||pdfMode==='PAGED')return null;
  const gap=pdfMode==='WEBTOON'?0:16;
  const metricsByIndex:Record<number,PdfPageMetrics>={};
  const offsets:number[]=[0];
  let maxRowWidth=availablePdfWidth;
  for(let i=0;i<count;i++){
   const natural=pdfSizes[i]??fallbackPdfNatural;
   const m=computePdfPageMetrics({pageIndex:i,naturalWidth:natural.width,naturalHeight:natural.height,availableWidth:availablePdfWidth,availableHeight:availablePdfHeight,fit,zoom,mode:pdfMode,dpr});
   metricsByIndex[i]=m;
   maxRowWidth=Math.max(maxRowWidth,m.cssWidth);
   offsets.push(offsets[i]+m.cssHeight+gap);
  }
  return {offsets,totalHeight:offsets[count]??0,maxRowWidth,gap,metricsByIndex};
 },[epub,pdfMode,count,pdfSizes,fallbackPdfNatural,availablePdfWidth,availablePdfHeight,fit,zoom,dpr]);

 const atPdfOffset=useCallback((value:number)=>{
  if(!pdfScrollLayout||!count)return 0;
  const {offsets}=pdfScrollLayout;
  let lo=0,hi=count;
  while(lo<hi){const mid=Math.floor((lo+hi)/2);if(offsets[mid+1]<=value)lo=mid+1;else hi=mid;}
  return Math.min(Math.max(0,count-1),lo);
 },[pdfScrollLayout,count]);

 const pdfScrollShown=useMemo(()=>{
  if(epub||pdfMode==='PAGED'||!pdfScrollLayout||!count)return [];
  const start=atPdfOffset(Math.max(0,size.top-size.height*1.5));
  const end=atPdfOffset(size.top+size.height*2.5);
  const shownStart=Math.max(0,start-1);
  const shownEnd=Math.min(count-1,end+1,shownStart+17);
  return Array.from({length:Math.max(0,shownEnd-shownStart+1)},(_,k)=>shownStart+k);
 },[epub,pdfMode,pdfScrollLayout,count,atPdfOffset,size.top,size.height]);

 const singlePdfMetrics=useMemo(()=>{
  if(epub||pdfMode!=='PAGED')return null;
  const nat=pdfSizes[page]??fallbackPdfNatural;
  return computePdfPageMetrics({pageIndex:page,naturalWidth:nat.width,naturalHeight:nat.height,availableWidth:availablePdfWidth,availableHeight:availablePdfHeight,fit,zoom,mode:'PAGED',dpr});
 },[epub,pdfMode,pdfSizes,page,fallbackPdfNatural,availablePdfWidth,availablePdfHeight,fit,zoom,dpr]);

 // Drive offscreen bitmap rendering and lookahead page dimension probing without aborting active visible renders.
 useEffect(()=>{
  if(epub||!pdfReady||!pdfEngine||!count)return;
  if(pdfMode==='PAGED'&&singlePdfMetrics){
   const requests:PdfTileRequest[]=[];
   const protectedKeys=new Set<string>();
   const visibleTiles:number[]=[];
   const offTiles:number[]=[];
   const minY=size.top-size.height*0.5;
   const maxY=size.top+size.height*1.5;
   for(const tile of singlePdfMetrics.tiles){
    protectedKeys.add(tile.key);
    const top=tile.cssTop;
    const bottom=top+tile.cssHeight;
    if(bottom>=minY&&top<=maxY)visibleTiles.push(tile.index);
    else offTiles.push(tile.index);
   }
   requests.push(...buildTileRequests(singlePdfMetrics,[...visibleTiles,...offTiles]));

   const retainPages=new Set<number>([page]);
   const neighborIndices:number[]=[];
   if(page+1<count)neighborIndices.push(page+1);
   if(page-1>=0)neighborIndices.push(page-1);
   pdfEngine.probePages(neighborIndices);
   for(const neighbor of neighborIndices){
    retainPages.add(neighbor);
    const nat=pdfSizes[neighbor]??fallbackPdfNatural;
    const neighborMetrics=computePdfPageMetrics({pageIndex:neighbor,naturalWidth:nat.width,naturalHeight:nat.height,availableWidth:availablePdfWidth,availableHeight:availablePdfHeight,fit,zoom,mode:'PAGED',dpr});
    const preTiles=buildTileRequests(neighborMetrics,neighborMetrics.tiles.slice(0,2).map(t=>t.index));
    for(const t of preTiles)protectedKeys.add(t.key);
    requests.push(...preTiles);
   }
   pdfEngine.updateDemand(requests,retainPages,protectedKeys);
   return;
  }

  if(pdfMode!=='PAGED'&&pdfScrollLayout){
   const visStart=atPdfOffset(size.top);
   const visEnd=atPdfOffset(size.top+size.height);
   const aheadPages:number[]=[];
   for(let i=Math.max(0,visStart-4);i<=Math.min(count-1,visEnd+12);i++){
    if(pdfSizes[i]===undefined)aheadPages.push(i);
   }
   if(aheadPages.length)pdfEngine.probePages(aheadPages);

   const preEnd=atPdfOffset(size.top+size.height*4);
   const backStart=atPdfOffset(Math.max(0,size.top-size.height*1.5));
   const tolStart=atPdfOffset(Math.max(0,size.top-size.height*2));
   const tolEnd=atPdfOffset(size.top+size.height*5);
   const retainPages=new Set<number>();
   for(let i=Math.max(0,Math.min(tolStart,visStart-3));i<=Math.min(count-1,Math.max(tolEnd,visEnd+6));i++){
    retainPages.add(i);
   }

   const visibleReqs:PdfTileRequest[]=[];
   const aheadReqs:PdfTileRequest[]=[];
   const backReqs:PdfTileRequest[]=[];
   const protectedKeys=new Set<string>();
   const visMinY=size.top-32;
   const visMaxY=size.top+size.height+32;
   const aheadMaxY=size.top+size.height*4;
   const backMinY=size.top-size.height*1.5;

   for(let i=Math.max(0,backStart-1);i<=Math.min(count-1,preEnd+1);i++){
    const m=pdfScrollLayout.metricsByIndex[i];
    if(!m)continue;
    const pageTop=pdfScrollLayout.offsets[i]??0;
    for(const tile of m.tiles){
     const top=pageTop+tile.cssTop;
     const bottom=top+tile.cssHeight;
     if(bottom>=size.top-size.height*2.5&&top<=size.top+size.height*4.5){
      protectedKeys.add(tile.key);
     }
     const req=buildTileRequests(m,[tile.index])[0];
     if(!req)continue;
     if(bottom>=visMinY&&top<=visMaxY)visibleReqs.push(req);
     else if(top>visMaxY&&top<=aheadMaxY)aheadReqs.push(req);
     else if(bottom<visMinY&&bottom>=backMinY)backReqs.push(req);
    }
   }
   backReqs.reverse();
   pdfEngine.updateDemand([...visibleReqs,...aheadReqs,...backReqs],retainPages,protectedKeys);
  }
 },[epub,pdfReady,pdfEngine,count,pdfMode,singlePdfMetrics,pdfScrollLayout,page,size.top,size.height,availablePdfWidth,availablePdfHeight,fit,zoom,dpr,pdfSizes,fallbackPdfNatural,atPdfOffset]);

 // Compensate scrollTop whenever page dimensions update above the current reading anchor.
 useLayoutEffect(()=>{
  if(epub||pdfMode==='PAGED'||!pdfScrollLayout||!viewport.current)return;
  const {offsets}=pdfScrollLayout;
  const desired=pdfDesiredScroll.current;
  if(desired!==null){
   const top=offsets[Math.max(0,Math.min(count-1,desired))]??0;
   viewport.current.scrollTop=top;pdfDesiredScroll.current=null;
   pdfAnchor.current={index:Math.max(0,Math.min(count-1,desired)),offset:0};
   setSize(prev=>prev.top===top?prev:{...prev,top});
  }else{
   const anchorTop=(offsets[Math.max(0,Math.min(count-1,pdfAnchor.current.index))]??0)+pdfAnchor.current.offset;
   if(Math.abs(viewport.current.scrollTop-anchorTop)>1){
    viewport.current.scrollTop=anchorTop;
    setSize(prev=>prev.top===anchorTop?prev:{...prev,top:anchorTop});
   }
  }
 },[epub,pdfMode,pdfScrollLayout,count]);

 useEffect(()=>{if(!currentPageReady||epub||findReading.current.open&&!findReading.current.jumped)return;pendingProgress.current={page};if(timer.current===null)timer.current=window.setTimeout(()=>void flush(),700);},[page,currentPageReady,flush,epub]);
 const jump=useCallback((index:number,anchor?:TextPosition,fragment?:string,end=false)=>{
  const target=Math.max(0,Math.min(count-1,index));
  if(target<count-1)setEndSeen(false);
  intent.current={page:target,position:anchor,fragment,end};
  position.current=anchor??{blockIndex:0,characterOffset:0};
  if(!epub&&pdfMode!=='PAGED'&&pdfScrollLayout){
   pdfDesiredScroll.current=target;
   const top=pdfScrollLayout.offsets[target]??0;
   if(viewport.current)viewport.current.scrollTop=top;
   pdfAnchor.current={index:target,offset:0};
   setSize(prev=>({...prev,top}));
   setPage(target);
   return;
  }
  if(target===page)setImageLayout(v=>v+1);else setPage(target);
 },[count,page,epub,pdfMode,pdfScrollLayout]);
 const readFindPage=useCallback(async(index:number):Promise<SearchSection[]>=>{
  if(epub){const bytes=await api.readBookDocument(book.id,index,book.revision);if(bytes.byteLength>8*1024*1024)throw Error('bounded');const chapter:Block[]=JSON.parse(new TextDecoder().decode(bytes));return chapter.flatMap((b,blockIndex)=>b.kind==='text'?[{text:b.runs?.length?b.runs.map(r=>r.text).join(''):b.text,blockIndex}]:[]);}
  const doc=pdf.current;if(!doc)return[];return pdfScheduler.run('foreground',new AbortController().signal,async()=>{const source=await doc.getPage(index+1);try{const content=await source.getTextContent();const natural=source.getViewport({scale:1});
  const sections:SearchSection[]=[];let total=0;for(const item of content.items){if(!('str' in item))continue;total+=item.str.length;if(total>2*1024*1024)throw Error('bounded');const x=item.transform[4],y=item.transform[5];const rect=[...natural.convertToViewportPoint(x,y),...natural.convertToViewportPoint(x+item.width,y+Math.max(item.height,8))];sections.push({text:item.str,blockIndex:sections.length,rect:[Math.min(rect[0],rect[2])/natural.width,Math.min(rect[1],rect[3])/natural.height,Math.abs(rect[2]-rect[0])/natural.width,Math.abs(rect[3]-rect[1])/natural.height]});}return sections;}finally{source.cleanup();}});
 },[book.id,book.revision,epub,pdfScheduler]);
 const find=useBookFind({identity:`${book.id}:${book.revision}`,count:epub||pdfReady?count:0,read:readFindPage,onSelect:match=>{findReading.current.jumped=true;jump(match.page,epub?{blockIndex:match.blockIndex,characterOffset:match.start}:undefined);}});
 findReading.current.open=find.open;
 useEffect(()=>{findReading.current.jumped=false;},[find.query]);
 const selectedMatch=find.open&&find.index>=0?find.matches[find.index]:undefined;
 const layoutSignatureRef=useRef('');
 const readingWidth=Math.floor(Math.max(100,Math.min(textSettings.maxWidth,size.width-2*textSettings.horizontalMargin)));const readingHeight=Math.floor(Math.max(100,size.height-2*textSettings.verticalMargin));
 useLayoutEffect(()=>{if(!epub||readyPage!==page||!textSettingsReady)return;
  const signature=`${page}:${readyPage}:${blocks.length}:${textSettings.mode}:${textSettings.fontSize}:${textSettings.fontFamily}:${textSettings.fontWeight}:${textSettings.italic}:${textSettings.alignment}:${textSettings.lineHeight}:${textSettings.letterSpacing}:${textSettings.wordSpacing}:${textSettings.paragraphSpacing}:${textSettings.maxWidth}:${textSettings.horizontalMargin}:${textSettings.verticalMargin}:${readingWidth}:${readingHeight}`;
  const frame=requestAnimationFrame(()=>{const element=textFrame.current;const scrollport=viewport.current;if(!element||!scrollport)return;
   const paged=textSettings.mode==='PAGED';
   const {stride,total}=paged?measureColumns(element):{stride:element.clientWidth+48,total:1};
   setScreens(total);
   const target=intent.current.page===page?intent.current:null;
   const structureChanged=layoutSignatureRef.current!==signature;
   layoutSignatureRef.current=signature;
   if(target||structureChanged){
    let anchor=target?.position??position.current;
    if(target?.fragment){const marker=Array.from(element.querySelectorAll<HTMLElement>('[data-book-anchor]')).find(n=>n.dataset.bookAnchor===target.fragment);if(marker)anchor={blockIndex:Number(marker.dataset.bookBlock),characterOffset:0};}
    const rect=positionRect(element,anchor);
    if(paged){const wanted=target?.end?total-1:rect?Math.floor((rect.left-element.getBoundingClientRect().left+element.scrollLeft+1)/stride):0;const next=Math.max(0,Math.min(total-1,wanted));element.scrollLeft=next*stride;setScreen(next);}
    else{element.scrollLeft=0;setScreen(0);if(target?.end)scrollport.scrollTop=scrollport.scrollHeight;else if(rect)scrollport.scrollTop=Math.max(0,scrollport.scrollTop+rect.top-scrollport.getBoundingClientRect().top-textSettings.verticalMargin);}
    intent.current={page:-1};remember();
   }else if(paged){
    const current=Math.max(0,Math.min(total-1,Math.round(element.scrollLeft/stride)));
    if(Math.abs(element.scrollLeft-current*stride)>1)element.scrollLeft=current*stride;
    setScreen(current);remember();
   }else{
    const boundsNext={start:scrollport.scrollTop<=2,end:scrollport.scrollTop>=scrollport.scrollHeight-scrollport.clientHeight-2};
    setVerticalBounds(previous=>previous.start===boundsNext.start&&previous.end===boundsNext.end?previous:boundsNext);
    remember();
   }
  });return()=>cancelAnimationFrame(frame);
 },[epub,blocks,textSettings,readingWidth,readingHeight,imageLayout,readyPage,page,textSettingsReady,remember]);
 useEffect(()=>{if(!epub||readyPage!==page||typeof ResizeObserver==='undefined')return;const chapterEl=textFrame.current?.firstElementChild;if(!chapterEl)return;const observer=new ResizeObserver(()=>onImageLayout());observer.observe(chapterEl);return()=>observer.disconnect();},[epub,readyPage,page,blocks,textSettings.mode,readingWidth,readingHeight,onImageLayout]);
 useEffect(()=>{if(!epub||readyPage!==page)return;let active=true;void document.fonts?.ready?.then(()=>{if(active)onImageLayout();});return()=>{active=false;};},[epub,readyPage,page,onImageLayout]);
 useEffect(()=>{if(!epub)return;const element=viewport.current;if(!element)return;let frame=0;const scroll=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(remember);};element.addEventListener('scroll',scroll,{passive:true});return()=>{cancelAnimationFrame(frame);element.removeEventListener('scroll',scroll);};},[epub,remember]);
 const sequence=useReadingSequence(epub?null:book,readingList);
 const canSequenceNext=!!onNextBook&&!epub&&sequence.hasContext&&!!sequence.next&&!sequence.busy;
 const switchAction=useRef<()=>void>(()=>{});
 const step=useCallback((direction:number)=>{
  if(!epub&&pdfMode!=='PAGED'&&pdfReady){
   const v=viewport.current;
   if(direction>0&&canSequenceNext&&v&&v.scrollTop>=v.scrollHeight-v.clientHeight-3){switchAction.current();return;}
   if(direction<0)setEndSeen(false);
   v?.scrollBy?.({top:direction*Math.max(200,size.height*0.85),behavior:'smooth'});
   return;
  }
  if(!currentPageReady)return;
  if(direction>0&&canSequenceNext&&page===count-1){const v=viewport.current;if(v&&v.scrollTop<v.scrollHeight-v.clientHeight-3){v.scrollBy({top:v.clientHeight*.85});return;}switchAction.current();return;}
  if(direction<0)setEndSeen(false);
  if(epub&&textFrame.current&&viewport.current){
   const element=textFrame.current,scrollport=viewport.current;
   if(textSettings.mode==='PAGED'){const {stride,total:liveTotal}=measureColumns(element);if(liveTotal!==screens)setScreens(liveTotal);const current=Math.round(element.scrollLeft/stride),next=current+direction;if(next>=0&&next<liveTotal){element.scrollLeft=next*stride;setScreen(next);remember();return;}}
   else{const max=Math.max(0,scrollport.scrollHeight-scrollport.clientHeight);if(direction>0&&scrollport.scrollTop<max-2||direction<0&&scrollport.scrollTop>2){scrollport.scrollTop=Math.max(0,Math.min(max,scrollport.scrollTop+direction*scrollport.clientHeight));remember();return;}}
  }
  if(page+direction>=0&&page+direction<count)jump(page+direction,undefined,undefined,direction<0);
 },[canSequenceNext,epub,pdfMode,pdfReady,size.height,textSettings.mode,screens,jump,page,count,currentPageReady,remember]);
 const reachedEnd=currentPageReady&&page===count-1&&!find.open&&(epub?textSettingsReady&&textAtEnd:!!viewport.current&&viewport.current.scrollTop>=viewport.current.scrollHeight-viewport.current.clientHeight-3);
 useEffect(()=>{if(reachedEnd)setEndSeen(true);},[reachedEnd]);
 const nextVolume=useNextVolume(sequence.hasContext?null:book,reachedEnd);
 const destination=sequence.hasContext?sequence.next:nextVolume.result?.next;
 const transition=sequence.hasContext?sequence:nextVolume;
 const thumbnailSource=useMemo(()=>!epub&&pdfReady&&pdf.current?createPdfThumbnailSource({document:pdf.current,scheduler:pdfScheduler}):undefined,[book.id,book.revision,epub,pdfReady,pdfScheduler]);
 const switchVolume=()=>{if(!onNextBook||bookmarkBusy)return;setEndDismissed(false);void transition.advance(async()=>{remember();const saved=await flush();await saveText();if(epub&&textSaved.current!==JSON.stringify(textLatest.current))await saveText();return saved&&!textSaveFailed.current;},value=>onNextBook(value,{...preferences,fit,zoom,background,pdfSkin,comicSettings:{direction:preferences?.comicSettings?.direction??'LTR',layout:preferences?.comicSettings?.layout??'SINGLE',widePageAlone:preferences?.comicSettings?.widePageAlone??true,mode:pdfMode}}));};
 switchAction.current=switchVolume;
 const activeSkin=epub?textSettings.theme:pdfSkin;
 const hasSkin=epub?textSettings.theme!=='APP':pdfSkin!=='ORIGINAL';
 const skinVars=useMemo(()=>readingSkinCssVars(activeSkin,epub?{backgroundColor:textSettings.backgroundColor,textColor:textSettings.textColor}:undefined),[activeSkin,epub,textSettings.backgroundColor,textSettings.textColor]);

 const fullscreen=useCallback(async()=>{remember();try{if(document.fullscreenElement)await document.exitFullscreen();else await (root.current?.closest<HTMLElement>('.reader-session')??root.current)?.requestFullscreen();}catch(e){setError(errorMessage(e));}},[remember]);
 const exit=useCallback(async()=>{remember();const [progressOk,textOk]=await Promise.all([flush(),saveText()]);if(!alive.current)return;if(!progressOk||!textOk){setExitFailed(true);return;}setExitFailed(false);if(document.fullscreenElement)await document.exitFullscreen().catch(()=>undefined);onBack();},[remember,flush,saveText,onBack]);
 const forceExit=useCallback(async()=>{setExitFailed(false);if(document.fullscreenElement)await document.exitFullscreen().catch(()=>undefined);onBack();},[onBack]);
 const bookmark=useCallback(async()=>{if(bookmarkBusy||!currentPageReady)return;remember();setBookmarkBusy(true);try{const saved=epub?{...position.current}:undefined;setBookmarks(await (bookmarks.includes(page)?api.removeComicBookmark(book.id,page,book.revision):saved?api.addComicBookmark(book.id,page,book.revision,saved):api.addComicBookmark(book.id,page,book.revision)));if(saved)bookmarkPositions.current[page]=saved;}catch(e){setError(errorMessage(e));}finally{setBookmarkBusy(false);}},[book.id,book.revision,page,currentPageReady,bookmarks,bookmarkBusy,remember,epub]);
 const canPrevAction=epub?currentPageReady&&!(page===0&&screen===0&&(textSettings.mode==='PAGED'||verticalBounds.start)):pdfMode==='PAGED'?currentPageReady&&page>0:pdfReady&&(size.top>2||page>0);
 const pdfAtScrollBottom=!epub&&pdfMode!=='PAGED'&&pdfScrollLayout&&size.top+size.height>=pdfScrollLayout.totalHeight-4;
 const canNextAction=epub?currentPageReady&&(canSequenceNext||!(page===count-1&&(textSettings.mode==='PAGED'?screen===screens-1:verticalBounds.end))):pdfMode==='PAGED'?currentPageReady&&(canSequenceNext||page<count-1):pdfReady&&(canSequenceNext||!pdfAtScrollBottom);
 useEffect(()=>{onMenuActions?.({previous:()=>step(-1),next:()=>step(1),fullscreen:()=>void fullscreen(),bookmark:()=>void bookmark(),canPrevious:canPrevAction,canNext:canNextAction,canBookmark:!bookmarkBusy&&currentPageReady});},[onMenuActions,step,fullscreen,bookmark,canPrevAction,canNextAction,bookmarkBusy,currentPageReady]);
 useEffect(()=>()=>onMenuActions?.(null),[onMenuActions]);
 useEffect(()=>{const handler=(e:KeyboardEvent)=>{if(e.defaultPrevented||e.isComposing||document.querySelector('dialog[open]'))return;if(e.target instanceof HTMLElement&&e.target.closest('.reader-page-thumbnails')){if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();setOverview(false);}return;}if(e.altKey||e.ctrlKey||e.metaKey||e.target instanceof HTMLElement&&e.target.closest('input,select,textarea,[role=combobox],[role=listbox],[role=menu]'))return;if(e.target instanceof HTMLElement&&e.target.closest('button,a,[role=button]')&&[' ','Enter'].includes(e.key))return;const vrl=epub&&textSettings.writingMode==='VERTICAL_RL';if(['PageDown',' '].includes(e.key)){e.preventDefault();step(1);}else if(e.key==='PageUp'){e.preventDefault();step(-1);}else if(e.key==='ArrowRight'){e.preventDefault();step(vrl?-1:1);}else if(e.key==='ArrowLeft'){e.preventDefault();step(vrl?1:-1);}else if(e.key==='Home')jump(0);else if(e.key==='End')jump(count-1);else if(e.key.toLowerCase()==='f')void fullscreen();else if(e.key.toLowerCase()==='b')void bookmark();else if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();if(document.fullscreenElement)void document.exitFullscreen();else if(overview)setOverview(false);else if(tocOpen)setTocOpen(false);else if(panel)setPanel(null);else void exit();}};window.addEventListener('keydown',handler,true);return()=>window.removeEventListener('keydown',handler,true);},[page,count,jump,step,fullscreen,bookmark,exit,tocOpen,panel,overview,epub,textSettings.writingMode]);
 const progress=t(chapters?'ebook.chapterProgress':'comic.progress',{page:page+1,count});
 const textFilter=[textSettings.brightness,textSettings.contrast,textSettings.saturation].every(value=>value===100)&&textSettings.sepia===0&&textSettings.hue===0&&!textSettings.negative?'none':`brightness(${textSettings.brightness}%) contrast(${textSettings.contrast}%) saturate(${textSettings.saturation}%) sepia(${textSettings.sepia}%) hue-rotate(${textSettings.hue}deg)${textSettings.negative?' invert(1)':''}`;
 const pdfSkinOptions=PDF_READER_SKIN_ORDER.map(id=>({id,label:t((id==='ORIGINAL'?'text.pdfSkinORIGINAL':`text.theme${id}`) as MessageKey)}));
 const textSkinOptions=TEXT_READER_THEME_ORDER.map(id=>({id,label:t(`text.theme${id}` as MessageKey)}));
 const isPdfLightPaper=!epub&&pdfPageAdapt&&['PAPER','SEPIA','SOLARIZED','GREEN'].includes(pdfSkin);
 const isPdfDarkSkin=!epub&&pdfPageAdapt&&['DUSK','NORD','NIGHT'].includes(pdfSkin);
 const hasToc=epub||pdfOutline.length>0;
 const activeOutlineValue=useMemo(()=>{
  if(!pdfOutline.length)return '';
  let best=0;
  for(let i=0;i<pdfOutline.length;i++){
   if(pdfOutline[i].pageIndex<=page)best=i;
  }
  return `outline-${best}`;
 },[pdfOutline,page]);
 const pdfLoading=!epub&&(!pdfReady||(pdfMode==='PAGED'&&!currentPdfReady));
 const togglePdfZoom=useCallback(()=>setZoom(z=>z>1.05?1:1.75),[]);
 const pdfPointerNav=useReaderPointerNav({viewportRef:viewport,enabled:!epub&&pdfReady,paged:pdfMode==='PAGED',rtl:false,onStep:delta=>step(delta),onToggleZoom:togglePdfZoom});

 return <ReaderShell ref={root} className={`comic-reader document-reader controls-visible reader-bg-${background.toLowerCase()}${hasSkin?' has-reading-skin':''}${isPdfDarkSkin?' is-pdf-dark-skin':''}`} readingSkin={hasSkin?activeSkin:undefined} style={hasSkin?skinVars:undefined} title={book.displayName}
 sidePanel={overview&&thumbnailSource&&<ReaderPageThumbnails identity={`${book.id}:${book.revision}`} count={count} currentPage={page} source={thumbnailSource} onJump={jump} onClose={()=>setOverview(false)} labels={{title:t('overview.title'),close:t('common.close'),page:n=>t('overview.page',{page:n}),loading:t('overview.loading'),failed:t('overview.failed'),retry:t('overview.retry'),current:t('overview.current')}}/>}
 endPrompt={onNextBook&&destination&&!find.open&&(sequence.hasContext?!!sequence.error&&!endDismissed:endSeen&&!endDismissed)&&<ReaderEndPrompt title={destination.displayName} busy={transition.busy||bookmarkBusy} error={transition.error} onContinue={switchVolume} onDismiss={()=>setEndDismissed(true)}/>}
 header={<><ReaderHeader onOverview={!epub&&pdfReady?()=>{setPanel(null);setTocOpen(false);setOverview(v=>!v);}:undefined} overviewOpen={overview} onFind={()=>find.setOpen(true)} title={book.displayName} onBack={()=>void exit()} onSettings={()=>{setOverview(false);setTocOpen(false);setPanel(p=>p==='SETTINGS'?null:'SETTINGS');}} settingsOpen={panel==='SETTINGS'} extraActions={<><button ref={skinTriggerRef} className="button secondary reader-skin-trigger" type="button" aria-label={t('text.pdfSkin')} title={t('text.pdfSkin')} aria-expanded={panel==='SKIN'} onClick={()=>{setOverview(false);setTocOpen(false);setPanel(p=>p==='SKIN'?null:'SKIN');}}><Icon name="palette"/><span>{v2.skinShortLabel}</span></button><button className="icon-button" type="button" aria-label={t('note.title')} title={t('note.title')} aria-expanded={panel==='NOTE'} onClick={()=>{setOverview(false);setTocOpen(false);setPanel(p=>p==='NOTE'?null:'NOTE');}}><Icon name="edit"/></button></>} onFullscreen={()=>void fullscreen()}/><ReaderFindBar find={find} total={count}/></>}
 footer={<ReaderFooter status={epub?t(chapters?'reader.chapterStatus':'reader.segmentStatus',{page:page+1,count}):progress} page={page} count={count} chapters={chapters} canPrevious={canPrevAction} canNext={canNextAction} onPrevious={()=>step(-1)} onNext={()=>step(1)} onJump={jump} onToc={hasToc?()=>setTocOpen(v=>!v):undefined} tocOpen={tocOpen} bookmarked={bookmarks.includes(page)} bookmarkDisabled={bookmarkBusy||!currentPageReady} onBookmark={()=>void bookmark()} bookmarks={bookmarks} onBookmarkJump={index=>jump(index,bookmarkPositions.current[index])}/>}>

  <div ref={viewport} {...(!epub?pdfPointerNav.handlers:{})} onClick={event=>{if(activeHighlight)setActiveHighlight(null);if(!epub)pdfPointerNav.handlers.onClick(event);}} onMouseUp={captureSelection} onKeyUp={captureSelection} onWheel={event=>{const v=event.currentTarget;if(epub&&textSettings.writingMode==='VERTICAL_RL'&&Math.abs(event.deltaY)>Math.abs(event.deltaX)){v.scrollLeft-=event.deltaY;return;}if(event.deltaY>0&&canSequenceNext&&reachedEnd&&v.scrollTop>=v.scrollHeight-v.clientHeight-3)switchAction.current();}} onScroll={event=>{const top=event.currentTarget.scrollTop;if(top+event.currentTarget.clientHeight<event.currentTarget.scrollHeight-100)setEndSeen(false);if(!epub&&pdfMode!=='PAGED'&&pdfScrollLayout){const idx=atPdfOffset(top);pdfAnchor.current={index:idx,offset:top-(pdfScrollLayout.offsets[idx]??0)};setSize(prev=>({...prev,top}));const activePage=atPdfOffset(top+Math.min(120,size.height*0.25));if(activePage!==page)setPage(activePage);}else if(!epub&&currentPdfReady&&page===count-1&&top>=event.currentTarget.scrollHeight-event.currentTarget.clientHeight-3){setEndSeen(true);}}} className={`reader-viewport document-viewport${epub?` is-epub${textSettings.mode==='PAGED'?' is-paged':''}${textSettings.writingMode==='VERTICAL_RL'?' is-vertical-rl':''}`:` is-pdf-${pdfMode.toLowerCase()}${pdfPointerNav.panning?' is-panning':''}${zoom>1.01||fit==='NATIVE'?' is-pannable':''}`}`} style={epub?{filter:textFilter,padding:`${textSettings.verticalMargin}px ${textSettings.horizontalMargin}px`}:undefined}>
   {epub?<div ref={textFrame} className="text-page-frame" style={{width:readingWidth,height:textSettings.mode==='PAGED'?readingHeight:undefined}}><EpubContent highlight={find.open?find.matches.filter(m=>m.page===page).flatMap(m=>(m.ranges??[m]).map(r=>({...r,current:m===selectedMatch}))):undefined} userHighlights={highlights.filter(h=>h.pageIndex===page)} onClickHighlight={handleHighlightClick} blocks={blocks} zoom={zoom} height={readingHeight} settings={textSettings} columnWidth={readingWidth} readingWidth={readingWidth} screen={screen} source={{bookId:book.id,chapter:page,revision:book.revision}} onLayout={onImageLayout}/></div>:
   pdfReady&&pdfEngine?(
    pdfMode==='PAGED'&&singlePdfMetrics?(
     <PdfPageView
      engine={pdfEngine}
      metrics={singlePdfMetrics}
      paperTint={isPdfLightPaper}
      pdfDoc={pdf.current}
      userHighlights={highlights.filter(h=>h.pageIndex===page)}
      onClickHighlight={handleHighlightClick}
      searchMarks={selectedMatch?.page===page&&selectedMatch.rects?selectedMatch.rects.map(rect=>({rect})):undefined}
      ariaLabel={progress}
     />
    ):pdfScrollLayout?(
     <div className={`pdf-scroll-pages${pdfMode==='WEBTOON'?' is-webtoon':''}`} style={{height:pdfScrollLayout.totalHeight,minWidth:fit==='NATIVE'?Math.max(availablePdfWidth,pdfScrollLayout.maxRowWidth):undefined}}>
      {pdfScrollShown.map(idx=>{
       const itemMetrics=pdfScrollLayout.metricsByIndex[idx];
       const top=pdfScrollLayout.offsets[idx]??0;
       return <div key={idx} className="pdf-scroll-item" style={{top,height:Math.max(1,itemMetrics.cssHeight)}}>
        <PdfPageView
         engine={pdfEngine}
         metrics={itemMetrics}
         paperTint={isPdfLightPaper}
         pdfDoc={pdf.current}
         userHighlights={highlights.filter(h=>h.pageIndex===idx)}
         onClickHighlight={handleHighlightClick}
         searchMarks={selectedMatch?.page===idx&&selectedMatch.rects?selectedMatch.rects.map(rect=>({rect})):undefined}
         ariaLabel={t('comic.progress',{page:idx+1,count})}
        />
       </div>;
      })}
     </div>
    ):null
   ):null}
   {(epub?readyPage!==page:pdfLoading)&&!error&&<p className="reader-loading">{t('comic.loading')}</p>}
  </div>
  {selectionDraft&&<div className="reader-selection-bar" role="toolbar" aria-label={t('highlight.title')} style={{left:`${selectionDraft.x}px`,top:`${selectionDraft.y}px`}} onPointerDown={e=>e.stopPropagation()}>
   {(['yellow','green','blue','red'] as const).map(color=><button key={color} type="button" className={`hl-dot hl-${color}`} aria-label={`${t('highlight.add')} (${color})`} title={t('highlight.add')} onClick={()=>void saveHighlight(color)}/>)}
   <button type="button" className="button primary" onClick={()=>{const draft=selectionDraft;setSelectionDraft(null);window.getSelection?.()?.removeAllRanges();sendExcerptToNote(draft.text,draft.pageIndex);}}>{t('highlight.sendToNote')}</button>
   <button type="button" className="button ghost" onClick={()=>{const snippet=formatHighlightExcerpt(selectionDraft.text,selectionDraft.pageIndex);void navigator.clipboard?.writeText(snippet).then(()=>notifyToast('success',v2.copiedTyporaSnippet)).catch(()=>undefined);setSelectionDraft(null);window.getSelection?.()?.removeAllRanges();}}>{v2.copyTyporaSnippet}</button>
   <button type="button" className="button ghost" onClick={()=>{void navigator.clipboard?.writeText(selectionDraft.text);setSelectionDraft(null);window.getSelection?.()?.removeAllRanges();}}>{t('highlight.copy')}</button>
  </div>}
  {activeHighlight&&!selectionDraft&&<div className="reader-selection-bar" role="toolbar" aria-label={t('highlight.title')} style={{left:`${activeHighlight.x}px`,top:`${activeHighlight.y}px`}} onPointerDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()}>
   {(['yellow','green','blue','red'] as const).map(color=><button key={color} type="button" className={`hl-dot hl-${color}${activeHighlight.highlight.color===color?' is-active':''}`} aria-label={`${t('highlight.changeColor')} (${color})`} title={t('highlight.changeColor')} onClick={()=>void recolorHighlight(activeHighlight.highlight,color)}/>)}
   <button type="button" className="button ghost" onClick={()=>{const hl=activeHighlight.highlight;setActiveHighlight(null);sendExcerptToNote(hl.selectedText,hl.pageIndex);}}>{t('highlight.sendToNote')}</button>
   <button type="button" className="button ghost" onClick={()=>{const hl=activeHighlight.highlight;const snippet=formatHighlightExcerpt(hl.selectedText,hl.pageIndex);void navigator.clipboard?.writeText(snippet).then(()=>notifyToast('success',v2.copiedTyporaSnippet)).catch(()=>undefined);setActiveHighlight(null);}}>{v2.copyTyporaSnippet}</button>
   <button type="button" className="button primary" onClick={()=>void deleteHighlight(activeHighlight.highlight.id)}>{t('highlight.cancel')}</button>
  </div>}
  {noteUndo&&<div className="reader-undo-banner" role="status">
   <span>{t('highlight.addedToNote')}</span>
   <button type="button" className="button primary" onClick={undoLastNoteAppend}>{t('highlight.undoNote')}</button>
   <button type="button" className="icon-button" aria-label={t('common.close')} onClick={()=>{if(noteUndoTimer.current!==null){window.clearTimeout(noteUndoTimer.current);noteUndoTimer.current=null;}setNoteUndo(null);}}><Icon name="close"/></button>
  </div>}
  {error&&<div className="reader-error" role="alert"><p>{error}</p></div>}
  {exitFailed&&<div className="reader-error reader-exit-guard" role="alert"><p>{v2.readerExitSaveFailed}</p><div className="wb-unsaved-actions"><button className="button primary" type="button" onClick={()=>void exit()}>{v2.readerRetryExit}</button><button className="button ghost" type="button" onClick={()=>void forceExit()}>{v2.readerForceLeave}</button></div></div>}

  {hasToc&&tocOpen&&<aside className="reader-toc-panel" id="reader-contents" aria-label={t('book.toc')}>
   <div className="reader-panel-heading"><strong>{t('book.toc')}</strong><button className="icon-button" type="button" aria-label={t('common.close')} onClick={()=>setTocOpen(false)}><Icon name="close"/></button></div>
   {epub?(
    <Select className="reader-toc" aria-label={t('book.toc')} value={`page-${page}`} onChange={event=>{const value=event.target.value;if(value.startsWith('nav-')){const entry=opened.navigation?.[Number(value.slice(4))];if(entry){if(entry.fragment?.startsWith('txt-block-')){const blockIndex=Number(entry.fragment.slice(10));jump(entry.pageIndex,Number.isFinite(blockIndex)?{blockIndex,characterOffset:0}:undefined);}else{jump(entry.pageIndex,undefined,entry.fragment??undefined);}}}else jump(Number(value.slice(5)));setTocOpen(false);}}>
     {book.documentFormat==='TXT'&&opened.navigation?.length
      ?opened.navigation.map((item,idx)=><option key={`nav-${idx}`} value={`nav-${idx}`}>{item.title}</option>)
      :null}
     {opened.pages.map(item=><option key={`page-${item.pageIndex}`} value={`page-${item.pageIndex}`}>{friendlyChapterTitle(item.pageName,t('reader.chapterName',{page:item.pageIndex+1}))}</option>)}
     {book.documentFormat!=='TXT'&&opened.navigation?.filter(item=>item.fragment).map(item=><option key={`nav-${opened.navigation!.indexOf(item)}`} value={`nav-${opened.navigation!.indexOf(item)}`}>{item.title}</option>)}
    </Select>
   ):(
    <Select className="reader-toc" aria-label={t('book.toc')} value={activeOutlineValue} onChange={event=>{const value=event.target.value;if(value.startsWith('outline-')){const entry=pdfOutline[Number(value.slice(8))];if(entry)jump(entry.pageIndex);}setTocOpen(false);}}>
     {pdfOutline.map((item,idx)=><option key={`outline-${idx}`} value={`outline-${idx}`}>{`${item.depth>0?'  '.repeat(Math.min(3,item.depth)):''}${item.title}`}</option>)}
    </Select>
   )}
   <label className="reader-location-input"><span>{t(chapters?'ebook.jumpChapter':'comic.jump')}</span><input aria-label={t(chapters?'ebook.jumpChapter':'comic.jump')} type="number" min={1} max={count} value={page+1} onChange={e=>{const value=Number(e.target.value);if(value>=1&&value<=count)jump(value-1);}}/></label>
   <BookmarkSelect bookmarks={bookmarks} count={count} chapters={chapters} onJump={index=>{jump(index,bookmarkPositions.current[index]);setTocOpen(false);}}/>
  </aside>}

  {panel==='SKIN'&&<aside ref={skinPanelRef} className="reader-panel reader-skin-popover" role="dialog" aria-label={t('text.pdfSkin')}><div className="reader-panel-heading"><strong>{t('text.pdfSkin')}</strong><button className="icon-button" type="button" aria-label={t('comic.close')} onClick={()=>setPanel(null)}><Icon name="close"/></button></div>
   {epub?<div className="reader-skin-quick-group">
    <ReadingSkinPicker showLabels ariaLabel={t('text.pdfSkin')} options={textSkinOptions} value={textSettings.theme} onChange={next=>changeTextSettings({...textSettings,theme:next})} customColors={{backgroundColor:textSettings.backgroundColor,textColor:textSettings.textColor}}/>
    {textSettings.theme==='CUSTOM'&&<div className="reader-colors"><label><span>{t('comic.background')}</span><input type="color" aria-label={t('comic.background')} value={textSettings.backgroundColor} onChange={e=>changeTextSettings({...textSettings,backgroundColor:e.target.value})}/></label><label><span>{t('text.textColor')}</span><input type="color" aria-label={t('text.textColor')} value={textSettings.textColor} onChange={e=>changeTextSettings({...textSettings,textColor:e.target.value})}/></label></div>}
   </div>:<div className="reader-skin-quick-group">
    <ReadingSkinPicker showLabels ariaLabel={t('text.pdfSkin')} options={pdfSkinOptions} value={pdfSkin} onChange={changePdfSkin}/>
    {pdfSkin!=='ORIGINAL'&&<label className="switch-field settings-switch-row"><span>{t('text.pdfTintContent')}</span><input type="checkbox" aria-label={t('text.pdfTintContent')} checked={pdfPageAdapt} onChange={e=>changePdfPageAdapt(e.target.checked)}/><i/></label>}
   </div>}
  </aside>}

  {panel==='NOTE'&&<aside className="reader-panel" aria-label={t('note.title')}><div className="reader-panel-heading"><strong>{t('note.title')}</strong><button className="icon-button" type="button" aria-label={t('comic.close')} onClick={()=>setPanel(null)}><Icon name="close"/></button></div>
   <div className="reader-highlights-section">
    <strong>{t('highlight.title')} ({highlights.length})</strong>
    {highlights.length===0?<small className="field-hint">{t('highlight.empty')}</small>:<div className="reader-highlights-list">{highlights.map(item=><div key={item.id} className={`reader-highlight-item hl-${item.color}`}><button type="button" className="reader-highlight-quote" onClick={()=>{jump(item.pageIndex,epub?{blockIndex:item.blockIndex,characterOffset:item.startOffset}:undefined);setPanel(null);}}>{item.selectedText}</button><div className="reader-highlight-meta"><span>{epub&&chapters?t('reader.chapterName',{page:item.pageIndex+1}):t('highlight.pageRef',{page:item.pageIndex+1})}</span><button type="button" className="button ghost" onClick={()=>{const snippet=formatHighlightExcerpt(item.selectedText,item.pageIndex);void navigator.clipboard?.writeText(snippet).then(()=>notifyToast('success',v2.copiedTyporaSnippet)).catch(()=>undefined);}}>{v2.copyTyporaSnippet}</button><button type="button" className="button ghost" onClick={()=>sendExcerptToNote(item.selectedText,item.pageIndex)}>{t('highlight.sendToNote')}</button><button type="button" className="button ghost" aria-label={t('highlight.remove')} onClick={()=>void deleteHighlight(item.id)}>×</button></div></div>)}</div>}
   </div>
   <PrivateNote target={{kind:'BOOK',id:book.id}}/><CoverButton target={{kind:'BOOK',id:book.id}}/>
  </aside>}

  {panel==='SETTINGS'&&<aside className="reader-panel" aria-label={t('comic.controls')}><div className="reader-panel-heading"><strong>{t('comic.controls')}</strong><button className="icon-button" type="button" aria-label={t('comic.close')} onClick={()=>setPanel(null)}><Icon name="close"/></button></div><>
   {epub&&<TextReaderControls value={textSettings} onChange={changeTextSettings}/>}
   {!epub&&<>
    <label><span>{t('comic.mode')}</span><Select aria-label={t('comic.mode')} value={pdfMode} onChange={e=>{userChosePdfMode.current=true;const next=e.target.value as PdfReadingMode;if(next!=='PAGED')pdfDesiredScroll.current=page;setPdfMode(next);}}><option value="PAGED">{t('comic.paged')}</option><option value="SCROLL">{t('comic.scroll')}</option><option value="WEBTOON">{t('comic.webtoon')}</option></Select></label>
    <label><span>{t('comic.fit')}</span><Select aria-label={t('comic.fit')} value={fit} onChange={e=>{setFit(e.target.value as typeof fit);setZoom(1);}}><option value="PAGE">{t('comic.fitPage')}</option><option value="WIDTH">{t('comic.fitWidth')}</option><option value="NATIVE">{t('comic.native')}</option></Select></label>
    <label><span>{t('comic.zoom')}</span><input type="range" aria-label={t('comic.zoom')} min={0.25} max={3} step={0.05} value={zoom} onChange={e=>setZoom(Number(e.target.value))}/><output>{Math.round(zoom*100)}%</output></label><button className="button secondary" type="button" onClick={()=>setZoom(1)}>{t('comic.reset')}</button>
    <label><span>{t('comic.background')}</span><Select aria-label={t('comic.background')} value={background} onChange={e=>{setBackground(e.target.value);if(pdfSkin!=='ORIGINAL')changePdfSkin('ORIGINAL');}}><option value="BLACK">{t('comic.black')}</option><option value="GRAY">{t('comic.gray')}</option><option value="WHITE">{t('comic.white')}</option></Select></label>
   </>}
  </></aside>}
 </ReaderShell>;
}
