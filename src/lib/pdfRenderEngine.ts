import type {PDFDocumentProxy,PDFPageProxy,RenderTask} from 'pdfjs-dist';
import type {PdfPageScheduler} from './pageThumbnails';

export interface PdfNaturalSize {
 width:number;
 height:number;
}

export interface PdfTileRequest {
 key:string;
 pageIndex:number;
 layoutSig:string;
 tileIndex:number;
 tileCount:number;
 cssWidth:number;
 cssHeight:number;
 tileCssHeight:number;
 devWidth:number;
 devHeight:number;
 devTop:number;
 scale:number;
 effectiveDpr:number;
 expectedRatio:number;
}

export interface PdfTileCacheEntry {
 key:string;
 pageIndex:number;
 layoutSig:string;
 tileIndex:number;
 tileCount:number;
 canvas:HTMLCanvasElement;
 bytes:number;
}

export const MAX_PAGE_PROXY_POOL=12;
export const MAX_TILE_CACHE_COUNT=48;
export const MAX_TILE_CACHE_BYTES=384*1024*1024;

export function makePdfTileKey(
 pageIndex:number,
 devWidth:number,
 devTotalHeight:number,
 tileIndex:number,
 devTop:number,
 tileDevHeight:number,
):string {
 return `${pageIndex}:${devWidth}x${devTotalHeight}:${tileIndex}:${devTop}x${tileDevHeight}`;
}

function disposeCanvasBuffer(canvas:HTMLCanvasElement){
 if(canvas.parentNode){
  canvas.parentNode.removeChild(canvas);
 }
 canvas.width=0;
 canvas.height=0;
}

/**
 * Reuse decoded PDFPageProxy instances across adjacent tiles and scroll turns
 * so multi-tile long comic pages only decode source JPEG streams once.
 */
export class PdfPageProxyPool {
 private entries=new Map<number,{page:PDFPageProxy;inUse:number}>();
 private pending=new Map<number,Promise<PDFPageProxy>>();
 private disposed=false;

 constructor(private readonly document:PDFDocumentProxy){}

 async acquire(pageIndex:number):Promise<PDFPageProxy>{
  if(this.disposed)throw new Error('PDF_ENGINE_DISPOSED');
  const existing=this.entries.get(pageIndex);
  if(existing){
   // Refresh LRU position while keeping active reference count.
   this.entries.delete(pageIndex);
   existing.inUse+=1;
   this.entries.set(pageIndex,existing);
   return existing.page;
  }
  let inflight=this.pending.get(pageIndex);
  if(!inflight){
   inflight=this.document.getPage(pageIndex+1).then(page=>{
    this.pending.delete(pageIndex);
    if(this.disposed){
     try{page.cleanup();}catch{undefined;}
     throw new Error('PDF_ENGINE_DISPOSED');
    }
    this.entries.set(pageIndex,{page,inUse:0});
    return page;
   },error=>{
    this.pending.delete(pageIndex);
    throw error;
   });
   this.pending.set(pageIndex,inflight);
  }
  const page=await inflight;
  if(this.disposed){
   throw new Error('PDF_ENGINE_DISPOSED');
  }
  const record=this.entries.get(pageIndex);
  if(record){
   this.entries.delete(pageIndex);
   record.inUse+=1;
   this.entries.set(pageIndex,record);
   return record.page;
  }
  this.entries.set(pageIndex,{page,inUse:1});
  return page;
 }

 release(pageIndex:number){
  const record=this.entries.get(pageIndex);
  if(!record)return;
  if(record.inUse>0)record.inUse-=1;
  this.trim();
 }

 private trim(){
  if(this.disposed)return;
  while(this.entries.size>MAX_PAGE_PROXY_POOL){
   const candidate=[...this.entries.entries()].find(([,entry])=>entry.inUse===0);
   if(!candidate)break;
   const [idx,entry]=candidate;
   this.entries.delete(idx);
   try{entry.page.cleanup();}catch{undefined;}
  }
 }

 dispose(){
  if(this.disposed)return;
  this.disposed=true;
  this.pending.clear();
  for(const [,entry] of this.entries){
   try{entry.page.cleanup();}catch{undefined;}
  }
  this.entries.clear();
 }

 get size(){return this.entries.size;}
}

/**
 * Offscreen-rendered bitmap LRU cache keyed by exact pixel tile identity.
 * Protects visible tiles and active zoom-fallback tiles from eviction.
 */
export class PdfTileCache {
 private entries=new Map<string,PdfTileCacheEntry>();
 private totalBytes=0;
 private protectedKeys=new Set<string>();
 private listeners=new Set<()=>void>();
 private version=0;
 private disposed=false;

 subscribe=(listener:()=>void)=>{
  this.listeners.add(listener);
  return()=>{this.listeners.delete(listener);};
 };

 snapshot=()=>this.version;

 private notify(){
  this.version+=1;
  for(const listener of this.listeners)listener();
 }

 peek(key:string):PdfTileCacheEntry|undefined {
  return this.entries.get(key);
 }

 /** Touch LRU order when read/attached without triggering extra notifications. */
 touch(key:string):PdfTileCacheEntry|undefined {
  const existing=this.entries.get(key);
  if(!existing)return undefined;
  this.entries.delete(key);
  this.entries.set(key,existing);
  return existing;
 }

 /**
  * Return the most recently cached tile for the same page (matching tile fraction
  * when layout changes during zoom/resize) so slots hold the prior bitmap seamlessly.
  */
 findFallback(pageIndex:number,tileIndex:number,tileCount:number,excludeLayoutSig?:string):PdfTileCacheEntry|undefined {
  let best:PdfTileCacheEntry|undefined;
  const targetRatio=(tileIndex+0.5)/Math.max(1,tileCount);
  let bestDist=Infinity;
  for(const entry of this.entries.values()){
   if(entry.pageIndex!==pageIndex)continue;
   if(excludeLayoutSig&&entry.layoutSig===excludeLayoutSig)continue;
   // Assign each old tile to at most one destination slot so two slots never steal the same DOM canvas.
   const ownerSlot=Math.min(Math.max(0,tileCount-1),Math.floor(((entry.tileIndex+0.5)/Math.max(1,entry.tileCount))*tileCount));
   if(ownerSlot!==tileIndex)continue;
   const entryRatio=(entry.tileIndex+0.5)/Math.max(1,entry.tileCount);
   const dist=Math.abs(entryRatio-targetRatio);
   if(dist<=bestDist){
    bestDist=dist;
    best=entry;
   }
  }
  return best;
 }

 put(entry:PdfTileCacheEntry){
  if(this.disposed){
   disposeCanvasBuffer(entry.canvas);
   return;
  }
  const previous=this.entries.get(entry.key);
  if(previous){
   this.totalBytes-=previous.bytes;
   if(previous.canvas!==entry.canvas)disposeCanvasBuffer(previous.canvas);
   this.entries.delete(entry.key);
  }
  this.entries.set(entry.key,entry);
  this.totalBytes+=entry.bytes;
  this.trim(entry.key);
  this.notify();
 }

 setProtected(keys:ReadonlySet<string>){
  this.protectedKeys=new Set(keys);
  this.trim();
 }

 hasPageAnyTile(pageIndex:number):boolean {
  for(const entry of this.entries.values()){
   if(entry.pageIndex===pageIndex)return true;
  }
  return false;
 }

 private trim(justAddedKey?:string){
  while(this.entries.size>MAX_TILE_CACHE_COUNT||this.totalBytes>MAX_TILE_CACHE_BYTES){
   const victim=[...this.entries.keys()].find(k=>k!==justAddedKey&&!this.protectedKeys.has(k))
    ??[...this.entries.keys()].find(k=>k!==justAddedKey);
   if(!victim)break;
   const removed=this.entries.get(victim)!;
   this.entries.delete(victim);
   this.totalBytes-=removed.bytes;
   disposeCanvasBuffer(removed.canvas);
  }
 }

 dispose(){
  if(this.disposed)return;
  this.disposed=true;
  for(const entry of this.entries.values())disposeCanvasBuffer(entry.canvas);
  this.entries.clear();
  this.protectedKeys.clear();
  this.totalBytes=0;
  this.listeners.clear();
 }

 get stats(){return{entries:this.entries.size,bytes:this.totalBytes};}
}

interface ActiveRenderJob {
 request:PdfTileRequest;
 controller:AbortController;
 cancelRender:(()=>void)|null;
}

export class PdfRenderEngine {
 readonly tileCache=new PdfTileCache();
 readonly pagePool:PdfPageProxyPool;
 private queue:PdfTileRequest[]=[];
 private activeJob:ActiveRenderJob|null=null;
 private retainPages=new Set<number>();
 private probedPages=new Set<number>();
 private probeQueue:number[]=[];
 private probeActive=0;
 private disposed=false;

 constructor(
  document:PDFDocumentProxy,
  private readonly scheduler:PdfPageScheduler,
  private readonly callbacks:{
   onDimensions:(pageIndex:number,dims:PdfNaturalSize)=>void;
   onPageRendered:(pageIndex:number)=>void;
   onError:(error:unknown)=>void;
  },
 ){
  this.pagePool=new PdfPageProxyPool(document);
 }

 seedKnownSizePages(indices:Iterable<number>){
  for(const idx of indices)this.probedPages.add(idx);
 }

 /** Pre-measure page natural dimensions ahead of scrolling so strip layout never shifts unexpectedly. */
 probePages(indices:readonly number[]){
  if(this.disposed)return;
  const fresh:number[]=[];
  for(const idx of indices){
   if(!this.probedPages.has(idx)&&!this.probeQueue.includes(idx)){
    fresh.push(idx);
   }
  }
  if(!fresh.length)return;
  this.probeQueue.push(...fresh);
  if(this.probeQueue.length>48){
   this.probeQueue.splice(48);
  }
  this.pumpProbes();
 }

 private pumpProbes(){
  while(!this.disposed&&this.probeActive<2&&this.probeQueue.length>0){
   const pageIndex=this.probeQueue.shift()!;
   if(this.probedPages.has(pageIndex))continue;
   this.probedPages.add(pageIndex);
   this.probeActive+=1;
   void this.pagePool.acquire(pageIndex).then(page=>{
    if(this.disposed)return;
    const natural=page.getViewport({scale:1});
    this.callbacks.onDimensions(pageIndex,{width:natural.width,height:natural.height});
   }).catch(()=>{
    this.probedPages.delete(pageIndex);
   }).finally(()=>{
    this.pagePool.release(pageIndex);
    this.probeActive-=1;
    this.pumpProbes();
   });
  }
 }

 /**
  * Reorder pending offscreen tile work and update protection set.
  * Never cancels an in-flight render that stays within `retainPages`, eliminating mid-scroll blank flashes.
  */
 updateDemand(
  requests:readonly PdfTileRequest[],
  retainPages:ReadonlySet<number>,
  protectedTileKeys:ReadonlySet<string>,
 ){
  if(this.disposed)return;
  this.retainPages=new Set(retainPages);

  // Include active fallback tiles in protection so zooming never evicts a visible transitional bitmap.
  const combinedProtected=new Set<string>(protectedTileKeys);
  for(const req of requests){
   if(!this.tileCache.peek(req.key)){
    const fallback=this.tileCache.findFallback(req.pageIndex,req.tileIndex,req.tileCount,req.layoutSig);
    if(fallback)combinedProtected.add(fallback.key);
   }
  }
  this.tileCache.setProtected(combinedProtected);

  const seen=new Set<string>();
  const pending:PdfTileRequest[]=[];
  for(const req of requests){
   if(seen.has(req.key)||this.tileCache.peek(req.key))continue;
   if(this.activeJob&&this.activeJob.request.key===req.key)continue;
   seen.add(req.key);
   pending.push(req);
  }
  this.queue=pending;

  // Abort in-flight work only when the user jumped well away from that page.
  if(this.activeJob&&!this.retainPages.has(this.activeJob.request.pageIndex)){
   this.activeJob.controller.abort();
   this.activeJob.cancelRender?.();
  }
  this.pumpRender();
 }

 private pumpRender(){
  if(this.disposed||this.activeJob||!this.queue.length)return;
  const request=this.queue.shift()!;
  const controller=new AbortController();
  const job:ActiveRenderJob={request,controller,cancelRender:null};
  this.activeJob=job;

  void this.renderOffscreenTile(job)
   .catch(err=>{
    if(!this.disposed&&err?.name!=='AbortError'&&err?.name!=='RenderingCancelledException'){
     this.callbacks.onError(err);
    }
   })
   .finally(()=>{
    if(this.activeJob===job)this.activeJob=null;
    this.pumpRender();
   });
 }

 private async renderOffscreenTile(job:ActiveRenderJob){
  const {request,controller}=job;
  await this.scheduler.run('foreground',controller.signal,async signal=>{
   if(this.disposed||signal.aborted||this.tileCache.peek(request.key))return;
   const pdfPage=await this.pagePool.acquire(request.pageIndex);
   let task:RenderTask|null=null;
   let canvas:HTMLCanvasElement|null=null;
   try{
    if(this.disposed||signal.aborted)return;
    const natural=pdfPage.getViewport({scale:1});
    this.probedPages.add(request.pageIndex);
    this.callbacks.onDimensions(request.pageIndex,{width:natural.width,height:natural.height});
    const actualRatio=natural.height/Math.max(1,natural.width);
    if(Math.abs(request.expectedRatio-actualRatio)>0.02){
     // Page layout changed from fallback ratio; parent re-queues with true tile geometry.
     return;
    }

    canvas=window.document.createElement('canvas');
    canvas.width=Math.max(1,request.devWidth);
    canvas.height=Math.max(1,request.devHeight);
    const ctx=canvas.getContext('2d');
    if(!ctx)throw new Error('PDF_CANVAS_UNAVAILABLE');

    const liveScale=request.cssWidth/Math.max(1,natural.width);
    const liveDpr=Math.max(0.25,request.devWidth/Math.max(1,request.cssWidth));
    const tileViewport=pdfPage.getViewport({
     scale:liveScale*liveDpr,
     offsetX:0,
     offsetY:-request.devTop,
    });
    task=pdfPage.render({
     canvas,
     canvasContext:ctx,
     viewport:tileViewport,
     background:'#ffffff',
    });
    job.cancelRender=()=>task?.cancel();
    const abortRender=()=>task?.cancel();
    signal.addEventListener('abort',abortRender,{once:true});
    try{
     if(signal.aborted)task.cancel();
     await task.promise;
    }finally{
     signal.removeEventListener('abort',abortRender);
     job.cancelRender=null;
    }
    if(this.disposed||signal.aborted){
     disposeCanvasBuffer(canvas);
     return;
    }
    this.tileCache.put({
     key:request.key,
     pageIndex:request.pageIndex,
     layoutSig:request.layoutSig,
     tileIndex:request.tileIndex,
     tileCount:request.tileCount,
     canvas,
     bytes:canvas.width*canvas.height*4,
    });
    this.callbacks.onPageRendered(request.pageIndex);
    canvas=null;
   }catch(err){
    if(canvas)disposeCanvasBuffer(canvas);
    throw err;
   }finally{
    this.pagePool.release(request.pageIndex);
   }
  });
 }

 dispose(){
  if(this.disposed)return;
  this.disposed=true;
  this.queue=[];
  this.probeQueue=[];
  if(this.activeJob){
   this.activeJob.controller.abort();
   this.activeJob.cancelRender?.();
   this.activeJob=null;
  }
  this.tileCache.dispose();
  this.pagePool.dispose();
 }
}
