import { createElement, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {ComicPageCache} from '../lib/comicReader';
import {api} from '../lib/api';
import {EpubIllustration} from './EpubIllustration';
import { useI18n } from "../lib/i18n";
import type {TextReaderSettings} from '../types/textReader';
import type {BookHighlight} from '../types/comic';

export type EpubRun = { text: string; bold?: boolean; italic?: boolean; superscript?: boolean; subscript?: boolean };
export type EpubBlock = {kind:'anchor';id:string} | { kind: "text"; text: string; tag?: string; runs?: EpubRun[] } | { kind: "image"; data_url: string } | {kind:'imageReference';locator:string;size:number;crc32:number;width?:number;height?:number};
const tags = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "li"]);
export const isLocalBookImage = (value: string) => /^data:image\/(?:png|jpeg|gif|webp|avif|bmp);base64,/.test(value);

/** Only application-selected text elements and validated local raster images reach React. */
export function EpubContent({ blocks, zoom, height, settings, columnWidth, readingWidth, screen, source, onLayout,highlight,userHighlights,onClickHighlight }: { blocks: EpubBlock[]; zoom: number; height: number; settings?: TextReaderSettings; columnWidth?: number; readingWidth?: number; screen?: number; source?:{bookId:number;chapter:number;revision:string};onLayout?:()=>void;highlight?:{blockIndex:number;start:number;end:number;current?:boolean}[];userHighlights?:readonly BookHighlight[];onClickHighlight?:(highlight:BookHighlight,rect:DOMRect)=>void }) {
  const { t } = useI18n();
  const articleRef=useRef<HTMLElement>(null);
  const nodesRef=useRef(new Map<number,HTMLElement>());
  const cacheRef=useRef<ComicPageCache|null>(null);
  const failedRef=useRef(new Set<number>());
  const [,setFailedVersion]=useState(0);
  const [cache,setCache]=useState<ComicPageCache|null>(null);
  const onLayoutRef=useRef(onLayout);onLayoutRef.current=onLayout;
  const syncFrameRef=useRef<number|null>(null);
  const imageRefs=useMemo(()=>blocks.flatMap((block,index)=>block.kind==='imageReference'?[index]:[]),[blocks]);
  const paged=settings?.mode==='PAGED';

  const syncWindow=useCallback(()=>{
    const currentCache=cacheRef.current;
    const articleEl=articleRef.current;
    if(!currentCache||!articleEl||!imageRefs.length)return;
    const viewportEl=paged?articleEl.closest('.text-page-frame'):articleEl.closest('.reader-viewport');
    const viewRect=viewportEl?.getBoundingClientRect();
    const rects=new Map<number,DOMRect>();
    for(const index of imageRefs){
      const node=nodesRef.current.get(index);
      if(node)rects.set(index,node.getBoundingClientRect());
    }
    let visible:number[]=[];
    const ahead:{idx:number;dist:number}[]=[];
    const behind:{idx:number;dist:number}[]=[];
    if(!viewRect||(viewRect.width<=0&&viewRect.height<=0)){
      visible=imageRefs.slice(0,10);
    }else if(paged){
      const viewW=Math.max(200,viewRect.width);
      const visLeft=viewRect.left+2,visRight=viewRect.right-2;
      const aheadLimit=viewRect.right+Math.max(600,viewW*1.35);
      const behindLimit=viewRect.left-Math.max(360,viewW*0.75);
      for(const idx of imageRefs){
        const r=rects.get(idx);if(!r)continue;
        if(r.right>visLeft&&r.left<visRight)visible.push(idx);
        else if(r.left>=visRight&&r.left<=aheadLimit)ahead.push({idx,dist:r.left-visRight});
        else if(r.right<=visLeft&&r.right>=behindLimit)behind.push({idx,dist:visLeft-r.right});
      }
      if(!visible.length&&!ahead.length&&!behind.length){
        const centerX=(viewRect.left+viewRect.right)/2;
        const nearest=[...rects.entries()].map(([idx,r])=>({idx,dist:Math.abs((r.left+r.right)/2-centerX)})).sort((a,b)=>a.dist-b.dist).slice(0,4);
        ahead.push(...nearest);
      }
    }else{
      const viewH=Math.max(200,viewRect.height);
      const visTop=viewRect.top-64,visBottom=viewRect.bottom+64;
      const aheadLimit=viewRect.bottom+Math.max(900,viewH*1.6);
      const behindLimit=viewRect.top-Math.max(480,viewH*0.8);
      for(const idx of imageRefs){
        const r=rects.get(idx);if(!r)continue;
        if(r.bottom>=visTop&&r.top<=visBottom)visible.push(idx);
        else if(r.top>visBottom&&r.top<=aheadLimit)ahead.push({idx,dist:r.top-visBottom});
        else if(r.bottom<visTop&&r.bottom>=behindLimit)behind.push({idx,dist:visTop-r.bottom});
      }
      if(!visible.length&&!ahead.length&&!behind.length){
        const centerY=(viewRect.top+viewRect.bottom)/2;
        const nearest=[...rects.entries()].map(([idx,r])=>({idx,dist:Math.abs((r.top+r.bottom)/2-centerY)})).sort((a,b)=>a.dist-b.dist).slice(0,4);
        ahead.push(...nearest);
      }
    }
    ahead.sort((a,b)=>a.dist-b.dist);
    behind.sort((a,b)=>a.dist-b.dist);
    const protectedSet=new Set(visible.slice(0,10));
    const maxWindow=Math.min(12,Math.max(10,visible.length));
    const demandList:number[]=[];
    const seen=new Set<number>();
    for(const idx of [...visible,...ahead.map(x=>x.idx),...behind.map(x=>x.idx)]){
      if(seen.has(idx))continue;
      seen.add(idx);
      demandList.push(idx);
      if(demandList.length>=maxWindow)break;
    }
    currentCache.retain(protectedSet);
    currentCache.demand(new Set(demandList));
    for(const idx of demandList){
      if(currentCache.peek(idx)||currentCache.isPending(idx)||failedRef.current.has(idx))continue;
      const hadSize=currentCache.sizes.has(idx);
      const prevSize=currentCache.sizes.get(idx);
      void currentCache.load(idx).then(value=>{
        if(cacheRef.current!==currentCache)return;
        if(value&&(!hadSize||!prevSize||Math.abs(prevSize.width*value.height-prevSize.height*value.width)>Math.max(value.width,value.height)))onLayoutRef.current?.();
        scheduleSyncRef.current();
      }).catch(()=>{
        if(cacheRef.current!==currentCache)return;
        failedRef.current.add(idx);
        setFailedVersion(v=>v+1);
        scheduleSyncRef.current();
      });
    }
  },[imageRefs,paged]);

  const scheduleSync=useCallback(()=>{
    if(syncFrameRef.current!==null)return;
    syncFrameRef.current=requestAnimationFrame(()=>{
      syncFrameRef.current=null;
      syncWindow();
    });
  },[syncWindow]);
  const scheduleSyncRef=useRef(scheduleSync);
  scheduleSyncRef.current=scheduleSync;

  useEffect(()=>{
    failedRef.current.clear();
    setFailedVersion(0);
    if(!source||!imageRefs.length){cacheRef.current=null;setCache(null);return;}
    const next=new ComicPageCache(
      source.bookId,
      blocks.map((_,pageIndex)=>({pageIndex,pageName:''})),
      ()=>{if(cacheRef.current===next)scheduleSyncRef.current();},
      (_book,index)=>api.readEpubIllustration(source.bookId,source.chapter,source.revision,index),
    );
    blocks.forEach((block,index)=>{
      if(block.kind==='imageReference'&&block.width&&block.height)next.seedSize(index,{width:block.width,height:block.height});
    });
    cacheRef.current=next;
    setCache(next);
    onLayoutRef.current?.();
    return()=>{
      if(syncFrameRef.current!==null){cancelAnimationFrame(syncFrameRef.current);syncFrameRef.current=null;}
      if(cacheRef.current===next)cacheRef.current=null;
      next.dispose();
    };
  },[blocks,imageRefs.length,source?.bookId,source?.chapter,source?.revision]);

  useEffect(()=>{
    if(!cache||!imageRefs.length)return;
    scheduleSync();
    const articleEl=articleRef.current;if(!articleEl)return;
    const viewportEl=articleEl.closest('.reader-viewport');
    const frameEl=articleEl.closest('.text-page-frame');
    const onScroll=()=>scheduleSync();
    viewportEl?.addEventListener('scroll',onScroll,{passive:true});
    frameEl?.addEventListener('scroll',onScroll,{passive:true});
    const observer=typeof ResizeObserver!=='undefined'?new ResizeObserver(()=>scheduleSync()):null;
    if(viewportEl&&observer)observer.observe(viewportEl);
    if(frameEl&&observer)observer.observe(frameEl);
    return()=>{
      viewportEl?.removeEventListener('scroll',onScroll);
      frameEl?.removeEventListener('scroll',onScroll);
      observer?.disconnect();
    };
  },[cache,imageRefs,paged,screen,readingWidth,height,scheduleSync]);

  const registerNode=useCallback((index:number,element:HTMLElement|null)=>{
    if(element)nodesRef.current.set(index,element);
    else nodesRef.current.delete(index);
  },[]);

  const retryImage=useCallback((index:number)=>{
    failedRef.current.delete(index);
    setFailedVersion(v=>v+1);
    scheduleSync();
  },[scheduleSync]);

  const effectiveReadingWidth=readingWidth??columnWidth;
  const contentBlocks=blocks.filter(block=>block.kind!=='anchor');
  const illustrated = contentBlocks.length > 0 && contentBlocks.every(block => block.kind === "image"||block.kind==='imageReference');
  const fallbackFont = settings?.fontFamily === 'SERIF' ? '"Yu Mincho", "SimSun", Georgia, serif' : settings?.fontFamily === 'MONO' ? 'Consolas, "MS Gothic", monospace' : 'var(--font-ui)';
  const safeCustomFont = settings?.customFontFamily?.trim().replace(/[;{}'"\\<>]/g, '');
  const font = safeCustomFont ? `"${safeCustomFont}", ${fallbackFont}` : fallbackFont;
  const verticalRl = settings?.writingMode === 'VERTICAL_RL' && !illustrated;
  return <article ref={articleRef} onClick={event=>{if(!onClickHighlight||!userHighlights?.length)return;const sel=typeof window!=='undefined'?window.getSelection?.():null;if(sel&&!sel.isCollapsed)return;const mark=(event.target as HTMLElement|null)?.closest<HTMLElement>('mark.book-user-highlight[data-highlight-id]');if(!mark)return;const id=Number(mark.dataset.highlightId);const found=userHighlights.find(item=>item.id===id);if(!found)return;event.stopPropagation();onClickHighlight(found,mark.getBoundingClientRect());}} className={`epub-chapter${illustrated ? " is-illustration" : ""}${settings ? ` text-content${paged ? ' is-paged' : ''}${verticalRl ? ' is-vertical-rl' : ''}` : ''}`} style={{ fontSize: `${settings?.fontSize ?? 18 * zoom}px`, "--reading-height": `${height}px`, ...(settings ? {fontFamily: font, fontWeight: settings.fontWeight, fontStyle: settings.italic ? 'italic' : 'normal', textAlign: settings.alignment, lineHeight: settings.lineHeight, letterSpacing: `${settings.letterSpacing}em`, wordSpacing: `${settings.wordSpacing}em`, '--paragraph-spacing': `${settings.paragraphSpacing}em`, height: paged || verticalRl ? height : undefined, columnWidth: paged && !verticalRl ? columnWidth : undefined} : {}) } as React.CSSProperties}>
    {blocks.map((block, index) => {
      if(block.kind==='anchor')return <span key={index} data-book-anchor={block.id} data-book-block={index}/>;
      if(block.kind==='imageReference')return source?<div className="epub-image-block" data-book-block={index} key={index}><EpubIllustration cache={cache} index={index} intrinsicSize={block.width&&block.height?{width:block.width,height:block.height}:undefined} readingWidth={effectiveReadingWidth} readingHeight={height} paged={paged} failed={failedRef.current.has(index)} onRetry={retryImage} registerNode={registerNode}/></div>:null;
      if (block.kind === "image") return isLocalBookImage(block.data_url)
        ? <img data-book-block={index} key={index} src={block.data_url} alt={t("ebook.illustration")} onLoad={onLayout}/> : null;
      const tag = tags.has(block.tag ?? "") ? block.tag! : "p";
      const searchRanges=highlight?.filter(h=>h.blockIndex===index)??[];
      const savedRanges=(userHighlights??[]).filter(h=>h.blockIndex===index&&h.endOffset>h.startOffset).map(h=>({start:h.startOffset,end:h.endOffset,color:h.color,id:h.id}));
      const marked=(text:string,base=0):ReactNode=>{if(!searchRanges.length&&!savedRanges.length)return text;const points=new Set([0,text.length]);for(const r of searchRanges){points.add(Math.max(0,Math.min(text.length,r.start-base)));points.add(Math.max(0,Math.min(text.length,r.end-base)));}for(const r of savedRanges){points.add(Math.max(0,Math.min(text.length,r.start-base)));points.add(Math.max(0,Math.min(text.length,r.end-base)));}const offsets=[...points].sort((a,b)=>a-b);return offsets.slice(0,-1).map((start,i)=>{const end=offsets[i+1];const sMatch=searchRanges.find(r=>r.start<base+end&&r.end>base+start);const uMatch=savedRanges.find(r=>r.start<base+end&&r.end>base+start);if(sMatch)return <mark className={sMatch.current?'book-search-current':'book-search-match'} key={start}>{text.slice(start,end)}</mark>;if(uMatch)return <mark className={`book-user-highlight hl-${uMatch.color}`} data-highlight-id={uMatch.id} key={start}>{text.slice(start,end)}</mark>;return text.slice(start,end);});};
      let runOffset=0;
      const content = block.runs?.length ? block.runs.map((run, key) => {
        let child: ReactNode = marked(run.text,runOffset);runOffset+=run.text.length;
        if (run.bold) child = <strong>{child}</strong>;
        if (run.italic) child = <em>{child}</em>;
        if (run.superscript) child = <sup>{child}</sup>;
        if (run.subscript) child = <sub>{child}</sub>;
        return <span key={key}>{child}</span>;
      }) : marked(block.text);
      return createElement(tag === "li" ? "p" : tag, { key: index, 'data-book-block':index, className: tag === "li" ? "epub-list-item" : undefined }, content);
    })}
  </article>;
}
