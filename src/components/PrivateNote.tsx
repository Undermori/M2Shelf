import {notifyToast} from '../lib/toast';
import {useEffect,useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore,type CSSProperties,type ReactNode} from 'react';
import {api} from '../lib/api';
import {useI18n} from '../lib/i18n';
import type {CollectionTarget} from '../types/collection';
import {desktopAvailable} from '../lib/api';
import {getCurrentWindow} from '@tauri-apps/api/window';
import {Icon} from './Icon';
import {openStudio} from '../lib/openStudio';
import {noteMarkdown, saveMarkdown} from '../lib/noteMarkdown';
import type {WorkNoteEntry} from '../types/workbench';
import {
  MarkdownFormatBar,
  handleMarkdownKeyDown,
  loadSavedMarkdownMode,
  saveMarkdownMode,
  toggleMarkdownTaskLine,
} from './MarkdownEditorTools';
import {MarkdownDocumentView as SafeMarkdownPreview} from './MarkdownDocumentView';
import {workbenchV2Copy} from '../lib/workbenchV2Copy';
import {parseMarkdownDocument} from '../lib/markdownDoc';
import {isNoteFocusShortcut, noteFocusShortcutBlocked} from '../lib/noteReading';
import {readingSkinCssVars} from '../lib/readingSkins';
import {useNoteAlwaysOnTop, useNoteTypography} from '../hooks/useNoteReading';
import {NoteReadingTools, NoteSkinControls, NoteTypographyControls} from './NoteReadingToolbar';
import {NoteFindReplaceBar} from './NoteFindReplaceBar';
import {NoteScriptMetricsBar} from './NoteScriptMetricsBar';
import {WorkbenchContextMenu, type WorkbenchMenuAction} from './WorkbenchContextMenu';
import {WikiLinkSuggest} from './WikiLinkSuggest';
import {
  extractProofreadMarkers,
  findTextMatches,
  focusTextareaAtLine,
  focusTextareaAtRange,
  replaceAllMatches,
  replaceSingleMatch,
  type ProofreadMarker,
} from '../lib/noteProofread';

type Draft={body:string;saved:string;revision:number;ready:boolean;busy:boolean;reloading:boolean;error:boolean};
type Session={target:CollectionTarget;value:Draft;listeners:Set<()=>void>;timer?:ReturnType<typeof setTimeout>;flight?:Promise<void>};
const sessions=new Map<string,Session>();
const emit=(s:Session,patch:Partial<Draft>)=>{s.value={...s.value,...patch};s.listeners.forEach(f=>f());};
function session(target:CollectionTarget){const key=`${target.kind}:${target.id}`;let s=sessions.get(key);if(!s){
 for(const [k,v] of sessions){if(sessions.size<128)break;if(!v.listeners.size&&!v.flight&&v.value.body===v.value.saved)sessions.delete(k);}
 s={target,value:{body:'',saved:'',revision:0,ready:false,busy:false,reloading:false,error:false},listeners:new Set()};sessions.set(key,s);
 }return s;}
async function load(s:Session){if(s.value.ready||s.flight)return;emit(s,{busy:true});s.flight=api.getNote(s.target).then(n=>{s.flight=undefined;emit(s,{body:n.body,saved:n.body,revision:n.revision,ready:true,busy:false,error:false});}).catch(()=>{s.flight=undefined;emit(s,{error:true,busy:false});});await s.flight;}
async function reload(s:Session){
 clearTimeout(s.timer);if(s.flight)return;
 emit(s,{busy:true,reloading:true});
 s.flight=api.getNote(s.target).then(n=>{s.flight=undefined;emit(s,{body:n.body,saved:n.body,revision:n.revision,ready:true,busy:false,reloading:false,error:false});}).catch(()=>{s.flight=undefined;emit(s,{error:true,busy:false,reloading:false});});await s.flight;
}
function changeNote(s:Session,body:string){if(!s.value.ready||s.value.reloading)return;emit(s,{body,error:false});clearTimeout(s.timer);s.timer=setTimeout(()=>void flush(s),650);}
async function flush(s:Session){clearTimeout(s.timer);if(s.flight){await s.flight;if(s.value.ready&&s.value.body!==s.value.saved&&!s.value.error)await flush(s);return;}
 if(!s.value.ready||s.value.body===s.value.saved)return;const body=s.value.body;emit(s,{busy:true,error:false});
 s.flight=api.saveNote(s.target,body,s.value.revision).then(n=>{s.flight=undefined;emit(s,{saved:n.body,revision:n.revision,busy:false});window.dispatchEvent(new CustomEvent('m2shelf-note-saved',{detail:{target:s.target,body:n.body,revision:n.revision}}));}).catch(()=>{s.flight=undefined;emit(s,{error:true,busy:false});});await s.flight;
 if(!s.value.error&&s.value.body!==s.value.saved)await flush(s);
}
// Failed drafts survive route changes; an actual window reload warns before losing them.
if(typeof window!=='undefined')window.addEventListener('beforeunload',e=>{for(const s of sessions.values())if(s.value.ready&&s.value.body!==s.value.saved){void flush(s);e.preventDefault();break;}});
export function PrivateNotesLifecycle(){
 useEffect(()=>{if(!desktopAvailable)return;let disposed=false,allowed=false,busy=false;let stop:(()=>void)|undefined;let native;try{native=getCurrentWindow();}catch{return;}
 void native.onCloseRequested(async event=>{if(allowed||![...sessions.values()].some(s=>s.value.ready&&s.value.body!==s.value.saved))return;event.preventDefault();if(busy)return;busy=true;await Promise.all([...sessions.values()].map(flush));busy=false;if([...sessions.values()].some(s=>s.value.ready&&s.value.body!==s.value.saved)){window.dispatchEvent(new Event('m2shelf-note-save-failed'));return;}if(!disposed){allowed=true;void native.close();}}).then(f=>{if(disposed)f();else stop=f;}).catch(()=>undefined);return()=>{disposed=true;stop?.();};},[]);return null;
}
export function PrivateNote({target,detail=false,nodeId}:{target:CollectionTarget;detail?:boolean;nodeId?:number}){
 const{t}=useI18n();const [open,setOpen]=useState(false);const s=session(target);
 const v=useSyncExternalStore(f=>{s.listeners.add(f);return()=>{s.listeners.delete(f);};},()=>s.value);
 useEffect(()=>()=>{void flush(s);},[s]);
 const change=(body:string)=>changeNote(s,body);
 return <details className={`private-note${detail?' detail-private-note':''}`} open={open} onToggle={e=>{setOpen(e.currentTarget.open);if(e.currentTarget.open)void load(s);}} onDoubleClick={e=>e.stopPropagation()} onKeyDown={e=>e.stopPropagation()}>
  <summary>{detail&&<Icon name="edit"/>}<span>{t('note.title')}</span>{detail&&<Icon className="private-note-chevron" name="chevron"/>}</summary>{open&&<div className="private-note-editor">
   {v.ready&&<textarea aria-label={t('note.title')} maxLength={10000} rows={4} disabled={v.reloading} value={v.body} onChange={e=>change(e.target.value)}/>}
   <span role={v.error&&!v.reloading?'alert':'status'}>{t(v.reloading?'comic.loading':v.error?'note.failed':v.busy?'note.saving':!v.ready?'comic.loading':v.body!==v.saved?'note.editing':'note.saved')}</span>
   <div className="private-note-actions"><button className="button ghost" type="button" disabled={v.busy} onClick={()=>void(v.ready?flush(s):load(s))}>{t(v.error?'note.retry':'note.save')}</button>
   <button className="button ghost" type="button" disabled={!v.ready||v.busy||!v.body} onClick={()=>change('')}>{t('note.clear')}</button>{detail&&<button className="button secondary" type="button" onClick={()=>openStudio({view:'notes',target,nodeId})}><Icon name="edit"/>{t('knowledge.edit')}</button>}</div>
   {v.error&&<button className="button ghost" type="button" disabled={v.busy} onClick={()=>void reload(s)}>{t('note.reload')}</button>}
  </div>}
 </details>;
}

export function hasUnsavedPrivateNotes() {
 return [...sessions.values()].some(s=>s.value.ready && s.value.body!==s.value.saved);
}

/** The studio and detail view share the same draft, CAS revision and close flush. */
export async function flushPrivateNotes() {
 await Promise.all([...sessions.values()].map(flush));
 if ([...sessions.values()].some(s=>s.value.ready && s.value.body!==s.value.saved)) throw new Error('NOTE_CONFLICT');
}
export function appendToPrivateNote(target: CollectionTarget, snippet: string): { undo: () => void } {
 const s = session(target);
 let cancelled = false;
 let appliedTail: string | null = null;
 let previousBody: string | null = null;
 const apply = () => {
  if (cancelled || !s.value.ready || s.value.reloading) return;
  previousBody = s.value.body;
  const prefix = s.value.body && !s.value.body.endsWith('\n') ? '\n' : '';
  const next = `${s.value.body}${prefix}${snippet}`.slice(0, 10000);
  appliedTail = next.slice(s.value.body.length);
  changeNote(s, next);
 };
 if (s.value.ready) apply();
 else void load(s).then(apply);
 return {
  undo: () => {
   cancelled = true;
   if (appliedTail === null || !s.value.ready || s.value.reloading) return;
   const current = s.value.body;
   if (appliedTail && current.endsWith(appliedTail)) {
    changeNote(s, current.slice(0, current.length - appliedTail.length));
    void flush(s);
   } else if (previousBody !== null && current.includes(snippet)) {
    const idx = current.lastIndexOf(snippet);
    const before = current.slice(0, idx).replace(/\n$/, '');
    const after = current.slice(idx + snippet.length);
    changeNote(s, before && after ? `${before}\n${after}` : `${before}${after}`);
    void flush(s);
   }
   appliedTail = null;
  },
 };
}
export async function clearPrivateNote(target: CollectionTarget): Promise<void> {
 const s = session(target);
 if (!s.value.ready) await load(s);
 if (!s.value.ready) throw new Error('NOTE_CONFLICT');
 clearTimeout(s.timer);
 if (s.value.body === '' && s.value.saved === '') {
  window.dispatchEvent(new CustomEvent('m2shelf-note-saved', {detail: {target, body: '', revision: s.value.revision}}));
  return;
 }
 emit(s, {body: '', error: false});
 await flush(s);
 if (s.value.error || s.value.saved !== '') throw new Error('NOTE_CONFLICT');
}
export function StudioNoteEditor({target,entry,active=true,focusRequest=0,editRequest,onFocusModeChange,onFocusRequestHandled,onEditRequestHandled,headerLeading,extraTools,extraMenuItems}:{target:CollectionTarget;entry?:WorkNoteEntry;active?:boolean;focusRequest?:number;editRequest?:number;onFocusModeChange?:(focused:boolean)=>void;onFocusRequestHandled?:()=>void;onEditRequestHandled?:(sequence:number)=>void;headerLeading?:ReactNode;extraTools?:ReactNode;extraMenuItems?:WorkbenchMenuAction[]}) {
 const {t,language}=useI18n(); const v2=workbenchV2Copy[language]; const s=session(target); const [exportBusy,setExportBusy]=useState(false);
 const [moreMenuPos,setMoreMenuPos]=useState<{x:number;y:number}|null>(null);
 const [mode,setMode]=useState<'edit'|'split'|'preview'>(loadSavedMarkdownMode);
 const [focused,setFocused]=useState(false);
 const [tocOpen,setTocOpen]=useState(false);
 const [notePopover,setNotePopover]=useState<'skin'|'type'|null>(null);
 const typographyOpen=notePopover==='type';
 const skinOpen=notePopover==='skin';
 const [activeHeading,setActiveHeading]=useState('');
 const [narrow,setNarrow]=useState(false);
 const {typography,setTypography}=useNoteTypography();
 const {alwaysOnTop,topBusy,toggleTop}=useNoteAlwaysOnTop(()=>notifyToast('error',v2.alwaysOnTopFailed));
 const effectiveMode=focused?'preview':narrow&&mode==='split'?'preview':mode;
 const alive=useRef(true);
 const focusChangeRef=useRef(onFocusModeChange);focusChangeRef.current=onFocusModeChange;
 const focusBusy=useRef(false);
 const typographyRef=useRef<HTMLDivElement>(null);
 const textareaRef=useRef<HTMLTextAreaElement>(null);
 const studioRef=useRef<HTMLDivElement>(null);
 const findRef=useRef<HTMLInputElement>(null);
 const previewRef=useRef<HTMLDivElement>(null);
 const [findOpen,setFindOpen]=useState(false);
 const [findQuery,setFindQuery]=useState('');
 const [replaceOpen,setReplaceOpen]=useState(false);
 const [replaceText,setReplaceText]=useState('');
 const [findCount,setFindCount]=useState(0);
 const [activeMatch,setActiveMatch]=useState(0);
 const [tocTab,setTocTab]=useState<'toc'|'proofread'>('toc');
 const [quickReturnTo,setQuickReturnTo]=useState<'preview'|'focus'|null>(null);
 const [selectedText,setSelectedText]=useState('');
 const v=useSyncExternalStore(f=>{s.listeners.add(f);return()=>{s.listeners.delete(f);};},()=>s.value);
 const parsed=useMemo(()=>parseMarkdownDocument(v.body),[v.body]);
 const textMatches=useMemo(()=>findOpen?findTextMatches(v.body,findQuery):[],[findOpen,v.body,findQuery]);
 const proofreadMarkers=useMemo(()=>extractProofreadMarkers(v.body),[v.body]);
 const effectiveFindCount=(effectiveMode==='edit'||(effectiveMode==='split'&&replaceOpen))?textMatches.length:findCount;
 const toggleFocus=async()=>{
  if(focusBusy.current||document.querySelector('[aria-modal=true],dialog[open]'))return;
  focusBusy.current=true;
  try {
   if(!focused){
    if(!s.value.ready)await load(s);
    await flush(s);
    if(!s.value.ready||s.value.error||s.value.body!==s.value.saved){notifyToast('error',v2.draftUnsaved);return;}
   }
   if(alive.current&&commands.current.active){setFocused(current=>!current);setNotePopover(null);setQuickReturnTo(null);}
  } finally {focusBusy.current=false;}
 };
 useLayoutEffect(()=>{alive.current=true;return()=>{alive.current=false;focusChangeRef.current?.(false);};},[]);
 useLayoutEffect(()=>{focusChangeRef.current?.(focused);},[focused]);
 useEffect(()=>{if(!active)setFocused(false);},[active]);
 useEffect(()=>{
  const element=studioRef.current;if(!element||typeof ResizeObserver==='undefined')return;
  const observer=new ResizeObserver(entries=>{const width=entries[0]?.contentRect.width;if(width)setNarrow(width<680);});
  observer.observe(element);return()=>observer.disconnect();
 },[]);
 const openFind=(withReplace=false)=>{
  setFindOpen(true);
  if(withReplace){
   setReplaceOpen(true);
   if(focused)setFocused(false);
   setMode(current=>current==='preview'?'edit':current);
  } else {
   setMode(current=>current==='edit'?(narrow?'preview':'split'):current);
  }
  requestAnimationFrame(()=>findRef.current?.focus());
 };
 const closeFind=()=>{setFindOpen(false);setReplaceOpen(false);setFindQuery('');requestAnimationFrame(()=>previewRef.current?.querySelector<HTMLElement>('.wb-md-preview')?.focus({preventScroll:true}));};
 const moveFind=(direction:number)=>{
  if(!effectiveFindCount)return;
  const next=(activeMatch+direction+effectiveFindCount)%effectiveFindCount;
  setActiveMatch(next);
  if(effectiveMode!=='preview'&&textMatches[next]){
   focusTextareaAtRange(textareaRef.current,v.body,textMatches[next].start,textMatches[next].end);
  }
 };
 const replaceCurrent=()=>{
  if(!v.ready||v.reloading||!textMatches.length)return;
  const idx=Math.min(activeMatch,textMatches.length-1);
  const targetMatch=textMatches[idx];
  const nextBody=replaceSingleMatch(v.body,targetMatch,replaceText);
  if([...nextBody].length>10000){notifyToast('error',t('studio.characters',{count:10000}));return;}
  change(nextBody);
  notifyToast('success',v2.replacedCount.replace('{count}','1'));
  requestAnimationFrame(()=>{
   const updated=findTextMatches(nextBody,findQuery);
   const nextIdx=updated.length?Math.min(idx,updated.length-1):0;
   setActiveMatch(nextIdx);
   if(updated[nextIdx])focusTextareaAtRange(textareaRef.current,nextBody,updated[nextIdx].start,updated[nextIdx].end);
  });
 };
 const replaceAll=()=>{
  if(!v.ready||v.reloading||!findQuery.trim())return;
  const {body:nextBody,count}=replaceAllMatches(v.body,findQuery,replaceText);
  if(!count)return;
  if([...nextBody].length>10000){notifyToast('error',t('studio.characters',{count:10000}));return;}
  change(nextBody);
  setActiveMatch(0);
  notifyToast('success',v2.replacedCount.replace('{count}',String(count)));
 };
 const quickEditAtLine=(line:number)=>{
  if(!v.ready||v.reloading)return;
  const returnOrigin:'preview'|'focus'=focused?'focus':'preview';
  setQuickReturnTo(returnOrigin);
  if(focused)setFocused(false);
  if(mode==='preview')setMode('edit');
  requestAnimationFrame(()=>focusTextareaAtLine(textareaRef.current,v.body,line));
 };
 const finishQuickEdit=async()=>{
  const targetOrigin=quickReturnTo;
  setQuickReturnTo(null);
  if(!targetOrigin)return;
  await flush(s);
  if(targetOrigin==='focus'){
   if(s.value.ready&&!s.value.error&&s.value.body===s.value.saved)setFocused(true);
  } else {
   setMode('preview');
  }
 };
 const jumpToProofreadMarker=(marker:ProofreadMarker)=>{
  if(effectiveMode!=='preview'&&textareaRef.current){
   focusTextareaAtRange(textareaRef.current,v.body,marker.start,marker.end);
   if(narrow)setTocOpen(false);
   return;
  }
  const nodes=[...(previewRef.current?.querySelectorAll<HTMLElement>('[data-md-line]')??[])];
  const exact=nodes.find(el=>Number(el.dataset.mdLine)===marker.line)??nodes.filter(el=>Number(el.dataset.mdLine)<=marker.line).pop()??nodes[0];
  if(exact){
   const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
   exact.scrollIntoView?.({block:'center',behavior:reduced?'auto':'smooth'});
   exact.classList.add('is-proofread-located');
   window.setTimeout(()=>exact.classList.remove('is-proofread-located'),1400);
  }
  if(narrow)setTocOpen(false);
 };
 const updateSelectionMetrics=()=>{
  const ta=textareaRef.current;
  if(ta&&document.activeElement===ta){
   setSelectedText(ta.value.slice(ta.selectionStart,ta.selectionEnd));
   return;
  }
  const sel=typeof window!=='undefined'?window.getSelection?.():null;
  if(sel&&!sel.isCollapsed&&previewRef.current?.contains(sel.anchorNode)){
   setSelectedText(sel.toString());
  } else {
   setSelectedText('');
  }
 };
 useEffect(()=>{
  const node=studioRef.current;if(!node)return;
  const listener=()=>{if(!node.closest('[hidden]'))openFind(false);};
  node.addEventListener('m2shelf:notes-find',listener);
  return()=>node.removeEventListener('m2shelf:notes-find',listener);
 },[]);
 useEffect(()=>{setActiveMatch(current=>Math.min(current,Math.max(0,effectiveFindCount-1)));},[effectiveFindCount]);
 useEffect(()=>{
  if(!findOpen||!findQuery||!findCount)return;
  const reduced=typeof window.matchMedia==='function'&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  previewRef.current?.querySelector<HTMLElement>(`[data-md-match="${activeMatch}"]`)?.scrollIntoView?.({block:'center',behavior:reduced?'instant':'smooth'});
 },[activeMatch,findQuery,findCount,findOpen]);
 useEffect(()=>{void load(s);return()=>{void flush(s);};},[s]);
 const change=(body:string)=>changeNote(s,body);
 const switchMode=(next:'edit'|'split'|'preview')=>{setMode(next);saveMarkdownMode(next);if(next!=='preview')setFocused(false);setQuickReturnTo(null);};
 const commands=useRef({toggleFocus,openFind,closeFind,focused,findOpen,notePopover,tocOpen,active,quickReturnTo,finishQuickEdit});
 commands.current={toggleFocus,openFind,closeFind,focused,findOpen,notePopover,tocOpen,active,quickReturnTo,finishQuickEdit};
 useEffect(()=>{
  const shortcut=(event:KeyboardEvent)=>{
   const current=commands.current;
   if(!current.active||studioRef.current?.closest('[hidden]'))return;
   if(isNoteFocusShortcut(event)){
    if(noteFocusShortcutBlocked(event))return;
    event.preventDefault();void current.toggleFocus();return;
   }
   if(event.key!=='Escape'||event.defaultPrevented||event.isComposing||document.querySelector('[aria-modal=true],dialog[open]'))return;
   if(current.notePopover){event.preventDefault();setNotePopover(null);}
   else if(current.findOpen){event.preventDefault();current.closeFind();}
   else if(current.tocOpen){event.preventDefault();setTocOpen(false);}
   else if(current.quickReturnTo){event.preventDefault();void current.finishQuickEdit();}
   else if(current.focused){event.preventDefault();void current.toggleFocus();}
  };
  window.addEventListener('keydown',shortcut);return()=>window.removeEventListener('keydown',shortcut);
 },[]);
 useEffect(()=>{if(focusRequest){onFocusRequestHandled?.();void commands.current.toggleFocus();}},[focusRequest]);
 useEffect(()=>{
  if(!editRequest)return;
  setFocused(false);setMode('edit');
 },[editRequest]);
 useEffect(()=>{
  if(!editRequest||!v.ready||v.reloading||!active)return;
  const frame=requestAnimationFrame(()=>{textareaRef.current?.focus({preventScroll:true});onEditRequestHandled?.(editRequest);});
  return()=>cancelAnimationFrame(frame);
 },[editRequest,v.ready,v.reloading,active]);
 useEffect(()=>{
  if(!notePopover)return;
  const outside=(event:PointerEvent)=>{const target=event.target as Element|null;if(!typographyRef.current?.contains(target)&&!target?.closest('[data-note-popover-toggle]'))setNotePopover(null);};
  document.addEventListener('pointerdown',outside);return()=>document.removeEventListener('pointerdown',outside);
 },[notePopover]);
 const jumpToHeading=(id:string)=>{
  if(effectiveMode==='edit'){
   const h=parsed.headings.find(item=>item.id===id);
   if(h)focusTextareaAtLine(textareaRef.current,v.body,h.line);
   setActiveHeading(id);
   if(narrow)setTocOpen(false);
   return;
  }
  const heading=[...(previewRef.current?.querySelectorAll<HTMLElement>('[data-md-heading]')??[])].find(item=>item.id===id);
  const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  heading?.scrollIntoView?.({block:'start',behavior:reduced?'auto':'smooth'});setActiveHeading(id);if(narrow)setTocOpen(false);
 };
 const onPreviewScroll=()=>{
  const pane=previewRef.current;if(!pane)return;
  let current='';const top=pane.getBoundingClientRect().top;
  for(const heading of pane.querySelectorAll<HTMLElement>('[data-md-heading]'))if(heading.getBoundingClientRect().top<=top+36)current=heading.id;
  setActiveHeading(current||parsed.headings[0]?.id||'');
 };
 const exportNote=async(copy:boolean)=>{
  if(!entry||!v.ready)return; setExportBusy(true);
  try {
   const markdown=noteMarkdown([{...entry,body:v.body,updatedAt:v.body!==v.saved?new Date().toISOString():entry.updatedAt}],language);
   if(copy){await navigator.clipboard.writeText(markdown);notifyToast('success',t('knowledge.copied'));}
   else if(await saveMarkdown(markdown,entry.title,language))notifyToast('success',t('knowledge.exported'));
  }catch{notifyToast('error',t('knowledge.failed'));}finally{setExportBusy(false);}
 };
 const unifiedToolbar=Boolean(headerLeading);
 const menuItems:WorkbenchMenuAction[]=unifiedToolbar?[
  ...(extraMenuItems??[]),
  ...(entry?[
   {id:'copy-note',label:t('knowledge.copy'),icon:'file' as const,disabled:!v.ready||exportBusy,dividerBefore:Boolean(extraMenuItems?.length),onSelect:()=>void exportNote(true)},
   {id:'export-note',label:t('knowledge.export'),icon:'folder-open' as const,disabled:!v.ready||exportBusy,onSelect:()=>void exportNote(false)},
  ]:[]),
 ]:[];
 const noteSkinVars = useMemo(() => (typography.skin !== 'APP' ? readingSkinCssVars(typography.skin) : undefined), [typography.skin]);
 return <div ref={studioRef} data-note-find-scope data-reading-skin={typography.skin !== 'APP' ? typography.skin : undefined} style={{'--note-font-size':`${typography.fontSize}px`,'--note-line-height':typography.lineHeight,'--note-page-width':typography.width==='full'?'100%':`${typography.width}px`, ...noteSkinVars} as CSSProperties} className={`studio-note-editor${unifiedToolbar?' is-unified-editor':''}${focused?' is-note-focused':''}`} onKeyDown={event=>{
  if(!event.nativeEvent.isComposing&&(event.ctrlKey||event.metaKey)&&!event.altKey&&event.key.toLowerCase()==='f'){
   event.preventDefault();event.stopPropagation();openFind(false);return;
  }
  if(!event.nativeEvent.isComposing&&(event.ctrlKey||event.metaKey)&&!event.altKey&&event.key.toLowerCase()==='h'){
   event.preventDefault();event.stopPropagation();openFind(true);return;
  }
  if(!event.nativeEvent.isComposing&&(event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'){
   event.preventDefault();event.stopPropagation();if(!v.busy)void(v.ready?flush(s):load(s));
  }
 }}>
  <div className={`wb-note-reading-toolbar${unifiedToolbar?' wb-note-unified-toolbar':''}`}>
   {unifiedToolbar&&!focused&&headerLeading}
   {focused&&entry&&<strong className="wb-note-reading-title" title={entry.title}>{entry.title}</strong>}
   {unifiedToolbar&&!focused&&<div className="wb-md-mode-switch" role="group" aria-label={t('note.title')}>
    {(['edit','split','preview'] as const).map(item=><button key={item} type="button" className={effectiveMode===item?'is-active':undefined} aria-pressed={effectiveMode===item} onClick={()=>switchMode(item)}>{item==='edit'?v2.editMode:item==='split'?v2.splitMode:v2.previewMode}</button>)}
   </div>}
   {quickReturnTo&&!focused&&<button type="button" className="button ghost wb-note-return-btn" onClick={()=>void finishQuickEdit()}>{quickReturnTo==='focus'?v2.returnToFocus:v2.returnToPreview}</button>}
   {unifiedToolbar&&!focused&&extraTools}
   <NoteReadingTools focused={focused} onToggleFocus={()=>void toggleFocus()} tocOpen={tocOpen} proofreadCount={proofreadMarkers.length} onToggleToc={()=>setTocOpen(current=>!current)} findOpen={findOpen} onFind={()=>openFind(false)} skin={typography.skin} skinOpen={skinOpen} onToggleSkin={()=>{setMoreMenuPos(null);setNotePopover(current=>current==='skin'?null:'skin');}} typographyOpen={typographyOpen} onToggleTypography={()=>{setMoreMenuPos(null);setNotePopover(current=>current==='type'?null:'type');}} alwaysOnTop={alwaysOnTop} topBusy={topBusy} onToggleTop={()=>void toggleTop()} onEdit={()=>switchMode('edit')} editDisabled={!v.ready||v.reloading}/>
   {unifiedToolbar&&!focused&&menuItems.length>0&&<button type="button" className="icon-button" title={v2.moreActions} aria-label={v2.moreActions} aria-haspopup="menu" aria-expanded={Boolean(moreMenuPos)} onClick={event=>{if(moreMenuPos){setMoreMenuPos(null);return;}const rect=event.currentTarget.getBoundingClientRect();setNotePopover(null);setMoreMenuPos({x:Math.max(8,rect.right-220),y:rect.bottom+4});}}><Icon name="more"/></button>}
   {notePopover&&<div ref={typographyRef} className={`wb-note-popover is-${notePopover}`} role="dialog" aria-label={notePopover==='skin'?v2.readingSkin:v2.typography}>{notePopover==='skin'?<NoteSkinControls skin={typography.skin} onChange={skin=>setTypography({skin})}/>:<NoteTypographyControls typography={typography} onChange={setTypography}/>}</div>}
  </div>
  {unifiedToolbar&&!focused&&effectiveMode!=='preview'&&<div className="wb-unified-format-strip"><MarkdownFormatBar textareaRef={textareaRef} body={v.body} disabled={!v.ready||v.reloading} onChange={change}/></div>}
  {!unifiedToolbar&&!focused&&<div className="wb-editor-toolbar-row">
   <div className="wb-editor-mode-bar" role="group" aria-label={t('note.title')}>
    {(['edit','split','preview'] as const).map(item=><button key={item} type="button" className={effectiveMode===item?'is-active':undefined} aria-pressed={effectiveMode===item} onClick={()=>switchMode(item)}>{item==='edit'?v2.editMode:item==='split'?v2.splitMode:v2.previewMode}</button>)}
   </div>
   {effectiveMode!=='preview'&&<MarkdownFormatBar textareaRef={textareaRef} body={v.body} disabled={!v.ready||v.reloading} onChange={change}/>}
  </div>}
  {findOpen&&<NoteFindReplaceBar
   inputRef={findRef}
   inputType="text"
   inputAriaLabel={v2.findInNote}
   query={findQuery}
   onQueryChange={value=>{setFindQuery(value);setActiveMatch(0);}}
   replaceOpen={replaceOpen}
   onToggleReplace={()=>setReplaceOpen(c=>!c)}
   replaceText={replaceText}
   onReplaceTextChange={setReplaceText}
   matchCount={effectiveFindCount}
   activeMatch={activeMatch}
   canReplace={v.ready&&!v.reloading&&!focused}
   onMove={moveFind}
   onReplaceCurrent={replaceCurrent}
   onReplaceAll={replaceAll}
   onClose={closeFind}
  />}
  {effectiveMode==='preview'&&v.body.trim().length>0&&<div className="wb-note-metrics-strip">
   <NoteScriptMetricsBar body={v.body} selectedText={selectedText} speechRateCpm={typography.speechRateCpm} onChangeSpeechRate={rate=>setTypography({speechRateCpm:rate})}/>
   {!focused&&<small className="wb-note-quick-hint">{v2.doubleClickEditHint}</small>}
  </div>}
  <div className="wb-note-reading-body">
   {tocOpen&&<aside className="wb-note-toc" aria-label={v2.toc}>
    <div className="wb-note-toc-head">
     <div className="wb-note-toc-tabs" role="tablist">
      <button type="button" role="tab" aria-selected={tocTab==='toc'} className={tocTab==='toc'?'is-active':undefined} onClick={()=>setTocTab('toc')}>{v2.tocLabel}<span>{parsed.headings.length}</span></button>
      <button type="button" role="tab" aria-selected={tocTab==='proofread'} className={tocTab==='proofread'?'is-active':undefined} onClick={()=>setTocTab('proofread')}>{v2.proofreadTab}<span>{proofreadMarkers.length}</span></button>
     </div>
     <button type="button" className="icon-button" aria-label={v2.toc} title={v2.toc} onClick={()=>setTocOpen(false)}><Icon name="close"/></button>
    </div>
    {tocTab==='toc'?(
     <nav>{parsed.headings.length?parsed.headings.map(heading=><button key={heading.id} type="button" style={{paddingInlineStart:`${10+(heading.level-1)*10}px`}} aria-current={activeHeading===heading.id?'location':undefined} onClick={()=>jumpToHeading(heading.id)}>{heading.text}</button>):<p>{v2.tocEmpty}</p>}</nav>
    ):(
     <nav className="wb-proofread-list">{proofreadMarkers.length?proofreadMarkers.map(marker=><button key={marker.id} type="button" className={`wb-proofread-item is-${marker.kind}`} onClick={()=>jumpToProofreadMarker(marker)}>
      <span className="wb-proofread-kind">{marker.kind==='comment'?v2.proofreadKindComment:marker.kind==='highlight'?v2.proofreadKindHighlight:v2.proofreadKindQuestion}</span>
      <span className="wb-proofread-text">{marker.text}</span>
      <small>L{marker.line+1}</small>
     </button>):<p>{v2.proofreadEmpty}</p>}</nav>
    )}
   </aside>}
  <div className={`wb-note-surface is-${effectiveMode}`}>
   {effectiveMode!=='preview'&&<div className="wb-note-textarea-wrap"><textarea ref={textareaRef} aria-label={t('note.title')} maxLength={10000} rows={14} disabled={!v.ready||v.reloading} placeholder={t('studio.notePlaceholder')} value={v.body} onChange={e=>change(e.target.value)} onSelect={updateSelectionMetrics} onKeyUp={updateSelectionMetrics} onKeyDown={e=>handleMarkdownKeyDown(e,v.body,change)}/><WikiLinkSuggest textareaRef={textareaRef} body={v.body} onChange={change}/></div>}
   {effectiveMode!=='edit'&&<div className="wb-note-preview-pane wb-note-reading-scroll" ref={previewRef} tabIndex={-1} onScroll={onPreviewScroll} onMouseUp={updateSelectionMetrics} style={{'--note-font-size':`${typography.fontSize}px`,'--note-line-height':typography.lineHeight,'--note-page-width':typography.width==='full'?'100%':`${typography.width}px`} as CSSProperties}><SafeMarkdownPreview body={v.body} document={parsed} contextNodeId={entry?.nodeId??(target.kind==='NODE'?target.id:null)} readOnly={focused} searchQuery={findOpen?findQuery:''} activeMatch={activeMatch} onMatchCountChange={setFindCount} onAnchorNavigate={jumpToHeading} onDoubleClickLine={quickEditAtLine} onToggleTask={focused?undefined:idx=>change(toggleMarkdownTaskLine(v.body,idx))}/></div>}
  </div>
  </div>
  {(effectiveMode!=='preview'||v.body!==v.saved||Boolean(v.error))&&<div className="studio-note-footer">
   <div className="studio-note-meta" title={t('studio.autosave')}><span role={v.error&&!v.reloading?'alert':'status'}>{t(v.reloading?'comic.loading':v.error?'studio.saveFailed':v.busy?'note.saving':!v.ready?'comic.loading':v.body!==v.saved?'studio.unsavedShort':'note.saved')}</span><NoteScriptMetricsBar body={v.body} selectedText={selectedText} speechRateCpm={typography.speechRateCpm} onChangeSpeechRate={rate=>setTypography({speechRateCpm:rate})}/></div>
   <div className="studio-note-actions"><button className="button ghost" type="button" disabled={!v.ready||v.busy||!v.body} onClick={()=>change('')}>{t('note.clear')}</button><button className="button secondary" type="button" title={`${t('note.save')} · Ctrl+S`} disabled={v.busy} onClick={()=>void(v.ready?flush(s):load(s))}>{t(v.error?'note.retry':'note.save')}</button></div>
  </div>}
  {!unifiedToolbar&&entry&&!focused&&<div className="studio-export-actions"><button className="button ghost" type="button" disabled={!v.ready||exportBusy} onClick={()=>void exportNote(true)}>{t('knowledge.copy')}</button><button className="button ghost" type="button" disabled={!v.ready||exportBusy} onClick={()=>void exportNote(false)}>{t('knowledge.export')}</button></div>}
  {v.error&&<button className="button secondary" type="button" disabled={v.busy} onClick={()=>void reload(s)}>{t('note.reload')}</button>}
  {moreMenuPos&&menuItems.length>0&&<WorkbenchContextMenu x={moreMenuPos.x} y={moreMenuPos.y} label={entry?.title??t('note.title')} items={menuItems} onClose={()=>setMoreMenuPos(null)}/>}
 </div>;
}
