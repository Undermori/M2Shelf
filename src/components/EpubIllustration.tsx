import {useEffect,useState} from 'react';
import {useI18n} from '../lib/i18n';
import type {ComicPageCache,PageSize} from '../lib/comicReader';

/** Renders one viewport-scheduled EPUB illustration using the shared two-read, twelve-entry, 128 MiB decoded cache. */
export function EpubIllustration({cache,index,intrinsicSize,readingWidth,readingHeight,paged,failed,onRetry,registerNode}:{cache:ComicPageCache|null;index:number;intrinsicSize?:PageSize;readingWidth?:number;readingHeight?:number;paged?:boolean;failed:boolean;onRetry:(index:number)=>void;registerNode:(index:number,element:HTMLElement|null)=>void}) {
 const {t}=useI18n();
 const [preview,setPreview]=useState(()=>cache?.peek(index));
 useEffect(()=>{
  setPreview(cache?.peek(index));
  if(!cache)return;
  return cache.subscribe(()=>setPreview(cache.peek(index)));
 },[cache,index]);
 const size=cache?.sizes.get(index)??intrinsicSize;
 let boxWidth:number|undefined;
 let boxHeight:number|undefined;
 if(size&&size.width>0&&size.height>0&&readingWidth&&readingWidth>0){
  if(paged&&readingHeight&&readingHeight>0){
   const safeHeight=Math.max(1,readingHeight-4);
   const scale=Math.min(1,readingWidth/size.width,safeHeight/size.height);
   boxWidth=Math.max(1,Math.floor(size.width*scale));
   boxHeight=Math.max(1,Math.floor(size.height*scale));
  }else if(!paged){
   const scale=Math.min(1,readingWidth/size.width);
   boxWidth=Math.max(1,Math.floor(size.width*scale));
   boxHeight=Math.max(1,Math.floor(size.height*scale));
  }
 }
 const activePreview=preview&&cache?.peek(index)?.url===preview.url?preview:undefined;
 const style=boxWidth&&boxHeight
  ?{width:`${boxWidth}px`,height:`${boxHeight}px`}
  :{aspectRatio:size?`${size.width}/${size.height}`:undefined,minHeight:!size?160:undefined};
 return <figure ref={element=>registerNode(index,element)} className="epub-lazy-image" style={style}>{activePreview?<img src={activePreview.url} width={boxWidth??size?.width} height={boxHeight??size?.height} decoding="async" alt={t('ebook.illustration')}/>:failed?<figcaption role="status" data-reader-ui="true">{t('epub.imageError')}<button type="button" onClick={()=>onRetry(index)}>{t('epub.retryImage')}</button></figcaption>:<span role="status" data-reader-ui="true">{t('sidebar.loading')}</span>}</figure>;
}
