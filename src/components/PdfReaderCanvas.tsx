import {useEffect,useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import type {BookHighlight} from '../types/comic';
import {
 makePdfTileKey,
 type PdfNaturalSize,
 type PdfRenderEngine,
 type PdfTileRequest,
} from '../lib/pdfRenderEngine';

export type PdfReadingMode='PAGED'|'SCROLL'|'WEBTOON';
export type {PdfNaturalSize};

export interface PdfTileSpec {
 index:number;
 key:string;
 cssTop:number;
 cssHeight:number;
 devTop:number;
 devHeight:number;
}

export interface PdfPageMetrics {
 pageIndex:number;
 layoutSig:string;
 cssWidth:number;
 cssHeight:number;
 scale:number;
 effectiveDpr:number;
 devWidth:number;
 devHeight:number;
 expectedRatio:number;
 tiles:PdfTileSpec[];
}

export const PDF_MAX_TILE_DEVICE_HEIGHT=2048;
export const PDF_MAX_TILE_DEVICE_WIDTH=4096;

export function isTallComicPage(width:number,height:number,totalPages=1):boolean {
 if(width<=0||height<=0)return false;
 if(height/width>2.2)return true;
 return totalPages>1&&width/height>4.5;
}

export function computePdfPageMetrics({
 pageIndex,
 naturalWidth,
 naturalHeight,
 availableWidth,
 availableHeight,
 fit,
 zoom,
 mode,
 dpr,
}:{
 pageIndex:number;
 naturalWidth:number;
 naturalHeight:number;
 availableWidth:number;
 availableHeight:number;
 fit:'PAGE'|'WIDTH'|'NATIVE';
 zoom:number;
 mode:PdfReadingMode;
 dpr:number;
}):PdfPageMetrics {
 const safeW=Math.max(1,naturalWidth);
 const safeH=Math.max(1,naturalHeight);
 const availW=Math.max(1,availableWidth);
 const availH=Math.max(1,availableHeight);
 let fitted:number;
 if(fit==='NATIVE'){
  fitted=1;
 }else if(fit==='WIDTH'){
  fitted=availW/safeW;
 }else if(mode==='WEBTOON'){
  fitted=Math.min(availW,960)/safeW;
 }else if(mode==='SCROLL'){
  const pageFitted=Math.min(availW/safeW,availH/safeH);
  const tall=safeH/safeW>2.2;
  fitted=tall?Math.min(availW,860)/safeW:Math.max(pageFitted,Math.min(availW,720)/safeW*0.75);
 }else{
  fitted=Math.min(availW/safeW,availH/safeH);
 }
 const scale=Math.max(0.05,fitted*zoom);
 const cssWidth=Math.max(1,safeW*scale);
 const cssHeight=Math.max(1,safeH*scale);
 const clampedDpr=Math.max(1,Math.min(2,dpr||1));
 const effectiveDpr=Math.max(0.25,Math.min(clampedDpr,PDF_MAX_TILE_DEVICE_WIDTH/cssWidth));
 const devWidth=Math.max(1,Math.ceil(cssWidth*effectiveDpr));
 const devHeight=Math.max(1,Math.ceil(cssHeight*effectiveDpr));
 const layoutSig=`${devWidth}x${devHeight}`;
 const expectedRatio=cssHeight/cssWidth;
 const tiles:PdfTileSpec[]=[];
 if(devHeight<=PDF_MAX_TILE_DEVICE_HEIGHT){
  tiles.push({
   index:0,
   key:makePdfTileKey(pageIndex,devWidth,devHeight,0,0,devHeight),
   cssTop:0,
   cssHeight,
   devTop:0,
   devHeight,
  });
 }else{
  const count=Math.ceil(devHeight/PDF_MAX_TILE_DEVICE_HEIGHT);
  let cssTop=0;
  for(let i=0;i<count;i++){
   const devTop=i*PDF_MAX_TILE_DEVICE_HEIGHT;
   const tileDevHeight=Math.min(PDF_MAX_TILE_DEVICE_HEIGHT,devHeight-devTop);
   const tileCssHeight=i===count-1?Math.max(1,cssHeight-cssTop):tileDevHeight/effectiveDpr;
   tiles.push({
    index:i,
    key:makePdfTileKey(pageIndex,devWidth,devHeight,i,devTop,tileDevHeight),
    cssTop,
    cssHeight:tileCssHeight,
    devTop,
    devHeight:tileDevHeight,
   });
   cssTop+=tileCssHeight;
  }
 }
 return {pageIndex,layoutSig,cssWidth,cssHeight,scale,effectiveDpr,devWidth,devHeight,expectedRatio,tiles};
}

export function buildTileRequests(metrics:PdfPageMetrics,tileIndices?:readonly number[]):PdfTileRequest[] {
 const count=metrics.tiles.length;
 const list=tileIndices
  ?tileIndices.map(idx=>metrics.tiles[idx]).filter((t):t is PdfTileSpec=>Boolean(t))
  :metrics.tiles;
 return list.map(tile=>({
  key:tile.key,
  pageIndex:metrics.pageIndex,
  layoutSig:metrics.layoutSig,
  tileIndex:tile.index,
  tileCount:count,
  cssWidth:metrics.cssWidth,
  cssHeight:metrics.cssHeight,
  tileCssHeight:tile.cssHeight,
  devWidth:metrics.devWidth,
  devHeight:tile.devHeight,
  devTop:tile.devTop,
  scale:metrics.scale,
  effectiveDpr:metrics.effectiveDpr,
  expectedRatio:metrics.expectedRatio,
 }));
}

function PdfTileSlot({
 engine,
 pageIndex,
 layoutSig,
 tile,
 tileCount,
 cssWidth,
 ariaLabel,
}:{
 engine:PdfRenderEngine;
 pageIndex:number;
 layoutSig:string;
 tile:PdfTileSpec;
 tileCount:number;
 cssWidth:number;
 ariaLabel?:string;
}){
 const hostRef=useRef<HTMLDivElement>(null);
 useSyncExternalStore(engine.tileCache.subscribe,engine.tileCache.snapshot,engine.tileCache.snapshot);

 const exact=engine.tileCache.touch(tile.key);
 const fallback=!exact?engine.tileCache.findFallback(pageIndex,tile.index,tileCount,layoutSig):undefined;
 const activeEntry=exact??fallback;
 const canvas=activeEntry?.canvas??null;

 useLayoutEffect(()=>{
  const host=hostRef.current;
  if(!host)return;
  if(!canvas){
   if(host.childNodes.length)host.replaceChildren();
   return;
  }
  canvas.style.width='100%';
  canvas.style.height='100%';
  if(canvas.parentNode!==host||host.childNodes.length!==1){
   host.replaceChildren(canvas);
  }
  return()=>{
   if(canvas.parentNode===host){
    host.removeChild(canvas);
   }
  };
 },[canvas]);

 return <div
  ref={hostRef}
  className={`pdf-tile-slot${exact?' is-ready':fallback?' is-fallback':''}`}
  aria-label={ariaLabel}
  role={ariaLabel?'img':undefined}
  style={{width:`${cssWidth}px`,height:`${tile.cssHeight}px`}}
 />;
}

interface PdfTextSpan {
 text:string;
 left:number;
 top:number;
 width:number;
 height:number;
}

const pdfTextCache=new WeakMap<PDFDocumentProxy,Map<number,PdfTextSpan[]>>();

function matchHighlightSpans(spans:PdfTextSpan[],hl:BookHighlight):PdfTextSpan[] {
 const needle=hl.selectedText.trim().replace(/\s+/g,' ').toLowerCase();
 if(!needle||!spans.length)return [];
 let joined='';
 const ranges:Array<{start:number;end:number;span:PdfTextSpan}>=[];
 for(const span of spans){
  const chunk=span.text.replace(/\s+/g,' ');
  if(!chunk)continue;
  if(joined.length>0&&!joined.endsWith(' ')&&!chunk.startsWith(' '))joined+=' ';
  const start=joined.length;
  joined+=chunk;
  ranges.push({start,end:joined.length,span});
 }
 const found=joined.toLowerCase().indexOf(needle);
 if(found>=0){
  const foundEnd=found+needle.length;
  return ranges.filter(r=>r.end>found&&r.start<foundEnd).map(r=>r.span);
 }
 const compactNeedle=needle.replace(/\s+/g,'');
 let compact='';
 const compactRanges:Array<{start:number;end:number;span:PdfTextSpan}>=[];
 for(const span of spans){
  const chunk=span.text.replace(/\s+/g,'');
  if(!chunk)continue;
  const start=compact.length;
  compact+=chunk;
  compactRanges.push({start,end:compact.length,span});
 }
 const compactFound=compact.toLowerCase().indexOf(compactNeedle);
 if(compactFound<0)return [];
 const compactEnd=compactFound+compactNeedle.length;
 return compactRanges.filter(r=>r.end>compactFound&&r.start<compactEnd).map(r=>r.span);
}

function PdfTextOverlay({engine,doc,pageIndex,userHighlights,onClickHighlight}:{engine:PdfRenderEngine;doc:PDFDocumentProxy;pageIndex:number;userHighlights?:readonly BookHighlight[];onClickHighlight?:(hl:BookHighlight,rect:DOMRect)=>void}) {
 const [spans,setSpans]=useState<PdfTextSpan[]>(()=>pdfTextCache.get(doc)?.get(pageIndex)??[]);
 useEffect(()=>{
  let active=true;
  let byPage=pdfTextCache.get(doc);
  if(!byPage){byPage=new Map();pdfTextCache.set(doc,byPage);}
  const cached=byPage.get(pageIndex);
  if(cached){setSpans(cached);return;}
  setSpans([]);
  let acquired=false;
  void engine.pagePool.acquire(pageIndex).then(async page=>{
   acquired=true;
   try{
    if(!active)return;
    const content=await page.getTextContent();
    if(!active)return;
    const natural=page.getViewport({scale:1});
    if(natural.width<=0||natural.height<=0)return;
    const result:PdfTextSpan[]=[];
    let totalChars=0;
    for(const item of content.items){
     if(!('str' in item)||!item.str)continue;
     totalChars+=item.str.length;
     if(totalChars>120_000||result.length>=4000)break;
     const x=item.transform[4],y=item.transform[5];
     const h=Math.max(Math.hypot(item.transform[2],item.transform[3])||item.height||10,8);
     const w=Math.max(item.width||0,h*0.35);
     const [x1,y1]=natural.convertToViewportPoint(x,y);
     const [x2,y2]=natural.convertToViewportPoint(x+w,y+h);
     result.push({
      text:item.str,
      left:(Math.min(x1,x2)/natural.width)*100,
      top:(Math.min(y1,y2)/natural.height)*100,
      width:(Math.abs(x2-x1)/natural.width)*100,
      height:(Math.abs(y2-y1)/natural.height)*100,
     });
    }
    byPage!.set(pageIndex,result);
    if(active)setSpans(result);
   }catch{
    // Pure scanned PDFs or aborted ranges silently omit text overlay.
   }finally{
    if(acquired)engine.pagePool.release(pageIndex);
   }
  }).catch(()=>undefined);
  return()=>{active=false;};
 },[engine,doc,pageIndex]);
 const highlightBoxes=useMemo(()=>{
  if(!spans.length||!userHighlights?.length)return [];
  const boxes:Array<{hl:BookHighlight;span:PdfTextSpan;key:string}>=[];
  for(const hl of userHighlights){
   const matched=matchHighlightSpans(spans,hl);
   matched.forEach((span,i)=>boxes.push({hl,span,key:`${hl.id}-${i}`}));
  }
  return boxes;
 },[spans,userHighlights]);
 if(!spans.length)return null;
 return <>
  {highlightBoxes.length>0&&<div className="pdf-highlight-layer">
   {highlightBoxes.map(({hl,span,key})=><button
    key={key}
    type="button"
    className={`pdf-user-highlight hl-${hl.color}`}
    aria-label={hl.selectedText}
    style={{left:`${span.left}%`,top:`${span.top}%`,width:`${Math.max(0.5,span.width)}%`,height:`${Math.max(0.5,span.height)}%`}}
    onClick={event=>{
     const sel=typeof window!=='undefined'?window.getSelection?.():null;
     if(sel&&!sel.isCollapsed)return;
     event.stopPropagation();
     onClickHighlight?.(hl,event.currentTarget.getBoundingClientRect());
    }}
   />)}
  </div>}
  <div className="pdf-text-layer" data-pdf-text-page={pageIndex}>{spans.map((span,idx)=><span key={idx} style={{left:`${span.left}%`,top:`${span.top}%`,width:`${Math.max(0.5,span.width)}%`,height:`${Math.max(0.5,span.height)}%`}}>{span.text}</span>)}</div>
 </>;
}

export function PdfPageView({
 engine,
 metrics,
 paperTint,
 searchMarks,
 ariaLabel,
 pdfDoc,
 userHighlights,
 onClickHighlight,
}:{
 engine:PdfRenderEngine;
 metrics:PdfPageMetrics;
 paperTint:boolean;
 searchMarks?:readonly {rect?:readonly [number,number,number,number]}[];
 ariaLabel:string;
 pdfDoc?:PDFDocumentProxy|null;
 userHighlights?:readonly BookHighlight[];
 onClickHighlight?:(hl:BookHighlight,rect:DOMRect)=>void;
}){
 const tileCount=metrics.tiles.length;
 return <div
  className="pdf-page-stage"
  data-pdf-page={metrics.pageIndex}
  style={{width:`${metrics.cssWidth}px`,height:`${metrics.cssHeight}px`}}
 >
  {tileCount===1?(
   <PdfTileSlot
    engine={engine}
    pageIndex={metrics.pageIndex}
    layoutSig={metrics.layoutSig}
    tile={metrics.tiles[0]}
    tileCount={1}
    cssWidth={metrics.cssWidth}
    ariaLabel={ariaLabel}
   />
  ):(
   <div className="pdf-page-tiles" aria-label={ariaLabel} role="img" style={{width:`${metrics.cssWidth}px`,height:`${metrics.cssHeight}px`}}>
    {metrics.tiles.map(tile=>(
     <PdfTileSlot
      key={tile.index}
      engine={engine}
      pageIndex={metrics.pageIndex}
      layoutSig={metrics.layoutSig}
      tile={tile}
      tileCount={tileCount}
      cssWidth={metrics.cssWidth}
     />
    ))}
   </div>
  )}
  {paperTint&&<span className="pdf-paper-tint" aria-hidden="true"/>}
  {pdfDoc&&<PdfTextOverlay engine={engine} doc={pdfDoc} pageIndex={metrics.pageIndex} userHighlights={userHighlights} onClickHighlight={onClickHighlight}/>}
  {searchMarks?.map((match,index)=>match.rect?(
   <span
    key={index}
    className="pdf-search-mark"
    style={{
     left:`${match.rect[0]*100}%`,
     top:`${match.rect[1]*100}%`,
     width:`${match.rect[2]*100}%`,
     height:`${match.rect[3]*100}%`,
    }}
   />
  ):null)}
 </div>;
}
