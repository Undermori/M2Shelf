import {useLayoutEffect,useRef,useSyncExternalStore} from 'react';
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

export function PdfPageView({
 engine,
 metrics,
 paperTint,
 searchMarks,
 ariaLabel,
}:{
 engine:PdfRenderEngine;
 metrics:PdfPageMetrics;
 paperTint:boolean;
 searchMarks?:readonly {rect?:readonly [number,number,number,number]}[];
 ariaLabel:string;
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
