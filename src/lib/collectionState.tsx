import {createContext,useCallback,useContext,useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {api,desktopAvailable} from './api';
import {errorMessage} from './format';
import type {CollectionSnapshot,CollectionStatus,CollectionTarget} from '../types/collection';
import type {MediaNode} from '../types/media';
import {Select} from '../components/Select';
import {useI18n} from './i18n';

type Filter=''|'UNSET'|CollectionStatus;
export type MultiTagMode='AND'|'OR';
export interface MultiTagFilter { include:number[]; exclude:number[]; mode:MultiTagMode; }
const EMPTY_MULTI_TAG:MultiTagFilter={include:[],exclude:[],mode:'AND'};
const values=['WANT','IN_PROGRESS','COMPLETED','PAUSED','DROPPED'] as const;
const key=(target:CollectionTarget)=>`${target.kind}:${target.id}`;
interface CollectionContext {
 ready:boolean;failed:boolean;busy:boolean;refresh:()=>Promise<void>;
 get:(target:CollectionTarget)=>CollectionStatus|undefined;
 set:(target:CollectionTarget,value:CollectionStatus|null)=>Promise<void>;
 unbound:Record<string,boolean>;filterUnbound:(scope:string,value:boolean)=>void; filters:Record<string,Filter>;filter:(scope:string,value:Filter)=>void;
 multiTags:Record<string,MultiTagFilter>;
 cycleMultiTag:(scope:string,tagId:number,forceExclude?:boolean)=>void;
 setMultiTagMode:(scope:string,mode:MultiTagMode)=>void;
 clearMultiTags:(scope:string)=>void;
 matchesTags:(node:MediaNode|null|undefined,singleTagId:number|null,scope:string)=>boolean;
 activeMultiTagCount:(nodes:readonly MediaNode[],scope:string)=>number;
 matches:(targets:CollectionTarget[],value:Filter)=>boolean;
 nodeTargets:(node:MediaNode)=>CollectionTarget[];
}
const Context=createContext<CollectionContext|null>(null);
export const useCollection=()=>useContext(Context);
export function CollectionStateProvider({children}:{children:ReactNode}) {
 const [snapshot,setSnapshot]=useState<CollectionSnapshot>({entries:[],bookMemberships:[],nodeMemberships:[]});const [ready,setReady]=useState(!desktopAvailable),[busy,setBusy]=useState(false),[filters,setFilters]=useState<Record<string,Filter>>({});
 const [unbound,setUnbound]=useState<Record<string,boolean>>({});
 const [multiTags,setMultiTags]=useState<Record<string,MultiTagFilter>>({});
 const generation=useRef(0),mutating=useRef(false);const [failed,setFailed]=useState(false);
 const refresh=useCallback(async()=>{const token=++generation.current;if(!desktopAvailable)return;try{const next=await api.collectionStatuses();if(token===generation.current){setSnapshot(next);setReady(true);setFailed(false);}}catch{if(token===generation.current){setReady(false);setFailed(true);}}},[]);
 useEffect(()=>{void refresh();return()=>{generation.current++;};},[refresh]);
 const map=useMemo(()=>new Map(snapshot.entries.map(entry=>[key(entry.target),entry.state])),[snapshot]);
 const books=useMemo(()=>new Map(snapshot.bookMemberships.map(entry=>[entry.nodeId,entry.bookIds])),[snapshot]);
 const nodes=useMemo(()=>new Map(snapshot.nodeMemberships.map(entry=>[entry.nodeId,entry.nodeIds])),[snapshot]);
 const set=useCallback(async(target:CollectionTarget,value:CollectionStatus|null)=>{if(mutating.current)return;mutating.current=true;generation.current++;setBusy(true);try{await api.setCollectionStatus(target,value);await refresh();}finally{mutating.current=false;setBusy(false);}},[refresh]);
 const cycleMultiTag=useCallback((scope:string,tagId:number,forceExclude=false)=>{
  setMultiTags(previous=>{
   const cur=previous[scope]??EMPTY_MULTI_TAG;
   const isInc=cur.include.includes(tagId);
   const isExc=cur.exclude.includes(tagId);
   let include=cur.include.filter(id=>id!==tagId);
   let exclude=cur.exclude.filter(id=>id!==tagId);
   if(forceExclude){
    if(!isExc)exclude=[...exclude,tagId];
   }else if(!isInc&&!isExc){
    include=[...include,tagId];
   }else if(isInc){
    exclude=[...exclude,tagId];
   }
   return {...previous,[scope]:{...cur,include,exclude}};
  });
 },[]);
 const setMultiTagMode=useCallback((scope:string,mode:MultiTagMode)=>{
  setMultiTags(previous=>({...previous,[scope]:{...(previous[scope]??EMPTY_MULTI_TAG),mode}}));
 },[]);
 const clearMultiTags=useCallback((scope:string)=>{
  setMultiTags(previous=>{if(!previous[scope])return previous;const next={...previous};delete next[scope];return next;});
 },[]);
 const matchesTags=useCallback((node:MediaNode|null|undefined,singleTagId:number|null,scope:string)=>{
  const multi=multiTags[scope];
  const hasMulti=Boolean(multi&&(multi.include.length>0||multi.exclude.length>0));
  if(singleTagId==null&&!hasMulti)return true;
  if(!node)return false;
  const ids=new Set(node.userTags.map(tag=>tag.id));
  if(singleTagId!=null&&!ids.has(singleTagId))return false;
  if(!multi)return true;
  if(multi.exclude.some(id=>ids.has(id)))return false;
  if(multi.include.length===0)return true;
  return multi.mode==='AND'?multi.include.every(id=>ids.has(id)):multi.include.some(id=>ids.has(id));
 },[multiTags]);
 const activeMultiTagCount=useCallback((list:readonly MediaNode[],scope:string)=>{
  const multi=multiTags[scope];
  if(!multi)return 0;
  const valid=new Set<number>();
  for(const item of list)for(const tag of item.userTags)valid.add(tag.id);
  return multi.include.filter(id=>valid.has(id)).length+multi.exclude.filter(id=>valid.has(id)).length;
 },[multiTags]);
 const context=useMemo<CollectionContext>(()=>({ready,failed,busy,refresh,get:target=>map.get(key(target)),set,filters,unbound,multiTags,cycleMultiTag,setMultiTagMode,clearMultiTags,matchesTags,activeMultiTagCount,filterUnbound:(scope,value)=>setUnbound(previous=>({...previous,[scope]:value})),filter:(scope,value)=>setFilters(previous=>({...previous,[scope]:value})),matches:(targets,value)=>!value||targets.some(target=>value==='UNSET'?!map.has(key(target)):map.get(key(target))===value),nodeTargets:node=>!node.workView&&map.has(key({kind:'NODE',id:node.id}))?[{kind:'NODE',id:node.id}]:['COMIC','EBOOK','DOUJIN','ARTBOOK'].includes(node.mediaKind??'')?(books.get(node.id)??[]).map(id=>({kind:'BOOK',id})):!node.workView?(nodes.get(node.id)??[]).map(id=>({kind:'NODE',id})):[]}),[ready,failed,busy,refresh,map,set,filters,unbound,multiTags,cycleMultiTag,setMultiTagMode,clearMultiTags,matchesTags,activeMultiTagCount,books,nodes]);
 return <Context.Provider value={context}>{children}</Context.Provider>;
}
export function CollectionStatusControl({target,readable=false}:{target:CollectionTarget;readable?:boolean}) {
 const collection=useCollection();const {t}=useI18n();const [error,setError]=useState('');
 if(!collection||target.id<=0)return null;
 if(collection.failed)return <button type="button" className="button secondary" onClick={event=>{event.stopPropagation();void collection.refresh();}}>{t('state.label')} · {t('common.retry')}</button>;
 return <span className="collection-status-control" onDoubleClick={event=>event.stopPropagation()} onClick={event=>event.stopPropagation()}><Select aria-label={t('state.label')} disabled={!collection.ready||collection.busy} value={collection.get(target)??''} onChange={event=>{setError('');void collection.set(target,(event.target.value||null) as CollectionStatus|null).catch(e=>setError(errorMessage(e)));}}><option value="">{t('state.unset')}</option>{values.map(value=><option key={value} value={value}>{t(value==='WANT'?(readable||target.kind==='BOOK'?'state.wantRead':'state.wantWatch'):`state.${value}`)}</option>)}</Select>{error&&<small role="alert">{error}</small>}</span>;
}
export function CollectionStatusFilter({scope}:{scope:string}) {
 const collection=useCollection();const {t}=useI18n();if(!collection)return null;
 if(collection.failed)return <button type="button" className="button secondary" onClick={()=>void collection.refresh()}>{t('state.label')} · {t('common.retry')}</button>;
 return <Select className="collection-state-select" aria-label={t('state.filter')} disabled={!collection.ready} value={collection.filters[scope]??''} onChange={event=>collection.filter(scope,event.target.value as Filter)}><option value="">{t('state.all')}</option><option value="UNSET">{t('state.unset')}</option>{values.map(value=><option key={value} value={value}>{t(value==='WANT'?'state.want':`state.${value}`)}</option>)}</Select>;
}
