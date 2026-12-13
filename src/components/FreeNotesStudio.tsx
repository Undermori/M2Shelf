import {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode} from 'react';
import {api, chooseExternalMarkdownFile, chooseFreeNotesDirectory, desktopAvailable} from '../lib/api';
import {useI18n} from '../lib/i18n';
import {notifyToast} from '../lib/toast';
import {freeNoteError, workbenchV2Copy} from '../lib/workbenchV2Copy';
import {acceptFreeNoteDiskVersion, changeFreeNote, findFreeNoteSession, flushFreeNote, flushFreeNotes, freeNoteIdentity, getFreeNoteSession, overwriteFreeNoteWithDraft, refreshFreeNote, removeFreeNoteSession, setFreeNoteActiveRoot, type FreeNoteSession} from '../lib/freeNoteSessions';
import {FREE_NOTE_PREFERENCES_EVENT, loadFreeNotePreferences, rememberFreeNote, rememberFreeNotePosition, saveFreeNotePreferences, type FreeNotePreferences, type NoteTypography, type ReadingPosition} from '../lib/freeNotePreferences';
import {findMarkdownMatches, parseMarkdownDocument, stripMarkdownPreviewText, toggleMarkdownTaskLine} from '../lib/markdownDoc';
import {MarkdownDocumentView} from './MarkdownDocumentView';
import {handleMarkdownKeyDown, MarkdownFormatBar} from './MarkdownEditorTools';
import {isNoteFocusShortcut, noteFocusShortcutBlocked, loadFreeNoteMode, saveFreeNoteMode} from '../lib/noteReading';
import {readingSkinCssVars} from '../lib/readingSkins';
import {useNoteAlwaysOnTop} from '../hooks/useNoteReading';
import {NoteReadingTools, NoteSkinControls, NoteTypographyControls} from './NoteReadingToolbar';
import type {FreeNoteDocument, FreeNoteSummary, FreeNotesListing} from '../types/workspace';
import {ConfirmDialog} from './ConfirmDialog';
import {EmptyState} from './EmptyState';
import {FeatureModal} from './FeatureModal';
import {Icon, type IconName} from './Icon';
import {Select} from './Select';
import {WorkbenchContextMenu, type WorkbenchMenuAction} from './WorkbenchContextMenu';

export {SafeMarkdownPreview} from './MarkdownDocumentView';
export {applyMarkdownFormat, handleMarkdownKeyDown, loadSavedMarkdownMode, MarkdownFormatBar, saveMarkdownMode, stripMarkdownPreviewText, toggleMarkdownTaskLine} from './MarkdownEditorTools';
const readingScrollBehavior = (): ScrollBehavior => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';

export function FreeNotesStudio({active, requestedPath, sort, onSortChange, onError, scopeSlot, onFocusModeChange}: {
  active: boolean;
  requestedPath: {path: string; sequence: number} | null;
  sort: 'recent' | 'title';
  onSortChange: (sort: 'recent' | 'title') => void;
  onError: (message: string) => void;
  scopeSlot?: ReactNode;
  onFocusModeChange?: (focused: boolean) => void;
}) {
  const {t, language} = useI18n();
  const v2 = workbenchV2Copy[language];
  const [listing, setListing] = useState<FreeNotesListing | null>(null);
  const [allItems, setAllItems] = useState<FreeNoteSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [subfolder, setSubfolder] = useState('');
  const [session, setSession] = useState<FreeNoteSession | null>(null);
  const [externalDoc, setExternalDoc] = useState<FreeNoteDocument | null>(null);
  const value = useSyncExternalStore(useCallback(listener => {
    if (!session) return () => {};
    session.listeners.add(listener);
    return () => { session.listeners.delete(listener); };
  }, [session]), () => session?.value ?? null);
  const doc = value?.document ?? null;
  const draftBody = value?.body ?? '';
  const activeDoc = externalDoc ?? doc;
  const isExternal = Boolean(externalDoc);
  const activeBody = externalDoc ? externalDoc.body : draftBody;
  const [docLoading, setDocLoading] = useState(false);
  const [mode, setMode] = useState<'edit' | 'split' | 'preview'>(loadFreeNoteMode);
  const [focused, setFocused] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const [compactEditor, setCompactEditor] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [tocOpen, setTocOpen] = useState(false);
  const [popover, setPopover] = useState<'switch' | 'skin' | 'type' | null>(null);
  const [moreMenuPos, setMoreMenuPos] = useState<{x: number; y: number} | null>(null);
  const [switchQuery, setSwitchQuery] = useState('');
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [activeMatch, setActiveMatch] = useState(0);
  const [activeHeading, setActiveHeading] = useState('');
  const [progress, setProgress] = useState(0);
  const {alwaysOnTop, topBusy, toggleTop} = useNoteAlwaysOnTop(() => onError(v2.alwaysOnTopFailed));
  const [prefs, setPrefs] = useState(loadFreeNotePreferences);
  const [createNoteOpen, setCreateNoteOpen] = useState(false);
  const [newNoteTitle, setNewNoteTitle] = useState('');
  const [newNoteSubfolder, setNewNoteSubfolder] = useState('');
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [busyModal, setBusyModal] = useState(false);
  const alive = useRef(true);
  const listGen = useRef(0);
  const docGen = useRef(0);
  const navigationGen = useRef(0);
  const externalGen = useRef(0);
  const switchGen = useRef(0);
  const pendingRequested = useRef<string | null>(null);
  const modalBusyRef = useRef(false);
  const rootRef = useRef('');
  const sessionRef = useRef(session); sessionRef.current = session;
  const externalRef = useRef(externalDoc); externalRef.current = externalDoc;
  const prefsRef = useRef(prefs); prefsRef.current = prefs;
  const optionsRef = useRef({query, subfolder, sort}); optionsRef.current = {query, subfolder, sort};
  const latest = useRef({active, language, onError, onFocusModeChange}); latest.current = {active, language, onError, onFocusModeChange};
  const rootElement = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const findInput = useRef<HTMLInputElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const restoreRef = useRef<ReadingPosition | null>(null);
  const positionTimer = useRef(0);
  const visiblePositionRef = useRef<{key: string; position: ReadingPosition} | null>(null);
  const focusBusy = useRef(false);
  useEffect(() => {
    const refresh = (event: Event) => {
      const next = (event as CustomEvent<FreeNotePreferences>).detail ?? loadFreeNotePreferences();
      prefsRef.current = next; setPrefs(next);
    };
    window.addEventListener(FREE_NOTE_PREFERENCES_EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => { window.removeEventListener(FREE_NOTE_PREFERENCES_EVENT, refresh); window.removeEventListener('storage', refresh); };
  }, []);
  const parsed = useMemo(() => parseMarkdownDocument(activeBody), [activeBody]);
  const matches = useMemo(() => findMarkdownMatches(parsed, findOpen ? findQuery : ''), [parsed, findOpen, findQuery]);
  const effectiveMode = focused || activeDoc?.readOnly || isExternal ? 'preview' : compactEditor && mode === 'split' ? 'preview' : mode;
  const isDirty = !isExternal && Boolean(value && value.body !== value.document.body);
  const selectedPath = isExternal ? null : (doc?.relativePath ?? null);
  const resolveLocalImage = useCallback(
    (assetPath: string) => {
      if (!doc || isExternal) return Promise.reject(new Error('UNAVAILABLE'));
      return api.readFreeNoteAsset(doc.relativePath, assetPath, doc.rootKey);
    },
    [doc?.relativePath, doc?.rootKey, isExternal],
  );

  const updatePrefs = (next: FreeNotePreferences) => {
    prefsRef.current = next; setPrefs(next); saveFreeNotePreferences(next);
  };
  const capturePosition = (): ReadingPosition | null => {
    const pane = previewRef.current;
    if (!pane) return null;
    const top = pane.getBoundingClientRect().top;
    const block = [...pane.querySelectorAll<HTMLElement>('[data-markdown-block]')].find(item => item.getBoundingClientRect().bottom > top + 2);
    let heading = '';
    for (const item of pane.querySelectorAll<HTMLElement>('[data-md-heading]')) if (item.getBoundingClientRect().top <= top + 36) heading = item.id;
    return {block: block?.dataset.markdownBlock ?? '', offset: block ? top - block.getBoundingClientRect().top : 0, scrollTop: pane.scrollTop, heading};
  };
  const storePosition = () => {
    window.clearTimeout(positionTimer.current);
    const current = sessionRef.current;
    if (!current || externalRef.current) return;
    // Hidden/unmounted panes have no useful geometry. Keep their last visible
    // scroll offset rather than replacing it with a zero-sized DOM measurement.
    const position = (latest.current.active ? capturePosition() : null)
      ?? (visiblePositionRef.current?.key === current.key ? visiblePositionRef.current.position : null);
    if (position) {
      visiblePositionRef.current = {key: current.key, position};
      updatePrefs(rememberFreeNotePosition(prefsRef.current, current.rootKey, current.path, position));
    }
  };
  const flushSave = async () => {
    const current = sessionRef.current;
    const result = current ? await flushFreeNote(current) : true;
    if (!result) latest.current.onError(workbenchV2Copy[latest.current.language].draftUnsaved);
    return result;
  };
  const openDocument = async (rootKey: string, path: string) => {
    const token = ++docGen.current;
    storePosition(); setDocLoading(true);
    try {
      let target = findFreeNoteSession(rootKey, path);
      if (target) await refreshFreeNote(target);
      if (!target) {
        const loaded = await api.readFreeNote(path, rootKey);
        if (!alive.current || token !== docGen.current || rootRef.current !== rootKey || loaded.rootKey !== rootKey || loaded.relativePath !== path) return;
        target = getFreeNoteSession(rootKey, loaded);
      }
      if (!alive.current || token !== docGen.current || rootRef.current !== rootKey) return;
      const savedPosition = prefsRef.current.positions[freeNoteIdentity(rootKey, path)];
      restoreRef.current = savedPosition ?? {block: '', offset: 0, scrollTop: 0, heading: ''};
      setExternalDoc(null);
      setSession(target); sessionRef.current = target;
      setActiveMatch(0); setListOpen(false); setPopover(null); setMoreMenuPos(null);
      updatePrefs(rememberFreeNote(prefsRef.current, rootKey, path));
      if (pendingRequested.current === path) pendingRequested.current = null;
    } catch (error) {
      if (alive.current && token === docGen.current) latest.current.onError(freeNoteError(error, latest.current.language));
    } finally { if (alive.current && token === docGen.current) setDocLoading(false); }
  };
  const loadListing = async (silent = false, requested?: string) => {
    const token = ++listGen.current;
    const options = {...optionsRef.current};
    if (!silent) setLoading(true);
    try {
      const result = await api.listFreeNotes(options.query.trim(), options.subfolder || null, options.sort);
      if (!alive.current || token !== listGen.current) return;
      if (rootRef.current && rootRef.current !== result.rootKey && !(await flushSave())) return;
      if (!alive.current || token !== listGen.current) return;
      rootRef.current = result.rootKey; setFreeNoteActiveRoot(result.rootKey); setListing(result);
      if (!options.query.trim() && !options.subfolder) setAllItems(result.items);
      if (!result.directory) { setSession(null); sessionRef.current = null; return; }
      const current = sessionRef.current;
      // A filter never discards an open document, including drafts outside the result set.
      const requestedNote = requested ?? pendingRequested.current;
      if (requestedNote || !current || current.rootKey !== result.rootKey) {
        const previous = prefsRef.current.last[result.rootKey];
        const path = requestedNote || (previous && result.items.some(item => item.relativePath === previous) ? previous : result.items[0]?.relativePath);
        if (path) await openDocument(result.rootKey, path);
        else { setSession(null); sessionRef.current = null; }
      }
    } catch (error) {
      if (alive.current && token === listGen.current) latest.current.onError(freeNoteError(error, latest.current.language));
    } finally { if (alive.current && token === listGen.current) setLoading(false); }
  };
  const actions = useRef({loadListing, openDocument, storePosition, flushSave});
  actions.current = {loadListing, openDocument, storePosition, flushSave};
  useLayoutEffect(() => {
    alive.current = true;
    return () => {
      actions.current.storePosition();
      const current = sessionRef.current; if (current) void flushFreeNote(current);
      alive.current = false; docGen.current++; listGen.current++; navigationGen.current++;
      latest.current.onFocusModeChange?.(false);
    };
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => void actions.current.loadListing(false), query ? 180 : 0);
    return () => window.clearTimeout(timer);
  }, [query, subfolder, sort]);
  useEffect(() => {
    if (!requestedPath) return;
    const token = ++navigationGen.current;
    void actions.current.flushSave().then(ok => {
      if (!ok || !alive.current || token !== navigationGen.current) return;
      pendingRequested.current = requestedPath.path;
      optionsRef.current = {...optionsRef.current, query: '', subfolder: ''}; setQuery(''); setSubfolder('');
      void actions.current.loadListing(true, requestedPath.path);
    });
  }, [requestedPath]);
  const wasInactiveRef = useRef(false);
  useEffect(() => {
    if (!active) { wasInactiveRef.current = true; setFocused(false); return; }
    let live = true; let timer = 0;
    const sync = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!live) return;
        void actions.current.loadListing(true);
        const current = sessionRef.current;
        if (current) {
          const request = ++externalGen.current;
          restoreRef.current = capturePosition();
          void refreshFreeNote(current).then(result => { if (request === externalGen.current && result !== 'updated' && sessionRef.current === current) restoreRef.current = null; });
        }
      }, 160);
    };
    let unlisten: (() => void) | undefined;
    void api.onWorkbenchFsChanged(event => { if (event.scope === 'free-notes') sync(); }).then(fn => { if (live) unlisten = fn; else fn(); });
    window.addEventListener('focus', sync); window.addEventListener('m2shelf-freenotes-dir-changed', sync);
    if (wasInactiveRef.current) { wasInactiveRef.current = false; sync(); }
    return () => { live = false; window.clearTimeout(timer); unlisten?.(); window.removeEventListener('focus', sync); window.removeEventListener('m2shelf-freenotes-dir-changed', sync); };
  }, [active]);
  useLayoutEffect(() => { latest.current.onFocusModeChange?.(focused); }, [focused]);
  useLayoutEffect(() => {
    if (!active) { actions.current.storePosition(); return; }
    const current = sessionRef.current;
    if (current) restoreRef.current = prefsRef.current.positions[current.key] ?? null;
  }, [active]);
  useLayoutEffect(() => {
    if (!active || effectiveMode === 'edit') return;
    const pane = previewRef.current; const position = restoreRef.current;
    if (!pane || !position) return;
    const block = [...pane.querySelectorAll<HTMLElement>('[data-markdown-block]')].find(item => item.dataset.markdownBlock === position.block);
    const heading = [...pane.querySelectorAll<HTMLElement>('[data-md-heading]')].find(item => item.id === position.heading);
    if (block) pane.scrollTop += block.getBoundingClientRect().top - pane.getBoundingClientRect().top + position.offset;
    else if (heading) pane.scrollTop += heading.getBoundingClientRect().top - pane.getBoundingClientRect().top;
    else pane.scrollTop = position.scrollTop;
    restoreRef.current = null;
  }, [active, activeDoc?.revision, session?.key, isExternal, effectiveMode, focused, narrow, prefs.typography]);
  useEffect(() => {
    const element = rootElement.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(entries => { const width = entries[0]?.contentRect.width; if (width) { setNarrow(width < 680); setCompactEditor(width < 680); } });
    observer.observe(element); return () => observer.disconnect();
  }, []);
  const changeMode = (next: 'edit' | 'split' | 'preview') => {
    storePosition(); restoreRef.current = !externalRef.current && session ? prefsRef.current.positions[session.key] ?? null : null;
    setMode(next); saveFreeNoteMode(next); if (focused && next !== 'preview') setFocused(false);
  };
  const toggleFocus = async () => {
    if (focusBusy.current || document.querySelector('[aria-modal=true], dialog[open]')) return;
    focusBusy.current = true;
    const navigation = navigationGen.current;
    const currentRequest = () => alive.current && latest.current.active && navigation === navigationGen.current;
    try {
      // A keyboard command also works before the first document finishes loading.
      if (!externalRef.current && !sessionRef.current) await loadListing(true);
      if (!currentRequest()) return;
      if (!externalRef.current && !sessionRef.current) { notifyToast('info', v2.freeNoteEmpty); return; }
      const target = externalRef.current ?? sessionRef.current;
      if (!externalRef.current && !focused && !(await flushSave())) return;
      if (!currentRequest() || (externalRef.current ?? sessionRef.current) !== target) return;
      storePosition(); restoreRef.current = !externalRef.current && sessionRef.current ? prefsRef.current.positions[sessionRef.current.key] ?? null : null;
      if (currentRequest()) { setFocused(!focused); setListOpen(false); setPopover(null); setMoreMenuPos(null); }
    } finally { focusBusy.current = false; }
  };
  const openFind = () => {
    setFindOpen(true); if (effectiveMode === 'edit') changeMode('preview');
    window.requestAnimationFrame(() => { findInput.current?.focus(); findInput.current?.select(); });
  };
  const closeFind = () => { setFindOpen(false); setFindQuery(''); previewRef.current?.focus({preventScroll: true}); };
  const keyboard = useRef({toggleFocus, openFind, closeFind, focused, findOpen, popover, tocOpen});
  keyboard.current = {toggleFocus, openFind, closeFind, focused, findOpen, popover, tocOpen};
  useEffect(() => {
    const element = rootElement.current;
    const find = () => { if (latest.current.active) keyboard.current.openFind(); };
    const key = (event: KeyboardEvent) => {
      if (!latest.current.active || event.isComposing || event.defaultPrevented || document.querySelector('[aria-modal=true]')) return;
      if (isNoteFocusShortcut(event)) {
        if (noteFocusShortcutBlocked(event)) return;
        event.preventDefault(); void keyboard.current.toggleFocus();
      }
      else if (event.key === 'Escape') {
        if (keyboard.current.findOpen) { event.preventDefault(); keyboard.current.closeFind(); }
        else if (keyboard.current.popover) { event.preventDefault(); setPopover(null); }
        else if (keyboard.current.tocOpen) { event.preventDefault(); setTocOpen(false); }
        else if (keyboard.current.focused) { event.preventDefault(); void keyboard.current.toggleFocus(); }
      }
    };
    element?.addEventListener('m2shelf:notes-find', find); window.addEventListener('keydown', key);
    return () => { element?.removeEventListener('m2shelf:notes-find', find); window.removeEventListener('keydown', key); };
  }, []);
  useEffect(() => {
    if (!popover) return;
    const dismiss = (event: MouseEvent) => { if (event.target instanceof Node && !popoverRef.current?.contains(event.target) && !(event.target instanceof Element && event.target.closest('[data-note-popover-toggle]'))) setPopover(null); };
    document.addEventListener('mousedown', dismiss); return () => document.removeEventListener('mousedown', dismiss);
  }, [popover]);
  useEffect(() => { setActiveMatch(0); }, [findQuery]);
  useEffect(() => {
    if (!findOpen || !matches.length) return;
    const index = Math.min(activeMatch, matches.length - 1);
    if (index !== activeMatch) { setActiveMatch(index); return; }
    previewRef.current?.querySelector<HTMLElement>(`[data-md-match="${index}"]`)?.scrollIntoView?.({block: 'center', behavior: readingScrollBehavior()});
  }, [findOpen, matches.length, activeMatch, findQuery]);
  const navigateMatch = (direction: number) => { if (matches.length) setActiveMatch(current => (current + direction + matches.length) % matches.length); };
  const updateDraft = (body: string) => { if (session && !externalRef.current && !focused && !modalBusyRef.current) changeFreeNote(session, body); };
  const selectNote = async (item: FreeNoteSummary) => {
    if (item.relativePath === selectedPath && !externalRef.current) { setPopover(null); setListOpen(false); return; }
    const token = ++navigationGen.current;
    if (!(await flushSave()) || !alive.current || token !== navigationGen.current) return;
    await openDocument(rootRef.current, item.relativePath);
  };
  const changeFilter = async (field: 'query' | 'subfolder', text: string) => {
    const token = ++navigationGen.current;
    if (!(await flushSave()) || !alive.current || token !== navigationGen.current) return;
    if (field === 'query') setQuery(text); else setSubfolder(text);
  };
  const openSwitcher = async () => {
    setPopover(current => current === 'switch' ? null : 'switch'); setSwitchQuery('');
    const rootKey = rootRef.current; const request = ++switchGen.current;
    try { const result = await api.listFreeNotes('', null, optionsRef.current.sort); if (alive.current && request === switchGen.current && rootRef.current === rootKey && result.rootKey === rootKey) setAllItems(result.items); }
    catch (error) { latest.current.onError(freeNoteError(error, latest.current.language)); }
  };
  const pinNote = (item: FreeNoteSummary) => {
    const key = freeNoteIdentity(rootRef.current, item.relativePath); const current = prefsRef.current;
    updatePrefs({...current, pinned: current.pinned.includes(key) ? current.pinned.filter(value => value !== key) : [key, ...current.pinned].slice(0, 100)});
  };
  const typography = (patch: Partial<NoteTypography>) => { storePosition(); restoreRef.current = capturePosition(); updatePrefs({...prefsRef.current, typography: {...prefsRef.current.typography, ...patch}}); };
  const copyDraft = async () => {
    try { await navigator.clipboard.writeText(externalRef.current?.body ?? sessionRef.current?.value.body ?? ''); notifyToast('success', v2.draftCopied); }
    catch { onError(v2.draftCopyFailed); }
  };
  const handleOpenExternalMarkdown = async () => {
    if (!desktopAvailable || modalBusyRef.current) return;
    if (sessionRef.current && !(await flushSave())) return;
    try {
      const picked = await chooseExternalMarkdownFile();
      if (!picked || !alive.current) return;
      const loaded = await api.readExternalMarkdownFile(picked);
      if (!alive.current) return;
      storePosition();
      setExternalDoc(loaded);
      setPopover(null);
      setMoreMenuPos(null);
      setListOpen(false);
      setFocused(false);
    } catch (error) { onError(freeNoteError(error, language)); }
  };
  const onPreviewScroll = () => {
    const pane = previewRef.current; const currentSession = sessionRef.current;
    if (!pane || (!currentSession && !externalRef.current) || !latest.current.active) return;
    // Capture the current offset immediately; durable anchor measurement remains
    // throttled, and a fast navigation can still flush this exact visible offset.
    if (currentSession && !externalRef.current) {
      visiblePositionRef.current = {key: currentSession.key, position: {block: '', offset: 0, scrollTop: pane.scrollTop, heading: ''}};
    }
    setProgress(pane.scrollHeight <= pane.clientHeight ? 1 : pane.scrollTop / (pane.scrollHeight - pane.clientHeight));
    let current = ''; const top = pane.getBoundingClientRect().top;
    for (const heading of pane.querySelectorAll<HTMLElement>('[data-md-heading]')) if (heading.getBoundingClientRect().top <= top + 36) current = heading.id;
    setActiveHeading(current || parsed.headings[0]?.id || '');
    if (!externalRef.current) {
      window.clearTimeout(positionTimer.current); positionTimer.current = window.setTimeout(storePosition, 400);
    }
  };
  useEffect(() => {
    const frame = window.requestAnimationFrame(onPreviewScroll);
    return () => window.cancelAnimationFrame(frame);
  }, [session?.key, activeDoc?.revision, isExternal, effectiveMode, prefs.typography]);
  const jumpToHeading = (id: string) => {
    const heading = [...(previewRef.current?.querySelectorAll<HTMLElement>('[data-md-heading]') ?? [])].find(item => item.id === id);
    heading?.scrollIntoView?.({block: 'start', behavior: readingScrollBehavior()}); setActiveHeading(id); if (narrow) setTocOpen(false);
  };
  const handleChooseDir = async () => {
    if (!desktopAvailable || !(await flushFreeNotes())) { if (desktopAvailable) onError(v2.draftUnsaved); return; }
    try {
      const picked = await chooseFreeNotesDirectory();
      if (!picked || !(await flushFreeNotes())) return;
      await api.setFreeNotesDirectory(picked);
      optionsRef.current = {...optionsRef.current, query: '', subfolder: ''}; setQuery(''); setSubfolder('');
      await loadListing(false); window.dispatchEvent(new Event('m2shelf-freenotes-dir-changed'));
    } catch (error) { onError(freeNoteError(error, language)); }
  };
  const handleCreateNote = async () => {
    if (!newNoteTitle.trim() || modalBusyRef.current) return;
    modalBusyRef.current = true; setBusyModal(true);
    try {
      if (!(await flushSave())) return;
      const created = await api.createFreeNote(newNoteSubfolder, newNoteTitle.trim(), `# ${newNoteTitle.trim()}\n\n`, rootRef.current);
      if (!alive.current || created.rootKey !== rootRef.current) return;
      getFreeNoteSession(created.rootKey, created); setCreateNoteOpen(false); setNewNoteTitle('');
      await openDocument(created.rootKey, created.relativePath); await loadListing(true); notifyToast('success', v2.freeNoteCreated);
    } catch (error) { onError(freeNoteError(error, language)); }
    finally { modalBusyRef.current = false; if (alive.current) setBusyModal(false); }
  };
  const handleCreateFolder = async () => {
    if (!newFolderName.trim() || modalBusyRef.current) return;
    modalBusyRef.current = true; setBusyModal(true);
    try {
      if (!(await flushSave())) return;
      const created = await api.createFreeNoteFolder(subfolder, newFolderName.trim(), rootRef.current);
      if (!alive.current) return;
      setCreateFolderOpen(false); setNewFolderName(''); setSubfolder(created); notifyToast('success', v2.freeNoteFolderCreated);
    } catch (error) { onError(freeNoteError(error, language)); }
    finally { modalBusyRef.current = false; if (alive.current) setBusyModal(false); }
  };
  const handleRenameNote = async () => {
    const current = sessionRef.current;
    if (!current || !renameDraft.trim() || modalBusyRef.current) return;
    modalBusyRef.current = true; setBusyModal(true);
    try {
      if (!(await flushSave())) return;
      const renamed = await api.renameFreeNote(current.path, renameDraft.trim(), current.rootKey);
      if (!alive.current || sessionRef.current !== current || renamed.rootKey !== rootRef.current) return;
      const oldKey = current.key; const newKey = freeNoteIdentity(current.rootKey, renamed.relativePath);
      storePosition(); const p = prefsRef.current; const positions = {...p.positions};
      if (positions[oldKey]) { positions[newKey] = positions[oldKey]; delete positions[oldKey]; }
      updatePrefs({...p, pinned: p.pinned.map(key => key === oldKey ? newKey : key), recent: p.recent.map(key => key === oldKey ? newKey : key), positions});
      removeFreeNoteSession(current); getFreeNoteSession(current.rootKey, renamed);
      setRenameOpen(false); await openDocument(current.rootKey, renamed.relativePath); await loadListing(true); notifyToast('success', v2.freeNoteRenamed);
    } catch (error) { onError(freeNoteError(error, language)); }
    finally { modalBusyRef.current = false; if (alive.current) setBusyModal(false); }
  };
  const handleDeleteNote = async () => {
    const current = sessionRef.current;
    if (!current || modalBusyRef.current) return;
    modalBusyRef.current = true; setBusyModal(true);
    try {
      if (!(await flushSave())) return;
      await api.deleteFreeNote(current.path, current.value.document.revision, current.rootKey);
      if (!alive.current || sessionRef.current !== current) return;
      removeFreeNoteSession(current); setDeleteConfirm(false); setSession(null); sessionRef.current = null;
      await loadListing(true); notifyToast('success', v2.freeNoteDeleted);
    } catch (error) { onError(freeNoteError(error, language)); }
    finally { modalBusyRef.current = false; if (alive.current) setBusyModal(false); }
  };
  const tool = (label: string, icon: IconName, action: () => void, pressed?: boolean, disabled = false) => <button type="button" className="icon-button" title={label} aria-label={label} aria-pressed={pressed} disabled={disabled} onClick={action}><Icon name={icon}/></button>;
  const filteredItems = allItems.filter(item => `${item.title}\n${item.relativePath}`.toLocaleLowerCase().includes(switchQuery.toLocaleLowerCase()));
  const pinnedItems = filteredItems.filter(item => prefs.pinned.includes(freeNoteIdentity(rootRef.current, item.relativePath)));
  const recentItems = prefs.recent.flatMap(key => filteredItems.filter(item => freeNoteIdentity(rootRef.current, item.relativePath) === key && !prefs.pinned.includes(key)));
  const remainingItems = filteredItems.filter(item => !prefs.pinned.includes(freeNoteIdentity(rootRef.current, item.relativePath)) && !prefs.recent.includes(freeNoteIdentity(rootRef.current, item.relativePath)));
  const showSubfolderSelect = (listing?.subfolders.length ?? 0) > 0 || Boolean(subfolder);
  const moreActions: WorkbenchMenuAction[] = activeDoc ? [
    ...(!isExternal ? [
      {id: 'rename', label: v2.renameNote, icon: 'edit' as IconName, disabled: Boolean(activeDoc.readOnly), onSelect: () => { setRenameDraft(activeDoc.title); setRenameOpen(true); }},
    ] : []),
    {id: 'copy-draft', label: v2.copyDraft, icon: 'file', onSelect: () => void copyDraft()},
    {id: 'open-external', label: v2.openExternalMarkdown, icon: 'folder-open', disabled: !desktopAvailable, onSelect: () => void handleOpenExternalMarkdown()},
    ...(!isExternal ? [
      {id: 'reveal', label: v2.revealFile, icon: 'folder' as IconName, onSelect: () => void api.revealFreeNote(activeDoc.relativePath, activeDoc.rootKey).catch(error => onError(freeNoteError(error, language)))},
      {id: 'delete', label: v2.deleteNote, icon: 'trash' as IconName, danger: true, dividerBefore: true, onSelect: () => setDeleteConfirm(true)},
    ] : []),
  ] : [];

  return (<div ref={rootElement} data-folder-notes-active={active} data-note-find-scope className={`notes-studio wb-freenotes-studio${focused ? ' is-focused' : ''}${narrow ? ' is-narrow' : ''}${!narrow && prefs.sidebarCollapsed && Boolean(activeDoc) ? ' is-sidebar-collapsed' : ''}${listOpen ? ' is-list-open' : ''}${!activeDoc ? ' is-empty' : ''}`} onKeyDown={event => {
    if (event.nativeEvent.isComposing || document.querySelector('[aria-modal=true]')) return;
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'f') { event.preventDefault(); event.stopPropagation(); openFind(); }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 's') { event.preventDefault(); event.stopPropagation(); if (!externalRef.current) void flushSave(); }
  }}>
    <aside className="studio-note-browser" hidden={Boolean(activeDoc) && (focused || (narrow ? !listOpen : prefs.sidebarCollapsed))}>
      {scopeSlot}
      <div className="wb-freenotes-dirbar"><span className="wb-freenotes-dirpath" title={listing?.directory ?? ''}>{listing?.directory || v2.freeNotesNotConfigured}</span><div className="wb-freenotes-diractions">
        {tool(v2.openExternalMarkdown, 'file', () => void handleOpenExternalMarkdown(), undefined, !desktopAvailable)}
        {tool(v2.openFreeNotesDir, 'folder-open', () => void api.openFreeNotesDirectory().catch(error => onError(freeNoteError(error, language))), undefined, !listing?.directory)}
        {tool(v2.changeFreeNotesDir, 'settings', () => void handleChooseDir())}
        {narrow && tool(v2.noteListToggle, 'close', () => setListOpen(false))}
      </div></div>
      <div className="wb-freenotes-create-row">
        <button type="button" className="button primary" disabled={!listing?.directory} onClick={() => { setNewNoteSubfolder(subfolder); setNewNoteTitle(''); setCreateNoteOpen(true); }}><Icon name="plus"/>{v2.newNote}</button>
        <button type="button" className="button secondary wb-freenotes-folder-btn" title={v2.newSubfolder} disabled={!listing?.directory} onClick={() => { setNewFolderName(''); setCreateFolderOpen(true); }}><Icon name="folder"/><span>{v2.newSubfolder}</span></button>
      </div>
      <label className="search-field studio-search"><Icon name="search"/><input type="search" aria-label={v2.searchFreeNotes} placeholder={v2.searchFreeNotes} value={query} onChange={event => void changeFilter('query', event.target.value)}/></label>
      <div className={`studio-note-filters wb-freenotes-filters${showSubfolderSelect ? '' : ' is-single'}`}>
        {showSubfolderSelect && <Select aria-label={v2.allSubfolders} value={subfolder} onChange={event => void changeFilter('subfolder', event.target.value)}><option value="">{v2.allSubfolders}</option>{listing?.subfolders.map(dir => <option key={dir} value={dir}>{dir}</option>)}</Select>}
        <Select aria-label={t('knowledge.sort')} value={sort} onChange={event => { const next = event.target.value as 'recent' | 'title'; void flushSave().then(ok => { if (ok) onSortChange(next); }); }}><option value="recent">{t('knowledge.recent')}</option><option value="title">{t('knowledge.title')}</option></Select>
      </div>
      <div className="studio-result-heading wb-freenotes-count-row">
        <span>{v2.notesCount.replace('{count}', String(listing?.items.length ?? 0))}</span>
        {listing?.truncated && <span className="wb-freenotes-truncated" role="status" title={v2.notesTruncatedHint}>{v2.notesTruncatedHint}</span>}
        {tool(t('studio.refresh'), 'refresh', () => void flushSave().then(ok => { if (ok) void loadListing(false); }), undefined, loading)}
      </div>
      <div className="studio-note-list" role="listbox" aria-label={v2.freeNotesTab} aria-busy={loading}>
        {!listing?.items.length && !loading && <div className="studio-list-empty"><Icon name="edit"/><strong>{query || subfolder ? t('studio.noResults') : v2.freeNoteEmpty}</strong></div>}
        {listing?.items.map(item => <button key={item.relativePath} type="button" className="studio-note-row" role="option" aria-selected={selectedPath === item.relativePath} onClick={() => void selectNote(item)}><strong>{item.title}</strong><span>{stripMarkdownPreviewText(item.excerpt)}</span><small>{item.subfolder || v2.rootFolder}</small></button>)}
      </div>
    </aside>
    {narrow && listOpen && <button type="button" className="wb-notes-drawer-backdrop" aria-label={v2.noteListToggle} onClick={() => setListOpen(false)}/>}
    <section className="studio-note-paper" data-reading-skin={prefs.typography.skin !== 'APP' ? prefs.typography.skin : undefined} style={prefs.typography.skin !== 'APP' ? readingSkinCssVars(prefs.typography.skin) : undefined} aria-busy={docLoading}>
      {!activeDoc && !listing?.directory && !loading ? (
        <EmptyState
          icon="folder-open"
          title={v2.freeNotesNotConfigured}
          description={v2.freeNotesSetupHint}
          action={(
            <div className="wb-empty-note-actions">
              <button type="button" className="button primary" disabled={!desktopAvailable} onClick={() => void handleChooseDir()}>{v2.chooseFreeNotesDir}</button>
              {desktopAvailable && <button type="button" className="button secondary" onClick={() => void handleOpenExternalMarkdown()}>{v2.openExternalMarkdown}</button>}
            </div>
          )}
        />
      ) : !activeDoc ? (
        <EmptyState
          icon="edit"
          title={v2.freeNoteEmpty}
          action={desktopAvailable ? <button type="button" className="button secondary" onClick={() => void handleOpenExternalMarkdown()}>{v2.openExternalMarkdown}</button> : undefined}
        />
      ) : <>
        <div className="wb-note-reading-toolbar wb-note-unified-toolbar">
          {!focused && (narrow
            ? tool(v2.noteListToggle, 'list', () => setListOpen(current => !current), listOpen)
            : tool(prefs.sidebarCollapsed ? v2.expandSidebar : v2.collapseSidebar, 'list', () => updatePrefs({...prefsRef.current, sidebarCollapsed: !prefsRef.current.sidebarCollapsed}), !prefs.sidebarCollapsed)
          )}
          {isExternal ? (
            <div className="wb-note-external-title" title={activeDoc.relativePath}>
              <Icon name="file"/>
              <span>{activeDoc.title}</span>
              <span className="wb-note-external-badge">{v2.externalReadonlyBadge}</span>
            </div>
          ) : (
            <button data-note-popover-toggle type="button" className="wb-note-switch-trigger" title={`${v2.quickSwitch} · ${activeDoc.relativePath}`} aria-label={`${v2.quickSwitch} · ${activeDoc.relativePath}`} aria-expanded={popover === 'switch'} onClick={() => void openSwitcher()}><Icon name="file"/><span>{activeDoc.title}</span><Icon name="chevron-down"/></button>
          )}
          {!focused && (isExternal ? (
            <button type="button" className="button ghost wb-note-return-btn" onClick={() => setExternalDoc(null)}>{v2.returnToFolderNotes}</button>
          ) : (
            <div className="wb-md-mode-switch" role="group" aria-label={v2.previewMode}>
              {(['edit', 'split', 'preview'] as const).map(item => <button key={item} type="button" disabled={Boolean(activeDoc.readOnly) && item !== 'preview'} aria-pressed={mode === item} className={mode === item ? 'is-active' : undefined} onClick={() => changeMode(item)}>{item === 'edit' ? v2.editMode : item === 'split' ? v2.splitMode : v2.previewMode}</button>)}
            </div>
          ))}
          <NoteReadingTools focused={focused} onToggleFocus={() => void toggleFocus()} tocOpen={tocOpen}
            onToggleToc={() => { if (effectiveMode === 'edit') changeMode('preview'); setTocOpen(current => !current); }}
            findOpen={findOpen} onFind={openFind}
            skin={prefs.typography.skin} skinOpen={popover === 'skin'}
            onToggleSkin={() => { setMoreMenuPos(null); setPopover(current => current === 'skin' ? null : 'skin'); }}
            typographyOpen={popover === 'type'} onToggleTypography={() => { setMoreMenuPos(null); setPopover(current => current === 'type' ? null : 'type'); }}
            alwaysOnTop={alwaysOnTop} topBusy={topBusy} onToggleTop={() => void toggleTop()}
            onEdit={() => changeMode('edit')} editDisabled={Boolean(activeDoc.readOnly || isExternal)}/>
          {!focused && (
            <button
              type="button"
              className="icon-button"
              title={v2.moreActions}
              aria-label={v2.moreActions}
              aria-haspopup="menu"
              aria-expanded={Boolean(moreMenuPos)}
              onClick={event => {
                if (moreMenuPos) { setMoreMenuPos(null); return; }
                const rect = event.currentTarget.getBoundingClientRect();
                setPopover(null);
                setMoreMenuPos({x: Math.max(8, rect.right - 220), y: rect.bottom + 4});
              }}
            >
              <Icon name="more"/>
            </button>
          )}
          {popover && <div ref={popoverRef} className={`wb-note-popover is-${popover}`} role="dialog" aria-label={popover === 'switch' ? v2.quickSwitch : popover === 'skin' ? v2.readingSkin : v2.typography}>
            {popover === 'switch' ? <><input autoFocus type="search" value={switchQuery} aria-label={v2.quickSwitchSearch} placeholder={v2.quickSwitchSearch} onChange={event => setSwitchQuery(event.target.value)}/><div className="wb-note-switch-results">
              {([[v2.pinnedNotes, pinnedItems], [v2.recentNotes, recentItems], [v2.allNotes, remainingItems]] as const).map(([label, items]) => items.length ? <section key={label}><h3>{label}</h3>{items.map(item => { const pinned = prefs.pinned.includes(freeNoteIdentity(rootRef.current, item.relativePath)); return <div key={item.relativePath} className="wb-note-switch-row"><button type="button" aria-current={item.relativePath === selectedPath ? 'page' : undefined} onClick={() => void selectNote(item)}><strong>{item.title}</strong><small>{item.relativePath}</small></button><button type="button" className="icon-button" aria-label={`${pinned ? v2.unpinNote : v2.pinNote} · ${item.title}`} title={pinned ? v2.unpinNote : v2.pinNote} aria-pressed={pinned} onClick={() => pinNote(item)}><Icon name="star"/></button></div>; })}</section> : null)}
              {!filteredItems.length && <p>{t('studio.noResults')}</p>}
            </div></> : popover === 'skin' ? <NoteSkinControls skin={prefs.typography.skin} onChange={skin => typography({skin})}/> : <NoteTypographyControls typography={prefs.typography} onChange={typography}/>}
          </div>}
        </div>
        {focused && <div className="wb-note-reading-progress" role="progressbar" aria-label={v2.readingProgress} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}><span style={{width: `${progress * 100}%`}}/></div>}
        {findOpen && <div className="wb-note-find-bar" role="search" aria-label={v2.findInNote}><input ref={findInput} type="search" aria-label={v2.findPlaceholder} placeholder={v2.findPlaceholder} value={findQuery} onChange={event => setFindQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); navigateMatch(event.shiftKey ? -1 : 1); } else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeFind(); } }}/><span role="status">{v2.findResults.replace('{current}', String(matches.length ? Math.min(activeMatch + 1, matches.length) : 0)).replace('{total}', String(matches.length))}</span>{tool(v2.findPrevious, 'chevron-up', () => navigateMatch(-1), undefined, !matches.length)}{tool(v2.findNext, 'chevron-down', () => navigateMatch(1), undefined, !matches.length)}{tool(v2.findClose, 'close', closeFind)}</div>}
        {activeDoc.readOnly && !isExternal && <div className="wb-note-notice" role="status">{v2.readOnlyEncoding.replace('{encoding}', activeDoc.encoding)}</div>}
        {!isExternal && value?.readError && <div className="wb-note-notice" role="status">{v2.externalReadFailed}</div>}
        {!isExternal && value?.conflict && <div className="wb-note-conflict" role="alert"><p>{v2.freeNoteConflict}</p><div><button type="button" className="button secondary" disabled={value.saving} onClick={() => { if (session) acceptFreeNoteDiskVersion(session); }}>{v2.useDiskVersion}</button><button type="button" className="button ghost" onClick={() => void copyDraft()}>{v2.copyDraft}</button><button type="button" className="button primary" disabled={value.saving || value.conflict.readOnly} onClick={() => { if (session) void overwriteFreeNoteWithDraft(session); }}>{v2.keepDraftOverwrite}</button></div></div>}
        <div className={`studio-note-editor wb-freenote-editor is-${effectiveMode}`}>
          {effectiveMode !== 'preview' && <MarkdownFormatBar textareaRef={textareaRef} body={activeBody} disabled={docLoading || Boolean(activeDoc.readOnly || isExternal)} onChange={updateDraft}/>}
          <div className="wb-note-reading-body">
            {tocOpen && effectiveMode !== 'edit' && <aside className="wb-note-toc" aria-label={v2.toc}><div><strong>{v2.toc}</strong>{tool(v2.toc, 'close', () => setTocOpen(false))}</div><nav>{parsed.headings.length ? parsed.headings.map(heading => <button key={heading.id} type="button" style={{paddingInlineStart: `${10 + (heading.level - 1) * 10}px`}} aria-current={activeHeading === heading.id ? 'location' : undefined} onClick={() => jumpToHeading(heading.id)}>{heading.text}</button>) : <p>{v2.tocEmpty}</p>}</nav></aside>}
            <div className="wb-freenote-panes">
              {effectiveMode !== 'preview' && <textarea ref={textareaRef} aria-label={activeDoc.title} disabled={docLoading || Boolean(activeDoc.readOnly) || busyModal} placeholder={t('studio.notePlaceholder')} value={activeBody} onChange={event => updateDraft(event.target.value)} onKeyDown={event => handleMarkdownKeyDown(event, activeBody, updateDraft)} onBlur={() => { if (session && !session.value.conflict) void flushFreeNote(session); }}/>} 
              {effectiveMode !== 'edit' && <div ref={previewRef} className="wb-note-reading-scroll" tabIndex={-1} onScroll={onPreviewScroll} style={{'--note-font-size': `${prefs.typography.fontSize}px`, '--note-line-height': prefs.typography.lineHeight, '--note-page-width': prefs.typography.width === 'full' ? '100%' : `${prefs.typography.width}px`} as CSSProperties}><MarkdownDocumentView body={activeBody} document={parsed} readOnly={focused || Boolean(activeDoc.readOnly || isExternal)} onToggleTask={focused || activeDoc.readOnly || isExternal ? undefined : line => updateDraft(toggleMarkdownTaskLine(activeBody, line))} searchQuery={findOpen ? findQuery : ''} activeMatch={activeMatch} onAnchorNavigate={jumpToHeading} resolveLocalImage={isExternal ? undefined : resolveLocalImage} assetScopeKey={`${activeDoc.rootKey}:${activeDoc.relativePath}:${activeDoc.revision}`}/></div>}
            </div>
          </div>
          {!isExternal && (effectiveMode !== 'preview' || isDirty || Boolean(value?.error)) && <div className="studio-note-footer"><div className="studio-note-meta"><span role={value?.error ? 'alert' : 'status'}>{value?.error ? freeNoteError(value.error, language) : value?.saving ? t('note.saving') : isDirty ? v2.draftUnsaved : t('note.saved')}</span><span className="studio-note-count">{t('studio.characterCount', {count: [...activeBody].length})}</span></div><div className="studio-note-actions"><button type="button" className="button ghost" onClick={() => void copyDraft()}>{v2.copyDraft}</button><button type="button" className="button secondary" disabled={value?.saving || Boolean(activeDoc.readOnly) || Boolean(value?.conflict)} onClick={() => void flushSave()}>{value?.error ? t('note.retry') : t('note.save')}</button></div></div>}
        </div>
      </>}
    </section>
    {moreMenuPos && activeDoc && (
      <WorkbenchContextMenu
        x={moreMenuPos.x}
        y={moreMenuPos.y}
        label={activeDoc.title}
        items={moreActions}
        onClose={() => setMoreMenuPos(null)}
      />
    )}
      {createNoteOpen && (
        <FeatureModal title={v2.newNote} onClose={() => { if (!busyModal) setCreateNoteOpen(false); }}>
          <form
            className="wb-simple-form"
            onSubmit={e => {
              e.preventDefault();
              void handleCreateNote();
            }}
          >
            <label>
              {v2.allSubfolders}
              <Select value={newNoteSubfolder} disabled={busyModal} onChange={e => setNewNoteSubfolder(e.target.value)}>
                <option value="">{v2.rootFolder}</option>
                {(listing?.subfolders ?? []).map(dir => (
                  <option key={dir} value={dir}>{dir}</option>
                ))}
              </Select>
            </label>
            <input
              aria-label={v2.newNote}
              data-modal-initial-focus
              maxLength={120}
              placeholder={v2.noteTitlePlaceholder}
              disabled={busyModal}
              value={newNoteTitle}
              onChange={e => setNewNoteTitle(e.target.value)}
            />
            <div className="dialog-actions">
              <button type="button" className="button ghost" disabled={busyModal} onClick={() => setCreateNoteOpen(false)}>{t('common.cancel')}</button>
              <button type="submit" className="button primary" disabled={busyModal || !newNoteTitle.trim()}>{v2.create}</button>
            </div>
          </form>
        </FeatureModal>
      )}

      {createFolderOpen && (
        <FeatureModal title={v2.newSubfolder} onClose={() => { if (!busyModal) setCreateFolderOpen(false); }}>
          <form
            className="wb-simple-form"
            onSubmit={e => {
              e.preventDefault();
              void handleCreateFolder();
            }}
          >
            <input
              aria-label={v2.newSubfolder}
              data-modal-initial-focus
              maxLength={120}
              placeholder={v2.folderNamePlaceholder}
              disabled={busyModal}
              value={newFolderName}
              onChange={e => setNewFolderName(e.target.value)}
            />
            <div className="dialog-actions">
              <button type="button" className="button ghost" disabled={busyModal} onClick={() => setCreateFolderOpen(false)}>{t('common.cancel')}</button>
              <button type="submit" className="button primary" disabled={busyModal || !newFolderName.trim()}>{v2.create}</button>
            </div>
          </form>
        </FeatureModal>
      )}

      {renameOpen && doc && (
        <FeatureModal title={v2.renameNote} onClose={() => { if (!busyModal) setRenameOpen(false); }}>
          <form
            className="wb-simple-form"
            onSubmit={e => {
              e.preventDefault();
              void handleRenameNote();
            }}
          >
            <input
              aria-label={v2.renameNote}
              data-modal-initial-focus
              maxLength={120}
              disabled={busyModal}
              value={renameDraft}
              onChange={e => setRenameDraft(e.target.value)}
            />
            <div className="dialog-actions">
              <button type="button" className="button ghost" disabled={busyModal} onClick={() => setRenameOpen(false)}>{t('common.cancel')}</button>
              <button type="submit" className="button primary" disabled={busyModal || !renameDraft.trim()}>{t('note.save')}</button>
            </div>
          </form>
        </FeatureModal>
      )}

      <ConfirmDialog
        open={deleteConfirm && Boolean(doc)}
        title={v2.deleteNote}
        description={v2.deleteNoteConfirm}
        confirmLabel={v2.deleteNote}
        destructive
        busy={busyModal}
        onClose={() => { if (!busyModal) setDeleteConfirm(false); }}
        onConfirm={() => void handleDeleteNote()}
      />
    </div>
  );
}

