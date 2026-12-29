import {menuPoint} from '../lib/menuPoint';
import {useCollection} from '../lib/collectionState';
import {useEffect,useLayoutEffect,useRef,useState,useMemo} from 'react';
import {api} from '../lib/api';
import type {ComicBook} from '../types/comic';
import type {CollectionSort,LibraryRoot,MediaNode,ViewMode} from '../types/media';
import type {LogicalGroup,BookCatalogue} from '../types/catalogue';
import {useI18n} from '../lib/i18n';
import {appendSeriesSuffix,nodeDisplayTitle,errorMessage,naturalCompare} from '../lib/format';
import {matchesMultiTermCjk} from '../lib/cjkMatch';
import {PosterGrid} from './PosterGrid';
import {MediaCard} from './MediaCard';
import {BookPosterCard} from './BookPosterCard';
import {ContextMenu,type NodeAction} from './ContextMenu';
import {ComicDetailPage,LogicalBookDetail} from '../pages/ComicDetailPage';
import {BookContextMenu,SourceContextMenu} from './BookContextMenu';
import {EmptyState} from './EmptyState';
import {LoadingState} from './LoadingState';
import {bookCollectionEntries} from '../lib/bookCollection';
import {NavigationStage,type NavigationDirection} from './NavigationStage';

type Destination={category:string;group:string|null};
export type SmartPresentation={title:string;path:string;count:number;totalCount:number;detail:boolean;nodes:MediaNode[];visibleNodes:MediaNode[];back:()=>void;home:()=>void};
const destinations=new Map<number,Destination>();
function historyDestination(root:number):Destination|undefined {const value=window.history.state?.smartMixed;return value?.root===root&&typeof value.destination?.category==='string'&&(value.destination.group===null||typeof value.destination.group==='string')?value.destination:undefined;}
type Props={root:LibraryRoot;sort:CollectionSort;filter:string;tagFilterId:number|null;viewMode:ViewMode;coverRevision:number;onRead:(book:ComicBook,list?:ComicBook[])=>void;onPresentation:(value:SmartPresentation)=>void;onOpenNode:(node:MediaNode)=>void;onNodeAction?:(action:NodeAction,node:MediaNode)=>void;onBangumi:(node:MediaNode)=>void;onRetryCover:(node:MediaNode,failed?:boolean)=>void;editMode:boolean;selectedNodeIds:ReadonlySet<number>;onSelect:(node:MediaNode)=>void;fallback:React.ReactNode};

/** Data projection only: the existing Browse toolbar, PosterGrid, MediaCard and book detail render it. */
export function SmartMixedBrowser({root,sort,filter,tagFilterId,viewMode,coverRevision,onRead,onPresentation,onOpenNode,onNodeAction,onBangumi,onRetryCover,editMode,selectedNodeIds,onSelect,fallback}:Props) {
 const collection=useCollection();const stateFilter=collection?.filters[`library:${root.id}`]??'';
 const {language,t}=useI18n();const [catalogue,setCatalogue]=useState<BookCatalogue|null>(null);const [error,setError]=useState('');
 const [destination,setDestination]=useState(()=>historyDestination(root.id)??destinations.get(root.id)??{category:'',group:null});
 const [navDirection,setNavDirection]=useState<NavigationDirection>('section');
 const historyDepth=useRef<number>(window.history.state?.smartMixed?.root===root.id?window.history.state.smartMixed.depth??0:0);
 const [menu,setMenu]=useState<{x:number;y:number;path:string;node?:MediaNode|null;book?:ComicBook}|null>(null);
 const generation=useRef(0),pendingScroll=useRef<number|null>(null);
 const load=async()=>{const request=++generation.current;try{const next=await api.getBookCatalogue(root.id);if(request===generation.current){setCatalogue(next);setError('');}}catch(e){if(request===generation.current)setError(errorMessage(e));}};
 useEffect(()=>{setDestination(historyDestination(root.id)??destinations.get(root.id)??{category:'',group:null});historyDepth.current=window.history.state?.smartMixed?.root===root.id?window.history.state.smartMixed.depth??0:0;setCatalogue(null);void load();return()=>{generation.current++;};},[root.id,coverRevision]);
 const navigate=(next:Destination,record=true)=>{const state=window.history.state;destinations.set(root.id,next);pendingScroll.current=0;
  const ancestor=!next.group&&((next.category===destination.category&&!!destination.group)||(!next.category&&!!destination.category)||destination.category.startsWith(`${next.category}/`));
  setNavDirection(!record||ancestor?'backward':'forward');
  if(state?.m2ShelfNavigation){const previous=state.smartMixed?.root===root.id?state.smartMixed:{root:root.id,destination,depth:0};if(record)window.history.replaceState({...state,smartMixed:{...previous,scrollTop:document.querySelector('.content-scroll')?.scrollTop??0}},'');historyDepth.current=record?(previous.depth??0)+1:0;window.history[record?'pushState':'replaceState']({...state,smartMixed:{root:root.id,destination:next,depth:historyDepth.current,scrollTop:0}},'');}setDestination(next);};
 const localBack=()=>{if(window.history.state?.smartMixed?.root===root.id&&window.history.state.smartMixed.depth>0)window.history.back();else navigate({category:destination.group?destination.category:destination.category.split('/').slice(0,-1).join('/'),group:null},false);};
 useEffect(()=>{const back=(event:Event)=>{if(!destination.category&&!destination.group)return;event.preventDefault();localBack();};const pop=()=>{const next=historyDestination(root.id);if(next){const depth=window.history.state.smartMixed.depth??0;setNavDirection(depth<historyDepth.current?'backward':'forward');historyDepth.current=depth;pendingScroll.current=window.history.state.smartMixed.scrollTop??0;destinations.set(root.id,next);setDestination(next);}};window.addEventListener('m2shelf-logical-back',back);window.addEventListener('popstate',pop);return()=>{window.removeEventListener('m2shelf-logical-back',back);window.removeEventListener('popstate',pop);};},[destination,root.id]);
 useLayoutEffect(()=>{if(!catalogue||pendingScroll.current===null)return;const scroll=document.querySelector('.content-scroll');if(scroll)scroll.scrollTop=pendingScroll.current;pendingScroll.current=null;},[destination,catalogue]);
 useEffect(()=>{if(!menu)return;const close=()=>setMenu(null);const key=(e:KeyboardEvent)=>{if(!e.defaultPrevented&&!e.isComposing&&!document.querySelector('dialog[open]')&&e.key==='Escape')close();};window.addEventListener('pointerdown',close);window.addEventListener('keydown',key);return()=>{window.removeEventListener('pointerdown',close);window.removeEventListener('keydown',key);};},[menu]);

 const group=catalogue?.groups.find(g=>g.id===destination.group);
 function relative(book:ComicBook){const base=root.path.replaceAll('\\','/').replace(/\/$/,'')+'/';const path=book.sourcePath?.replaceAll('\\','/');return path?.toLowerCase().startsWith(base.toLowerCase())?path.slice(base.length):book.displayName;}
 const title=(g:LogicalGroup)=>g.coverNode?nodeDisplayTitle(g.coverNode,language):g.kind==='SERIES'?appendSeriesSuffix(g.title,language):g.title;
 const tagScope=`library:${root.id}`;
 const match=(name:string,node?:MediaNode|null)=>matchesMultiTermCjk([name,node?.displayName,node?.folderName,...(node?.userTags.map(t=>t.name)??[])],filter,language)&&(collection?collection.matchesTags(node,tagFilterId,tagScope):(tagFilterId===null||!!node?.userTags.some(tag=>tag.id===tagFilterId)));
 const candidates=useMemo(()=>catalogue?bookCollectionEntries(root,catalogue,destination.category).map(entry=>({...entry,name:entry.node?nodeDisplayTitle(entry.node,language):entry.group?.kind==='SERIES'?appendSeriesSuffix(entry.name,language):entry.name})):[],[catalogue,root,destination.category,language]);
 const entries=candidates.filter(e=>match(e.name,e.node)&&(!collection||collection.matches(e.group?e.group.books.map(book=>({kind:"BOOK" as const,id:book.id})):e.node?collection.nodeTargets(e.node):[],stateFilter)));
 entries.sort((a,b)=>{if(sort.startsWith('release-')){const left=a.node?Date.parse((a.node.tmdbBinding?.active?a.node.tmdbBinding.movie.releaseDate:null)||a.node.binding?.providerDate||''):NaN;const right=b.node?Date.parse((b.node.tmdbBinding?.active?b.node.tmdbBinding.movie.releaseDate:null)||b.node.binding?.providerDate||''):NaN;if(Number.isFinite(left)||Number.isFinite(right)){if(!Number.isFinite(left))return 1;if(!Number.isFinite(right))return -1;if(left!==right)return sort.endsWith('-asc')?left-right:right-left;}return naturalCompare(a.name,b.name);}let value=naturalCompare(a.name,b.name);if(!sort.startsWith('title-')){const stamp=(e:typeof a)=>e.group?Math.max(...e.group.books.map(book=>sort.startsWith('added-')?book.id:Date.parse(sort.startsWith('watched-')?book.progress?.lastReadAt??'':book.modifiedAt)||0)):Date.parse(e.node?.updatedAt??'')||0;value=stamp(a)-stamp(b);}return sort.endsWith('-desc')?-value:value;});
 const nodeKey=candidates.filter(e=>e.node).map(e=>e.node!.id).join(',');
 useLayoutEffect(()=>onPresentation({title:group?title(group):destination.category.split('/').pop()||root.displayName,path:destination.category?root.path+'/'+destination.category:root.path,count:group?.books.length??entries.length,totalCount:candidates.length,detail:!!group,nodes:candidates.flatMap(e=>e.node?[e.node]:[]),visibleNodes:entries.flatMap(e=>e.node?[e.node]:[]),back:localBack,home:()=>navigate({category:'',group:null})}),[destination,catalogue,entries.length,nodeKey,entries.map(e=>e.node?.id??e.group?.id).join(','),language,root.displayName]);
 const menuAt=(event:React.MouseEvent,path:string,node?:MediaNode|null,book?:ComicBook)=>{event.preventDefault();setMenu({...menuPoint(event),path,node,book});};

 const open=(entry:typeof entries[number])=>{if(!entry.group)navigate({category:entry.path,group:null});else if(entry.group.kind==='WORK'&&entry.group.books.length===1)onRead(entry.group.books[0]);else navigate({...destination,group:entry.group.id});};
 const node=group?.coverNode;
 return <div className="smart-catalogue">
  <NavigationStage navigationKey={`${root.id}:${JSON.stringify(destination)}`} direction={navDirection}>
  {error&&<div className="inline-error" role="alert">{error}<button type="button" onClick={()=>void load()}>{t('common.retry')}</button></div>}
  {!catalogue&&!error?<LoadingState/>:!catalogue?fallback:group?node?<ComicDetailPage detail={{node,binding:node.binding??null,children:[],mediaFiles:[],resourceFiles:[],breadcrumbs:[{id:node.id,displayName:nodeDisplayTitle(node,language)}],comicBooks:group.books}} loading={false} rootLabel={root.displayName} onRoot={()=>navigate({category:'',group:null})} onBreadcrumb={()=>localBack()} onBack={localBack} onReadComic={onRead} onBookMenu={(event,book)=>menuAt(event,relative(book),null,book)} coverRevision={coverRevision} onBangumi={()=>onBangumi(node)} onBangumiNode={onBangumi} onRetryCover={failed=>onRetryCover(node,failed)} onRetryCoverNode={onRetryCover} onClearBangumi={()=>onNodeAction?.('clear-bangumi',node)} onOpenBangumi={()=>void api.openBangumiSubject(node.id)} onReveal={()=>onNodeAction?.('explorer',node)} onMenu={event=>menuAt(event,group.relativePath,node)} onOpenChild={onOpenNode} onOpenResource={()=>undefined} onRevealResource={()=>undefined} onPlay={()=>undefined} onRevealMedia={()=>undefined}/>:<LogicalBookDetail group={group} root={root} revision={coverRevision} onBack={localBack} onRoot={()=>navigate({category:'',group:null})} onRead={onRead} onBookMenu={(event,book)=>menuAt(event,relative(book),null,book)} onMenu={event=>menuAt(event,group.relativePath)}/>:entries.length===0?<EmptyState compact icon={filter.trim()||tagFilterId!==null?'search':'folder'} title={t(filter.trim()||tagFilterId!==null?'browse.noMatch':'browse.empty')} description={t(filter.trim()||tagFilterId!==null?'browse.noMatchDescription':'browse.emptyFolderDescription')}/>:<PosterGrid nodes={[]} viewMode={viewMode} onOpen={onOpenNode} onMenu={()=>undefined} onBangumi={onBangumi} onRetryCover={onRetryCover} coverRevision={coverRevision}>
   {entries.map(entry=>entry.node?<MediaCard key={entry.group?.id??entry.path} node={entry.node} viewMode={viewMode} onOpen={()=>open(entry)} onMenu={event=>menuAt(event,entry.path,entry.node,entry.group?.books[0])} onBangumi={onBangumi} onRetryCover={onRetryCover} coverRevision={coverRevision} editMode={editMode} selected={selectedNodeIds.has(entry.node.id)} onSelect={onSelect}/>:entry.group?<BookPosterCard key={entry.group.id} book={entry.group.books[0]} books={entry.group.books} title={entry.name} count={entry.group.books.length} series={entry.group.kind==='SERIES'} root={root} viewMode={viewMode} revision={coverRevision} onOpen={()=>open(entry)} onMenu={event=>menuAt(event,entry.path,null,entry.group?.kind==='WORK'&&entry.group.books.length===1?entry.group.books[0]:undefined)} editMode={editMode}/>:null)}
  </PosterGrid>}
  </NavigationStage>
  {menu?.node?<ContextMenu node={menu.node} x={menu.x} y={menu.y} onClose={()=>setMenu(null)} onAction={(value,current)=>onNodeAction?.(value,current)}/>:menu&&menu.book?<BookContextMenu book={menu.book} x={menu.x} y={menu.y} onClose={()=>setMenu(null)} onReveal={book=>void api.revealComicBook(book.id).catch(e=>setError(errorMessage(e)))}/>:menu&&<SourceContextMenu title={menu.path.split('/').pop()??root.displayName} x={menu.x} y={menu.y} onClose={()=>setMenu(null)} onOpen={()=>{const group=catalogue?.groups.find(g=>g.relativePath===menu.path);navigate(group?{category:destination.category,group:group.id}:{category:menu.path,group:null});}}/>}

 </div>;
}
