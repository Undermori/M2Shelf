// @vitest-environment jsdom
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import {PdfPageScheduler} from './pageThumbnails';
import {makePdfTileKey,PdfRenderEngine,type PdfTileRequest} from './pdfRenderEngine';

function tileReq(pageIndex:number,tileIndex=0,tileCount=1,devWidth=800,devHeight=2048):PdfTileRequest {
 const totalH=devHeight*tileCount;
 const devTop=tileIndex*devHeight;
 return {
  key:makePdfTileKey(pageIndex,devWidth,totalH,tileIndex,devTop,devHeight),
  pageIndex,
  layoutSig:`${devWidth}x${totalH}`,
  tileIndex,
  tileCount,
  cssWidth:devWidth,
  cssHeight:totalH,
  tileCssHeight:devHeight,
  devWidth,
  devHeight,
  devTop,
  scale:1,
  effectiveDpr:1,
  expectedRatio:totalH/devWidth,
 };
}

describe('PdfRenderEngine offscreen bitmap cache & queue resilience',()=>{
 let origGetContext:typeof HTMLCanvasElement.prototype.getContext;

 beforeEach(()=>{
  origGetContext=HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext=(()=>({}) as never);
 });

 afterEach(()=>{
  HTMLCanvasElement.prototype.getContext=origGetContext;
 });

 it('keeps in-flight tile renders alive during adjacent scroll reordering (no blanking loop)',async()=>{
  let resolveRender!:()=>void;
  let cancelled=0;
  const cleanupSpy=vi.fn();
  const mockDoc={
   numPages:5,
   getPage:vi.fn(async()=>({
    getViewport:({scale,offsetY=0}:{scale:number;offsetY?:number})=>({width:800*scale,height:2048*scale,scale,offsetY}),
    render:()=>{
     return {
      promise:new Promise<void>(r=>{resolveRender=r;}),
      cancel:()=>{cancelled+=1;},
     };
    },
    cleanup:cleanupSpy,
   })),
  } as unknown as PDFDocumentProxy;

  const scheduler=new PdfPageScheduler();
  const rendered=vi.fn();
  const engine=new PdfRenderEngine(mockDoc,scheduler,{
   onDimensions:vi.fn(),
   onPageRendered:rendered,
   onError:vi.fn(),
  });

  const req0=tileReq(0);
  const req1=tileReq(1);
  engine.updateDemand([req0],new Set([0,1]),new Set([req0.key]));
  await new Promise(r=>setTimeout(r,20));

  // Scroll slightly forward: page 0 is still inside retainPages, so active job must NOT be cancelled.
  engine.updateDemand([req1,req0],new Set([0,1,2]),new Set([req1.key,req0.key]));
  expect(cancelled).toBe(0);

  resolveRender();
  await new Promise(r=>setTimeout(r,30));
  expect(engine.tileCache.peek(req0.key)).toBeTruthy();
  expect(rendered).toHaveBeenCalledWith(0);

  engine.dispose();
  scheduler.dispose();
 });

 it('reuses one decoded PDFPageProxy across multiple tiles of a tall webtoon page without cleanup between slices',async()=>{
  const cleanupSpy=vi.fn();
  const getPageSpy=vi.fn(async()=>({
   getViewport:({scale,offsetY=0}:{scale:number;offsetY?:number})=>({width:900*scale,height:6144*scale,scale,offsetY}),
   render:()=>({promise:Promise.resolve(),cancel:()=>{}}),
   cleanup:cleanupSpy,
  }));
  const mockDoc={numPages:1,getPage:getPageSpy} as unknown as PDFDocumentProxy;
  const scheduler=new PdfPageScheduler();
  const engine=new PdfRenderEngine(mockDoc,scheduler,{
   onDimensions:vi.fn(),
   onPageRendered:vi.fn(),
   onError:vi.fn(),
  });

  const tiles=[0,1,2].map(i=>tileReq(0,i,3,900,2048));
  engine.updateDemand(tiles,new Set([0]),new Set(tiles.map(t=>t.key)));

  await vi.waitFor(()=>{
   expect(tiles.every(t=>Boolean(engine.tileCache.peek(t.key)))).toBe(true);
  });
  expect(getPageSpy).toHaveBeenCalledTimes(1);
  expect(cleanupSpy).not.toHaveBeenCalled();

  // Zoom to a new scale: findFallback locates matching previous-scale canvases while new ones render.
  const zoomedTile0=tileReq(0,0,3,1200,2048);
  expect(engine.tileCache.findFallback(0,0,3,zoomedTile0.layoutSig)?.key).toBe(tiles[0].key);

  engine.dispose();
  scheduler.dispose();
 });
});
