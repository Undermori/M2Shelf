import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  api,
  chooseExternalMarkdownFile,
  chooseFreeNotesDirectory,
  desktopAvailable,
} from '../lib/api';
import {compactPath, errorMessage, nodeDisplayTitle} from '../lib/format';
import {
  FREE_NOTE_PREFERENCES_EVENT,
  loadFreeNotePreferences,
  rememberFreeNote,
  rememberFreeNotePosition,
  saveFreeNotePreferences,
  type FreeNotePreferences,
  type NoteTypography,
  type ReadingPosition,
} from '../lib/freeNotePreferences';
import {
  acceptFreeNoteDiskVersion,
  changeFreeNote,
  findFreeNoteSession,
  flushFreeNote,
  freeNoteIdentity,
  getFreeNoteSession,
  hasUnsavedFreeNotes,
  overwriteFreeNoteWithDraft,
  refreshFreeNote,
  removeFreeNoteSession,
  removeFreeNoteSessionsForRoot,
  removeFreeNoteSessionsInSubfolder,
  setFreeNoteActiveRoots,
  type FreeNoteSession,
} from '../lib/freeNoteSessions';
import {
  buildFolderTree,
  folderDisplayName,
  joinDiskPath,
  loadCollapsedNoteTree,
  normalizeRelativePath,
  previewNewNotePath,
  previewNewSubfolderPath,
  previewRenameNotePath,
  sanitizeNoteSegmentPreview,
  saveCollapsedNoteTree,
  stripNoteInputExtension,
  treeCollapseKey,
  type FreeFolderTree,
  type FreeNoteTreeNode,
} from '../lib/freeNotesTree';
import {useI18n} from '../lib/i18n';
import {
  findMarkdownMatches,
  parseMarkdownDocument,
  stripMarkdownPreviewText,
  toggleMarkdownTaskLine,
} from '../lib/markdownDoc';
import {noteMarkdown, saveMarkdown} from '../lib/noteMarkdown';
import {
  isNoteFocusShortcut,
  loadFreeNoteMode,
  noteFocusShortcutBlocked,
  saveFreeNoteMode,
} from '../lib/noteReading';
import {notifyToast} from '../lib/toast';
import {freeNoteError, workbenchV2Copy} from '../lib/workbenchV2Copy';
import {useNoteAlwaysOnTop} from '../hooks/useNoteReading';
import type {CollectionTarget} from '../types/collection';
import type {LibraryRoot} from '../types/media';
import {
  targetKey,
  type WorkNoteEntry,
  type WorkNoteSort,
  type WorkbenchSortPreferences,
  type WorkbenchSortUpdate,
} from '../types/workbench';
import type {FreeNoteDocument, FreeNoteSummary, FreeNotesListing} from '../types/workspace';
import {ConfirmDialog} from './ConfirmDialog';
import {FeatureModal} from './FeatureModal';
import {Icon, type IconName} from './Icon';
import {MarkdownDocumentView} from './MarkdownDocumentView';
import {handleMarkdownKeyDown, MarkdownFormatBar} from './MarkdownEditorTools';
import {NoteReadingTools, NoteSkinControls, NoteTypographyControls} from './NoteReadingToolbar';
import {NoteFindReplaceBar} from './NoteFindReplaceBar';
import {NoteScriptMetricsBar} from './NoteScriptMetricsBar';
import {readingSkinCssVars} from '../lib/readingSkins';
import {NoteReferenceDrawer} from './NoteReferenceDrawer';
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
import {
  appendToPrivateNote,
  clearPrivateNote,
  flushPrivateNotes,
  hasUnsavedPrivateNotes,
  StudioNoteEditor,
} from './PrivateNote';
import {Select} from './Select';
import {WorkbenchContextMenu, type WorkbenchMenuAction} from './WorkbenchContextMenu';

export interface StudioTargetRequest {
  target: CollectionTarget | null;
  nodeId?: number;
  title?: string;
  sequence: number;
  screenshotId?: number;
}

export interface UnifiedNotesStudioProps {
  onFocusModeChange?: (focused: boolean) => void;
  onNoteFocusAvailableChange?: (available: boolean) => void;
  active?: boolean;
  roots: LibraryRoot[];
  revision: number;
  refreshKey?: number;
  busy: boolean;
  sortPreferences?: WorkbenchSortPreferences;
  onSortPreferenceChange?: (update: WorkbenchSortUpdate) => void;
  onOpenTarget: (target: CollectionTarget, nodeId?: number) => Promise<void>;
  onError: (message: string) => void;
  request: StudioTargetRequest | null;
  freeNoteRequest: {path: string; rootKey?: string; sequence: number} | null;
  noteActionRequest?: {action: 'open-external' | 'add-folder' | 'new-note' | 'toggle-focus'; sequence: number} | null;
  onOpenGallery: (row: WorkNoteEntry) => void;
  onOpenScreenshot: (id: number) => void;
  onOpenProjectFolder: (folderId: number, relativeDir?: string) => void;
}

type PersistedActiveNote =
  | {kind: 'free'; path: string; rootKey?: string}
  | {kind: 'work'; target: CollectionTarget; nodeId?: number};

type ActiveKind = 'free' | 'external' | 'work' | null;

interface FreeNoteWithRoot extends FreeNoteSummary {
  rootKey: string;
  folderName: string;
  directory: string;
}

interface DeleteNoteTarget {
  rootKey: string;
  directory: string;
  relativePath: string;
  title: string;
  revision: string;
}

interface RenameNoteTarget {
  rootKey: string;
  directory: string;
  relativePath: string;
  title: string;
}

interface DeleteSubfolderTarget {
  rootKey: string;
  directory: string;
  subfolder: string;
  noteCount: number;
  subfolderCount: number;
}

interface RemoveFolderTarget {
  rootKey: string;
  name: string;
  directory: string;
}

interface ContextMenuState {
  x: number;
  y: number;
  label: string;
  items: WorkbenchMenuAction[];
}

const ACTIVE_NOTE_KEY = 'm2shelf.notes.active.v2';
const readingScrollBehavior = (): ScrollBehavior =>
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';

function loadSavedActiveNote(): PersistedActiveNote | null {
  try {
    const raw = JSON.parse(localStorage.getItem(ACTIVE_NOTE_KEY) ?? 'null') as unknown;
    if (!raw || typeof raw !== 'object') return null;
    const obj = raw as Record<string, unknown>;
    if (obj.kind === 'free' && typeof obj.path === 'string' && obj.path) {
      return {
        kind: 'free',
        path: obj.path,
        ...(typeof obj.rootKey === 'string' && obj.rootKey ? {rootKey: obj.rootKey} : {}),
      };
    }
    if (obj.kind === 'work' && obj.target && typeof obj.target === 'object') {
      const target = obj.target as Record<string, unknown>;
      if ((target.kind === 'NODE' || target.kind === 'BOOK') && typeof target.id === 'number') {
        return {
          kind: 'work',
          target: {kind: target.kind, id: target.id},
          nodeId: typeof obj.nodeId === 'number' ? obj.nodeId : undefined,
        };
      }
    }
  } catch {
    /* Storage failure falls back cleanly to first available note. */
  }
  return null;
}

function persistActiveNote(value: PersistedActiveNote) {
  try {
    localStorage.setItem(ACTIVE_NOTE_KEY, JSON.stringify(value));
  } catch {
    /* Restricted storage must never block note switching. */
  }
}

function WorkNotePickerModal({
  open,
  roots,
  onClose,
  onPick,
  onError,
}: {
  open: boolean;
  roots: LibraryRoot[];
  onClose: () => void;
  onPick: (entry: WorkNoteEntry) => void;
  onError: (msg: string) => void;
}) {
  const {t, language} = useI18n();
  const v2 = workbenchV2Copy[language];
  const [query, setQuery] = useState('');
  const [rootId, setRootId] = useState('');
  const [mediaKind, setMediaKind] = useState('');
  const [rows, setRows] = useState<WorkNoteEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const reqGen = useRef(0);
  const errorRef = useRef(onError);
  errorRef.current = onError;

  useEffect(() => {
    if (!open) return;
    const token = ++reqGen.current;
    setLoading(true);
    const timer = window.setTimeout(() => {
      void api
        .listWorkNotes({
          notesOnly: false,
          rootId: rootId ? Number(rootId) : null,
          mediaKind: mediaKind || null,
          query: query.trim(),
          offset: 0,
          limit: 60,
          sort: 'recent',
        })
        .then(page => {
          if (token === reqGen.current) setRows(page.items);
        })
        .catch(err => {
          if (token === reqGen.current) errorRef.current(errorMessage(err));
        })
        .finally(() => {
          if (token === reqGen.current) setLoading(false);
        });
    }, query ? 160 : 0);
    return () => {
      reqGen.current++;
      window.clearTimeout(timer);
    };
  }, [open, query, rootId, mediaKind, language]);

  const dedupedRows = useMemo(() => {
    const nodeTitles = new Map<number, string>();
    for (const row of rows) {
      if (row.target.kind === 'NODE') {
        nodeTitles.set(row.nodeId, row.title.trim().toLowerCase());
      }
    }
    return rows.filter(row => {
      if (row.target.kind !== 'BOOK' || row.body.trim()) return true;
      return nodeTitles.get(row.nodeId) !== row.title.trim().toLowerCase();
    });
  }, [rows]);

  if (!open) return null;

  return (
    <FeatureModal title={v2.pickWorkModalTitle} onClose={onClose}>
      <div className="wb-work-picker-modal">
        <div className="wb-picker-search">
          <Icon name="search" />
          <input
            data-modal-initial-focus
            type="search"
            aria-label={t('studio.searchNotes')}
            placeholder={t('studio.searchNotes')}
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
        </div>
        <div className="wb-work-picker-filters">
          <Select aria-label={t('search.scope')} value={rootId} onChange={e => setRootId(e.target.value)}>
            <option value="">{t('search.allLibraries')}</option>
            {roots.map(item => (
              <option key={item.id} value={item.id}>
                {item.displayName}
              </option>
            ))}
          </Select>
          <Select aria-label={t('filters.media')} value={mediaKind} onChange={e => setMediaKind(e.target.value)}>
            <option value="">{t('filters.media')}</option>
            {(['ANIMATION', 'LIVE_ACTION', 'COMIC', 'EBOOK', 'DOUJIN', 'ARTBOOK'] as const).map(kind => (
              <option key={kind} value={kind}>
                {t(
                  (
                    {
                      ANIMATION: 'comic.animation',
                      LIVE_ACTION: 'library.liveAction',
                      COMIC: 'comic.name',
                      EBOOK: 'ebook.name',
                      DOUJIN: 'doujin.name',
                      ARTBOOK: 'artbook.name',
                    } as const
                  )[kind],
                )}
              </option>
            ))}
          </Select>
        </div>
        <div className="wb-work-picker-list" role="listbox" aria-label={v2.pickWorkModalTitle} aria-busy={loading}>
          {!loading && dedupedRows.length === 0 && <p className="wb-work-picker-empty">{t('studio.noResults')}</p>}
          {dedupedRows.map(row => (
            <button
              key={targetKey(row.target)}
              type="button"
              role="option"
              aria-selected={false}
              className="studio-note-row"
              onClick={() => onPick(row)}
            >
              <strong>{row.title}</strong>
              {row.body && <span>{stripMarkdownPreviewText(row.body)}</span>}
              <small>{row.libraryName}</small>
            </button>
          ))}
        </div>
      </div>
    </FeatureModal>
  );
}

export function UnifiedNotesStudio({
  onFocusModeChange,
  onNoteFocusAvailableChange,
  active = true,
  roots,
  revision,
  refreshKey,
  sortPreferences,
  onSortPreferenceChange,
  onOpenTarget,
  onError,
  request,
  freeNoteRequest,
  noteActionRequest,
  onOpenGallery,
  onOpenScreenshot,
  onOpenProjectFolder,
}: UnifiedNotesStudioProps) {
  const {t, language} = useI18n();
  const v2 = workbenchV2Copy[language];
  const formId = useId();
  const hasMultiFoldersApi = typeof api.listFreeNoteFolders === 'function';
  const hasFreeNotesApi = hasMultiFoldersApi || typeof api.listFreeNotes === 'function';

  // Shared sort preference
  const persistedSort = sortPreferences?.notesSort;
  const userSorted = useRef(false);
  const [sort, setSort] = useState<WorkNoteSort>(persistedSort ?? 'recent');
  useEffect(() => {
    if (persistedSort && !userSorted.current) setSort(persistedSort);
  }, [persistedSort]);

  // Unified query & directory tree state
  const [query, setQuery] = useState('');
  const [collapsedTree, setCollapsedTree] = useState<Set<string>>(loadCollapsedNoteTree);
  const [contextLocation, setContextLocation] = useState<{rootKey: string; subfolder: string}>({
    rootKey: '',
    subfolder: '',
  });

  // Free notes data (multi-folder) & session
  const [freeFolders, setFreeFolders] = useState<FreeNotesListing[]>([]);
  const [allFreeItems, setAllFreeItems] = useState<FreeNoteWithRoot[]>([]);
  const [freeLoading, setFreeLoading] = useState(hasFreeNotesApi);
  const [freeReady, setFreeReady] = useState(!hasFreeNotesApi);
  const [session, setSession] = useState<FreeNoteSession | null>(null);
  const [externalDoc, setExternalDoc] = useState<FreeNoteDocument | null>(null);
  const value = useSyncExternalStore(
    useCallback(
      listener => {
        if (!session) return () => {};
        session.listeners.add(listener);
        return () => {
          session.listeners.delete(listener);
        };
      },
      [session],
    ),
    () => session?.value ?? null,
  );
  const doc = value?.document ?? null;
  const draftBody = value?.body ?? '';
  const [docLoading, setDocLoading] = useState(false);

  // Work notes data
  const [workRows, setWorkRows] = useState<WorkNoteEntry[]>([]);
  const [workTotal, setWorkTotal] = useState(0);
  const [workOffset, setWorkOffset] = useState(0);
  const [workLoading, setWorkLoading] = useState(true);
  const [workFailed, setWorkFailed] = useState(false);
  const [workReady, setWorkReady] = useState(false);
  const [workRefresh, setWorkRefresh] = useState(0);
  const [selectedWork, setSelectedWork] = useState<WorkNoteEntry | null>(null);
  const [adHocWork, setAdHocWork] = useState<WorkNoteEntry | null>(null);
  const [exportBusy, setExportBusy] = useState(false);
  const [refDrawerOpen, setRefDrawerOpen] = useState(false);
  const [workEditRequest, setWorkEditRequest] = useState(0);
  const [workFocusRequest, setWorkFocusRequest] = useState(0);
  const [handledWorkEditReq, setHandledWorkEditReq] = useState(0);

  // Unified active note kind
  const [activeKind, setActiveKind] = useState<ActiveKind>(null);
  const [freeFocused, setFreeFocused] = useState(false);
  const [workFocused, setWorkFocused] = useState(false);
  const anyFocused = activeKind === 'work' ? workFocused : freeFocused;

  // Reading & editor preferences
  const [mode, setMode] = useState<'edit' | 'split' | 'preview'>(loadFreeNoteMode);
  const [narrow, setNarrow] = useState(false);
  const [compactEditor, setCompactEditor] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [tocOpen, setTocOpen] = useState(false);
  const [popover, setPopover] = useState<'switch' | 'skin' | 'type' | null>(null);
  const [switchQuery, setSwitchQuery] = useState('');
  const [moreMenuPos, setMoreMenuPos] = useState<{x: number; y: number} | null>(null);
  const [sidebarMenuPos, setSidebarMenuPos] = useState<{x: number; y: number} | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [replaceText, setReplaceText] = useState('');
  const [activeMatch, setActiveMatch] = useState(0);
  const [tocTab, setTocTab] = useState<'toc' | 'proofread'>('toc');
  const [quickReturnTo, setQuickReturnTo] = useState<'preview' | 'focus' | null>(null);
  const [selectedText, setSelectedText] = useState('');
  const [activeHeading, setActiveHeading] = useState('');
  const [progress, setProgress] = useState(0);
  const {alwaysOnTop, topBusy, toggleTop} = useNoteAlwaysOnTop(() => onError(v2.alwaysOnTopFailed));
  const [prefs, setPrefs] = useState(loadFreeNotePreferences);

  // Modals & confirmations
  const [pickerOpen, setPickerOpen] = useState(false);
  const [createNoteOpen, setCreateNoteOpen] = useState(false);
  const [newNoteRootKey, setNewNoteRootKey] = useState('');
  const [newNoteSubfolder, setNewNoteSubfolder] = useState('');
  const [newNoteTitle, setNewNoteTitle] = useState('');
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [newFolderRootKey, setNewFolderRootKey] = useState('');
  const [newFolderParent, setNewFolderParent] = useState('');
  const [newFolderName, setNewFolderName] = useState('');
  const [renameTarget, setRenameTarget] = useState<RenameNoteTarget | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [deleteNoteTarget, setDeleteNoteTarget] = useState<DeleteNoteTarget | null>(null);
  const [deleteSubfolderTarget, setDeleteSubfolderTarget] = useState<DeleteSubfolderTarget | null>(null);
  const [removeFolderTarget, setRemoveFolderTarget] = useState<RemoveFolderTarget | null>(null);
  const [deleteWorkTarget, setDeleteWorkTarget] = useState<WorkNoteEntry | null>(null);
  const [busyModal, setBusyModal] = useState(false);

  // Refs & request generations
  const alive = useRef(true);
  const rootElement = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const findInput = useRef<HTMLInputElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const restoreRef = useRef<ReadingPosition | null>(null);
  const positionTimer = useRef(0);
  const visiblePositionRef = useRef<{key: string; position: ReadingPosition} | null>(null);
  const focusBusy = useRef(false);
  const modalBusyRef = useRef(false);

  const validRootsRef = useRef<Set<string>>(new Set());
  const freeFoldersRef = useRef<FreeNotesListing[]>([]);
  freeFoldersRef.current = freeFolders;
  const listGen = useRef(0);
  const docGen = useRef(0);
  const workGen = useRef(0);
  const navGen = useRef(0);
  const extGen = useRef(0);
  const switchGen = useRef(0);
  const linkedSelection = useRef<string | null>(null);
  const confirmedWorks = useRef(new Map<string, {body: string; revision: number; updatedAt: string}>());
  const initialResolvedRef = useRef(false);
  const pendingFreeReqRef = useRef<{path: string; rootKey?: string} | null>(null);
  const pendingWorkReqRef = useRef<StudioTargetRequest | null>(null);

  const sessionRef = useRef(session);
  sessionRef.current = session;
  const externalRef = useRef(externalDoc);
  externalRef.current = externalDoc;
  const activeKindRef = useRef(activeKind);
  activeKindRef.current = activeKind;
  const selectedWorkRef = useRef(selectedWork);
  selectedWorkRef.current = selectedWork;
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const optionsRef = useRef({query, sort});
  optionsRef.current = {query, sort};
  const latest = useRef({active, language, onError, onFocusModeChange});
  latest.current = {active, language, onError, onFocusModeChange};

  useEffect(() => {
    const refresh = (event: Event) => {
      const next = (event as CustomEvent<FreeNotePreferences>).detail ?? loadFreeNotePreferences();
      prefsRef.current = next;
      setPrefs(next);
    };
    window.addEventListener(FREE_NOTE_PREFERENCES_EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(FREE_NOTE_PREFERENCES_EVENT, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);

  const availableFolders = useMemo(
    () => freeFolders.filter(folder => Boolean(folder.directory) && !folder.unavailable),
    [freeFolders],
  );
  const folderByKey = useMemo(() => {
    const map = new Map<string, FreeNotesListing>();
    for (const folder of freeFolders) map.set(folder.rootKey, folder);
    return map;
  }, [freeFolders]);
  const folderTrees = useMemo(() => freeFolders.map(buildFolderTree), [freeFolders]);
  const flatFreeItems = useMemo<FreeNoteWithRoot[]>(() => {
    const list: FreeNoteWithRoot[] = [];
    for (const folder of availableFolders) {
      const directory = folder.directory ?? '';
      const name = folderDisplayName(directory, folder.name);
      for (const item of folder.items) {
        list.push({...item, rootKey: folder.rootKey, folderName: name, directory});
      }
    }
    return list;
  }, [availableFolders]);

  const activeDoc = externalDoc ?? doc;
  const isExternal = activeKind === 'external' && Boolean(externalDoc);
  const activeBody = isExternal && externalDoc ? externalDoc.body : draftBody;
  const parsed = useMemo(() => parseMarkdownDocument(activeBody), [activeBody]);
  const matches = useMemo(
    () => findMarkdownMatches(parsed, findOpen ? findQuery : ''),
    [parsed, findOpen, findQuery],
  );
  const textMatches = useMemo(
    () => (findOpen ? findTextMatches(activeBody, findQuery) : []),
    [findOpen, activeBody, findQuery],
  );
  const proofreadMarkers = useMemo(() => extractProofreadMarkers(activeBody), [activeBody]);
  const effectiveMode =
    freeFocused || activeDoc?.readOnly || isExternal
      ? 'preview'
      : compactEditor && mode === 'split'
        ? 'preview'
        : mode;
  const effectiveFindCount =
    effectiveMode === 'edit' || (effectiveMode === 'split' && replaceOpen)
      ? textMatches.length
      : matches.length;
  const isDirty = !isExternal && activeKind === 'free' && Boolean(value && value.body !== value.document.body);
  const selectedFreeKey =
    activeKind === 'free' && doc ? freeNoteIdentity(doc.rootKey, doc.relativePath) : null;
  const activeDocFolder = activeDoc && !isExternal ? folderByKey.get(activeDoc.rootKey) ?? null : null;

  const updatePrefs = (next: FreeNotePreferences) => {
    prefsRef.current = next;
    setPrefs(next);
    saveFreeNotePreferences(next);
  };

  const toggleTreeCollapsed = (key: string) => {
    setCollapsedTree(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      saveCollapsedNoteTree(next);
      return next;
    });
  };

  const expandTreeAncestors = (rootKey: string, subfolder: string) => {
    const normalized = normalizeRelativePath(subfolder);
    const keysToExpand = [treeCollapseKey(rootKey)];
    if (normalized) {
      const parts = normalized.split('/');
      let cur = '';
      for (const part of parts) {
        cur = cur ? `${cur}/${part}` : part;
        keysToExpand.push(treeCollapseKey(rootKey, cur));
      }
    }
    setCollapsedTree(prev => {
      let changed = false;
      const next = new Set(prev);
      for (const key of keysToExpand) {
        if (next.delete(key)) changed = true;
      }
      if (!changed) return prev;
      saveCollapsedNoteTree(next);
      return next;
    });
  };

  const resolveDefaultRootKey = (preferredRootKey?: string): string => {
    if (preferredRootKey && availableFolders.some(f => f.rootKey === preferredRootKey)) return preferredRootKey;
    if (contextLocation.rootKey && availableFolders.some(f => f.rootKey === contextLocation.rootKey)) {
      return contextLocation.rootKey;
    }
    if (doc && availableFolders.some(f => f.rootKey === doc.rootKey)) return doc.rootKey;
    return availableFolders[0]?.rootKey ?? '';
  };

  const openCreateNoteModal = (preferredRootKey?: string, preferredSubfolder?: string) => {
    const rootKey = resolveDefaultRootKey(preferredRootKey);
    const folder = folderByKey.get(rootKey);
    const candidateSub =
      preferredSubfolder !== undefined
        ? normalizeRelativePath(preferredSubfolder)
        : contextLocation.rootKey === rootKey
          ? normalizeRelativePath(contextLocation.subfolder)
          : doc && doc.rootKey === rootKey
            ? normalizeRelativePath(doc.subfolder)
            : '';
    const validSub = candidateSub && folder?.subfolders.includes(candidateSub) ? candidateSub : '';
    setNewNoteRootKey(rootKey);
    setNewNoteSubfolder(validSub);
    setNewNoteTitle('');
    setCreateNoteOpen(true);
  };

  const openCreateFolderModal = (preferredRootKey?: string, preferredParent?: string) => {
    const rootKey = resolveDefaultRootKey(preferredRootKey);
    const folder = folderByKey.get(rootKey);
    const candidateParent =
      preferredParent !== undefined
        ? normalizeRelativePath(preferredParent)
        : contextLocation.rootKey === rootKey
          ? normalizeRelativePath(contextLocation.subfolder)
          : doc && doc.rootKey === rootKey
            ? normalizeRelativePath(doc.subfolder)
            : '';
    const validParent = candidateParent && folder?.subfolders.includes(candidateParent) ? candidateParent : '';
    setNewFolderRootKey(rootKey);
    setNewFolderParent(validParent);
    setNewFolderName('');
    setCreateFolderOpen(true);
  };

  const copyTextToClipboard = async (text: string, successMessage: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notifyToast('success', successMessage);
    } catch {
      onError(v2.draftCopyFailed);
    }
  };

  const openFolderInExplorer = async (rootKey: string, subfolder: string | null = null) => {
    try {
      if (typeof api.openFreeNoteFolder === 'function') {
        await api.openFreeNoteFolder(rootKey, subfolder);
      } else {
        await api.openFreeNotesDirectory();
      }
    } catch (error) {
      onError(freeNoteError(error, language));
    }
  };

  const resolveLocalImage = useCallback(
    (assetPath: string) => {
      if (!doc || isExternal) return Promise.reject(new Error('UNAVAILABLE'));
      return api.readFreeNoteAsset(doc.relativePath, assetPath, doc.rootKey);
    },
    [doc?.relativePath, doc?.rootKey, isExternal],
  );

  const capturePosition = (): ReadingPosition | null => {
    const pane = previewRef.current;
    if (!pane) return null;
    const top = pane.getBoundingClientRect().top;
    const block = [...pane.querySelectorAll<HTMLElement>('[data-markdown-block]')].find(
      item => item.getBoundingClientRect().bottom > top + 2,
    );
    let heading = '';
    for (const item of pane.querySelectorAll<HTMLElement>('[data-md-heading]')) {
      if (item.getBoundingClientRect().top <= top + 36) heading = item.id;
    }
    return {
      block: block?.dataset.markdownBlock ?? '',
      offset: block ? top - block.getBoundingClientRect().top : 0,
      scrollTop: pane.scrollTop,
      heading,
    };
  };

  const storePosition = () => {
    window.clearTimeout(positionTimer.current);
    const current = sessionRef.current;
    if (!current || activeKindRef.current !== 'free' || externalRef.current) return;
    const position =
      (latest.current.active ? capturePosition() : null) ??
      (visiblePositionRef.current?.key === current.key ? visiblePositionRef.current.position : null);
    if (position) {
      visiblePositionRef.current = {key: current.key, position};
      updatePrefs(rememberFreeNotePosition(prefsRef.current, current.rootKey, current.path, position));
    }
  };

  const flushBeforeSwitch = async (): Promise<boolean> => {
    if (sessionRef.current && hasUnsavedFreeNotes()) {
      const ok = await flushFreeNote(sessionRef.current);
      if (!ok) {
        latest.current.onError(workbenchV2Copy[latest.current.language].draftUnsaved);
        return false;
      }
    }
    if (hasUnsavedPrivateNotes()) {
      try {
        await flushPrivateNotes();
      } catch {
        latest.current.onError(workbenchV2Copy[latest.current.language].draftUnsaved);
        return false;
      }
    }
    return true;
  };

  const openFreeDocument = async (rootKey: string, path: string, activate = true) => {
    const token = ++docGen.current;
    storePosition();
    setDocLoading(true);
    try {
      let target = findFreeNoteSession(rootKey, path);
      if (target) await refreshFreeNote(target);
      if (!target) {
        const loaded = await api.readFreeNote(path, rootKey);
        if (
          !alive.current ||
          token !== docGen.current ||
          !validRootsRef.current.has(rootKey) ||
          loaded.rootKey !== rootKey ||
          loaded.relativePath !== path
        ) {
          return;
        }
        target = getFreeNoteSession(rootKey, loaded);
      }
      if (!alive.current || token !== docGen.current || !validRootsRef.current.has(rootKey)) return;
      const savedPosition = prefsRef.current.positions[freeNoteIdentity(rootKey, path)];
      restoreRef.current = savedPosition ?? {block: '', offset: 0, scrollTop: 0, heading: ''};
      setExternalDoc(null);
      setSession(target);
      sessionRef.current = target;
      setContextLocation({rootKey, subfolder: target.value.document.subfolder});
      expandTreeAncestors(rootKey, target.value.document.subfolder);
      if (activate) {
        setActiveKind('free');
        activeKindRef.current = 'free';
        setFreeFocused(false);
        setWorkFocused(false);
        setRefDrawerOpen(false);
        persistActiveNote({kind: 'free', path, rootKey});
      }
      setActiveMatch(0);
      setListOpen(false);
      setPopover(null);
      setMoreMenuPos(null);
      setContextMenu(null);
      updatePrefs(rememberFreeNote(prefsRef.current, rootKey, path));
      if (pendingFreeReqRef.current?.path === path) pendingFreeReqRef.current = null;
    } catch (error) {
      if (alive.current && token === docGen.current) {
        latest.current.onError(freeNoteError(error, latest.current.language));
      }
    } finally {
      if (alive.current && token === docGen.current) setDocLoading(false);
    }
  };

  const fetchFreeFolders = async (searchQuery: string, sortBy: WorkNoteSort): Promise<FreeNotesListing[]> => {
    if (hasMultiFoldersApi) {
      return api.listFreeNoteFolders(searchQuery, sortBy);
    }
    const single = await api.listFreeNotes(searchQuery, null, sortBy);
    if (!single.directory) return [];
    return [{...single, name: folderDisplayName(single.directory, single.name), unavailable: false}];
  };

  const findNoteTargetInFolders = (
    folders: FreeNotesListing[],
    path: string,
    preferredRootKey?: string,
  ): {rootKey: string; path: string} | null => {
    if (preferredRootKey) {
      const exactFolder = folders.find(f => f.rootKey === preferredRootKey && !f.unavailable);
      if (exactFolder) return {rootKey: exactFolder.rootKey, path};
    }
    for (const folder of folders) {
      if (!folder.unavailable && folder.items.some(item => item.relativePath === path)) {
        return {rootKey: folder.rootKey, path};
      }
    }
    const firstValid = folders.find(f => Boolean(f.directory) && !f.unavailable);
    return firstValid ? {rootKey: firstValid.rootKey, path} : null;
  };

  const loadFreeListing = async (
    silent = false,
    explicitTarget?: {path: string; rootKey?: string},
  ): Promise<FreeNotesListing[]> => {
    if (!hasFreeNotesApi) {
      setFreeFolders([]);
      validRootsRef.current = new Set();
      setFreeNoteActiveRoots([]);
      setFreeLoading(false);
      setFreeReady(true);
      return [];
    }
    const token = ++listGen.current;
    const options = {...optionsRef.current};
    if (!silent) setFreeLoading(true);
    try {
      if (sessionRef.current && hasUnsavedFreeNotes()) {
        const flushed = await flushFreeNote(sessionRef.current);
        if (!alive.current || token !== listGen.current) return [];
        if (!flushed) {
          latest.current.onError(workbenchV2Copy[latest.current.language].draftUnsaved);
        }
      }
      const folders = await fetchFreeFolders(options.query.trim(), options.sort);
      if (!alive.current || token !== listGen.current) return [];
      const nextValidKeys = folders
        .filter(f => Boolean(f.directory) && !f.unavailable && Boolean(f.rootKey))
        .map(f => f.rootKey);
      validRootsRef.current = new Set(nextValidKeys);
      setFreeNoteActiveRoots(nextValidKeys);
      setFreeFolders(folders);
      if (!options.query.trim()) {
        const merged: FreeNoteWithRoot[] = [];
        for (const folder of folders) {
          if (!folder.directory || folder.unavailable) continue;
          const folderName = folderDisplayName(folder.directory, folder.name);
          for (const item of folder.items) {
            merged.push({...item, rootKey: folder.rootKey, folderName, directory: folder.directory});
          }
        }
        setAllFreeItems(merged);
      }

      const currentSession = sessionRef.current;
      const validFolders = folders.filter(f => Boolean(f.directory) && !f.unavailable);
      if (validFolders.length === 0) {
        setSession(null);
        sessionRef.current = null;
        if (activeKindRef.current === 'free') {
          setActiveKind(null);
          activeKindRef.current = null;
        }
        return folders;
      }

      const target = explicitTarget ?? pendingFreeReqRef.current;
      if (target) {
        const resolved = findNoteTargetInFolders(validFolders, target.path, target.rootKey);
        if (resolved) {
          await openFreeDocument(resolved.rootKey, resolved.path, true);
        }
      } else if (
        activeKindRef.current === 'free' &&
        currentSession &&
        !validRootsRef.current.has(currentSession.rootKey)
      ) {
        const firstNote = validFolders.flatMap(f =>
          f.items.map(item => ({rootKey: f.rootKey, relativePath: item.relativePath})),
        )[0];
        if (firstNote) {
          await openFreeDocument(firstNote.rootKey, firstNote.relativePath, true);
        } else {
          setSession(null);
          sessionRef.current = null;
          setActiveKind(null);
          activeKindRef.current = null;
        }
      }
      return folders;
    } catch (error) {
      if (alive.current && token === listGen.current) {
        latest.current.onError(freeNoteError(error, latest.current.language));
      }
      return [];
    } finally {
      if (alive.current && token === listGen.current) {
        setFreeLoading(false);
        setFreeReady(true);
      }
    }
  };

  // Load work notes (saved only)
  useEffect(() => {
    const token = ++workGen.current;
    setWorkLoading(true);
    setWorkFailed(false);
    const timer = window.setTimeout(() => {
      void api
        .listWorkNotes({
          notesOnly: true,
          rootId: null,
          mediaKind: null,
          query: query.trim(),
          offset: workOffset,
          limit: 60,
          sort,
        })
        .then(page => {
          if (!alive.current || token !== workGen.current) return;
          const items = page.items.map(row => {
            const latestConfirmed = confirmedWorks.current.get(targetKey(row.target));
            return latestConfirmed && latestConfirmed.revision > row.revision ? {...row, ...latestConfirmed} : row;
          });
          setWorkRows(items);
          setWorkTotal(page.total);
          const currentSelected = selectedWorkRef.current;
          if (currentSelected) {
            const refreshed = items.find(r => targetKey(r.target) === targetKey(currentSelected.target));
            if (refreshed) setSelectedWork(refreshed);
          }
        })
        .catch(err => {
          if (alive.current && token === workGen.current) {
            setWorkFailed(true);
            latest.current.onError(errorMessage(err));
          }
        })
        .finally(() => {
          if (alive.current && token === workGen.current) {
            setWorkLoading(false);
            setWorkReady(true);
          }
        });
    }, query ? 180 : 0);
    return () => {
      workGen.current++;
      window.clearTimeout(timer);
    };
  }, [query, workOffset, workRefresh, revision, refreshKey, language, sort]);

  // Listen for work note saves from anywhere (e.g. detail sheet or quick edit)
  useEffect(() => {
    const saved = (event: Event) => {
      const detail = (event as CustomEvent<{target: CollectionTarget; body: string; revision: number}>).detail;
      if (!detail) return;
      const latestItem = {body: detail.body, revision: detail.revision, updatedAt: new Date().toISOString()};
      confirmedWorks.current.set(targetKey(detail.target), latestItem);
      setWorkRows(current =>
        current.map(row => (targetKey(row.target) === targetKey(detail.target) ? {...row, ...latestItem} : row)),
      );
      setSelectedWork(current =>
        current && targetKey(current.target) === targetKey(detail.target) ? {...current, ...latestItem} : current,
      );
      setAdHocWork(current =>
        current && targetKey(current.target) === targetKey(detail.target) ? {...current, ...latestItem} : current,
      );
      setWorkRefresh(v => v + 1);
    };
    window.addEventListener('m2shelf-note-saved', saved);
    return () => window.removeEventListener('m2shelf-note-saved', saved);
  }, []);

  // Load free notes when query/sort changes
  const actionsRef = useRef({loadFreeListing, openFreeDocument, storePosition, flushBeforeSwitch});
  actionsRef.current = {loadFreeListing, openFreeDocument, storePosition, flushBeforeSwitch};

  useEffect(() => {
    const timer = window.setTimeout(() => void actionsRef.current.loadFreeListing(false), query ? 180 : 0);
    return () => window.clearTimeout(timer);
  }, [query, sort]);

  // Restore last active note once both sources settle initially (if no explicit request)
  useEffect(() => {
    if (initialResolvedRef.current || !freeReady || !workReady) return;
    if (
      pendingFreeReqRef.current ||
      pendingWorkReqRef.current ||
      activeKindRef.current !== null ||
      sessionRef.current ||
      externalRef.current
    ) {
      initialResolvedRef.current = true;
      return;
    }
    initialResolvedRef.current = true;
    const saved = loadSavedActiveNote();
    if (saved?.kind === 'free' && availableFolders.length > 0) {
      const targetFolder = saved.rootKey
        ? availableFolders.find(f => f.rootKey === saved.rootKey && f.items.some(i => i.relativePath === saved.path))
        : availableFolders.find(f => f.items.some(i => i.relativePath === saved.path));
      if (targetFolder) {
        void openFreeDocument(targetFolder.rootKey, saved.path, true);
        return;
      }
    }
    if (saved?.kind === 'work') {
      const matched = workRows.find(r => targetKey(r.target) === targetKey(saved.target));
      if (matched) {
        setSelectedWork(matched);
        setActiveKind('work');
        activeKindRef.current = 'work';
        return;
      }
    }
    for (const folder of availableFolders) {
      if (folder.items.length > 0) {
        const prev = prefsRef.current.last[folder.rootKey];
        const pick =
          prev && folder.items.some(item => item.relativePath === prev) ? prev : folder.items[0].relativePath;
        void openFreeDocument(folder.rootKey, pick, true);
        return;
      }
    }
    if (workRows.length > 0) {
      setSelectedWork(workRows[0]);
      setActiveKind('work');
      activeKindRef.current = 'work';
    }
  }, [freeReady, workReady, availableFolders, workRows]);

  // Explicit request: free note
  useEffect(() => {
    if (!freeNoteRequest) return;
    const req = {path: freeNoteRequest.path, rootKey: freeNoteRequest.rootKey};
    pendingFreeReqRef.current = req;
    initialResolvedRef.current = true;
    const token = ++navGen.current;
    void actionsRef.current.flushBeforeSwitch().then(ok => {
      if (!ok || !alive.current || token !== navGen.current) return;
      optionsRef.current = {...optionsRef.current, query: ''};
      setQuery('');
      void actionsRef.current.loadFreeListing(true, req);
    });
  }, [freeNoteRequest]);

  // Explicit request: work note (from detail or screenshot gallery)
  useEffect(() => {
    if (!request?.target) return;
    pendingWorkReqRef.current = request;
    initialResolvedRef.current = true;
    const requestedTarget = request.target;
    let activeFlag = true;
    linkedSelection.current = targetKey(requestedTarget);
    const token = ++navGen.current;
    void (async () => {
      try {
        if (!(await actionsRef.current.flushBeforeSwitch())) return;
        if (!activeFlag || !alive.current || token !== navGen.current) return;
        let row = workRows.find(item => targetKey(item.target) === targetKey(requestedTarget)) ?? null;
        if (!row) {
          const nodeId = requestedTarget.kind === 'NODE' ? requestedTarget.id : request.nodeId;
          if (!nodeId) throw new Error(t('studio.linkUnavailable'));
          const detail = await api.nodeDetail(nodeId);
          const library = roots.find(item => item.id === detail.node.libraryRootId);
          let title = nodeDisplayTitle({...detail.node, binding: detail.binding}, language);
          if (requestedTarget.kind === 'BOOK') {
            const book = (await api.comicDetail(nodeId)).find(item => item.id === requestedTarget.id);
            if (!book) throw new Error(t('studio.linkUnavailable'));
            title = book.displayName;
          }
          row = {
            target: requestedTarget,
            nodeId,
            title,
            libraryId: detail.node.libraryRootId,
            libraryName: library?.displayName ?? '',
            mediaKind: library?.mediaKind ?? 'VIDEO',
            body: '',
            revision: 0,
            updatedAt: null,
          };
          setAdHocWork(row);
        }
        if (activeFlag && alive.current && linkedSelection.current === targetKey(requestedTarget)) {
          setSelectedWork(row);
          setActiveKind('work');
          activeKindRef.current = 'work';
          setFreeFocused(false);
          setWorkFocused(false);
          setListOpen(false);
          persistActiveNote({kind: 'work', target: row.target, nodeId: row.nodeId});
          setWorkEditRequest(request.sequence);
          pendingWorkReqRef.current = null;
        }
      } catch (err) {
        if (activeFlag && alive.current) latest.current.onError(errorMessage(err));
      }
    })();
    return () => {
      activeFlag = false;
    };
  }, [request, language]);

  // Lifecycle cleanup
  useLayoutEffect(() => {
    alive.current = true;
    return () => {
      actionsRef.current.storePosition();
      const current = sessionRef.current;
      if (current) void flushFreeNote(current);
      if (hasUnsavedPrivateNotes()) void flushPrivateNotes().catch(() => undefined);
      alive.current = false;
      docGen.current++;
      listGen.current++;
      navGen.current++;
      latest.current.onFocusModeChange?.(false);
    };
  }, []);

  // Propagate focus mode out to OrganizePage / AppShell atomically with DOM class commit
  useLayoutEffect(() => {
    latest.current.onFocusModeChange?.(anyFocused);
  }, [anyFocused]);

  // Reset transient overlays when studio hidden
  useEffect(() => {
    if (!active) {
      setListOpen(false);
      setFreeFocused(false);
      setWorkFocused(false);
      setContextMenu(null);
      actionsRef.current.storePosition();
      return;
    }
    const current = sessionRef.current;
    if (current) restoreRef.current = prefsRef.current.positions[current.key] ?? null;
  }, [active]);

  // Sync fs watcher events for free notes (skip redundant initial sync)
  const wasInactiveRef = useRef(false);
  useEffect(() => {
    if (!active) {
      wasInactiveRef.current = true;
      return;
    }
    let live = true;
    let timer = 0;
    const sync = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!live) return;
        void actionsRef.current.loadFreeListing(true);
        const current = sessionRef.current;
        if (current) {
          const req = ++extGen.current;
          restoreRef.current = capturePosition();
          void refreshFreeNote(current).then(res => {
            if (req === extGen.current && res !== 'updated' && sessionRef.current === current) {
              restoreRef.current = null;
            }
          });
        }
      }, 160);
    };
    let unlisten: (() => void) | undefined;
    if (typeof api.onWorkbenchFsChanged === 'function') {
      void api
        .onWorkbenchFsChanged(event => {
          if (event.scope === 'free-notes') sync();
        })
        .then(fn => {
          if (live) unlisten = fn;
          else fn();
        });
    }
    window.addEventListener('focus', sync);
    window.addEventListener('m2shelf-freenotes-dir-changed', sync);
    if (wasInactiveRef.current) {
      wasInactiveRef.current = false;
      sync();
    }
    return () => {
      live = false;
      window.clearTimeout(timer);
      unlisten?.();
      window.removeEventListener('focus', sync);
      window.removeEventListener('m2shelf-freenotes-dir-changed', sync);
    };
  }, [active]);

  // ResizeObserver with 680px breakpoint
  useEffect(() => {
    const element = rootElement.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(entries => {
      const width = entries[0]?.contentRect.width;
      if (width) {
        setNarrow(width < 680);
        setCompactEditor(width < 680);
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [freeFolders.length, workTotal, activeKind]);

  // Scroll restore for free notes
  useLayoutEffect(() => {
    if (!active || (activeKind !== 'free' && activeKind !== 'external') || effectiveMode === 'edit') return;
    const pane = previewRef.current;
    const position = restoreRef.current;
    if (!pane || !position) return;
    const block = [...pane.querySelectorAll<HTMLElement>('[data-markdown-block]')].find(
      item => item.dataset.markdownBlock === position.block,
    );
    const heading = [...pane.querySelectorAll<HTMLElement>('[data-md-heading]')].find(
      item => item.id === position.heading,
    );
    if (block) pane.scrollTop += block.getBoundingClientRect().top - pane.getBoundingClientRect().top + position.offset;
    else if (heading) pane.scrollTop += heading.getBoundingClientRect().top - pane.getBoundingClientRect().top;
    else pane.scrollTop = position.scrollTop;
    restoreRef.current = null;
  }, [
    active,
    activeKind,
    activeDoc?.revision,
    session?.key,
    isExternal,
    effectiveMode,
    freeFocused,
    narrow,
    prefs.typography,
  ]);

  // Free notes reading helpers
  const changeFreeMode = (next: 'edit' | 'split' | 'preview') => {
    storePosition();
    restoreRef.current = !isExternal && session ? (prefsRef.current.positions[session.key] ?? null) : null;
    setMode(next);
    saveFreeNoteMode(next);
    if (freeFocused && next !== 'preview') setFreeFocused(false);
  };

  const toggleFreeFocus = async () => {
    if (focusBusy.current || document.querySelector('[aria-modal=true], dialog[open]')) return;
    const firstFree = flatFreeItems[0] ?? null;
    if (!externalRef.current && !sessionRef.current && !selectedWork) {
      if (workRows.length > 0) {
        setSelectedWork(workRows[0]);
        setActiveKind('work');
        activeKindRef.current = 'work';
        setWorkFocusRequest(v => v + 1);
        return;
      }
      if (!firstFree) {
        notifyToast('info', t('studio.selectWork'));
        return;
      }
    }
    focusBusy.current = true;
    const token = navGen.current;
    const currentRequest = () => alive.current && latest.current.active && token === navGen.current;
    try {
      if (!externalRef.current && !sessionRef.current && firstFree) {
        await openFreeDocument(firstFree.rootKey, firstFree.relativePath, true);
      }
      if (!currentRequest()) return;
      if (!externalRef.current && !sessionRef.current) {
        notifyToast('info', t('studio.selectWork'));
        return;
      }
      const target = externalRef.current ?? sessionRef.current;
      if (!externalRef.current && !freeFocused && sessionRef.current) {
        const ok = await flushFreeNote(sessionRef.current);
        if (!ok) {
          latest.current.onError(v2.draftUnsaved);
          return;
        }
      }
      if (!currentRequest() || (externalRef.current ?? sessionRef.current) !== target) return;
      storePosition();
      restoreRef.current =
        !externalRef.current && sessionRef.current
          ? (prefsRef.current.positions[sessionRef.current.key] ?? null)
          : null;
      if (currentRequest()) {
        setFreeFocused(prev => !prev);
        setListOpen(false);
        setPopover(null);
        setMoreMenuPos(null);
        setSidebarMenuPos(null);
        setContextMenu(null);
      }
    } finally {
      focusBusy.current = false;
    }
  };

  const focusSidebarSearch = () => {
    const input = rootElement.current?.querySelector<HTMLInputElement>('.wb-unified-sidebar .studio-search input');
    if (input) {
      input.focus();
      input.select();
    }
  };

  const openFind = (withReplace = false) => {
    setFindOpen(true);
    if (withReplace && !isExternal && !activeDoc?.readOnly) {
      setReplaceOpen(true);
      if (freeFocused) setFreeFocused(false);
      if (effectiveMode === 'preview') changeFreeMode('edit');
    } else if (effectiveMode === 'edit') {
      changeFreeMode(compactEditor ? 'preview' : 'split');
    }
    window.requestAnimationFrame(() => {
      findInput.current?.focus();
      findInput.current?.select();
    });
  };
  const closeFind = () => {
    setFindOpen(false);
    setReplaceOpen(false);
    setFindQuery('');
    previewRef.current?.focus({preventScroll: true});
  };
  const navigateMatch = (direction: number) => {
    if (!effectiveFindCount) return;
    const next = (activeMatch + direction + effectiveFindCount) % effectiveFindCount;
    setActiveMatch(next);
    if (effectiveMode !== 'preview' && textMatches[next]) {
      focusTextareaAtRange(textareaRef.current, activeBody, textMatches[next].start, textMatches[next].end);
    }
  };
  const replaceCurrent = () => {
    if (!session || isExternal || activeDoc?.readOnly || !textMatches.length) return;
    const idx = Math.min(activeMatch, textMatches.length - 1);
    const nextBody = replaceSingleMatch(activeBody, textMatches[idx], replaceText);
    updateDraft(nextBody);
    notifyToast('success', v2.replacedCount.replace('{count}', '1'));
    window.requestAnimationFrame(() => {
      const updated = findTextMatches(nextBody, findQuery);
      const nextIdx = updated.length ? Math.min(idx, updated.length - 1) : 0;
      setActiveMatch(nextIdx);
      if (updated[nextIdx]) {
        focusTextareaAtRange(textareaRef.current, nextBody, updated[nextIdx].start, updated[nextIdx].end);
      }
    });
  };
  const replaceAll = () => {
    if (!session || isExternal || activeDoc?.readOnly || !findQuery.trim()) return;
    const {body: nextBody, count} = replaceAllMatches(activeBody, findQuery, replaceText);
    if (!count) return;
    updateDraft(nextBody);
    setActiveMatch(0);
    notifyToast('success', v2.replacedCount.replace('{count}', String(count)));
  };
  const quickEditAtLine = (line: number) => {
    if (!session || isExternal || activeDoc?.readOnly || docLoading || busyModal) return;
    const origin: 'preview' | 'focus' = freeFocused ? 'focus' : 'preview';
    setQuickReturnTo(origin);
    if (freeFocused) setFreeFocused(false);
    if (mode === 'preview') changeFreeMode('edit');
    window.requestAnimationFrame(() => focusTextareaAtLine(textareaRef.current, activeBody, line));
  };
  const finishQuickEdit = async () => {
    const origin = quickReturnTo;
    setQuickReturnTo(null);
    if (!origin) return;
    if (session && !session.value.conflict) {
      await flushFreeNote(session);
    }
    if (origin === 'focus') {
      if (session && session.value.body === session.value.document.body && !session.value.error) {
        setFreeFocused(true);
      }
    } else {
      changeFreeMode('preview');
    }
  };
  const jumpToProofreadMarker = (marker: ProofreadMarker) => {
    if (effectiveMode !== 'preview' && textareaRef.current) {
      focusTextareaAtRange(textareaRef.current, activeBody, marker.start, marker.end);
      if (narrow) setTocOpen(false);
      return;
    }
    const nodes = [...(previewRef.current?.querySelectorAll<HTMLElement>('[data-md-line]') ?? [])];
    const exact =
      nodes.find(el => Number(el.dataset.mdLine) === marker.line) ??
      nodes.filter(el => Number(el.dataset.mdLine) <= marker.line).pop() ??
      nodes[0];
    if (exact) {
      exact.scrollIntoView?.({block: 'center', behavior: readingScrollBehavior()});
      exact.classList.add('is-proofread-located');
      window.setTimeout(() => exact.classList.remove('is-proofread-located'), 1400);
    }
    if (narrow) setTocOpen(false);
  };
  const updateSelectionMetrics = () => {
    const ta = textareaRef.current;
    if (ta && document.activeElement === ta) {
      setSelectedText(ta.value.slice(ta.selectionStart, ta.selectionEnd));
      return;
    }
    const sel = typeof window !== 'undefined' ? window.getSelection?.() : null;
    if (sel && !sel.isCollapsed && previewRef.current?.contains(sel.anchorNode)) {
      setSelectedText(sel.toString());
    } else {
      setSelectedText('');
    }
  };
  const handleOpenInExternalEditor = async (relativePath: string, rootKey: string) => {
    if (!desktopAvailable || typeof api.openFreeNoteExternal !== 'function') return;
    if (!(await flushBeforeSwitch())) {
      onError(v2.draftUnsaved);
      return;
    }
    try {
      await api.openFreeNoteExternal(relativePath, rootKey);
      notifyToast('success', v2.openedInExternalEditor);
    } catch (err) {
      onError(freeNoteError(err, language));
    }
  };

  const canFocusCurrentNote = Boolean(
    (activeKind === 'work' && selectedWork) || ((activeKind === 'free' || activeKind === 'external') && activeDoc),
  );
  const noteFocusAvailCbRef = useRef(onNoteFocusAvailableChange);
  noteFocusAvailCbRef.current = onNoteFocusAvailableChange;
  useLayoutEffect(() => {
    noteFocusAvailCbRef.current?.(Boolean(active && canFocusCurrentNote));
    return () => {
      noteFocusAvailCbRef.current?.(false);
    };
  }, [active, canFocusCurrentNote]);

  const freeKeyState = useRef({
    toggleFreeFocus,
    openFind,
    closeFind,
    focusSidebarSearch,
    freeFocused,
    findOpen,
    popover,
    tocOpen,
    listOpen,
    quickReturnTo,
    finishQuickEdit,
    activeKind,
    hasOpenFree: Boolean((activeKind === 'free' || activeKind === 'external') && activeDoc),
    newNote: () => openCreateNoteModal(),
    addFolder: () => void handleAddLocalFolder(),
    openExternal: () => void handleOpenExternalMarkdown(),
    toggleFocus: () => {
      if (activeKindRef.current === 'work' && selectedWorkRef.current) {
        setWorkFocusRequest(v => v + 1);
      } else if ((activeKindRef.current === 'free' || activeKindRef.current === 'external') && Boolean(externalRef.current || sessionRef.current)) {
        void toggleFreeFocus();
      }
    },
  });
  freeKeyState.current = {
    toggleFreeFocus,
    openFind,
    closeFind,
    focusSidebarSearch,
    freeFocused,
    findOpen,
    popover,
    tocOpen,
    listOpen,
    quickReturnTo,
    finishQuickEdit,
    activeKind,
    hasOpenFree: Boolean((activeKind === 'free' || activeKind === 'external') && activeDoc),
    newNote: () => openCreateNoteModal(),
    addFolder: () => void handleAddLocalFolder(),
    openExternal: () => void handleOpenExternalMarkdown(),
    toggleFocus: () => {
      if (activeKindRef.current === 'work' && selectedWorkRef.current) {
        setWorkFocusRequest(v => v + 1);
      } else if ((activeKindRef.current === 'free' || activeKindRef.current === 'external') && Boolean(externalRef.current || sessionRef.current)) {
        void toggleFreeFocus();
      }
    },
  };

  const handledNoteActionSeq = useRef(0);
  useEffect(() => {
    if (!noteActionRequest || noteActionRequest.sequence === handledNoteActionSeq.current) return;
    handledNoteActionSeq.current = noteActionRequest.sequence;
    if (noteActionRequest.action === 'open-external') freeKeyState.current.openExternal();
    else if (noteActionRequest.action === 'add-folder') freeKeyState.current.addFolder();
    else if (noteActionRequest.action === 'new-note') freeKeyState.current.newNote();
    else if (noteActionRequest.action === 'toggle-focus') freeKeyState.current.toggleFocus();
  }, [noteActionRequest]);

  useEffect(() => {
    const element = rootElement.current;
    const find = () => {
      const s = freeKeyState.current;
      if (!latest.current.active || s.activeKind === 'work') return;
      if (s.hasOpenFree) s.openFind();
      else s.focusSidebarSearch();
    };
    const key = (event: globalThis.KeyboardEvent) => {
      const s = freeKeyState.current;
      if (!latest.current.active) return;
      if (
        !event.defaultPrevented &&
        !event.isComposing &&
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === 'n' &&
        !document.querySelector('[aria-modal=true], dialog[open]')
      ) {
        event.preventDefault();
        s.newNote();
        return;
      }
      if (s.activeKind === 'work') return;
      if (
        s.listOpen &&
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !document.querySelector('[aria-modal=true], dialog[open]')
      ) {
        event.preventDefault();
        setListOpen(false);
        return;
      }
      if (event.isComposing || event.defaultPrevented || document.querySelector('[aria-modal=true], dialog[open]')) return;
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'h' && s.hasOpenFree) {
        event.preventDefault();
        s.openFind(true);
        return;
      }
      if (isNoteFocusShortcut(event)) {
        if (noteFocusShortcutBlocked(event)) return;
        event.preventDefault();
        void s.toggleFreeFocus();
      } else if (event.key === 'Escape') {
        if (s.findOpen) {
          event.preventDefault();
          s.closeFind();
        } else if (s.popover) {
          event.preventDefault();
          setPopover(null);
        } else if (s.tocOpen) {
          event.preventDefault();
          setTocOpen(false);
        } else if (s.quickReturnTo) {
          event.preventDefault();
          void s.finishQuickEdit();
        } else if (s.freeFocused) {
          event.preventDefault();
          void s.toggleFreeFocus();
        }
      }
    };
    element?.addEventListener('m2shelf:notes-find', find);
    window.addEventListener('keydown', key);
    return () => {
      element?.removeEventListener('m2shelf:notes-find', find);
      window.removeEventListener('keydown', key);
    };
  }, []);

  useEffect(() => {
    if (!popover) return;
    const dismiss = (event: MouseEvent) => {
      if (
        event.target instanceof Node &&
        !popoverRef.current?.contains(event.target) &&
        !(event.target instanceof Element && event.target.closest('[data-note-popover-toggle]'))
      ) {
        setPopover(null);
      }
    };
    document.addEventListener('mousedown', dismiss);
    return () => document.removeEventListener('mousedown', dismiss);
  }, [popover]);

  useEffect(() => {
    setActiveMatch(0);
  }, [findQuery]);

  useEffect(() => {
    if (!findOpen || !matches.length) return;
    const index = Math.min(activeMatch, matches.length - 1);
    if (index !== activeMatch) {
      setActiveMatch(index);
      return;
    }
    previewRef.current
      ?.querySelector<HTMLElement>(`[data-md-match="${index}"]`)
      ?.scrollIntoView?.({block: 'center', behavior: readingScrollBehavior()});
  }, [findOpen, matches.length, activeMatch, findQuery]);

  const updateDraft = (body: string) => {
    if (session && !isExternal && !freeFocused && !modalBusyRef.current) {
      changeFreeNote(session, body);
    }
  };

  const selectFreeNote = async (rootKey: string, item: FreeNoteSummary) => {
    if (activeKind === 'free' && doc?.rootKey === rootKey && doc.relativePath === item.relativePath) {
      setPopover(null);
      setListOpen(false);
      return;
    }
    const token = ++navGen.current;
    if (!(await flushBeforeSwitch()) || !alive.current || token !== navGen.current) return;
    await openFreeDocument(rootKey, item.relativePath, true);
  };

  const selectWorkRow = async (row: WorkNoteEntry, focusEditor = false) => {
    if (activeKind === 'work' && selectedWork && targetKey(selectedWork.target) === targetKey(row.target)) {
      setListOpen(false);
      if (focusEditor) setWorkEditRequest(v => v + 1);
      return;
    }
    const token = ++navGen.current;
    if (!(await flushBeforeSwitch()) || !alive.current || token !== navGen.current) return;
    storePosition();
    linkedSelection.current = null;
    setSelectedWork(row);
    setActiveKind('work');
    activeKindRef.current = 'work';
    setFreeFocused(false);
    setWorkFocused(false);
    setListOpen(false);
    setPopover(null);
    setMoreMenuPos(null);
    setContextMenu(null);
    persistActiveNote({kind: 'work', target: row.target, nodeId: row.nodeId});
    if (focusEditor) setWorkEditRequest(v => v + 1);
  };

  const handleSearchChange = (next: string) => {
    setWorkOffset(0);
    setQuery(next);
  };

  const handleSortChange = (next: WorkNoteSort) => {
    userSorted.current = true;
    setSort(next);
    setWorkOffset(0);
    onSortPreferenceChange?.({scope: 'notes', sort: next});
    if (sessionRef.current && hasUnsavedFreeNotes()) {
      void flushFreeNote(sessionRef.current);
    }
  };

  const openSwitcher = async () => {
    setMoreMenuPos(null);
    setContextMenu(null);
    setPopover(current => (current === 'switch' ? null : 'switch'));
    setSwitchQuery('');
    const req = ++switchGen.current;
    try {
      const folders = await fetchFreeFolders('', optionsRef.current.sort);
      if (!alive.current || req !== switchGen.current) return;
      const merged: FreeNoteWithRoot[] = [];
      for (const folder of folders) {
        if (!folder.directory || folder.unavailable) continue;
        const folderName = folderDisplayName(folder.directory, folder.name);
        for (const item of folder.items) {
          merged.push({...item, rootKey: folder.rootKey, folderName, directory: folder.directory});
        }
      }
      setAllFreeItems(merged);
    } catch (error) {
      latest.current.onError(freeNoteError(error, latest.current.language));
    }
  };

  const pinNote = (rootKey: string, relativePath: string) => {
    const key = freeNoteIdentity(rootKey, relativePath);
    const current = prefsRef.current;
    updatePrefs({
      ...current,
      pinned: current.pinned.includes(key)
        ? current.pinned.filter(v => v !== key)
        : [key, ...current.pinned].slice(0, 100),
    });
  };

  const typography = (patch: Partial<NoteTypography>) => {
    storePosition();
    restoreRef.current = capturePosition();
    updatePrefs({...prefsRef.current, typography: {...prefsRef.current.typography, ...patch}});
  };

  const copyFreeDraft = async () => {
    await copyTextToClipboard(activeBody, v2.draftCopied);
  };

  const onPreviewScroll = () => {
    const pane = previewRef.current;
    const currentSession = sessionRef.current;
    if (
      !pane ||
      activeKindRef.current === 'work' ||
      (!currentSession && !externalRef.current) ||
      !latest.current.active
    ) {
      return;
    }
    if (currentSession && !externalRef.current) {
      visiblePositionRef.current = {
        key: currentSession.key,
        position: {block: '', offset: 0, scrollTop: pane.scrollTop, heading: ''},
      };
    }
    setProgress(
      pane.scrollHeight <= pane.clientHeight ? 1 : pane.scrollTop / (pane.scrollHeight - pane.clientHeight),
    );
    let current = '';
    const top = pane.getBoundingClientRect().top;
    for (const heading of pane.querySelectorAll<HTMLElement>('[data-md-heading]')) {
      if (heading.getBoundingClientRect().top <= top + 36) current = heading.id;
    }
    setActiveHeading(current || parsed.headings[0]?.id || '');
    if (!externalRef.current) {
      window.clearTimeout(positionTimer.current);
      positionTimer.current = window.setTimeout(storePosition, 400);
    }
  };

  useEffect(() => {
    const frame = window.requestAnimationFrame(onPreviewScroll);
    return () => window.cancelAnimationFrame(frame);
  }, [session?.key, activeDoc?.revision, activeKind, isExternal, effectiveMode, prefs.typography]);

  const jumpToHeading = (id: string) => {
    if (effectiveMode === 'edit') {
      const h = parsed.headings.find(item => item.id === id);
      if (h) focusTextareaAtLine(textareaRef.current, activeBody, h.line);
      setActiveHeading(id);
      if (narrow) setTocOpen(false);
      return;
    }
    const heading = [...(previewRef.current?.querySelectorAll<HTMLElement>('[data-md-heading]') ?? [])].find(
      item => item.id === id,
    );
    heading?.scrollIntoView?.({block: 'start', behavior: readingScrollBehavior()});
    setActiveHeading(id);
    if (narrow) setTocOpen(false);
  };

  const handleAddLocalFolder = async (options?: {selectInCreateModal?: boolean; selectInFolderModal?: boolean}) => {
    if (!desktopAvailable || !(await flushBeforeSwitch())) {
      if (desktopAvailable) onError(v2.draftUnsaved);
      return;
    }
    try {
      const picked = await chooseFreeNotesDirectory();
      if (!picked || !(await flushBeforeSwitch())) return;
      let addedRootKey = '';
      if (typeof api.addFreeNoteFolder === 'function') {
        const info = await api.addFreeNoteFolder(picked);
        addedRootKey = info.rootKey;
      } else {
        await api.setFreeNotesDirectory(picked);
      }
      optionsRef.current = {...optionsRef.current, query: ''};
      setQuery('');
      const folders = await loadFreeListing(false);
      if (!alive.current) return;
      const targetFolder =
        (addedRootKey ? folders.find(f => f.rootKey === addedRootKey) : null) ?? folders[folders.length - 1] ?? null;
      if (targetFolder) {
        expandTreeAncestors(targetFolder.rootKey, '');
        setContextLocation({rootKey: targetFolder.rootKey, subfolder: ''});
        if (options?.selectInCreateModal) {
          setNewNoteRootKey(targetFolder.rootKey);
          setNewNoteSubfolder('');
        } else if (options?.selectInFolderModal) {
          setNewFolderRootKey(targetFolder.rootKey);
          setNewFolderParent('');
        } else if (!sessionRef.current && activeKindRef.current === null && targetFolder.items.length > 0) {
          await openFreeDocument(targetFolder.rootKey, targetFolder.items[0].relativePath, true);
        } else if (!options?.selectInCreateModal && !options?.selectInFolderModal && targetFolder.items.length > 0 && freeFoldersRef.current.length <= 1) {
          await openFreeDocument(targetFolder.rootKey, targetFolder.items[0].relativePath, true);
        }
      }
      notifyToast('success', v2.localFolderAdded);
      window.dispatchEvent(new Event('m2shelf-freenotes-dir-changed'));
    } catch (error) {
      onError(freeNoteError(error, language));
    }
  };

  const handleRemoveLocalFolder = async () => {
    const target = removeFolderTarget;
    if (!target || modalBusyRef.current) return;
    modalBusyRef.current = true;
    setBusyModal(true);
    try {
      if (!(await flushBeforeSwitch())) return;
      if (typeof api.removeFreeNoteFolder === 'function') {
        await api.removeFreeNoteFolder(target.rootKey);
      } else {
        await api.setFreeNotesDirectory(null);
      }
      if (!alive.current) return;
      const wasActiveRoot = sessionRef.current?.rootKey === target.rootKey;
      removeFreeNoteSessionsForRoot(target.rootKey);
      setRemoveFolderTarget(null);
      if (wasActiveRoot) {
        setSession(null);
        sessionRef.current = null;
      }
      if (contextLocation.rootKey === target.rootKey) {
        setContextLocation({rootKey: '', subfolder: ''});
      }
      const remaining = await loadFreeListing(true);
      if (!alive.current) return;
      if (wasActiveRoot) {
        const nextFolder = remaining.find(f => !f.unavailable && f.items.length > 0);
        if (nextFolder) {
          await openFreeDocument(nextFolder.rootKey, nextFolder.items[0].relativePath, true);
        } else if (workRows.length > 0) {
          setSelectedWork(workRows[0]);
          setActiveKind('work');
          activeKindRef.current = 'work';
        } else {
          setActiveKind(null);
          activeKindRef.current = null;
        }
      }
      notifyToast('success', v2.localFolderRemoved);
      window.dispatchEvent(new Event('m2shelf-freenotes-dir-changed'));
    } catch (error) {
      onError(freeNoteError(error, language));
    } finally {
      modalBusyRef.current = false;
      if (alive.current) setBusyModal(false);
    }
  };

  const handleOpenExternalMarkdown = async () => {
    if (!desktopAvailable || modalBusyRef.current) return;
    if (!(await flushBeforeSwitch())) return;
    try {
      const picked = await chooseExternalMarkdownFile();
      if (!picked || !alive.current) return;
      const loaded = await api.readExternalMarkdownFile(picked);
      if (!alive.current) return;
      storePosition();
      setExternalDoc(loaded);
      setActiveKind('external');
      activeKindRef.current = 'external';
      setPopover(null);
      setMoreMenuPos(null);
      setSidebarMenuPos(null);
      setContextMenu(null);
      setListOpen(false);
      setFreeFocused(false);
      setWorkFocused(false);
    } catch (error) {
      onError(freeNoteError(error, language));
    }
  };

  const returnFromExternal = () => {
    setExternalDoc(null);
    externalRef.current = null;
    if (sessionRef.current) {
      setActiveKind('free');
      activeKindRef.current = 'free';
    } else if (selectedWork) {
      setActiveKind('work');
      activeKindRef.current = 'work';
    } else {
      setActiveKind(null);
      activeKindRef.current = null;
    }
  };

  const handleCreateNote = async () => {
    const targetRoot = newNoteRootKey || resolveDefaultRootKey();
    if (!targetRoot || !newNoteTitle.trim() || modalBusyRef.current) return;
    modalBusyRef.current = true;
    setBusyModal(true);
    try {
      if (!(await flushBeforeSwitch())) return;
      const created = await api.createFreeNote(
        newNoteSubfolder,
        newNoteTitle.trim(),
        `# ${stripNoteInputExtension(newNoteTitle.trim())}\n\n`,
        targetRoot,
      );
      if (!alive.current || !validRootsRef.current.has(created.rootKey)) return;
      getFreeNoteSession(created.rootKey, created);
      setCreateNoteOpen(false);
      setNewNoteTitle('');
      expandTreeAncestors(created.rootKey, created.subfolder);
      await openFreeDocument(created.rootKey, created.relativePath, true);
      await loadFreeListing(true);
      notifyToast('success', v2.freeNoteCreated);
    } catch (error) {
      onError(freeNoteError(error, language));
    } finally {
      modalBusyRef.current = false;
      if (alive.current) setBusyModal(false);
    }
  };

  const handleCreateFolder = async () => {
    const targetRoot = newFolderRootKey || resolveDefaultRootKey();
    if (!targetRoot || !newFolderName.trim() || modalBusyRef.current) return;
    modalBusyRef.current = true;
    setBusyModal(true);
    try {
      if (!(await flushBeforeSwitch())) return;
      const createdSub = await api.createFreeNoteFolder(newFolderParent, newFolderName.trim(), targetRoot);
      if (!alive.current) return;
      setCreateFolderOpen(false);
      setNewFolderName('');
      const createdPath = typeof createdSub === 'string' && createdSub ? createdSub : normalizeRelativePath(`${newFolderParent}/${newFolderName.trim()}`);
      setContextLocation({rootKey: targetRoot, subfolder: createdPath});
      expandTreeAncestors(targetRoot, createdPath);
      await loadFreeListing(true);
      notifyToast('success', v2.freeNoteFolderCreated);
    } catch (error) {
      onError(freeNoteError(error, language));
    } finally {
      modalBusyRef.current = false;
      if (alive.current) setBusyModal(false);
    }
  };

  const handleRenameNote = async () => {
    const target = renameTarget;
    if (!target || !renameDraft.trim() || modalBusyRef.current) return;
    modalBusyRef.current = true;
    setBusyModal(true);
    try {
      if (!(await flushBeforeSwitch())) return;
      const renamed = await api.renameFreeNote(target.relativePath, renameDraft.trim(), target.rootKey);
      if (!alive.current) return;
      const oldKey = freeNoteIdentity(target.rootKey, target.relativePath);
      const newKey = freeNoteIdentity(target.rootKey, renamed.relativePath);
      const isCurrentActive =
        sessionRef.current?.rootKey === target.rootKey && sessionRef.current?.path === target.relativePath;
      if (isCurrentActive) storePosition();
      const p = prefsRef.current;
      const positions = {...p.positions};
      if (positions[oldKey]) {
        positions[newKey] = positions[oldKey];
        delete positions[oldKey];
      }
      updatePrefs({
        ...p,
        pinned: p.pinned.map(key => (key === oldKey ? newKey : key)),
        recent: p.recent.map(key => (key === oldKey ? newKey : key)),
        positions,
      });
      const existingSession = findFreeNoteSession(target.rootKey, target.relativePath);
      if (existingSession) removeFreeNoteSession(existingSession);
      getFreeNoteSession(target.rootKey, renamed);
      setRenameTarget(null);
      if (isCurrentActive) {
        await openFreeDocument(target.rootKey, renamed.relativePath, true);
      }
      await loadFreeListing(true);
      notifyToast('success', v2.freeNoteRenamed);
    } catch (error) {
      onError(freeNoteError(error, language));
    } finally {
      modalBusyRef.current = false;
      if (alive.current) setBusyModal(false);
    }
  };

  const handleDeleteNote = async () => {
    const target = deleteNoteTarget;
    if (!target || modalBusyRef.current) return;
    modalBusyRef.current = true;
    setBusyModal(true);
    try {
      if (!(await flushBeforeSwitch())) return;
      const cached = findFreeNoteSession(target.rootKey, target.relativePath);
      const revisionToUse = cached?.value.document.revision || target.revision;
      await api.deleteFreeNote(target.relativePath, revisionToUse, target.rootKey);
      if (!alive.current) return;
      const wasActive =
        sessionRef.current?.rootKey === target.rootKey && sessionRef.current?.path === target.relativePath;
      if (cached) removeFreeNoteSession(cached);
      setDeleteNoteTarget(null);
      if (wasActive) {
        setSession(null);
        sessionRef.current = null;
      }
      const folders = await loadFreeListing(true);
      if (!alive.current) return;
      if (wasActive) {
        const sameFolder = folders.find(f => f.rootKey === target.rootKey && !f.unavailable && f.items.length > 0);
        const fallbackFolder = sameFolder ?? folders.find(f => !f.unavailable && f.items.length > 0);
        if (fallbackFolder) {
          await openFreeDocument(fallbackFolder.rootKey, fallbackFolder.items[0].relativePath, true);
        } else if (workRows.length > 0) {
          setSelectedWork(workRows[0]);
          setActiveKind('work');
          activeKindRef.current = 'work';
        } else {
          setActiveKind(null);
          activeKindRef.current = null;
        }
      }
      notifyToast('success', v2.freeNoteDeleted);
    } catch (error) {
      onError(freeNoteError(error, language));
    } finally {
      modalBusyRef.current = false;
      if (alive.current) setBusyModal(false);
    }
  };

  const handleDeleteSubfolder = async () => {
    const target = deleteSubfolderTarget;
    if (!target || modalBusyRef.current || typeof api.deleteFreeNoteFolder !== 'function') return;
    modalBusyRef.current = true;
    setBusyModal(true);
    try {
      if (!(await flushBeforeSwitch())) return;
      const allowNonEmpty = target.noteCount > 0 || target.subfolderCount > 0;
      await api.deleteFreeNoteFolder(target.subfolder, target.rootKey, allowNonEmpty);
      if (!alive.current) return;
      const prefix = `${normalizeRelativePath(target.subfolder)}/`;
      const wasInsideDeleted =
        sessionRef.current?.rootKey === target.rootKey && sessionRef.current.path.startsWith(prefix);
      removeFreeNoteSessionsInSubfolder(target.rootKey, target.subfolder);
      setDeleteSubfolderTarget(null);
      if (wasInsideDeleted) {
        setSession(null);
        sessionRef.current = null;
      }
      if (
        contextLocation.rootKey === target.rootKey &&
        (contextLocation.subfolder === target.subfolder || contextLocation.subfolder.startsWith(prefix))
      ) {
        const parent = target.subfolder.includes('/') ? target.subfolder.slice(0, target.subfolder.lastIndexOf('/')) : '';
        setContextLocation({rootKey: target.rootKey, subfolder: parent});
      }
      const folders = await loadFreeListing(true);
      if (!alive.current) return;
      if (wasInsideDeleted) {
        const fallbackFolder = folders.find(f => !f.unavailable && f.items.length > 0);
        if (fallbackFolder) {
          await openFreeDocument(fallbackFolder.rootKey, fallbackFolder.items[0].relativePath, true);
        } else if (workRows.length > 0) {
          setSelectedWork(workRows[0]);
          setActiveKind('work');
          activeKindRef.current = 'work';
        } else {
          setActiveKind(null);
          activeKindRef.current = null;
        }
      }
      notifyToast('success', v2.freeNoteFolderDeleted);
    } catch (error) {
      onError(freeNoteError(error, language));
    } finally {
      modalBusyRef.current = false;
      if (alive.current) setBusyModal(false);
    }
  };

  const handleClearWorkNote = async () => {
    const target = deleteWorkTarget;
    if (!target || modalBusyRef.current) return;
    modalBusyRef.current = true;
    setBusyModal(true);
    try {
      await clearPrivateNote(target.target);
      if (!alive.current) return;
      const removedKey = targetKey(target.target);
      setDeleteWorkTarget(null);
      if (adHocWork && targetKey(adHocWork.target) === removedKey) {
        setAdHocWork(null);
      }
      const remainingWork = workRows.filter(item => targetKey(item.target) !== removedKey);
      setWorkRows(remainingWork);
      setWorkRefresh(v => v + 1);
      if (activeKindRef.current === 'work' && selectedWork && targetKey(selectedWork.target) === removedKey) {
        if (remainingWork.length > 0) {
          setSelectedWork(remainingWork[0]);
          persistActiveNote({kind: 'work', target: remainingWork[0].target, nodeId: remainingWork[0].nodeId});
        } else if (flatFreeItems.length > 0) {
          setSelectedWork(null);
          await openFreeDocument(flatFreeItems[0].rootKey, flatFreeItems[0].relativePath, true);
        } else {
          setSelectedWork(null);
          setActiveKind(null);
          activeKindRef.current = null;
        }
      }
      notifyToast('success', v2.workNoteCleared);
    } catch (error) {
      onError(errorMessage(error));
    } finally {
      modalBusyRef.current = false;
      if (alive.current) setBusyModal(false);
    }
  };

  const handleExportAllWorkNotes = async () => {
    setExportBusy(true);
    try {
      await flushPrivateNotes();
      let entries: WorkNoteEntry[] = [];
      if (desktopAvailable) {
        entries = await api.exportWorkNoteEntries();
      } else {
        for (let start = 0; start < 10000; start += 100) {
          const page = await api.listWorkNotes({
            notesOnly: true,
            rootId: null,
            mediaKind: null,
            query: '',
            offset: start,
            limit: 100,
            sort: 'title',
          });
          entries.push(...page.items);
          if (page.total > 10000) throw new Error('NOTE_LIMIT');
          if (start + page.items.length >= page.total) break;
          if (!page.items.length) throw new Error('NOTE_CONFLICT');
        }
      }
      if (await saveMarkdown(noteMarkdown(entries, language), 'M2Shelf-notes', language)) {
        notifyToast('success', t('knowledge.exported'));
      }
    } catch {
      notifyToast('error', t('knowledge.failed'));
    } finally {
      setExportBusy(false);
    }
  };

  const handlePickWorkFromModal = async (picked: WorkNoteEntry) => {
    setPickerOpen(false);
    if (!(await flushBeforeSwitch())) return;
    if (!workRows.some(r => targetKey(r.target) === targetKey(picked.target))) {
      setAdHocWork(picked);
    }
    await selectWorkRow(picked, true);
  };

  const displayWorkRows = useMemo(() => {
    if (!adHocWork) return workRows;
    if (workRows.some(r => targetKey(r.target) === targetKey(adHocWork.target))) return workRows;
    return [adHocWork, ...workRows];
  }, [workRows, adHocWork]);

  // Unified sidebar data check & empty onboarding condition
  const hasAnyFolder = freeFolders.length > 0;
  const hasDir = availableFolders.length > 0;
  const showWorkSection = displayWorkRows.length > 0 || activeKind === 'work';
  const showWelcome =
    !hasAnyFolder && !showWorkSection && activeKind === null && !query.trim() && freeReady && workReady;

  const moveWorkSelection = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    if (
      event.defaultPrevented ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey ||
      event.nativeEvent.isComposing ||
      !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)
    ) {
      return;
    }
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? displayWorkRows.length - 1
          : Math.max(0, Math.min(displayWorkRows.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
    if (next === index || !displayWorkRows[next]) return;
    event.preventDefault();
    void selectWorkRow(displayWorkRows[next]);
    const buttons = listRef.current?.querySelectorAll<HTMLButtonElement>('[data-work-note-row]');
    const targetBtn = buttons?.[next];
    targetBtn?.focus();
    targetBtn?.scrollIntoView?.({block: 'nearest', inline: 'nearest'});
  };

  const tool = (label: string, icon: IconName, action: () => void, pressed?: boolean, disabled = false) => (
    <button
      type="button"
      className="icon-button"
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={action}
    >
      <Icon name={icon} />
    </button>
  );

  const sidebarToggleBtn = !anyFocused
    ? narrow
      ? tool(v2.noteListToggle, 'list', () => setListOpen(c => !c), listOpen)
      : tool(
          prefs.sidebarCollapsed ? v2.expandSidebar : v2.collapseSidebar,
          'list',
          () => updatePrefs({...prefsRef.current, sidebarCollapsed: !prefsRef.current.sidebarCollapsed}),
          !prefs.sidebarCollapsed,
        )
    : null;

  const filteredFreeSwitchItems = allFreeItems.filter(item =>
    `${item.title}\n${item.folderName}\n${item.relativePath}`
      .toLocaleLowerCase()
      .includes(switchQuery.toLocaleLowerCase()),
  );
  const pinnedItems = filteredFreeSwitchItems.filter(item =>
    prefs.pinned.includes(freeNoteIdentity(item.rootKey, item.relativePath)),
  );
  const recentItems = prefs.recent.flatMap(key =>
    filteredFreeSwitchItems.filter(
      item => freeNoteIdentity(item.rootKey, item.relativePath) === key && !prefs.pinned.includes(key),
    ),
  );
  const remainingItems = filteredFreeSwitchItems.filter(
    item =>
      !prefs.pinned.includes(freeNoteIdentity(item.rootKey, item.relativePath)) &&
      !prefs.recent.includes(freeNoteIdentity(item.rootKey, item.relativePath)),
  );

  const anchorMenuPoint = (button: HTMLElement) => {
    const rect = button.getBoundingClientRect();
    return {
      x: Math.max(8, rect.right - 200),
      y: rect.bottom + 4,
    };
  };

  const openRootFolderMenuAt = (x: number, y: number, tree: FreeFolderTree) => {
    const items: WorkbenchMenuAction[] = [];
    if (!tree.unavailable) {
      items.push(
        {
          id: 'new-note-root',
          label: v2.newNoteInFolder,
          icon: 'plus',
          onSelect: () => openCreateNoteModal(tree.rootKey, ''),
        },
        {
          id: 'new-sub-root',
          label: v2.newSubfolderHere,
          icon: 'folder',
          onSelect: () => openCreateFolderModal(tree.rootKey, ''),
        },
      );
      if (desktopAvailable) {
        items.push({
          id: 'open-root',
          label: v2.openFolderInExplorer,
          icon: 'folder-open',
          dividerBefore: true,
          onSelect: () => void openFolderInExplorer(tree.rootKey, null),
        });
      }
      if (tree.directory) {
        items.push({
          id: 'copy-root-path',
          label: v2.copyFullPath,
          icon: 'file',
          onSelect: () => void copyTextToClipboard(tree.directory, v2.pathCopied),
        });
      }
    }
    items.push({
      id: 'remove-root',
      label: v2.removeLocalFolder,
      icon: 'trash',
      danger: true,
      dividerBefore: items.length > 0,
      onSelect: () => setRemoveFolderTarget({rootKey: tree.rootKey, name: tree.name, directory: tree.directory}),
    });
    setContextMenu({x, y, label: tree.name, items});
  };

  const openRootFolderContextMenu = (event: ReactMouseEvent, tree: FreeFolderTree) => {
    event.preventDefault();
    event.stopPropagation();
    openRootFolderMenuAt(event.clientX, event.clientY, tree);
  };

  const openSubfolderMenuAt = (x: number, y: number, tree: FreeFolderTree, node: FreeNoteTreeNode) => {
    const fullPath = joinDiskPath(tree.directory, node.path);
    const items: WorkbenchMenuAction[] = [
      {
        id: 'new-note-sub',
        label: v2.newNoteInFolder,
        icon: 'plus',
        onSelect: () => openCreateNoteModal(tree.rootKey, node.path),
      },
      {
        id: 'new-sub-sub',
        label: v2.newSubfolderHere,
        icon: 'folder',
        onSelect: () => openCreateFolderModal(tree.rootKey, node.path),
      },
    ];
    if (desktopAvailable) {
      items.push({
        id: 'open-sub',
        label: v2.openFolderInExplorer,
        icon: 'folder-open',
        dividerBefore: true,
        onSelect: () => void openFolderInExplorer(tree.rootKey, node.path),
      });
    }
    if (tree.directory) {
      items.push({
        id: 'copy-sub-path',
        label: v2.copyFullPath,
        icon: 'file',
        onSelect: () => void copyTextToClipboard(fullPath, v2.pathCopied),
      });
    }
    if (typeof api.deleteFreeNoteFolder === 'function') {
      items.push({
        id: 'delete-sub',
        label: v2.deleteSubfolder,
        icon: 'trash',
        danger: true,
        dividerBefore: true,
        onSelect: () =>
          setDeleteSubfolderTarget({
            rootKey: tree.rootKey,
            directory: tree.directory,
            subfolder: node.path,
            noteCount: node.totalNotes,
            subfolderCount: node.totalSubfolders,
          }),
      });
    }
    setContextMenu({x, y, label: node.name, items});
  };

  const openSubfolderContextMenu = (event: ReactMouseEvent, tree: FreeFolderTree, node: FreeNoteTreeNode) => {
    event.preventDefault();
    event.stopPropagation();
    openSubfolderMenuAt(event.clientX, event.clientY, tree, node);
  };

  const openNoteMenuAt = (x: number, y: number, tree: FreeFolderTree, item: FreeNoteSummary) => {
    const noteId = freeNoteIdentity(tree.rootKey, item.relativePath);
    const pinned = prefs.pinned.includes(noteId);
    const fullPath = joinDiskPath(tree.directory, item.relativePath);
    const items: WorkbenchMenuAction[] = [
      {
        id: 'rename-note',
        label: v2.renameNote,
        icon: 'edit',
        onSelect: () => {
          setRenameTarget({
            rootKey: tree.rootKey,
            directory: tree.directory,
            relativePath: item.relativePath,
            title: item.title,
          });
          setRenameDraft(item.title);
        },
      },
      {
        id: 'pin-note',
        label: pinned ? v2.unpinNote : v2.pinNote,
        icon: 'star',
        onSelect: () => pinNote(tree.rootKey, item.relativePath),
      },
    ];
    if (tree.directory) {
      items.push({
        id: 'copy-note-path',
        label: v2.copyFullPath,
        icon: 'file',
        dividerBefore: true,
        onSelect: () => void copyTextToClipboard(fullPath, v2.pathCopied),
      });
    }
    if (desktopAvailable) {
      items.push({
        id: 'open-note-external-editor',
        label: v2.openInExternalEditor,
        icon: 'external',
        onSelect: () => void handleOpenInExternalEditor(item.relativePath, tree.rootKey),
      });
      items.push({
        id: 'reveal-note',
        label: v2.revealFile,
        icon: 'folder',
        onSelect: () =>
          void api
            .revealFreeNote(item.relativePath, tree.rootKey)
            .catch(err => onError(freeNoteError(err, language))),
      });
    }
    items.push({
      id: 'delete-note',
      label: v2.deleteNote,
      icon: 'trash',
      danger: true,
      dividerBefore: true,
      onSelect: () =>
        setDeleteNoteTarget({
          rootKey: tree.rootKey,
          directory: tree.directory,
          relativePath: item.relativePath,
          title: item.title,
          revision: item.revision,
        }),
    });
    setContextMenu({x, y, label: item.title, items});
  };

  const openNoteContextMenu = (event: ReactMouseEvent, tree: FreeFolderTree, item: FreeNoteSummary) => {
    event.preventDefault();
    event.stopPropagation();
    openNoteMenuAt(event.clientX, event.clientY, tree, item);
  };

  const openWorkMenuAt = (x: number, y: number, row: WorkNoteEntry) => {
    const items: WorkbenchMenuAction[] = [
      {
        id: 'open-work-ctx',
        label: t('studio.openWork'),
        icon: 'external',
        onSelect: () =>
          void onOpenTarget(row.target, row.nodeId).catch(err => onError(errorMessage(err))),
      },
      {
        id: 'view-shots-ctx',
        label: t('studio.viewScreenshots'),
        icon: 'image',
        onSelect: () => onOpenGallery(row),
      },
      {
        id: 'clear-work-note-ctx',
        label: v2.deleteWorkNote,
        icon: 'trash',
        danger: true,
        dividerBefore: true,
        onSelect: () => setDeleteWorkTarget(row),
      },
    ];
    setContextMenu({x, y, label: row.title, items});
  };

  const openWorkContextMenu = (event: ReactMouseEvent, row: WorkNoteEntry) => {
    event.preventDefault();
    event.stopPropagation();
    openWorkMenuAt(event.clientX, event.clientY, row);
  };

  const sidebarMoreActions: WorkbenchMenuAction[] = [
    ...(hasDir
      ? [
          {
            id: 'new-md',
            label: v2.newMarkdownNote,
            icon: 'plus' as IconName,
            onSelect: () => openCreateNoteModal(),
          },
          {
            id: 'new-folder',
            label: v2.newSubfolder,
            icon: 'folder' as IconName,
            onSelect: () => openCreateFolderModal(),
          },
        ]
      : []),
    {
      id: 'pick-work',
      label: t('studio.startWriting'),
      icon: 'work',
      onSelect: () => setPickerOpen(true),
    },
    ...(desktopAvailable
      ? [
          {
            id: 'add-local-folder',
            label: v2.addLocalFolder,
            icon: 'folder-open' as IconName,
            dividerBefore: true,
            onSelect: () => void handleAddLocalFolder(),
          },
          {
            id: 'open-external',
            label: v2.openExternalMarkdown,
            icon: 'file' as IconName,
            onSelect: () => void handleOpenExternalMarkdown(),
          },
        ]
      : []),
    ...(workTotal > 0
      ? [
          {
            id: 'export-all',
            label: t('knowledge.exportAll'),
            icon: 'file' as IconName,
            disabled: exportBusy,
            dividerBefore: true,
            onSelect: () => void handleExportAllWorkNotes(),
          },
        ]
      : []),
  ];

  const docMoreActions: WorkbenchMenuAction[] = activeDoc
    ? [
        ...(!isExternal
          ? [
              {
                id: 'rename',
                label: v2.renameNote,
                icon: 'edit' as IconName,
                disabled: Boolean(activeDoc.readOnly),
                onSelect: () => {
                  setRenameTarget({
                    rootKey: activeDoc.rootKey,
                    directory: activeDocFolder?.directory ?? '',
                    relativePath: activeDoc.relativePath,
                    title: activeDoc.title,
                  });
                  setRenameDraft(activeDoc.title);
                },
              },
            ]
          : []),
        {id: 'copy-draft', label: v2.copyDraft, icon: 'file', onSelect: () => void copyFreeDraft()},
        ...(!isExternal && activeDocFolder?.directory
          ? [
              {
                id: 'copy-path',
                label: v2.copyFullPath,
                icon: 'file' as IconName,
                onSelect: () =>
                  void copyTextToClipboard(
                    joinDiskPath(activeDocFolder.directory!, activeDoc.relativePath),
                    v2.pathCopied,
                  ),
              },
            ]
          : []),
        ...(desktopAvailable
          ? [
              {
                id: 'open-external',
                label: v2.openExternalMarkdown,
                icon: 'folder-open' as IconName,
                onSelect: () => void handleOpenExternalMarkdown(),
              },
            ]
          : []),
        ...(!isExternal
          ? [
              ...(desktopAvailable
                ? [
                    {
                      id: 'open-in-external-editor',
                      label: v2.openInExternalEditor,
                      icon: 'external' as IconName,
                      onSelect: () => void handleOpenInExternalEditor(activeDoc.relativePath, activeDoc.rootKey),
                    },
                  ]
                : []),
              {
                id: 'reveal',
                label: v2.revealFile,
                icon: 'folder' as IconName,
                onSelect: () =>
                  void api
                    .revealFreeNote(activeDoc.relativePath, activeDoc.rootKey)
                    .catch(error => onError(freeNoteError(error, language))),
              },
              {
                id: 'delete',
                label: v2.deleteNote,
                icon: 'trash' as IconName,
                danger: true,
                dividerBefore: true,
                onSelect: () =>
                  setDeleteNoteTarget({
                    rootKey: activeDoc.rootKey,
                    directory: activeDocFolder?.directory ?? '',
                    relativePath: activeDoc.relativePath,
                    title: activeDoc.title,
                    revision: activeDoc.revision,
                  }),
              },
            ]
          : []),
      ]
    : [];

  // Modal path previews & inline validations
  const createNoteFolderObj = folderByKey.get(newNoteRootKey) ?? availableFolders[0] ?? null;
  const createNoteStem = stripNoteInputExtension(newNoteTitle);
  const createNoteValidation = sanitizeNoteSegmentPreview(createNoteStem);
  const createNoteExpectedRel = createNoteValidation.clean
    ? newNoteSubfolder
      ? `${normalizeRelativePath(newNoteSubfolder)}/${createNoteValidation.clean}.md`
      : `${createNoteValidation.clean}.md`
    : '';
  const createNoteDuplicate = Boolean(
    createNoteExpectedRel &&
      createNoteFolderObj?.items.some(
        item => item.relativePath.toLowerCase() === createNoteExpectedRel.toLowerCase(),
      ),
  );
  const createNoteInvalid = Boolean(newNoteTitle.trim()) && !createNoteValidation.valid;
  const createNotePreviewPath = previewNewNotePath(
    createNoteFolderObj?.directory,
    newNoteSubfolder,
    newNoteTitle,
  );

  const createFolderTargetObj = folderByKey.get(newFolderRootKey) ?? availableFolders[0] ?? null;
  const createFolderValidation = sanitizeNoteSegmentPreview(newFolderName);
  const createFolderExpectedRel = createFolderValidation.clean
    ? newFolderParent
      ? `${normalizeRelativePath(newFolderParent)}/${createFolderValidation.clean}`
      : createFolderValidation.clean
    : '';
  const createFolderDuplicate = Boolean(
    createFolderExpectedRel &&
      createFolderTargetObj?.subfolders.some(
        sub => sub.toLowerCase() === createFolderExpectedRel.toLowerCase(),
      ),
  );
  const createFolderInvalid = Boolean(newFolderName.trim()) && !createFolderValidation.valid;
  const createFolderPreviewPath = previewNewSubfolderPath(
    createFolderTargetObj?.directory,
    newFolderParent,
    newFolderName,
  );

  const renameFolderObj = renameTarget ? folderByKey.get(renameTarget.rootKey) ?? null : null;
  const renameStem = stripNoteInputExtension(renameDraft);
  const renameValidation = sanitizeNoteSegmentPreview(renameStem);
  const renameSubfolder = renameTarget?.relativePath.includes('/')
    ? renameTarget.relativePath.slice(0, renameTarget.relativePath.lastIndexOf('/'))
    : '';
  const renameExpectedRel = renameValidation.clean
    ? renameSubfolder
      ? `${renameSubfolder}/${renameValidation.clean}.md`
      : `${renameValidation.clean}.md`
    : '';
  const renameDuplicate = Boolean(
    renameTarget &&
      renameExpectedRel &&
      renameExpectedRel.toLowerCase() !== renameTarget.relativePath.toLowerCase() &&
      renameFolderObj?.items.some(item => item.relativePath.toLowerCase() === renameExpectedRel.toLowerCase()),
  );
  const renameInvalid = Boolean(renameDraft.trim()) && !renameValidation.valid;
  const renamePreviewPath = renameTarget
    ? previewRenameNotePath(renameTarget.directory, renameTarget.relativePath, renameDraft)
    : '';

  const totalFreeCount = availableFolders.reduce((sum, f) => sum + f.items.length, 0);
  const totalShownCount = totalFreeCount + displayWorkRows.length;
  const sortControl = (
    <Select
      aria-label={t('knowledge.sort')}
      value={sort}
      onChange={e => void handleSortChange(e.target.value as WorkNoteSort)}
    >
      <option value="recent">{t('knowledge.recent')}</option>
      <option value="title">{t('knowledge.title')}</option>
    </Select>
  );

  const renderFreeNoteRow = (tree: FreeFolderTree, item: FreeNoteSummary, depth: number, showPathMeta = false) => {
    const noteKey = freeNoteIdentity(tree.rootKey, item.relativePath);
    const selected = selectedFreeKey === noteKey;
    const fullPath = joinDiskPath(tree.directory, item.relativePath);
    const excerptText = stripMarkdownPreviewText(item.excerpt);
    return (
      <div
        key={`free:${tree.rootKey}:${item.relativePath}`}
        className={`wb-tree-note-wrap${selected ? ' is-selected' : ''}`}
        style={{'--tree-depth': depth} as CSSProperties}
        onContextMenu={e => openNoteContextMenu(e, tree, item)}
      >
        <button
          type="button"
          className="studio-note-row wb-tree-note-row"
          role="option"
          aria-selected={selected}
          aria-pressed={selected}
          title={fullPath}
          onClick={() => void selectFreeNote(tree.rootKey, item)}
        >
          <strong>{item.title}</strong>
          {excerptText && <span>{excerptText}</span>}
          {showPathMeta && (
            <small>{item.subfolder ? `${tree.name} / ${item.subfolder}` : tree.name}</small>
          )}
        </button>
        <div className="wb-tree-row-actions">
          <button
            type="button"
            className="icon-button wb-tree-action-btn"
            title={`${v2.moreActions}: ${item.title}`}
            aria-label={`${v2.moreActions}: ${item.title}`}
            onClick={e => {
              e.stopPropagation();
              const pt = anchorMenuPoint(e.currentTarget);
              openNoteMenuAt(pt.x, pt.y, tree, item);
            }}
          >
            <Icon name="more" />
          </button>
        </div>
      </div>
    );
  };

  const renderSubfolderNode = (tree: FreeFolderTree, node: FreeNoteTreeNode) => {
    const collapseId = treeCollapseKey(tree.rootKey, node.path);
    const expanded = !collapsedTree.has(collapseId);
    const fullPath = joinDiskPath(tree.directory, node.path);
    return (
      <div key={`sub:${tree.rootKey}:${node.path}`} className="wb-tree-branch">
        <div
          className="wb-tree-folder-row"
          style={{'--tree-depth': node.depth + 1} as CSSProperties}
          onContextMenu={e => openSubfolderContextMenu(e, tree, node)}
        >
          <button
            type="button"
            className="wb-tree-folder-toggle"
            aria-expanded={expanded}
            title={fullPath}
            onClick={() => {
              setContextLocation({rootKey: tree.rootKey, subfolder: node.path});
              toggleTreeCollapsed(collapseId);
            }}
          >
            <Icon className={`wb-tree-chevron${expanded ? ' is-open' : ''}`} name="chevron" />
            <Icon name={expanded ? 'folder-open' : 'folder'} />
            <span className="wb-tree-folder-name">{node.name}</span>
          </button>
          <div className="wb-tree-row-actions">
            <button
              type="button"
              className="icon-button wb-tree-action-btn"
              title={`${v2.newNoteInFolder}: ${node.name}`}
              aria-label={`${v2.newNoteInFolder}: ${node.name}`}
              onClick={e => {
                e.stopPropagation();
                openCreateNoteModal(tree.rootKey, node.path);
              }}
            >
              <Icon name="plus" />
            </button>
            <button
              type="button"
              className="icon-button wb-tree-action-btn"
              title={`${v2.moreActions}: ${node.name}`}
              aria-label={`${v2.moreActions}: ${node.name}`}
              onClick={e => {
                e.stopPropagation();
                const pt = anchorMenuPoint(e.currentTarget);
                openSubfolderMenuAt(pt.x, pt.y, tree, node);
              }}
            >
              <Icon name="more" />
            </button>
          </div>
        </div>
        {expanded && (
          <div className="wb-tree-children">
            {node.children.map(child => renderSubfolderNode(tree, child))}
            {node.notes.map(item => renderFreeNoteRow(tree, item, node.depth + 2, false))}
          </div>
        )}
      </div>
    );
  };

  // Full-bleed zero-state onboarding (no split empty border, no redundant double icon)
  if (showWelcome) {
    return (
      <div ref={rootElement} data-folder-notes-active={active} className="wb-notes-welcome-stage">
        <div className="wb-welcome-topbar">{sortControl}</div>
        <div className="wb-notes-welcome">
          <div className="wb-notes-welcome-icon" aria-hidden="true">
            <Icon name="edit" />
          </div>
          <h2>{v2.notesWelcomeTitle}</h2>
          <p>{v2.notesWelcomeDesc}</p>
          <div className="wb-empty-note-actions">
            <button
              type="button"
              className="button primary"
              disabled={!desktopAvailable}
              onClick={() => void handleAddLocalFolder()}
            >
              <Icon name="folder-open" />
              {v2.chooseFreeNotesDir}
            </button>
            <button type="button" className="button secondary" onClick={() => setPickerOpen(true)}>
              <Icon name="work" />
              {t('studio.startWriting')}
            </button>
            {desktopAvailable && (
              <button
                type="button"
                className="button ghost"
                onClick={() => void handleOpenExternalMarkdown()}
              >
                <Icon name="file" />
                {v2.openExternalMarkdown}
              </button>
            )}
          </div>
        </div>
        <WorkNotePickerModal
          open={pickerOpen}
          roots={roots}
          onClose={() => setPickerOpen(false)}
          onPick={row => void handlePickWorkFromModal(row)}
          onError={onError}
        />
      </div>
    );
  }

  const shouldHideSidebar =
    Boolean(activeKind) && (anyFocused || (narrow ? !listOpen : prefs.sidebarCollapsed));
  const isSearching = Boolean(query.trim());

  // Breadcrumb segments for active local note
  const activeBreadcrumbParts =
    activeDoc && !isExternal
      ? [
          {
            label: folderDisplayName(activeDocFolder?.directory, activeDocFolder?.name) || v2.localNotesSection,
            subfolder: '',
          },
          ...normalizeRelativePath(activeDoc.subfolder)
            .split('/')
            .filter(Boolean)
            .map((segment, index, all) => ({
              label: segment,
              subfolder: all.slice(0, index + 1).join('/'),
            })),
        ]
      : [];

  return (
    <div
      ref={rootElement}
      data-folder-notes-active={active}
      data-note-find-scope
      className={`notes-studio wb-freenotes-studio wb-unified-notes-studio${anyFocused ? ' is-focused is-note-focused' : ''}${narrow ? ' is-narrow' : ''}${!narrow && prefs.sidebarCollapsed && Boolean(activeKind) ? ' is-sidebar-collapsed' : ''}${listOpen ? ' is-list-open' : ''}${refDrawerOpen && activeKind === 'work' && !workFocused ? ' has-ref-drawer' : ''}`}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || document.querySelector('[aria-modal=true]')) return;
        if (activeKind !== 'work') {
          if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'f') {
            event.preventDefault();
            event.stopPropagation();
            if ((activeKind === 'free' || activeKind === 'external') && activeDoc) openFind();
            else focusSidebarSearch();
          }
          if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 's') {
            event.preventDefault();
            event.stopPropagation();
            if (!isExternal && sessionRef.current) void flushFreeNote(sessionRef.current);
          }
        }
      }}
    >
      <aside className="studio-note-browser wb-unified-sidebar" hidden={shouldHideSidebar}>
        <div className="wb-unified-top-row">
          <label className="search-field studio-search">
            <Icon name="search" />
            <input
              type="search"
              aria-label={t('studio.searchNotes')}
              placeholder={v2.searchAllNotes}
              value={query}
              onChange={e => void handleSearchChange(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="icon-button wb-unified-add-btn"
            title={hasDir ? v2.newNote : t('studio.startWriting')}
            aria-label={hasDir ? v2.newNote : t('studio.startWriting')}
            onClick={() => {
              if (hasDir) openCreateNoteModal();
              else setPickerOpen(true);
            }}
          >
            <Icon name="plus" />
          </button>
          <button
            type="button"
            className="icon-button"
            title={v2.moreActions}
            aria-label={`${t('studio.notes')} · ${v2.moreActions}`}
            aria-haspopup="menu"
            aria-expanded={Boolean(sidebarMenuPos)}
            onClick={event => {
              if (sidebarMenuPos) {
                setSidebarMenuPos(null);
                return;
              }
              const r = event.currentTarget.getBoundingClientRect();
              setSidebarMenuPos({x: r.left, y: r.bottom + 4});
            }}
          >
            <Icon name="more" />
          </button>
          {narrow && tool(v2.noteListToggle, 'close', () => setListOpen(false))}
        </div>

        <div className="wb-unified-meta-row">
          <span className="wb-unified-count">
            {v2.notesCount.replace('{count}', String(totalShownCount))}
          </span>
          <div className="wb-unified-sort-tools">
            {sortControl}
            {tool(
              t('studio.refresh'),
              'refresh',
              () =>
                void flushBeforeSwitch().then(ok => {
                  if (!ok) return;
                  if (hasAnyFolder) void loadFreeListing(false);
                  setWorkRefresh(v => v + 1);
                }),
              undefined,
              freeLoading || workLoading,
            )}
          </div>
        </div>

        <div
          ref={listRef}
          className="studio-note-list"
          role="listbox"
          aria-label={hasDir ? v2.freeNotesTab : t('studio.notes')}
          aria-busy={freeLoading || workLoading}
        >
          <div className="wb-sidebar-section">
            <div className="wb-sidebar-section-head">
              <span>{v2.localNotesSection}</span>
              {desktopAvailable && (
                <button
                  type="button"
                  className="icon-button"
                  title={v2.addLocalFolder}
                  aria-label={v2.addLocalFolder}
                  onClick={() => void handleAddLocalFolder()}
                >
                  <Icon name="plus" />
                </button>
              )}
            </div>

            {!hasAnyFolder && !freeLoading && (
              <p className="wb-sidebar-empty-hint">{v2.localFoldersEmptyHint}</p>
            )}

            {folderTrees.map(tree => {
              const collapseId = treeCollapseKey(tree.rootKey);
              const expanded = isSearching || !collapsedTree.has(collapseId);
              const matchedItems = isSearching
                ? (folderByKey.get(tree.rootKey)?.items ?? [])
                : [];
              return (
                <div key={`root:${tree.rootKey}`} className="wb-tree-root-group">
                  <div
                    className={`wb-tree-root-row${tree.unavailable ? ' is-unavailable' : ''}`}
                    onContextMenu={e => openRootFolderContextMenu(e, tree)}
                  >
                    <button
                      type="button"
                      className="wb-tree-folder-toggle"
                      aria-expanded={expanded}
                      title={tree.directory}
                      onClick={() => {
                        setContextLocation({rootKey: tree.rootKey, subfolder: ''});
                        if (!isSearching) toggleTreeCollapsed(collapseId);
                      }}
                    >
                      <Icon className={`wb-tree-chevron${expanded ? ' is-open' : ''}`} name="chevron" />
                      <Icon name={tree.unavailable ? 'warning' : expanded ? 'folder-open' : 'folder'} />
                      <span className="wb-tree-folder-name">{tree.name}</span>
                    </button>
                    <div className="wb-tree-row-actions">
                      {!tree.unavailable && (
                        <button
                          type="button"
                          className="icon-button wb-tree-action-btn"
                          title={`${v2.newNoteInFolder}: ${tree.name}`}
                          aria-label={`${v2.newNoteInFolder}: ${tree.name}`}
                          onClick={e => {
                            e.stopPropagation();
                            openCreateNoteModal(tree.rootKey, '');
                          }}
                        >
                          <Icon name="plus" />
                        </button>
                      )}
                      <button
                        type="button"
                        className="icon-button wb-tree-action-btn"
                        title={`${v2.moreActions}: ${tree.name}`}
                        aria-label={`${v2.moreActions}: ${tree.name}`}
                        onClick={e => {
                          e.stopPropagation();
                          const pt = anchorMenuPoint(e.currentTarget);
                          openRootFolderMenuAt(pt.x, pt.y, tree);
                        }}
                      >
                        <Icon name="more" />
                      </button>
                    </div>
                  </div>

                  {tree.unavailable ? (
                    <p className="wb-sidebar-empty-hint wb-tree-sub-hint" title={tree.directory}>
                      {v2.localFolderUnavailable}
                    </p>
                  ) : expanded ? (
                    <div className="wb-tree-root-body">
                      {tree.truncated && (
                        <small className="wb-freenotes-truncated" title={v2.notesTruncatedHint}>
                          {v2.notesTruncatedHint}
                        </small>
                      )}
                      {isSearching ? (
                        matchedItems.length > 0 ? (
                          matchedItems.map(item => renderFreeNoteRow(tree, item, 1, true))
                        ) : (
                          <p className="wb-sidebar-empty-hint wb-tree-sub-hint">{t('studio.noResults')}</p>
                        )
                      ) : tree.children.length === 0 && tree.rootNotes.length === 0 && !freeLoading ? (
                        <p className="wb-sidebar-empty-hint wb-tree-sub-hint">{v2.emptyFolderHint}</p>
                      ) : (
                        <>
                          {tree.children.map(child => renderSubfolderNode(tree, child))}
                          {tree.rootNotes.map(item => renderFreeNoteRow(tree, item, 1, false))}
                        </>
                      )}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>

          {showWorkSection && (
            <div className="wb-sidebar-section">
              <div className="wb-sidebar-section-head">
                <span>{v2.workNotesSection}</span>
                <button
                  type="button"
                  className="icon-button"
                  title={v2.pickWorkModalTitle}
                  aria-label={v2.pickWorkModalTitle}
                  onClick={() => setPickerOpen(true)}
                >
                  <Icon name="plus" />
                </button>
              </div>
              {workFailed ? (
                <p role="alert" className="wb-sidebar-empty-hint">
                  {t('studio.loadFailed')}
                </p>
              ) : displayWorkRows.length === 0 && !workLoading ? (
                <p className="wb-sidebar-empty-hint">{t('studio.noResults')}</p>
              ) : (
                displayWorkRows.map((row, index) => {
                  const selected =
                    activeKind === 'work' &&
                    Boolean(selectedWork && targetKey(selectedWork.target) === targetKey(row.target));
                  return (
                    <div
                      key={`work:${targetKey(row.target)}`}
                      className={`wb-tree-note-wrap${selected ? ' is-selected' : ''}`}
                      onContextMenu={e => openWorkContextMenu(e, row)}
                    >
                      <button
                        data-work-note-row
                        type="button"
                        className="studio-note-row wb-tree-note-row"
                        role="option"
                        aria-selected={selected}
                        aria-pressed={selected}
                        tabIndex={selected || (!activeKind && index === 0) ? 0 : -1}
                        onKeyDown={e => moveWorkSelection(e, index)}
                        onClick={() => void selectWorkRow(row)}
                      >
                        <strong>{row.title}</strong>
                        {row.body && <span>{stripMarkdownPreviewText(row.body)}</span>}
                        <small>
                          {row.libraryName}
                          {row.updatedAt
                            ? ` · ${new Intl.DateTimeFormat(language, {month: 'short', day: 'numeric'}).format(new Date(row.updatedAt))}`
                            : ''}
                        </small>
                      </button>
                      <div className="wb-tree-row-actions">
                        <button
                          type="button"
                          className="icon-button wb-tree-action-btn"
                          title={`${v2.moreActions}: ${row.title}`}
                          aria-label={`${v2.moreActions}: ${row.title}`}
                          onClick={e => {
                            e.stopPropagation();
                            const pt = anchorMenuPoint(e.currentTarget);
                            openWorkMenuAt(pt.x, pt.y, row);
                          }}
                        >
                          <Icon name="more" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
              {(workOffset > 0 || workOffset + workRows.length < workTotal) && (
                <div className="studio-pagination">
                  <button
                    type="button"
                    className="button ghost"
                    aria-label={t('detail.back')}
                    disabled={workLoading || workOffset === 0}
                    onClick={() => setWorkOffset(v => Math.max(0, v - 60))}
                  >
                    <Icon name="arrow-left" />
                  </button>
                  <button
                    type="button"
                    className="button ghost"
                    disabled={workLoading || workOffset + workRows.length >= workTotal}
                    onClick={() => setWorkOffset(v => v + 60)}
                  >
                    {t('studio.more')}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {!hasAnyFolder && desktopAvailable && (
          <button
            type="button"
            className="button ghost wb-sidebar-link-folder-btn"
            onClick={() => void handleAddLocalFolder()}
          >
            <Icon name="folder-open" />
            {v2.chooseFreeNotesDir}
          </button>
        )}
        {hasAnyFolder && !showWorkSection && (
          <button
            type="button"
            className="button ghost wb-sidebar-link-folder-btn"
            onClick={() => setPickerOpen(true)}
          >
            <Icon name="work" />
            {t('studio.startWriting')}
          </button>
        )}
      </aside>

      {narrow && listOpen && !anyFocused && (
        <button
          type="button"
          className="wb-notes-drawer-backdrop"
          aria-label={v2.noteListToggle}
          onClick={() => setListOpen(false)}
        />
      )}

      <section
        className="studio-note-paper"
        data-note-target={activeKind === 'work' && selectedWork ? targetKey(selectedWork.target) : undefined}
        data-reading-skin={prefs.typography.skin !== 'APP' ? prefs.typography.skin : undefined}
        aria-busy={docLoading}
        style={
          {
            ...(prefs.typography.skin !== 'APP' ? readingSkinCssVars(prefs.typography.skin) : {}),
            ...((activeKind === 'free' || activeKind === 'external') && activeDoc
              ? {
                  '--note-font-size': `${prefs.typography.fontSize}px`,
                  '--note-line-height': prefs.typography.lineHeight,
                  '--note-page-width': prefs.typography.width === 'full' ? '100%' : `${prefs.typography.width}px`,
                }
              : {}),
          } as CSSProperties
        }
      >
        {activeKind === 'work' && selectedWork ? (
          <StudioNoteEditor
            key={targetKey(selectedWork.target)}
            target={selectedWork.target}
            entry={selectedWork}
            active={active}
            focusRequest={workFocusRequest}
            onFocusRequestHandled={() => setWorkFocusRequest(0)}
            editRequest={workEditRequest !== handledWorkEditReq ? workEditRequest : undefined}
            onEditRequestHandled={setHandledWorkEditReq}
            onFocusModeChange={value => {
              setWorkFocused(value);
              if (value) setListOpen(false);
            }}
            headerLeading={
              <>
                {sidebarToggleBtn}
                <div
                  className="wb-note-external-title wb-worknote-doc-title"
                  title={
                    selectedWork.libraryName
                      ? `${selectedWork.title} · ${selectedWork.libraryName}`
                      : selectedWork.title
                  }
                >
                  <h2 className="wb-doc-title-heading">{selectedWork.title}</h2>
                  {selectedWork.libraryName && (
                    <small className="wb-note-external-badge">{selectedWork.libraryName}</small>
                  )}
                </div>
              </>
            }
            extraTools={
              <button
                type="button"
                className={`wb-note-reading-tool${refDrawerOpen ? ' is-active' : ''}`}
                aria-pressed={refDrawerOpen}
                title={v2.refDrawerToggle}
                aria-label={v2.refDrawerToggle}
                onClick={() => setRefDrawerOpen(v => !v)}
              >
                <Icon name="folder-open" />
                <span className="wb-note-tool-label">{v2.refDrawerToggle}</span>
              </button>
            }
            extraMenuItems={[
              {
                id: 'view-screenshots',
                label: t('studio.viewScreenshots'),
                icon: 'image',
                onSelect: () => onOpenGallery(selectedWork),
              },
              {
                id: 'open-work',
                label: t('studio.openWork'),
                icon: 'external',
                onSelect: () =>
                  void onOpenTarget(selectedWork.target, selectedWork.nodeId).catch(err =>
                    onError(errorMessage(err)),
                  ),
              },
              {
                id: 'clear-work-note',
                label: v2.deleteWorkNote,
                icon: 'trash',
                danger: true,
                dividerBefore: true,
                onSelect: () => setDeleteWorkTarget(selectedWork),
              },
            ]}
          />
        ) : (activeKind === 'free' || activeKind === 'external') && activeDoc ? (
          <>
            <div className="wb-note-reading-toolbar wb-note-unified-toolbar">
              {sidebarToggleBtn}
              {isExternal ? (
                <div className="wb-note-external-title" title={activeDoc.relativePath}>
                  <Icon name="file" />
                  <span>{activeDoc.title}</span>
                  <span className="wb-note-external-badge">{v2.externalReadonlyBadge}</span>
                </div>
              ) : (
                <button
                  data-note-popover-toggle
                  type="button"
                  className="wb-note-switch-trigger"
                  title={`${v2.quickSwitch} · ${activeDoc.relativePath}`}
                  aria-label={`${v2.quickSwitch} · ${activeDoc.relativePath}`}
                  aria-expanded={popover === 'switch'}
                  onClick={() => void openSwitcher()}
                >
                  <Icon name="file" />
                  <span>{activeDoc.title}</span>
                  <Icon name="chevron-down" />
                </button>
              )}
              {!freeFocused &&
                (isExternal ? (
                  <button type="button" className="button ghost wb-note-return-btn" onClick={returnFromExternal}>
                    {v2.returnToFolderNotes}
                  </button>
                ) : (
                  <div className="wb-md-mode-switch" role="group" aria-label={v2.previewMode}>
                    {(['edit', 'split', 'preview'] as const).map(item => (
                      <button
                        key={item}
                        type="button"
                        disabled={Boolean(activeDoc.readOnly) && item !== 'preview'}
                        aria-pressed={mode === item}
                        className={mode === item ? 'is-active' : undefined}
                        onClick={() => {
                          setQuickReturnTo(null);
                          changeFreeMode(item);
                        }}
                      >
                        {item === 'edit' ? v2.editMode : item === 'split' ? v2.splitMode : v2.previewMode}
                      </button>
                    ))}
                  </div>
                ))}
              {quickReturnTo && !freeFocused && (
                <button
                  type="button"
                  className="button ghost wb-note-return-btn"
                  onClick={() => void finishQuickEdit()}
                >
                  {quickReturnTo === 'focus' ? v2.returnToFocus : v2.returnToPreview}
                </button>
              )}
              {!freeFocused && !isExternal && desktopAvailable && (
                <button
                  type="button"
                  className="wb-note-reading-tool"
                  title={v2.openInExternalEditor}
                  aria-label={v2.openInExternalEditor}
                  onClick={() => void handleOpenInExternalEditor(activeDoc.relativePath, activeDoc.rootKey)}
                >
                  <Icon name="external" />
                  <span className="wb-note-tool-label">{v2.openInExternalEditorShort}</span>
                </button>
              )}
              <NoteReadingTools
                focused={freeFocused}
                onToggleFocus={() => void toggleFreeFocus()}
                tocOpen={tocOpen}
                proofreadCount={proofreadMarkers.length}
                onToggleToc={() => setTocOpen(c => !c)}
                findOpen={findOpen}
                onFind={() => openFind(false)}
                skin={prefs.typography.skin}
                skinOpen={popover === 'skin'}
                onToggleSkin={() => {
                  setMoreMenuPos(null);
                  setPopover(c => (c === 'skin' ? null : 'skin'));
                }}
                typographyOpen={popover === 'type'}
                onToggleTypography={() => {
                  setMoreMenuPos(null);
                  setPopover(c => (c === 'type' ? null : 'type'));
                }}
                alwaysOnTop={alwaysOnTop}
                topBusy={topBusy}
                onToggleTop={() => void toggleTop()}
                onEdit={() => changeFreeMode('edit')}
                editDisabled={Boolean(activeDoc.readOnly || isExternal)}
              />
              {!freeFocused && (
                <button
                  type="button"
                  className="icon-button"
                  title={v2.moreActions}
                  aria-label={v2.moreActions}
                  aria-haspopup="menu"
                  aria-expanded={Boolean(moreMenuPos)}
                  onClick={event => {
                    if (moreMenuPos) {
                      setMoreMenuPos(null);
                      return;
                    }
                    const rect = event.currentTarget.getBoundingClientRect();
                    setPopover(null);
                    setMoreMenuPos({x: Math.max(8, rect.right - 220), y: rect.bottom + 4});
                  }}
                >
                  <Icon name="more" />
                </button>
              )}
              {popover && (
                <div
                  ref={popoverRef}
                  className={`wb-note-popover is-${popover}`}
                  role="dialog"
                  aria-label={
                    popover === 'switch'
                      ? v2.quickSwitch
                      : popover === 'skin'
                        ? v2.readingSkin
                        : v2.typography
                  }
                >
                  {popover === 'switch' ? (
                    <>
                      <input
                        autoFocus
                        type="search"
                        value={switchQuery}
                        aria-label={v2.quickSwitchSearch}
                        placeholder={v2.quickSwitchSearch}
                        onChange={e => setSwitchQuery(e.target.value)}
                      />
                      <div className="wb-note-switch-results">
                        {(
                          [
                            [v2.pinnedNotes, pinnedItems],
                            [v2.recentNotes, recentItems],
                            [v2.allNotes, remainingItems],
                          ] as const
                        ).map(([label, items]) =>
                          items.length ? (
                            <section key={label}>
                              <h3>{label}</h3>
                              {items.map(item => {
                                const identity = freeNoteIdentity(item.rootKey, item.relativePath);
                                const pinned = prefs.pinned.includes(identity);
                                return (
                                  <div key={`${item.rootKey}:${item.relativePath}`} className="wb-note-switch-row">
                                    <button
                                      type="button"
                                      aria-current={identity === selectedFreeKey ? 'page' : undefined}
                                      onClick={() => void selectFreeNote(item.rootKey, item)}
                                    >
                                      <strong>{item.title}</strong>
                                      <small>
                                        {availableFolders.length > 1
                                          ? `${item.folderName} / ${item.relativePath}`
                                          : item.relativePath}
                                      </small>
                                    </button>
                                    <button
                                      type="button"
                                      className="icon-button"
                                      aria-label={`${pinned ? v2.unpinNote : v2.pinNote} · ${item.title}`}
                                      title={pinned ? v2.unpinNote : v2.pinNote}
                                      aria-pressed={pinned}
                                      onClick={() => pinNote(item.rootKey, item.relativePath)}
                                    >
                                      <Icon name="star" />
                                    </button>
                                  </div>
                                );
                              })}
                            </section>
                          ) : null,
                        )}
                        {!filteredFreeSwitchItems.length && <p>{t('studio.noResults')}</p>}
                      </div>
                    </>
                  ) : popover === 'skin' ? (
                    <NoteSkinControls skin={prefs.typography.skin} onChange={skin => typography({skin})} />
                  ) : (
                    <NoteTypographyControls typography={prefs.typography} onChange={typography} />
                  )}
                </div>
              )}
            </div>

            {!freeFocused && (
              <div className="wb-note-path-bar">
                {isExternal ? (
                  <span className="wb-note-path-text" title={activeDoc.relativePath}>
                    {activeDoc.relativePath}
                  </span>
                ) : (
                  <>
                    <nav className="wb-note-breadcrumbs" aria-label={v2.notePathBreadcrumb}>
                      <ol>
                        {activeBreadcrumbParts.map((crumb, index) => (
                          <li key={`${activeDoc.rootKey}:${crumb.subfolder}`}>
                            {index > 0 && <Icon aria-hidden="true" className="breadcrumb-chevron" name="chevron" />}
                            <button
                              type="button"
                              onClick={() => {
                                setContextLocation({rootKey: activeDoc.rootKey, subfolder: crumb.subfolder});
                                expandTreeAncestors(activeDoc.rootKey, crumb.subfolder);
                                if (narrow) setListOpen(true);
                                else if (prefs.sidebarCollapsed) {
                                  updatePrefs({...prefsRef.current, sidebarCollapsed: false});
                                }
                              }}
                            >
                              {crumb.label}
                            </button>
                          </li>
                        ))}
                        <li aria-current="page">
                          {activeBreadcrumbParts.length > 0 && (
                            <Icon aria-hidden="true" className="breadcrumb-chevron" name="chevron" />
                          )}
                          <span>{`${activeDoc.title}.md`}</span>
                        </li>
                      </ol>
                    </nav>
                    <div className="wb-note-path-actions">
                      {effectiveMode === 'preview' && activeBody.trim().length > 0 && (
                        <NoteScriptMetricsBar
                          body={activeBody}
                          selectedText={selectedText}
                          speechRateCpm={prefs.typography.speechRateCpm}
                          onChangeSpeechRate={rate => typography({speechRateCpm: rate})}
                        />
                      )}
                      {activeDocFolder?.directory && (
                        <button
                          type="button"
                          className="icon-button"
                          title={`${v2.copyFullPath} · ${joinDiskPath(activeDocFolder.directory, activeDoc.relativePath)}`}
                          aria-label={v2.copyFullPath}
                          onClick={() =>
                            void copyTextToClipboard(
                              joinDiskPath(activeDocFolder.directory!, activeDoc.relativePath),
                              v2.pathCopied,
                            )
                          }
                        >
                          <Icon name="file" />
                        </button>
                      )}
                      {desktopAvailable && (
                        <button
                          type="button"
                          className="icon-button"
                          title={v2.revealFile}
                          aria-label={v2.revealFile}
                          onClick={() =>
                            void api
                              .revealFreeNote(activeDoc.relativePath, activeDoc.rootKey)
                              .catch(err => onError(freeNoteError(err, language)))
                          }
                        >
                          <Icon name="folder-open" />
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}

            {freeFocused && (
              <div
                className="wb-note-reading-progress"
                role="progressbar"
                aria-label={v2.readingProgress}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(progress * 100)}
              >
                <span style={{width: `${progress * 100}%`}} />
              </div>
            )}

            {findOpen && (
              <NoteFindReplaceBar
                inputRef={findInput}
                inputType="search"
                inputAriaLabel={v2.findPlaceholder}
                query={findQuery}
                onQueryChange={value => {
                  setFindQuery(value);
                  setActiveMatch(0);
                }}
                replaceOpen={replaceOpen}
                onToggleReplace={() => setReplaceOpen(c => !c)}
                replaceText={replaceText}
                onReplaceTextChange={setReplaceText}
                matchCount={effectiveFindCount}
                activeMatch={activeMatch}
                canReplace={!isExternal && !activeDoc.readOnly && !freeFocused}
                onMove={navigateMatch}
                onReplaceCurrent={replaceCurrent}
                onReplaceAll={replaceAll}
                onClose={closeFind}
              />
            )}

            {activeDoc.readOnly && !isExternal && (
              <div className="wb-note-notice" role="status">
                {v2.readOnlyEncoding.replace('{encoding}', activeDoc.encoding)}
              </div>
            )}
            {!isExternal && value?.readError && (
              <div className="wb-note-notice" role="status">
                {v2.externalReadFailed}
              </div>
            )}
            {!isExternal && value?.conflict && (
              <div className="wb-note-conflict" role="alert">
                <p>{v2.freeNoteConflict}</p>
                <div>
                  <button
                    type="button"
                    className="button secondary"
                    disabled={value.saving}
                    onClick={() => {
                      if (session) acceptFreeNoteDiskVersion(session);
                    }}
                  >
                    {v2.useDiskVersion}
                  </button>
                  <button type="button" className="button ghost" onClick={() => void copyFreeDraft()}>
                    {v2.copyDraft}
                  </button>
                  <button
                    type="button"
                    className="button primary"
                    disabled={value.saving || value.conflict.readOnly}
                    onClick={() => {
                      if (session) void overwriteFreeNoteWithDraft(session);
                    }}
                  >
                    {v2.keepDraftOverwrite}
                  </button>
                </div>
              </div>
            )}

            <div className={`studio-note-editor wb-freenote-editor is-${effectiveMode}`}>
              {effectiveMode !== 'preview' && (
                <MarkdownFormatBar
                  textareaRef={textareaRef}
                  body={activeBody}
                  disabled={docLoading || Boolean(activeDoc.readOnly || isExternal)}
                  onChange={updateDraft}
                />
              )}
              <div className="wb-note-reading-body">
                {tocOpen && (
                  <aside className="wb-note-toc" aria-label={v2.toc}>
                    <div className="wb-note-toc-head">
                      <div className="wb-note-toc-tabs" role="tablist">
                        <button
                          type="button"
                          role="tab"
                          aria-selected={tocTab === 'toc'}
                          className={tocTab === 'toc' ? 'is-active' : undefined}
                          onClick={() => setTocTab('toc')}
                        >
                          {v2.tocLabel}
                          <span>{parsed.headings.length}</span>
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={tocTab === 'proofread'}
                          className={tocTab === 'proofread' ? 'is-active' : undefined}
                          onClick={() => setTocTab('proofread')}
                        >
                          {v2.proofreadTab}
                          <span>{proofreadMarkers.length}</span>
                        </button>
                      </div>
                      {tool(v2.toc, 'close', () => setTocOpen(false))}
                    </div>
                    {tocTab === 'toc' ? (
                      <nav>
                        {parsed.headings.length ? (
                          parsed.headings.map(heading => (
                            <button
                              key={heading.id}
                              type="button"
                              style={{paddingInlineStart: `${10 + (heading.level - 1) * 10}px`}}
                              aria-current={activeHeading === heading.id ? 'location' : undefined}
                              onClick={() => jumpToHeading(heading.id)}
                            >
                              {heading.text}
                            </button>
                          ))
                        ) : (
                          <p>{v2.tocEmpty}</p>
                        )}
                      </nav>
                    ) : (
                      <nav className="wb-proofread-list">
                        {proofreadMarkers.length ? (
                          proofreadMarkers.map(marker => (
                            <button
                              key={marker.id}
                              type="button"
                              className={`wb-proofread-item is-${marker.kind}`}
                              onClick={() => jumpToProofreadMarker(marker)}
                            >
                              <span className="wb-proofread-kind">
                                {marker.kind === 'comment'
                                  ? v2.proofreadKindComment
                                  : marker.kind === 'highlight'
                                    ? v2.proofreadKindHighlight
                                    : v2.proofreadKindQuestion}
                              </span>
                              <span className="wb-proofread-text">{marker.text}</span>
                              <small>L{marker.line + 1}</small>
                            </button>
                          ))
                        ) : (
                          <p>{v2.proofreadEmpty}</p>
                        )}
                      </nav>
                    )}
                  </aside>
                )}
                <div className="wb-freenote-panes">
                  {effectiveMode !== 'preview' && (
                    <div className="wb-note-textarea-wrap">
                      <textarea
                        ref={textareaRef}
                        aria-label={activeDoc.title}
                        disabled={docLoading || Boolean(activeDoc.readOnly) || busyModal}
                        placeholder={t('studio.notePlaceholder')}
                        value={activeBody}
                        onChange={e => updateDraft(e.target.value)}
                        onSelect={updateSelectionMetrics}
                        onKeyUp={updateSelectionMetrics}
                        onKeyDown={e => handleMarkdownKeyDown(e, activeBody, updateDraft)}
                        onBlur={() => {
                          if (session && !session.value.conflict) void flushFreeNote(session);
                        }}
                      />
                      <WikiLinkSuggest textareaRef={textareaRef} body={activeBody} onChange={updateDraft} />
                    </div>
                  )}
                  {effectiveMode !== 'edit' && (
                    <div
                      ref={previewRef}
                      className="wb-note-reading-scroll"
                      tabIndex={-1}
                      onScroll={onPreviewScroll}
                      onMouseUp={updateSelectionMetrics}
                      style={
                        {
                          '--note-font-size': `${prefs.typography.fontSize}px`,
                          '--note-line-height': prefs.typography.lineHeight,
                          '--note-page-width':
                            prefs.typography.width === 'full' ? '100%' : `${prefs.typography.width}px`,
                        } as CSSProperties
                      }
                    >
                      <MarkdownDocumentView
                        body={activeBody}
                        document={parsed}
                        readOnly={freeFocused || Boolean(activeDoc.readOnly || isExternal)}
                        onToggleTask={
                          freeFocused || activeDoc.readOnly || isExternal
                            ? undefined
                            : line => updateDraft(toggleMarkdownTaskLine(activeBody, line))
                        }
                        onDoubleClickLine={
                          activeDoc.readOnly || isExternal ? undefined : quickEditAtLine
                        }
                        searchQuery={findOpen ? findQuery : ''}
                        activeMatch={activeMatch}
                        onAnchorNavigate={jumpToHeading}
                        resolveLocalImage={isExternal ? undefined : resolveLocalImage}
                        assetScopeKey={`${activeDoc.rootKey}:${activeDoc.relativePath}:${activeDoc.revision}`}
                      />
                    </div>
                  )}
                </div>
              </div>
              {!isExternal && (effectiveMode !== 'preview' || isDirty || Boolean(value?.error)) && (
                <div className="studio-note-footer">
                  <div className="studio-note-meta">
                    <span role={value?.error ? 'alert' : 'status'}>
                      {value?.error
                        ? freeNoteError(value.error, language)
                        : value?.saving
                          ? t('note.saving')
                          : isDirty
                            ? v2.draftUnsaved
                            : t('note.saved')}
                    </span>
                    <NoteScriptMetricsBar
                      body={activeBody}
                      selectedText={selectedText}
                      speechRateCpm={prefs.typography.speechRateCpm}
                      onChangeSpeechRate={rate => typography({speechRateCpm: rate})}
                    />
                  </div>
                  <div className="studio-note-actions">
                    <button type="button" className="button ghost" onClick={() => void copyFreeDraft()}>
                      {v2.copyDraft}
                    </button>
                    <button
                      type="button"
                      className="button secondary"
                      disabled={value?.saving || Boolean(activeDoc.readOnly) || Boolean(value?.conflict)}
                      onClick={() => {
                        if (session) void flushFreeNote(session);
                      }}
                    >
                      {value?.error ? t('note.retry') : t('note.save')}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="wb-notes-empty-paper">
            {sidebarToggleBtn && (
              <div className="wb-note-reading-toolbar wb-note-unified-toolbar">{sidebarToggleBtn}</div>
            )}
            <div className="wb-notes-welcome">
              <div className="wb-notes-welcome-icon" aria-hidden="true">
                <Icon name="edit" />
              </div>
              <h2>{v2.notesWelcomeTitle}</h2>
              <p>{hasDir ? v2.folderNotesEmptyHint : v2.notesWelcomeDesc}</p>
              <div className="wb-empty-note-actions">
                {hasDir ? (
                  <button
                    type="button"
                    className="button primary"
                    onClick={() => openCreateNoteModal()}
                  >
                    <Icon name="plus" />
                    {v2.newMarkdownNote}
                  </button>
                ) : (
                  desktopAvailable && (
                    <button
                      type="button"
                      className="button primary"
                      onClick={() => void handleAddLocalFolder()}
                    >
                      <Icon name="folder-open" />
                      {v2.addLocalFolder}
                    </button>
                  )
                )}
                <button type="button" className="button secondary" onClick={() => setPickerOpen(true)}>
                  <Icon name="work" />
                  {t('studio.startWriting')}
                </button>
                {desktopAvailable && (
                  <button
                    type="button"
                    className="button ghost"
                    onClick={() => void handleOpenExternalMarkdown()}
                  >
                    <Icon name="file" />
                    {v2.openExternalMarkdown}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {refDrawerOpen && activeKind === 'work' && selectedWork && !workFocused && (
        <NoteReferenceDrawer
          target={selectedWork.target}
          onOpenScreenshot={onOpenScreenshot}
          onOpenProjectFolder={id => onOpenProjectFolder(id)}
          onInsertReference={snippet => appendToPrivateNote(selectedWork.target, snippet)}
        />
      )}

      {sidebarMenuPos && (
        <WorkbenchContextMenu
          x={sidebarMenuPos.x}
          y={sidebarMenuPos.y}
          label={v2.moreActions}
          items={sidebarMoreActions}
          onClose={() => setSidebarMenuPos(null)}
        />
      )}

      {moreMenuPos && activeDoc && (
        <WorkbenchContextMenu
          x={moreMenuPos.x}
          y={moreMenuPos.y}
          label={activeDoc.title}
          items={docMoreActions}
          onClose={() => setMoreMenuPos(null)}
        />
      )}

      {contextMenu && (
        <WorkbenchContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          label={contextMenu.label}
          items={contextMenu.items}
          onClose={() => setContextMenu(null)}
        />
      )}

      <WorkNotePickerModal
        open={pickerOpen}
        roots={roots}
        onClose={() => setPickerOpen(false)}
        onPick={row => void handlePickWorkFromModal(row)}
        onError={onError}
      />

      {createNoteOpen && (
        <FeatureModal
          title={v2.newNote}
          onClose={() => {
            if (!busyModal) setCreateNoteOpen(false);
          }}
        >
          <form
            className="wb-simple-form"
            onSubmit={e => {
              e.preventDefault();
              void handleCreateNote();
            }}
          >
            {!hasDir ? (
              <div className="wb-form-empty-folder">
                <p>{v2.noLocalFolderPrompt}</p>
                {desktopAvailable && (
                  <button
                    type="button"
                    className="button primary"
                    onClick={() => void handleAddLocalFolder({selectInCreateModal: true})}
                  >
                    <Icon name="folder-open" />
                    {v2.addLocalFolder}
                  </button>
                )}
              </div>
            ) : (
              <>
                <div className="wb-form-field">
                  <label htmlFor={`${formId}-note-root`}>{v2.saveToFolderLabel}</label>
                  <div className="wb-form-select-row">
                    <Select
                      id={`${formId}-note-root`}
                      value={createNoteFolderObj?.rootKey ?? ''}
                      disabled={busyModal}
                      onChange={e => {
                        setNewNoteRootKey(e.target.value);
                        setNewNoteSubfolder('');
                      }}
                    >
                      {availableFolders.map(folder => {
                        const name = folderDisplayName(folder.directory, folder.name);
                        return (
                          <option key={folder.rootKey} value={folder.rootKey}>
                            {folder.directory ? `${name} — ${compactPath(folder.directory, 42)}` : name}
                          </option>
                        );
                      })}
                    </Select>
                    {desktopAvailable && (
                      <button
                        type="button"
                        className="icon-button"
                        title={v2.addLocalFolder}
                        aria-label={v2.addLocalFolder}
                        disabled={busyModal}
                        onClick={() => void handleAddLocalFolder({selectInCreateModal: true})}
                      >
                        <Icon name="plus" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="wb-form-field">
                  <label htmlFor={`${formId}-note-sub`}>{v2.saveSubfolderLabel}</label>
                  <Select
                    id={`${formId}-note-sub`}
                    value={newNoteSubfolder}
                    disabled={busyModal}
                    onChange={e => setNewNoteSubfolder(e.target.value)}
                  >
                    <option value="">{v2.rootDirectoryOption}</option>
                    {(createNoteFolderObj?.subfolders ?? []).map(dir => (
                      <option key={dir} value={dir}>
                        {dir}
                      </option>
                    ))}
                  </Select>
                </div>

                <input
                  id={`${formId}-note-title`}
                  aria-label={v2.newNote}
                  aria-describedby={`${formId}-note-path-preview`}
                  aria-invalid={createNoteInvalid || createNoteDuplicate}
                  data-modal-initial-focus
                  maxLength={120}
                  placeholder={v2.noteNamePlaceholder}
                  disabled={busyModal}
                  value={newNoteTitle}
                  onChange={e => setNewNoteTitle(e.target.value)}
                />

                <div id={`${formId}-note-path-preview`} className="wb-path-preview">
                  <span className="wb-path-preview-label">{v2.targetPathPreviewLabel}</span>
                  <code title={createNotePreviewPath}>{createNotePreviewPath}</code>
                </div>
                {createNoteInvalid && (
                  <p className="wb-form-error" role="alert">
                    {v2.freeNoteInvalidName}
                  </p>
                )}
                {!createNoteInvalid && createNoteDuplicate && (
                  <p className="wb-form-error" role="alert">
                    {v2.noteNameExistsHint}
                  </p>
                )}
              </>
            )}
            <div className="dialog-actions">
              <button
                type="button"
                className="button ghost"
                disabled={busyModal}
                onClick={() => setCreateNoteOpen(false)}
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                className="button primary"
                disabled={busyModal || !hasDir || !newNoteTitle.trim() || createNoteInvalid || createNoteDuplicate}
              >
                {v2.create}
              </button>
            </div>
          </form>
        </FeatureModal>
      )}

      {createFolderOpen && (
        <FeatureModal
          title={v2.newSubfolder}
          onClose={() => {
            if (!busyModal) setCreateFolderOpen(false);
          }}
        >
          <form
            className="wb-simple-form"
            onSubmit={e => {
              e.preventDefault();
              void handleCreateFolder();
            }}
          >
            {!hasDir ? (
              <div className="wb-form-empty-folder">
                <p>{v2.noLocalFolderPrompt}</p>
                {desktopAvailable && (
                  <button
                    type="button"
                    className="button primary"
                    onClick={() => void handleAddLocalFolder({selectInFolderModal: true})}
                  >
                    <Icon name="folder-open" />
                    {v2.addLocalFolder}
                  </button>
                )}
              </div>
            ) : (
              <>
                <div className="wb-form-field">
                  <label htmlFor={`${formId}-folder-root`}>{v2.saveToFolderLabel}</label>
                  <Select
                    id={`${formId}-folder-root`}
                    value={createFolderTargetObj?.rootKey ?? ''}
                    disabled={busyModal}
                    onChange={e => {
                      setNewFolderRootKey(e.target.value);
                      setNewFolderParent('');
                    }}
                  >
                    {availableFolders.map(folder => {
                      const name = folderDisplayName(folder.directory, folder.name);
                      return (
                        <option key={folder.rootKey} value={folder.rootKey}>
                          {folder.directory ? `${name} — ${compactPath(folder.directory, 42)}` : name}
                        </option>
                      );
                    })}
                  </Select>
                </div>

                <div className="wb-form-field">
                  <label htmlFor={`${formId}-folder-parent`}>{v2.parentFolderLabel}</label>
                  <Select
                    id={`${formId}-folder-parent`}
                    value={newFolderParent}
                    disabled={busyModal}
                    onChange={e => setNewFolderParent(e.target.value)}
                  >
                    <option value="">{v2.rootDirectoryOption}</option>
                    {(createFolderTargetObj?.subfolders ?? []).map(dir => (
                      <option key={dir} value={dir}>
                        {dir}
                      </option>
                    ))}
                  </Select>
                </div>

                <input
                  id={`${formId}-folder-name`}
                  aria-label={v2.newSubfolder}
                  aria-describedby={`${formId}-folder-path-preview`}
                  aria-invalid={createFolderInvalid || createFolderDuplicate}
                  data-modal-initial-focus
                  maxLength={120}
                  placeholder={v2.subfolderNamePlaceholder}
                  disabled={busyModal}
                  value={newFolderName}
                  onChange={e => setNewFolderName(e.target.value)}
                />

                <div id={`${formId}-folder-path-preview`} className="wb-path-preview">
                  <span className="wb-path-preview-label">{v2.targetPathPreviewLabel}</span>
                  <code title={createFolderPreviewPath}>{createFolderPreviewPath}</code>
                </div>
                {createFolderInvalid && (
                  <p className="wb-form-error" role="alert">
                    {v2.freeNoteInvalidName}
                  </p>
                )}
                {!createFolderInvalid && createFolderDuplicate && (
                  <p className="wb-form-error" role="alert">
                    {v2.subfolderNameExistsHint}
                  </p>
                )}
              </>
            )}
            <div className="dialog-actions">
              <button
                type="button"
                className="button ghost"
                disabled={busyModal}
                onClick={() => setCreateFolderOpen(false)}
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                className="button primary"
                disabled={
                  busyModal || !hasDir || !newFolderName.trim() || createFolderInvalid || createFolderDuplicate
                }
              >
                {v2.create}
              </button>
            </div>
          </form>
        </FeatureModal>
      )}

      {renameTarget && (
        <FeatureModal
          title={v2.renameNote}
          onClose={() => {
            if (!busyModal) setRenameTarget(null);
          }}
        >
          <form
            className="wb-simple-form"
            onSubmit={e => {
              e.preventDefault();
              void handleRenameNote();
            }}
          >
            <input
              aria-label={v2.renameNote}
              aria-describedby={`${formId}-rename-path-preview`}
              aria-invalid={renameInvalid || renameDuplicate}
              data-modal-initial-focus
              maxLength={120}
              disabled={busyModal}
              value={renameDraft}
              onChange={e => setRenameDraft(e.target.value)}
            />
            <div id={`${formId}-rename-path-preview`} className="wb-path-preview">
              <span className="wb-path-preview-label">{v2.renamePathPreview}</span>
              <code title={renamePreviewPath}>{renamePreviewPath}</code>
            </div>
            {renameInvalid && (
              <p className="wb-form-error" role="alert">
                {v2.freeNoteInvalidName}
              </p>
            )}
            {!renameInvalid && renameDuplicate && (
              <p className="wb-form-error" role="alert">
                {v2.noteNameExistsHint}
              </p>
            )}
            <div className="dialog-actions">
              <button
                type="button"
                className="button ghost"
                disabled={busyModal}
                onClick={() => setRenameTarget(null)}
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                className="button primary"
                disabled={busyModal || !renameDraft.trim() || renameInvalid || renameDuplicate}
              >
                {t('note.save')}
              </button>
            </div>
          </form>
        </FeatureModal>
      )}

      <ConfirmDialog
        open={Boolean(deleteNoteTarget)}
        title={v2.deleteNote}
        description={
          deleteNoteTarget
            ? `${v2.deleteNoteConfirmWithPath}\n${
                deleteNoteTarget.directory
                  ? joinDiskPath(deleteNoteTarget.directory, deleteNoteTarget.relativePath)
                  : deleteNoteTarget.relativePath
              }`
            : v2.deleteNoteConfirm
        }
        confirmLabel={v2.deleteNote}
        destructive
        busy={busyModal}
        onClose={() => {
          if (!busyModal) setDeleteNoteTarget(null);
        }}
        onConfirm={() => void handleDeleteNote()}
      />

      <ConfirmDialog
        open={Boolean(deleteSubfolderTarget)}
        title={v2.deleteSubfolder}
        description={
          deleteSubfolderTarget
            ? `${
                deleteSubfolderTarget.noteCount > 0 || deleteSubfolderTarget.subfolderCount > 0
                  ? v2.deleteSubfolderConfirmNonEmpty
                      .replace('{notes}', String(deleteSubfolderTarget.noteCount))
                      .replace('{subfolders}', String(deleteSubfolderTarget.subfolderCount))
                  : v2.deleteSubfolderConfirmEmpty
              }\n${joinDiskPath(deleteSubfolderTarget.directory, deleteSubfolderTarget.subfolder)}`
            : ''
        }
        confirmLabel={v2.deleteSubfolder}
        destructive
        busy={busyModal}
        onClose={() => {
          if (!busyModal) setDeleteSubfolderTarget(null);
        }}
        onConfirm={() => void handleDeleteSubfolder()}
      />

      <ConfirmDialog
        open={Boolean(removeFolderTarget)}
        title={v2.removeLocalFolderTitle}
        description={
          removeFolderTarget
            ? `${v2.removeLocalFolderConfirm}\n${removeFolderTarget.directory}`
            : v2.removeLocalFolderConfirm
        }
        confirmLabel={v2.removeLocalFolder}
        destructive
        busy={busyModal}
        onClose={() => {
          if (!busyModal) setRemoveFolderTarget(null);
        }}
        onConfirm={() => void handleRemoveLocalFolder()}
      />

      <ConfirmDialog
        open={Boolean(deleteWorkTarget)}
        title={v2.deleteWorkNote}
        description={
          deleteWorkTarget ? `${v2.deleteWorkNoteConfirm}\n${deleteWorkTarget.title}` : v2.deleteWorkNoteConfirm
        }
        confirmLabel={v2.deleteWorkNote}
        destructive
        busy={busyModal}
        onClose={() => {
          if (!busyModal) setDeleteWorkTarget(null);
        }}
        onConfirm={() => void handleClearWorkNote()}
      />
    </div>
  );
}
