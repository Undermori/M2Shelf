import {useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent} from 'react';
import {isTauri} from '@tauri-apps/api/core';
import {notifyToast} from '../lib/toast';
import {
  audioPlayer,
  isCueExtension,
  isPreviewableAudioExtension,
  trackSourceKey,
  type AudioTrack,
} from '../lib/audioPlayer';
import {useWorkbenchRaster, workbenchThumbCache} from '../lib/workbenchThumbCache';
import {api, chooseWorkspaceDirectory} from '../lib/api';
import {formatBytes, formatDate} from '../lib/format';
import {useI18n} from '../lib/i18n';
import {workspaceCopy, workspaceError} from '../lib/workspaceCopy';
import {workbenchV2Copy} from '../lib/workbenchV2Copy';
import {useNativeFileDrag} from '../lib/useNativeFileDrag';
import type {
  WorkspaceEntry,
  WorkspaceFileMeta,
  WorkspaceFolder,
  WorkspaceKind,
  WorkspaceListing,
  WorkspaceLocation,
  WorkspaceRequest,
  WorkspaceSort,
  WorkspaceVirtualMode,
} from '../types/workspace';
import type {CollectionTarget} from '../types/collection';
import {Icon, type IconName} from './Icon';
import {Select} from './Select';
import {EmptyState} from './EmptyState';
import {FeatureModal} from './FeatureModal';
import {ConfirmDialog} from './ConfirmDialog';
import {WorkPicker} from './ScreenshotStudio';
import {WorkbenchContextMenu, type WorkbenchMenuAction} from './WorkbenchContextMenu';
import {WorkspaceQuickLook, canInlinePreviewEntry} from './WorkspaceQuickLook';
import {WorkCoverPickerModal} from './DetailWorkbenchLinks';
import '../styles/workspace-files.css';

type Filter = 'all' | 'folders' | 'images' | 'videos' | 'documents' | 'projects' | 'other';
const groups: Record<Filter, WorkspaceKind[]> = {
  all: [],
  folders: ['FOLDER'],
  images: ['IMAGE'],
  videos: ['VIDEO'],
  documents: ['DOCUMENT', 'SUBTITLE'],
  projects: ['PSD', 'PROJECT'],
  other: ['AUDIO', 'ARCHIVE', 'OTHER'],
};
const icons: Record<WorkspaceKind, IconName> = {
  FOLDER: 'folder',
  IMAGE: 'image',
  PSD: 'image',
  DOCUMENT: 'file',
  SUBTITLE: 'subtitle',
  AUDIO: 'audio',
  VIDEO: 'play',
  PROJECT: 'file',
  ARCHIVE: 'archive',
  OTHER: 'file',
};
const kindKeys = {
  FOLDER: 'folderKind',
  IMAGE: 'imageKind',
  PSD: 'psdKind',
  DOCUMENT: 'documentKind',
  SUBTITLE: 'subtitleKind',
  AUDIO: 'audioKind',
  VIDEO: 'videoKind',
  PROJECT: 'projectKind',
  ARCHIVE: 'archiveKind',
  OTHER: 'otherKind',
} as const;
const sortKeys = {NAME: 'name', TYPE: 'type', SIZE: 'size', MODIFIED: 'modified'} as const;
const replace = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_, key) => String(values[key] ?? ''));

const entryUniqueKey = (entry: WorkspaceEntry, fallbackFolderId: number | null) =>
  `${entry.folderId ?? fallbackFolderId ?? 0}:${entry.relativePath}`;

const entryFingerprint = (entries: WorkspaceEntry[]) =>
  entries
    .map(
      e =>
        `${e.folderId ?? ''}|${e.relativePath}|${e.revision}|${e.fileSize}|${e.modifiedAt}|${e.starred ? 1 : 0}|${e.note ?? ''}|${(e.tags ?? []).join(',')}`,
    )
    .join('\n');

/** Visible workbench thumbnails use the same bounded lease cache as the gallery. */
function WorkspaceThumbnail({
  folderId,
  entry,
  active,
}: {
  folderId: number;
  entry: WorkspaceEntry;
  active: boolean;
}) {
  const {language} = useI18n();
  const copy = workspaceCopy[language];
  const frame = useRef<HTMLSpanElement>(null);
  const key = JSON.stringify(['workspace', folderId, entry.relativePath, entry.revision, 'thumb']);
  const [visible, setVisible] = useState(Boolean(workbenchThumbCache.peek(key)));
  const raster = useWorkbenchRaster(
    key,
    active && visible,
    async () => new Blob([await api.readWorkspaceThumbnail(folderId, entry.relativePath, entry.revision)]),
  );

  useEffect(() => {
    if (!active) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      items => setVisible(items.some(item => item.isIntersecting)),
      {rootMargin: '480px'},
    );
    if (frame.current) observer.observe(frame.current);
    return () => observer.disconnect();
  }, [active]);

  // PSD/PSB without embedded preview or videos without a Windows codec cleanly fall back to art tiles.
  if ((entry.kind === 'PSD' || entry.kind === 'VIDEO') && raster.failed) {
    return (
      <span ref={frame} className="workspace-file-art">
        <Icon name={entry.kind === 'VIDEO' ? 'play' : 'image'} />
        <strong>{(entry.extension || entry.kind).toUpperCase()}</strong>
      </span>
    );
  }

  return (
    <span ref={frame} className="workspace-thumbnail">
      {raster.url && !raster.failed ? (
        <img
          ref={raster.image}
          src={raster.url}
          alt=""
          draggable={false}
          decoding="async"
          onError={raster.fail}
        />
      ) : (
        <Icon name={entry.kind === 'VIDEO' ? 'play' : 'image'} />
      )}
      {entry.kind === 'PSD' && raster.url && !raster.failed && (
        <span className="wb-psd-corner">{(entry.extension || 'PSD').toUpperCase()}</span>
      )}
      {entry.kind === 'VIDEO' && raster.url && !raster.failed && (
        <span className="wb-video-corner">
          <Icon name="play" />
          {(entry.extension || 'VIDEO').toUpperCase()}
        </span>
      )}
      {raster.failed && entry.kind === 'IMAGE' && (
        <span className="workspace-thumbnail-error">{copy.formatError}</span>
      )}
    </span>
  );
}

export function WorkspaceFileName({entry}: {entry: Pick<WorkspaceEntry, 'fileName' | 'extension' | 'kind'>}) {
  const suffix =
    entry.kind !== 'FOLDER' &&
    entry.extension &&
    entry.fileName.toLocaleLowerCase().endsWith(`.${entry.extension.toLocaleLowerCase()}`)
      ? entry.fileName.slice(-(entry.extension.length + 1))
      : '';
  return (
    <span className="workspace-filename" title={entry.fileName}>
      <span>{suffix ? entry.fileName.slice(0, -suffix.length) : entry.fileName}</span>
      {suffix}
    </span>
  );
}

export function WorkspaceFiles({
  busy,
  active,
  request,
  location,
  onLocationChange,
  sortPreference,
  onSortChange,
  onContentReady,
  onError,
  onOpenTarget,
  onOpenNote,
  onOpenGallery,
}: {
  busy: boolean;
  active: boolean;
  request: WorkspaceRequest | null;
  location?: WorkspaceLocation;
  onLocationChange?: (next: WorkspaceLocation, mode?: 'push' | 'replace' | 'parent') => void;
  sortPreference?: {sort: WorkspaceSort; descending: boolean};
  onSortChange?: (sort: WorkspaceSort, descending: boolean) => void;
  onContentReady?: () => void;
  onError: (message: string) => void;
  onOpenTarget: (target: CollectionTarget, nodeId?: number) => Promise<void>;
  onOpenNote?: (target: CollectionTarget, nodeId?: number) => void;
  onOpenGallery?: (target: CollectionTarget, nodeId?: number) => void;
}) {
  const {t, language} = useI18n();
  const copy = workspaceCopy[language];
  const v2 = workbenchV2Copy[language];
  const id = useId();

  const [folders, setFolders] = useState<WorkspaceFolder[]>([]);
  const [foldersReady, setFoldersReady] = useState(false);
  const [folderId, setFolderId] = useState<number | null>(location?.folderId ?? null);
  const [relativeDir, setRelativeDir] = useState(location?.relativeDir ?? '');
  const [virtualMode, setVirtualMode] = useState<WorkspaceVirtualMode | null>(null);
  const [virtualEntries, setVirtualEntries] = useState<WorkspaceEntry[]>([]);
  const [recursive, setRecursive] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);

  const [listing, setListing] = useState<WorkspaceListing | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [starredOnly, setStarredOnly] = useState(false);
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const entriesContainerRef = useRef<HTMLDivElement>(null);
  const userSorted = useRef(false);
  const [sort, setSort] = useState<WorkspaceSort>(sortPreference?.sort ?? 'NAME');
  const [descending, setDescending] = useState<boolean>(sortPreference?.descending ?? false);
  const [limit, setLimit] = useState(80);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [action, setAction] = useState(false);

  const [selected, setSelected] = useState<string | null>(null);
  const [multiSelected, setMultiSelected] = useState<Set<string>>(() => new Set());
  const selectAnchor = useRef<string | null>(null);

  const [quickLookKey, setQuickLookKey] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{x: number; y: number; entry: WorkspaceEntry} | null>(null);
  const [folderContextMenu, setFolderContextMenu] = useState<{
    x: number;
    y: number;
    folder: WorkspaceFolder;
  } | null>(null);
  const [coverModal, setCoverModal] = useState<{
    entry: WorkspaceEntry;
    folderId: number;
    defaultTarget: CollectionTarget | null;
  } | null>(null);

  const [manage, setManage] = useState(false);
  const [editing, setEditing] = useState<WorkspaceFolder | null>(null);
  const [remove, setRemove] = useState<WorkspaceFolder | null>(null);

  const generation = useRef(0);
  const folderGeneration = useRef(0);
  const actionLock = useRef(false);
  const entryActionLocks = useRef(new Set<string>());
  const alive = useRef(true);
  const errorRef = useRef(onError);
  errorRef.current = onError;
  const silentSyncInFlight = useRef(false);
  const lastSilentSync = useRef(0);

  useEffect(() => {
    if (!sortPreference || userSorted.current) return;
    setSort(sortPreference.sort);
    setDescending(sortPreference.descending);
  }, [sortPreference?.sort, sortPreference?.descending]);

  const applySort = (nextSort: WorkspaceSort, nextDescending: boolean) => {
    userSorted.current = true;
    setSort(nextSort);
    setDescending(nextDescending);
    onSortChange?.(nextSort, nextDescending);
  };

  const directoryViews = useRef(
    new Map<string, {query: string; filter: Filter; view: 'grid' | 'list'; limit: number; selected: string | null}>(),
  );
  const directoryKey = (value: WorkspaceLocation) => `${value.folderId}:${value.relativeDir}`;
  directoryViews.current.set(directoryKey({folderId, relativeDir}), {query, filter, view, limit, selected});
  if (directoryViews.current.size > 128) {
    directoryViews.current.delete(directoryViews.current.keys().next().value!);
  }
  const restoreDirectory = (next: WorkspaceLocation) => {
    const saved = directoryViews.current.get(directoryKey(next));
    setQuery(saved?.query ?? '');
    setFilter(saved?.filter ?? 'all');
    setLimit(saved?.limit ?? 80);
    setSelected(saved?.selected ?? null);
    setMultiSelected(new Set());
    selectAnchor.current = null;
    if (saved) setView(saved.view);
  };

  const locationRef = useRef<WorkspaceLocation>({folderId, relativeDir});
  const locationChange = useRef(onLocationChange);
  const navigationLock = useRef(false);
  locationChange.current = onLocationChange;

  const updateLocation = (next: WorkspaceLocation, mode: 'push' | 'replace' | 'parent' = 'push') => {
    setVirtualMode(null);
    restoreDirectory(next);
    locationRef.current = next;
    generation.current++;
    navigationLock.current = true;
    setLoading(next.folderId !== null);
    setFolderId(next.folderId);
    setRelativeDir(next.relativeDir);
    locationChange.current?.(next, mode);
  };

  useLayoutEffect(() => {
    if (!location) return;
    const current = locationRef.current;
    if (current.folderId === location.folderId && current.relativeDir === location.relativeDir) return;
    setVirtualMode(null);
    restoreDirectory(location);
    locationRef.current = location;
    generation.current++;
    navigationLock.current = true;
    setLoading(location.folderId !== null);
    setFolderId(location.folderId);
    setRelativeDir(location.relativeDir);
  }, [location?.folderId, location?.relativeDir]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      generation.current++;
      folderGeneration.current++;
    };
  }, []);

  const readFolders = async () => {
    const token = ++folderGeneration.current;
    try {
      const rows = await api.workspaceFolders();
      if (alive.current && token === folderGeneration.current) {
        setFolders(rows);
        setFoldersReady(true);
        const current = locationRef.current;
        if (!rows.some(row => row.id === current.folderId)) {
          const next = {folderId: rows[0]?.id ?? null, relativeDir: ''};
          if (next.folderId !== current.folderId || current.relativeDir) {
            updateLocation(next, 'replace');
          }
        }
      }
      return rows;
    } catch (error) {
      if (alive.current && token === folderGeneration.current) setFoldersReady(true);
      throw error;
    }
  };

  useEffect(() => {
    void readFolders().catch(error => {
      if (alive.current) {
        setFailed(true);
        setLoading(false);
        errorRef.current(workspaceError(error, language));
      }
    });
  }, []);

  useEffect(() => {
    if (!request) return;
    setVirtualMode(null);
    setRecursive(false);
    updateLocation({folderId: request.folderId, relativeDir: request.relativeDir ?? ''}, 'replace');
    setQuery('');
    setFilter('all');
    setSelected(null);
    setMultiSelected(new Set());
    setLimit(80);
    void readFolders().catch(error => {
      if (alive.current) errorRef.current(workspaceError(error, language));
    });
  }, [request]);

  // Normal folder listing loader
  useEffect(() => {
    if (virtualMode) return;
    const token = ++generation.current;
    setFailed(false);
    setLoading(folderId !== null);
    if (folderId === null) {
      setListing(null);
      navigationLock.current = false;
      return;
    }
    const call = recursive
      ? api.workspaceEntries(folderId, relativeDir, sort, descending, true)
      : api.workspaceEntries(folderId, relativeDir, sort, descending);
    void call
      .then(result => {
        if (alive.current && token === generation.current) {
          setListing(result);
          setSelected(current =>
            result.entries.some(entry => entryUniqueKey(entry, folderId) === current) ? current : null,
          );
          setMultiSelected(current => {
            if (!current.size) return current;
            const valid = new Set(result.entries.map(e => entryUniqueKey(e, folderId)));
            return new Set([...current].filter(k => valid.has(k)));
          });
        }
      })
      .catch(error => {
        if (alive.current && token === generation.current) {
          setFailed(true);
          errorRef.current(workspaceError(error, language));
        }
      })
      .finally(() => {
        if (alive.current && token === generation.current) {
          navigationLock.current = false;
          setLoading(false);
        }
      });
    return () => {
      generation.current++;
    };
  }, [folderId, relativeDir, sort, descending, recursive, refresh, virtualMode]);

  // Virtual cross-project view loader
  useEffect(() => {
    if (!virtualMode) return;
    const token = ++generation.current;
    setFailed(false);
    setLoading(true);
    const delay = virtualMode === 'SEARCH' && query.trim() ? 220 : 0;
    const timer = window.setTimeout(() => {
      if (typeof api.workspaceVirtual !== 'function') {
        if (alive.current && token === generation.current) {
          setVirtualEntries([]);
          setLoading(false);
        }
        return;
      }
      void api
        .workspaceVirtual(virtualMode, query.trim(), sort, descending)
        .then(items => {
          if (alive.current && token === generation.current) {
            setVirtualEntries(items);
            setSelected(current =>
              items.some(entry => entryUniqueKey(entry, null) === current) ? current : null,
            );
          }
        })
        .catch(error => {
          if (alive.current && token === generation.current) {
            setFailed(true);
            errorRef.current(workspaceError(error, language));
          }
        })
        .finally(() => {
          if (alive.current && token === generation.current) {
            navigationLock.current = false;
            setLoading(false);
          }
        });
    }, delay);
    return () => {
      generation.current++;
      window.clearTimeout(timer);
    };
  }, [virtualMode, query, sort, descending, refresh]);

  // Real-time quiet sync from native filesystem watcher + window focus
  const syncStateRef = useRef({
    active,
    busy,
    loading,
    folderId,
    relativeDir,
    sort,
    descending,
    recursive,
    virtualMode,
    query,
    listing,
    virtualEntries,
  });
  syncStateRef.current = {
    active,
    busy,
    loading,
    folderId,
    relativeDir,
    sort,
    descending,
    recursive,
    virtualMode,
    query,
    listing,
    virtualEntries,
  };

  useEffect(() => {
    if (!active) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    let timer = 0;

    const performQuietSync = async () => {
      const state = syncStateRef.current;
      if (
        disposed ||
        !state.active ||
        state.busy ||
        state.loading ||
        silentSyncInFlight.current ||
        document.visibilityState === 'hidden'
      ) {
        return;
      }
      silentSyncInFlight.current = true;
      lastSilentSync.current = Date.now();
      const token = generation.current;
      try {
        if (state.virtualMode) {
          if (typeof api.workspaceVirtual !== 'function') return;
          const items = await api.workspaceVirtual(
            state.virtualMode,
            state.query.trim(),
            state.sort,
            state.descending,
          );
          if (!disposed && alive.current && token === generation.current) {
            if (entryFingerprint(items) !== entryFingerprint(syncStateRef.current.virtualEntries)) {
              setVirtualEntries(items);
            }
          }
        } else if (state.folderId !== null) {
          const result = state.recursive
            ? await api.workspaceEntries(state.folderId, state.relativeDir, state.sort, state.descending, true)
            : await api.workspaceEntries(state.folderId, state.relativeDir, state.sort, state.descending);
          if (!disposed && alive.current && token === generation.current) {
            const currentEntries = syncStateRef.current.listing?.entries ?? [];
            if (
              !syncStateRef.current.listing ||
              syncStateRef.current.listing.folderId !== result.folderId ||
              syncStateRef.current.listing.relativeDir !== result.relativeDir ||
              entryFingerprint(result.entries) !== entryFingerprint(currentEntries)
            ) {
              setListing(result);
            }
          }
        }
      } catch {
        // Keep the last valid listing on transient quiet refresh failure.
      } finally {
        silentSyncInFlight.current = false;
      }
    };

    const scheduleQuietSync = (delayMs = 240) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void performQuietSync(), delayMs);
    };

    if (typeof api.onWorkbenchFsChanged === 'function') {
      void api
        .onWorkbenchFsChanged(event => {
          if (!disposed && event.scope === 'files') {
            scheduleQuietSync(220);
          }
        })
        .then(stop => {
          if (disposed) stop();
          else unlisten = stop;
        })
        .catch(() => undefined);
    }

    const onForeground = () => {
      if (document.visibilityState === 'hidden') return;
      if (Date.now() - lastSilentSync.current < 1200) return;
      scheduleQuietSync(180);
    };
    window.addEventListener('focus', onForeground);
    document.addEventListener('visibilitychange', onForeground);

    return () => {
      disposed = true;
      window.clearTimeout(timer);
      unlisten?.();
      window.removeEventListener('focus', onForeground);
      document.removeEventListener('visibilitychange', onForeground);
    };
  }, [active]);

  useLayoutEffect(() => {
    if (
      active &&
      !loading &&
      (virtualMode || !location || (location.folderId === folderId && location.relativeDir === relativeDir))
    ) {
      onContentReady?.();
    }
  }, [active, loading, folderId, relativeDir, location?.folderId, location?.relativeDir, virtualMode, onContentReady]);

  const folder = folders.find(item => item.id === folderId);
  const currentListing =
    !virtualMode && listing?.folderId === folderId && listing.relativeDir === relativeDir ? listing : null;

  const baseEntries = virtualMode ? virtualEntries : currentListing?.entries ?? [];
  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return baseEntries.filter(entry => {
      if (filter !== 'all' && !groups[filter].includes(entry.kind)) return false;
      if (starredOnly && !entry.starred) return false;
      if (!needle || virtualMode === 'SEARCH') return true;
      return (
        entry.fileName.toLocaleLowerCase().includes(needle) ||
        (entry.note ?? '').toLocaleLowerCase().includes(needle) ||
        (entry.tags ?? []).some(tag => tag.toLocaleLowerCase().includes(needle)) ||
        (entry.parentDir ?? '').toLocaleLowerCase().includes(needle)
      );
    });
  }, [baseEntries, filter, starredOnly, query, virtualMode]);

  const entries = filtered.slice(0, limit);
  const locked = busy || action;
  const resolveFolderId = (entry: WorkspaceEntry) => entry.folderId ?? folderId;

  const run = async (task: () => Promise<void>) => {
    if (actionLock.current || busy) return;
    actionLock.current = true;
    setAction(true);
    try {
      await task();
    } catch (error) {
      if (alive.current) onError(workspaceError(error, language));
    } finally {
      actionLock.current = false;
      if (alive.current) setAction(false);
    }
  };

  const runFileAction = async (key: string, task: () => Promise<void>) => {
    if (entryActionLocks.current.has(key) || busy) return;
    entryActionLocks.current.add(key);
    try {
      await task();
    } catch (error) {
      if (alive.current) onError(workspaceError(error, language));
    } finally {
      entryActionLocks.current.delete(key);
    }
  };

  const navigate = (path: string, mode: 'push' | 'parent' = 'push') => {
    if (busy) return;
    if (!virtualMode && path === locationRef.current.relativeDir) return;
    updateLocation({folderId: locationRef.current.folderId, relativeDir: path}, mode);
  };

  const chooseFolder = (value: number) => {
    setVirtualMode(null);
    if (value === locationRef.current.folderId && !locationRef.current.relativeDir) return;
    updateLocation({folderId: value, relativeDir: ''});
  };

  const openVirtualView = (mode: WorkspaceVirtualMode) => {
    setVirtualMode(mode);
    setFilter('all');
    setLimit(80);
    setSelected(null);
    setMultiSelected(new Set());
    if (mode !== 'SEARCH') setQuery('');
  };

  const parent = () => navigate(locationRef.current.relativeDir.split('/').slice(0, -1).join('/'), 'parent');
  const crumbs = [
    {name: folder?.alias || v2.rootFolder, relativePath: ''},
    ...relativeDir
      .split('/')
      .filter(Boolean)
      .map((name, index, parts) => ({name, relativePath: parts.slice(0, index + 1).join('/')})),
  ];

  const handleSelectEntry = (entry: WorkspaceEntry, event?: MouseEvent) => {
    const key = entryUniqueKey(entry, folderId);
    if (event && (event.ctrlKey || event.metaKey)) {
      setMultiSelected(current => {
        const next = new Set(current);
        if (selected && !next.size) next.add(selected);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
      setSelected(key);
      selectAnchor.current = key;
      return;
    }
    if (event && event.shiftKey && selectAnchor.current) {
      const start = entries.findIndex(e => entryUniqueKey(e, folderId) === selectAnchor.current);
      const end = entries.findIndex(e => entryUniqueKey(e, folderId) === key);
      if (start >= 0 && end >= 0) {
        const rangeKeys = entries
          .slice(Math.min(start, end), Math.max(start, end) + 1)
          .map(e => entryUniqueKey(e, folderId));
        setMultiSelected(new Set(rangeKeys));
        setSelected(key);
        return;
      }
    }
    setMultiSelected(new Set());
    setSelected(key);
    selectAnchor.current = key;
  };

  const selectedFileEntries = useMemo(() => {
    if (multiSelected.size > 1) {
      return filtered.filter(
        e => e.kind !== 'FOLDER' && multiSelected.has(entryUniqueKey(e, folderId)),
      );
    }
    return [];
  }, [filtered, multiSelected, folderId]);

  const drag = useNativeFileDrag<WorkspaceEntry>({
    active,
    disabled: busy || quickLookKey !== null,
    onDrag: async entry => {
      if (entry.kind === 'FOLDER') return;
      const key = entryUniqueKey(entry, folderId);
      const batch =
        multiSelected.size > 1 && multiSelected.has(key)
          ? filtered.filter(e => e.kind !== 'FOLDER' && multiSelected.has(entryUniqueKey(e, folderId)))
          : [entry];
      if (batch.length > 1 && typeof api.dragWorkspaceFiles === 'function') {
        if (batch.length > 100) {
          notifyToast('info', v2.dragTruncatedNotice);
        }
        const items = batch
          .slice(0, 100)
          .map(item => ({
            folderId: resolveFolderId(item)!,
            relativePath: item.relativePath,
            revision: item.revision,
          }))
          .filter(item => typeof item.folderId === 'number');
        if (!items.length) return;
        await runFileAction(`drag-batch:${items.length}`, async () => {
          await api.dragWorkspaceFiles(items);
        });
        return;
      }
      const fid = resolveFolderId(entry);
      if (fid == null) return;
      await runFileAction(`drag:${key}`, async () => {
        await api.dragWorkspaceFile(fid, entry.relativePath, entry.revision);
      });
    },
  });

  const openEntry = (entry: WorkspaceEntry) => {
    if (busy) return;
    const fid = resolveFolderId(entry);
    if (entry.kind === 'FOLDER') {
      if (fid != null && virtualMode) {
        updateLocation({folderId: fid, relativeDir: entry.relativePath});
      } else {
        navigate(entry.relativePath);
      }
      return;
    }
    if (fid == null) return;
    if (entry.kind === 'AUDIO' && isPreviewableAudioExtension(entry.extension) && isTauri()) {
      playWorkspaceAudio(entry);
      return;
    }
    if (isCueExtension(entry.extension) && isTauri()) {
      playWorkspaceCue(entry);
      return;
    }
    // Double-click images opens built-in QuickLook; PSD/project/docs open in default app (and Space previews them).
    if (entry.kind === 'IMAGE') {
      setQuickLookKey(entryUniqueKey(entry, fid));
      return;
    }
    if (!entry.canOpenDefault) {
      notifyToast('warning', copy.blocked);
      return;
    }
    void runFileAction(`open:${fid}:${entry.relativePath}`, () => api.openWorkspaceFile(fid, entry.relativePath));
  };

  const openDefaultApp = (entry: WorkspaceEntry) => {
    if (busy || entry.kind === 'FOLDER') return;
    const fid = resolveFolderId(entry);
    if (fid == null) return;
    if (!entry.canOpenDefault) {
      notifyToast('warning', copy.blocked);
      return;
    }
    void runFileAction(`open:${fid}:${entry.relativePath}`, () => api.openWorkspaceFile(fid, entry.relativePath));
  };

  const reveal = (entry: WorkspaceEntry) => {
    const fid = resolveFolderId(entry);
    if (fid == null) return;
    void runFileAction(`reveal:${fid}:${entry.relativePath}`, () => api.revealWorkspaceFile(fid, entry.relativePath));
  };

  const copyPath = (entry: WorkspaceEntry) => {
    const fid = resolveFolderId(entry);
    if (fid == null) return;
    void runFileAction(`copy:${fid}:${entry.relativePath}`, async () => {
      const path = await api.workspaceFilePath(fid, entry.relativePath);
      await navigator.clipboard.writeText(path);
      if (alive.current) notifyToast('success', copy.copied);
    });
  };

  const copyImage = (entry: WorkspaceEntry) => {
    const fid = resolveFolderId(entry);
    if (fid == null) return;
    void runFileAction(`copy-img:${fid}:${entry.relativePath}`, async () => {
      await api.copyWorkspaceImageToClipboard(fid, entry.relativePath, entry.revision);
      if (alive.current) notifyToast('success', v2.copiedImage);
    });
  };

  const applyMetaPatch = (meta: WorkspaceFileMeta) => {
    setListing(current =>
      current && current.folderId === meta.folderId
        ? {
            ...current,
            entries: current.entries.map(item =>
              item.relativePath === meta.relativePath
                ? {...item, starred: meta.starred, note: meta.note, tags: meta.tags, metaUpdatedAt: meta.metaUpdatedAt ?? item.metaUpdatedAt}
                : item,
            ),
          }
        : current,
    );
    setVirtualEntries(current => {
      const updated = current.map(item =>
        item.folderId === meta.folderId && item.relativePath === meta.relativePath
          ? {...item, starred: meta.starred, note: meta.note, tags: meta.tags, metaUpdatedAt: meta.metaUpdatedAt ?? item.metaUpdatedAt}
          : item,
      );
      return virtualMode === 'STARRED' && !meta.starred
        ? updated.filter(item => !(item.folderId === meta.folderId && item.relativePath === meta.relativePath))
        : updated;
    });
  };

  const toggleStarEntry = (entry: WorkspaceEntry) => {
    if (entry.kind === 'FOLDER') return;
    const fid = resolveFolderId(entry);
    if (fid == null) return;
    void runFileAction(`star:${fid}:${entry.relativePath}`, async () => {
      const saved = await api.updateWorkspaceFileMeta(
        fid,
        entry.relativePath,
        !entry.starred,
        entry.note ?? '',
        entry.tags ?? [],
        ...(entry.metaUpdatedAt ? [entry.metaUpdatedAt] : []),
      );
      if (alive.current) applyMetaPatch(saved);
    });
  };

  const batchStar = (starred: boolean) => {
    const targets = selectedFileEntries
      .map(item => {
        const fid = resolveFolderId(item);
        return fid == null ? null : {folderId: fid, relativePath: item.relativePath, expectedMetaUpdatedAt: item.metaUpdatedAt ?? null};
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
    if (!targets.length) return;
    void run(async () => {
      const updated = await api.batchUpdateWorkspaceStarred(targets, starred);
      if (alive.current) {
        for (const saved of updated) applyMetaPatch(saved);
        notifyToast('success', v2.metaSaved);
      }
    });
  };

  const batchCopyPaths = () => {
    const targetEntries = filtered.filter(e => multiSelected.has(entryUniqueKey(e, folderId)));
    if (!targetEntries.length) return;
    void run(async () => {
      const resolved: string[] = [];
      for (const item of targetEntries) {
        const fid = resolveFolderId(item);
        if (fid == null) continue;
        resolved.push(await api.workspaceFilePath(fid, item.relativePath));
      }
      if (resolved.length) {
        await navigator.clipboard.writeText(resolved.join('\n'));
        if (alive.current) notifyToast('success', replace(v2.copiedPaths, {count: resolved.length}));
      }
    });
  };

  const openSetCoverModal = (entry: WorkspaceEntry) => {
    const fid = resolveFolderId(entry);
    if (fid == null) return;
    const ownerFolder = folders.find(f => f.id === fid) ?? null;
    setCoverModal({entry, folderId: fid, defaultTarget: ownerFolder?.target ?? null});
  };

  // Previewable list for QuickLook prev/next navigation
  const previewableEntries = useMemo(() => filtered.filter(e => e.kind !== 'FOLDER'), [filtered]);
  const quickLookIndex = quickLookKey
    ? previewableEntries.findIndex(e => entryUniqueKey(e, folderId) === quickLookKey)
    : -1;
  const quickLookEntry = quickLookIndex >= 0 ? previewableEntries[quickLookIndex] : null;
  const quickLookFolderId = quickLookEntry ? resolveFolderId(quickLookEntry) : null;

  // Keyboard shortcuts when WorkspaceFiles is active
  const keyStateRef = useRef({
    active,
    busy,
    view,
    entries,
    selected,
    multiSelected,
    folderId,
    relativeDir,
    virtualMode,
    quickLookKey,
    contextMenu,
    manage,
    remove,
    coverModal,
  });
  keyStateRef.current = {
    active,
    busy,
    view,
    entries,
    selected,
    multiSelected,
    folderId,
    relativeDir,
    virtualMode,
    quickLookKey,
    contextMenu,
    manage,
    remove,
    coverModal,
  };

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const state = keyStateRef.current;
      if (
        !state.active ||
        state.busy ||
        event.defaultPrevented ||
        event.isComposing ||
        state.quickLookKey !== null ||
        state.contextMenu !== null ||
        state.manage ||
        state.remove ||
        state.coverModal ||
        document.querySelector('[aria-modal="true"], dialog[open]')
      ) {
        return;
      }
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;

      if (event.key === 'Escape' && state.multiSelected.size > 0) {
        event.preventDefault();
        setMultiSelected(new Set());
        return;
      }
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === 'a'
      ) {
        if (!state.entries.length) return;
        event.preventDefault();
        const allKeys = state.entries.map(e => entryUniqueKey(e, state.folderId));
        setMultiSelected(new Set(allKeys));
        setSelected(allKeys[0] ?? null);
        return;
      }
      if (event.key === ' ' && !event.ctrlKey && !event.altKey && !event.metaKey) {
        const current = state.entries.find(e => entryUniqueKey(e, state.folderId) === state.selected);
        if (current && current.kind !== 'FOLDER') {
          event.preventDefault();
          setQuickLookKey(entryUniqueKey(current, state.folderId));
        }
        return;
      }
      if (event.key === 'Backspace' && !state.virtualMode && state.relativeDir && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        parent();
        return;
      }
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === 'c'
      ) {
        const sel = window.getSelection()?.toString();
        if (sel) return;
        const current = state.entries.find(e => entryUniqueKey(e, state.folderId) === state.selected);
        if (current) {
          event.preventDefault();
          copyPath(current);
        }
        return;
      }
      if (!event.ctrlKey && !event.altKey && !event.metaKey && ['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft', 'Home', 'End'].includes(event.key)) {
        if (!state.entries.length) return;
        const buttons = Array.from(entriesContainerRef.current?.querySelectorAll<HTMLButtonElement>('[data-entry-key]') ?? []);
        const idx = state.entries.findIndex(e => entryUniqueKey(e, state.folderId) === state.selected);
        let nextIdx = -1;
        if (event.key === 'Home') {
          nextIdx = 0;
        } else if (event.key === 'End') {
          nextIdx = state.entries.length - 1;
        } else if (state.view === 'list') {
          if (event.key === 'ArrowDown') nextIdx = idx < 0 ? 0 : idx + 1 < state.entries.length ? idx + 1 : -1;
          else if (event.key === 'ArrowUp') nextIdx = idx < 0 ? 0 : idx - 1 >= 0 ? idx - 1 : -1;
        } else {
          const rects = buttons.map(b => b.getBoundingClientRect());
          const hasLayout = rects.length >= 2 && rects.some(r => r.width > 0 && r.height > 0 && (Math.abs(r.left - rects[0].left) > 2 || Math.abs(r.top - rects[0].top) > 2));
          if (hasLayout && idx >= 0 && rects[idx]) {
            const cur = rects[idx];
            const cx = cur.left + cur.width / 2;
            const cy = cur.top + cur.height / 2;
            const rowTol = Math.max(12, cur.height * 0.45);
            let bestScore = Number.POSITIVE_INFINITY;
            for (let i = 0; i < rects.length && i < state.entries.length; i++) {
              if (i === idx) continue;
              const r = rects[i];
              const rx = r.left + r.width / 2;
              const ry = r.top + r.height / 2;
              if (event.key === 'ArrowRight' && Math.abs(ry - cy) <= rowTol && rx > cx + 4) {
                const score = rx - cx;
                if (score < bestScore) { bestScore = score; nextIdx = i; }
              } else if (event.key === 'ArrowLeft' && Math.abs(ry - cy) <= rowTol && rx < cx - 4) {
                const score = cx - rx;
                if (score < bestScore) { bestScore = score; nextIdx = i; }
              } else if (event.key === 'ArrowDown' && ry > cy + rowTol) {
                const dy = ry - cy;
                const score = dy * 10000 + Math.abs(rx - cx);
                if (score < bestScore) { bestScore = score; nextIdx = i; }
              } else if (event.key === 'ArrowUp' && ry < cy - rowTol) {
                const dy = cy - ry;
                const score = dy * 10000 + Math.abs(rx - cx);
                if (score < bestScore) { bestScore = score; nextIdx = i; }
              }
            }
          } else {
            const delta = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1;
            if (idx < 0) nextIdx = delta > 0 ? 0 : -1;
            else if (idx + delta >= 0 && idx + delta < state.entries.length) nextIdx = idx + delta;
          }
        }
        if (nextIdx >= 0 && nextIdx < state.entries.length && nextIdx !== idx) {
          event.preventDefault();
          const nextEntry = state.entries[nextIdx];
          const nextKey = entryUniqueKey(nextEntry, state.folderId);
          setSelected(nextKey);
          setMultiSelected(new Set());
          selectAnchor.current = nextKey;
          const targetBtn = buttons.find(btn => btn.dataset.entryKey === nextKey) ?? buttons[nextIdx];
          targetBtn?.focus({preventScroll: true});
          targetBtn?.scrollIntoView?.({block: 'nearest', inline: 'nearest'});
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active]);

  const changeSort = (next: WorkspaceSort) => {
    const direction = next === sort ? !descending : false;
    applySort(next, direction);
  };

  const importFolder = () =>
    void run(async () => {
      const path = await chooseWorkspaceDirectory();
      if (!path) return;
      const added = await api.importWorkspaceFolder(path);
      await readFolders();
      if (alive.current) {
        chooseFolder(added.id);
        setRefresh(value => value + 1);
      }
    });

  const audioSnap = useSyncExternalStore(
    audioPlayer.subscribe,
    audioPlayer.getSnapshot,
    audioPlayer.getSnapshot,
  );
  const playingAudioKey = audioSnap.queue[audioSnap.index]
    ? trackSourceKey(audioSnap.queue[audioSnap.index])
    : null;

  const isPlayableAudioEntry = (entry: WorkspaceEntry) =>
    entry.kind === 'AUDIO' && isPreviewableAudioExtension(entry.extension);

  const toWorkspaceAudioTrack = (entry: WorkspaceEntry): AudioTrack | null => {
    const fid = resolveFolderId(entry);
    if (fid == null) return null;
    const folderLabel = entry.folderAlias ?? folder?.alias ?? '';
    return {
      sourceKind: 'WORKSPACE',
      folderId: fid,
      relativePath: entry.relativePath,
      title: entry.fileName.replace(/\.[^.]+$/, '') || entry.fileName,
      extension: entry.extension,
      fileSize: entry.fileSize,
      sourceLabel: folderLabel,
    };
  };

  const playableAudioTracks = useMemo<AudioTrack[]>(() => {
    const list: AudioTrack[] = [];
    for (const item of filtered) {
      if (isPlayableAudioEntry(item)) {
        const track = toWorkspaceAudioTrack(item);
        if (track) list.push(track);
      }
    }
    return list;
  }, [filtered, folderId, folder?.alias]);

  const playWorkspaceAudio = (entry: WorkspaceEntry) => {
    const target = toWorkspaceAudioTrack(entry);
    if (!target) return;
    const key = trackSourceKey(target);
    const idx = playableAudioTracks.findIndex(item => trackSourceKey(item) === key);
    if (idx >= 0) {
      audioPlayer.playOrToggle(playableAudioTracks, idx);
    } else {
      audioPlayer.playOrToggle([target], 0);
    }
  };

  const playWorkspaceCue = (entry: WorkspaceEntry) => {
    const fid = resolveFolderId(entry);
    if (fid == null) return;
    const folderLabel = entry.folderAlias ?? folder?.alias ?? '';
    void audioPlayer
      .playCueFile(
        {sourceKind: 'WORKSPACE', folderId: fid, relativePath: entry.relativePath},
        folderLabel,
      )
      .catch(() => openDefaultApp(entry));
  };

  const openContextMenu = (event: MouseEvent, entry: WorkspaceEntry) => {
    event.preventDefault();
    event.stopPropagation();
    setFolderContextMenu(null);
    const key = entryUniqueKey(entry, folderId);
    if (!multiSelected.has(key)) {
      setSelected(key);
      setMultiSelected(new Set());
      selectAnchor.current = key;
    }
    setContextMenu({x: event.clientX, y: event.clientY, entry});
  };

  const contextMenuItems = useMemo<WorkbenchMenuAction[]>(() => {
    if (!contextMenu) return [];
    const {entry} = contextMenu;
    const isFile = entry.kind !== 'FOLDER';
    const isVisual = entry.kind === 'IMAGE' || entry.kind === 'PSD' || entry.kind === 'VIDEO';
    const isAudio = isPlayableAudioEntry(entry);
    const isCue = isCueExtension(entry.extension);
    const actions: WorkbenchMenuAction[] = [];
    if (isAudio) {
      const wsTrack = toWorkspaceAudioTrack(entry);
      const isActiveTrack = wsTrack != null && playingAudioKey === trackSourceKey(wsTrack);
      actions.push({
        id: 'play-audio',
        label: isActiveTrack && audioSnap.playing ? t('audio.pause') : t('audio.play'),
        icon: isActiveTrack && audioSnap.playing ? 'pause' : 'play',
        shortcut: 'Enter',
        onSelect: () => playWorkspaceAudio(entry),
      });
      if (wsTrack) {
        actions.push({
          id: 'play-audio-next',
          label: t('audio.playNext'),
          icon: 'queue',
          onSelect: () => {
            audioPlayer.enqueueNext(wsTrack);
            notifyToast('success', t('audio.addedToQueue'));
          },
        });
        actions.push({
          id: 'append-audio-queue',
          label: t('audio.addToQueue'),
          icon: 'plus',
          onSelect: () => {
            audioPlayer.appendQueue([wsTrack]);
            notifyToast('success', t('audio.addedToQueue'));
          },
        });
      }
    } else if (isCue) {
      actions.push({
        id: 'play-cue',
        label: t('audio.playAll'),
        icon: 'play',
        shortcut: 'Enter',
        onSelect: () => playWorkspaceCue(entry),
      });
    }
    if (isFile) {
      if (!isAudio) {
        actions.push({
          id: 'quicklook',
          label: v2.quickLook,
          icon: 'search',
          shortcut: 'Space',
          onSelect: () => setQuickLookKey(entryUniqueKey(entry, folderId)),
        });
      }
      actions.push({
        id: 'open',
        label: entry.kind === 'VIDEO' ? v2.playVideo : copy.open,
        icon: entry.kind === 'VIDEO' ? 'play' : entry.canOpenDefault ? 'external' : 'shield',
        shortcut: isAudio || isCue ? undefined : 'Enter',
        dividerBefore: isAudio || isCue,
        disabled: !entry.canOpenDefault,
        onSelect: () => openDefaultApp(entry),
      });
    } else {
      actions.push({
        id: 'open-folder',
        label: t('common.open'),
        icon: 'folder-open',
        onSelect: () => openEntry(entry),
      });
    }
    if (isVisual) {
      actions.push({
        id: 'copy-image',
        label: v2.copyImage,
        icon: 'image',
        dividerBefore: true,
        onSelect: () => copyImage(entry),
      });
      actions.push({
        id: 'set-cover',
        label: v2.setAsCover,
        icon: 'work',
        onSelect: () => openSetCoverModal(entry),
      });
    }
    if (isFile) {
      actions.push({
        id: 'star',
        label: entry.starred ? v2.unstarFile : v2.starFile,
        icon: 'star',
        dividerBefore: !isVisual,
        onSelect: () => toggleStarEntry(entry),
      });
      actions.push({
        id: 'meta',
        label: v2.editFileMeta,
        icon: 'edit',
        onSelect: () => setQuickLookKey(entryUniqueKey(entry, folderId)),
      });
    }
    actions.push({
      id: 'copy-path',
      label: copy.copy,
      icon: 'file',
      shortcut: 'Ctrl+C',
      dividerBefore: true,
      onSelect: () => copyPath(entry),
    });
    actions.push({
      id: 'reveal',
      label: copy.reveal,
      icon: 'folder',
      onSelect: () => reveal(entry),
    });
    return actions;
  }, [contextMenu, folderId, copy, v2, t]);

  const togglePinFolder = (item: WorkspaceFolder) => {
    const nextPinned = !item.pinned;
    void run(async () => {
      const token = ++folderGeneration.current;
      if (typeof api.setWorkspaceFolderPinned === 'function') {
        const rows = await api.setWorkspaceFolderPinned(item.id, nextPinned);
        if (alive.current && token === folderGeneration.current) {
          setFolders(rows);
          notifyToast('success', nextPinned ? v2.folderPinned : v2.folderUnpinned);
        }
        return;
      }
      if (alive.current && token === folderGeneration.current) {
        setFolders(current => {
          const updated = current.map(f => (f.id === item.id ? {...f, pinned: nextPinned} : f));
          const pinned = updated.filter(f => f.pinned);
          const unpinned = updated.filter(f => !f.pinned);
          if (nextPinned) {
            const targetRow = pinned.find(f => f.id === item.id)!;
            return [targetRow, ...pinned.filter(f => f.id !== item.id), ...unpinned];
          }
          return [...pinned, ...unpinned];
        });
        notifyToast('success', nextPinned ? v2.folderPinned : v2.folderUnpinned);
      }
    });
  };

  const folderContextMenuItems = useMemo<WorkbenchMenuAction[]>(() => {
    if (!folderContextMenu) return [];
    const targetFolder = folderContextMenu.folder;
    return [
      {
        id: 'pin-folder',
        label: targetFolder.pinned ? v2.unpinFolder : v2.pinFolder,
        icon: 'pin',
        onSelect: () => togglePinFolder(targetFolder),
      },
      {
        id: 'edit-folder',
        label: copy.manage,
        icon: 'edit',
        onSelect: () => {
          setManage(true);
          setEditing(targetFolder);
        },
      },
      {
        id: 'reveal-folder',
        label: v2.openCurrentFolder,
        icon: 'folder-open',
        onSelect: () =>
          void runFileAction(`reveal-dir:${targetFolder.id}`, () =>
            api.revealWorkspaceFile(targetFolder.id, ''),
          ),
      },
      {
        id: 'remove-folder',
        label: copy.remove,
        icon: 'trash',
        danger: true,
        dividerBefore: true,
        onSelect: () => setRemove(targetFolder),
      },
    ];
  }, [folderContextMenu, copy, v2, locked]);

  const entryActions = (entry: WorkspaceEntry) => {
    const isFile = entry.kind !== 'FOLDER';
    const isAudio = isPlayableAudioEntry(entry);
    const fid = resolveFolderId(entry);
    const isPlayingThis = isAudio && fid != null && playingAudioKey === `ws:${fid}:${entry.relativePath}`;
    return (
      <div className="workspace-entry-actions">
        {isAudio && (
          <button
            className={`icon-button wb-audio-play-btn${isPlayingThis ? ' is-playing' : ''}`}
            type="button"
            disabled={busy}
            title={isPlayingThis && audioSnap.playing ? t('audio.pause') : t('audio.play')}
            aria-label={`${isPlayingThis && audioSnap.playing ? t('audio.pause') : t('audio.play')}: ${entry.fileName}`}
            onClick={e => {
              e.stopPropagation();
              playWorkspaceAudio(entry);
            }}
          >
            <Icon name={isPlayingThis && audioSnap.playing ? 'pause' : 'play'} />
          </button>
        )}
        {isFile && (
          <button
            className="icon-button"
            type="button"
            disabled={busy}
            title={copy.open}
            aria-label={`${copy.open}: ${entry.fileName}`}
            onClick={e => {
              e.stopPropagation();
              openDefaultApp(entry);
            }}
          >
            <Icon name={entry.canOpenDefault ? 'external' : 'shield'} />
          </button>
        )}
        <button
          className="icon-button"
          type="button"
          disabled={busy}
          title={copy.reveal}
          aria-label={`${copy.reveal}: ${entry.fileName}`}
          onClick={e => {
            e.stopPropagation();
            reveal(entry);
          }}
        >
          <Icon name="folder" />
        </button>
        <button
          className="icon-button"
          type="button"
          disabled={busy}
          title={copy.copy}
          aria-label={`${copy.copy}: ${entry.fileName}`}
          onClick={e => {
            e.stopPropagation();
            copyPath(entry);
          }}
        >
          <Icon name="file" />
        </button>
      </div>
    );
  };

  const isSelectedKey = (key: string) => selected === key || multiSelected.has(key);

  return (
    <section className={`workspace-files wb-files-shell${sidebarOpen && folders.length > 0 ? ' has-sidebar' : ''}`} aria-label={copy.title}>
      {folders.length > 0 && sidebarOpen && (
        <aside className="wb-files-sidebar" aria-label={v2.sidebarFolders}>
          <div className="wb-sidebar-group">
            <span className="wb-sidebar-heading">{v2.virtualSection}</span>
            <button
              type="button"
              className={`wb-sidebar-item${virtualMode === 'STARRED' ? ' is-active' : ''}`}
              aria-current={virtualMode === 'STARRED' ? 'page' : undefined}
              onClick={() => openVirtualView('STARRED')}
            >
              <Icon name="star" />
              <span>{v2.virtualStarred}</span>
            </button>
            <button
              type="button"
              className={`wb-sidebar-item${virtualMode === 'RECENT_PROJECTS' ? ' is-active' : ''}`}
              aria-current={virtualMode === 'RECENT_PROJECTS' ? 'page' : undefined}
              onClick={() => openVirtualView('RECENT_PROJECTS')}
            >
              <Icon name="clock" />
              <span>{v2.virtualRecent}</span>
            </button>
            <button
              type="button"
              className={`wb-sidebar-item${virtualMode === 'SEARCH' ? ' is-active' : ''}`}
              aria-current={virtualMode === 'SEARCH' ? 'page' : undefined}
              onClick={() => openVirtualView('SEARCH')}
            >
              <Icon name="search" />
              <span>{v2.virtualSearch}</span>
            </button>
          </div>
          <div className="wb-sidebar-group wb-sidebar-folders">
            <div className="wb-sidebar-heading-row">
              <span className="wb-sidebar-heading">{v2.sidebarFolders} ({folders.length})</span>
              <button
                type="button"
                className="icon-button wb-sidebar-add-btn"
                aria-label={copy.import}
                title={copy.import}
                disabled={locked}
                onClick={importFolder}
              >
                <Icon name="plus" />
              </button>
            </div>
            {folders.map(item => {
              const isCurrent = !virtualMode && folderId === item.id;
              const pinLabel = item.pinned ? v2.unpinFolder : v2.pinFolder;
              return (
                <div
                  key={item.id}
                  className={`wb-sidebar-folder-row${isCurrent ? ' is-active' : ''}${item.pinned ? ' is-pinned' : ''}`}
                  onContextMenu={event => {
                    event.preventDefault();
                    event.stopPropagation();
                    setContextMenu(null);
                    setFolderContextMenu({x: event.clientX, y: event.clientY, folder: item});
                  }}
                >
                  <button
                    type="button"
                    className={`wb-sidebar-item${isCurrent ? ' is-active' : ''}`}
                    aria-current={isCurrent ? 'page' : undefined}
                    title={item.path}
                    onClick={() => chooseFolder(item.id)}
                  >
                    <Icon name={item.target ? 'work' : 'folder'} />
                    <span className="wb-sidebar-label">{item.alias}</span>
                  </button>
                  <button
                    type="button"
                    className={`wb-sidebar-pin-btn${item.pinned ? ' is-pinned' : ''}`}
                    aria-pressed={Boolean(item.pinned)}
                    aria-label={`${pinLabel}: ${item.alias}`}
                    title={pinLabel}
                    disabled={locked}
                    onClick={event => {
                      event.stopPropagation();
                      togglePinFolder(item);
                    }}
                  >
                    <Icon name="pin" />
                  </button>
                </div>
              );
            })}
          </div>
        </aside>
      )}

      <div className="wb-files-main">
        <div className="studio-gallery-controls">
          <div className="studio-gallery-toolbar workspace-toolbar">
            <div className="wb-toolbar-left">
              {folders.length > 0 && (
                <button
                  type="button"
                  className="icon-button"
                  aria-pressed={sidebarOpen}
                  aria-label={v2.sidebarToggle}
                  title={v2.sidebarToggle}
                  onClick={() => setSidebarOpen(v => !v)}
                >
                  <Icon name="list" />
                </button>
              )}
              {sidebarOpen && folders.length > 0 ? (
                <h2 className="wb-current-folder-heading" title={virtualMode ? undefined : folder?.path}>
                  {virtualMode === 'STARRED'
                    ? v2.virtualStarred
                    : virtualMode === 'RECENT_PROJECTS'
                      ? v2.virtualRecent
                      : virtualMode === 'SEARCH'
                        ? v2.virtualSearch
                        : folder?.alias ?? copy.choose}
                </h2>
              ) : (
                <Select
                  aria-label={copy.choose}
                  value={virtualMode ? '' : folderId ?? ''}
                  disabled={locked || (foldersReady && !folders.length)}
                  onChange={event => {
                    if (event.target.value) chooseFolder(Number(event.target.value));
                  }}
                >
                  {(!folders.length || virtualMode) && (
                    <option value="">
                      {virtualMode === 'STARRED'
                        ? v2.virtualStarred
                        : virtualMode === 'RECENT_PROJECTS'
                          ? v2.virtualRecent
                          : virtualMode === 'SEARCH'
                            ? v2.virtualSearch
                            : copy.choose}
                    </option>
                  )}
                  {folders.map(item => (
                    <option key={item.id} value={item.id}>
                      {item.alias}
                    </option>
                  ))}
                </Select>
              )}
              {folders.length > 0 && !sidebarOpen && (
                <button
                  type="button"
                  className="icon-button"
                  aria-label={copy.import}
                  title={copy.import}
                  disabled={locked}
                  onClick={importFolder}
                >
                  <Icon name="plus" />
                </button>
              )}
            </div>
            <div className="studio-toolbar-actions">
              {!virtualMode && folder?.target && (
                <>
                  <button
                    type="button"
                    className="button secondary studio-compact-action"
                    disabled={locked}
                    onClick={() =>
                      void onOpenTarget(folder.target!, folder.nodeId ?? undefined).catch(() =>
                        onError(t('studio.linkUnavailable')),
                      )
                    }
                  >
                    <Icon name="external" />
                    <span>{t('studio.openWork')}</span>
                  </button>
                  {onOpenNote && (
                    <button
                      type="button"
                      className="button ghost studio-compact-action"
                      disabled={locked}
                      onClick={() => onOpenNote(folder.target!, folder.nodeId ?? undefined)}
                    >
                      <Icon name="edit" />
                      <span>{v2.openNote}</span>
                    </button>
                  )}
                  {onOpenGallery && (
                    <button
                      type="button"
                      className="button ghost studio-compact-action"
                      disabled={locked}
                      onClick={() => onOpenGallery(folder.target!, folder.nodeId ?? undefined)}
                    >
                      <Icon name="image" />
                      <span>{v2.openGallery}</span>
                    </button>
                  )}
                </>
              )}
              {!virtualMode && folderId !== null && (
                <button
                  className="button secondary studio-compact-action"
                  type="button"
                  aria-label={v2.openCurrentFolder}
                  title={v2.openCurrentFolder}
                  disabled={busy}
                  onClick={() =>
                    void runFileAction(`reveal-dir:${folderId}:${relativeDir}`, () =>
                      api.revealWorkspaceFile(folderId, relativeDir),
                    )
                  }
                >
                  <Icon name="folder-open" />
                  <span>{v2.openCurrentFolder}</span>
                </button>
              )}
              <button
                className="button secondary studio-compact-action"
                type="button"
                aria-label={copy.manage}
                title={copy.manage}
                disabled={locked || (foldersReady && !folders.length)}
                onClick={() => {
                  if (!folders.length) return;
                  setManage(true);
                  setEditing(null);
                }}
              >
                <Icon name="edit" />
                <span>{copy.manage}</span>
              </button>
              <button
                className="button secondary studio-compact-action"
                type="button"
                aria-label={t('studio.refresh')}
                title={t('studio.refresh')}
                disabled={locked || (foldersReady && !folderId && !virtualMode)}
                onClick={() => {
                  if (folderId || virtualMode) setRefresh(value => value + 1);
                }}
              >
                <Icon name="refresh" />
                <span>{t('studio.refresh')}</span>
              </button>
            </div>
          </div>

          {folders.length > 0 && (
            <div className="workspace-tools">
              <label className="search-field studio-search">
                <Icon name="search" />
                <input
                  type="search"
                  aria-label={copy.search}
                  placeholder={virtualMode === 'SEARCH' ? v2.virtualSearchPlaceholder : copy.search}
                  value={query}
                  onChange={event => {
                    setQuery(event.target.value);
                    setLimit(80);
                  }}
                />
              </label>
              {!virtualMode && (
                <button
                  type="button"
                  className={`button secondary wb-flat-toggle${recursive ? ' is-active' : ''}`}
                  aria-pressed={recursive}
                  title={v2.flatViewTitle}
                  disabled={locked || folderId === null}
                  onClick={() => {
                    setRecursive(v => !v);
                    setLimit(80);
                  }}
                >
                  <Icon name="filter" />
                  <span>{v2.flatView}</span>
                </button>
              )}
              <div className="workspace-sort">
                <Select
                  aria-label={t('common.sort')}
                  value={sort}
                  disabled={locked}
                  onChange={event => applySort(event.target.value as WorkspaceSort, descending)}
                >
                  {(Object.keys(sortKeys) as WorkspaceSort[]).map(key => (
                    <option key={key} value={key}>
                      {copy[sortKeys[key]]}
                    </option>
                  ))}
                </Select>
                <button
                  type="button"
                  className="icon-button"
                  disabled={locked}
                  aria-label={copy[descending ? 'sortDescending' : 'sortAscending']}
                  title={copy[descending ? 'sortDescending' : 'sortAscending']}
                  onClick={() => applySort(sort, !descending)}
                >
                  <span aria-hidden="true">{descending ? '↓' : '↑'}</span>
                </button>
              </div>
              <div className="view-toggle" role="group" aria-label={copy.title}>
                {(['grid', 'list'] as const).map(mode => (
                  <button
                    key={mode}
                    type="button"
                    className={view === mode ? 'is-active' : undefined}
                    aria-pressed={view === mode}
                    title={copy[mode]}
                    aria-label={copy[mode]}
                    onClick={() => setView(mode)}
                  >
                    <Icon name={mode} />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {!folders.length && !loading && !failed ? (
          <EmptyState
            icon="folder-open"
            title={copy.empty}
            action={
              <button className="button primary" type="button" disabled={locked} onClick={importFolder}>
                <Icon name="plus" />
                {copy.import}
              </button>
            }
          />
        ) : (
          <>
            {!virtualMode && relativeDir && (
              <div className="workspace-path-row">
                <button
                  type="button"
                  className="icon-button"
                  aria-label={copy.parent}
                  title={copy.parent}
                  disabled={busy}
                  onClick={parent}
                >
                  <Icon name="arrow-left" />
                </button>
                <nav aria-label={copy.breadcrumbs}>
                  <ol>
                    {crumbs.map((crumb, index) => (
                      <li key={crumb.relativePath}>
                        {index > 0 && <Icon aria-hidden="true" className="breadcrumb-chevron" name="chevron" />}
                        <a
                          href={`#workspace-${folderId}-${encodeURIComponent(crumb.relativePath)}`}
                          aria-current={index === crumbs.length - 1 ? 'page' : undefined}
                          onClick={event => {
                            event.preventDefault();
                            if (!busy) navigate(crumb.relativePath);
                          }}
                        >
                          {crumb.name}
                        </a>
                      </li>
                    ))}
                  </ol>
                </nav>
              </div>
            )}

            <div className="workspace-filters-row">
              <div className="workspace-filters" role="group" aria-label={copy.type}>
                {(Object.keys(groups) as Filter[]).map(kind => (
                  <button
                    key={kind}
                    type="button"
                    aria-pressed={filter === kind}
                    onClick={() => {
                      setFilter(kind);
                      setLimit(80);
                    }}
                  >
                    {kind === 'videos' ? v2.filterVideos : copy[kind]}
                  </button>
                ))}
              </div>
              <div className="wb-filters-extra">
                {playableAudioTracks.length > 0 && (
                  <button
                    type="button"
                    className="button ghost wb-filter-pill wb-play-all-audio"
                    disabled={busy}
                    title={t('audio.playAll')}
                    onClick={() => audioPlayer.playQueue(playableAudioTracks, 0)}
                  >
                    <Icon name="play" />
                    <span>{t('audio.playAll')}</span>
                  </button>
                )}
                {virtualMode !== 'STARRED' && (
                  <button
                    type="button"
                    className={`button ghost wb-filter-pill${starredOnly ? ' is-active' : ''}`}
                    aria-pressed={starredOnly}
                    onClick={() => {
                      setStarredOnly(v => !v);
                      setLimit(80);
                    }}
                  >
                    <Icon name="star" />
                    <span>{v2.filterStarred}</span>
                  </button>
                )}
              </div>
            </div>

            {multiSelected.size > 1 && (
              <div className="wb-multi-bar" role="region" aria-label={replace(v2.multiSelected, {count: multiSelected.size})}>
                <strong>{replace(v2.multiSelected, {count: multiSelected.size})}</strong>
                <button
                  type="button"
                  className="button secondary"
                  disabled={locked || !selectedFileEntries.length}
                  onClick={() => batchStar(true)}
                >
                  <Icon name="star" />
                  {v2.batchStar}
                </button>
                <button
                  type="button"
                  className="button secondary"
                  disabled={locked || !selectedFileEntries.length}
                  onClick={() => batchStar(false)}
                >
                  {v2.batchUnstar}
                </button>
                <button type="button" className="button secondary" disabled={locked} onClick={batchCopyPaths}>
                  <Icon name="file" />
                  {v2.copyPaths}
                </button>
                <button
                  type="button"
                  className="button ghost"
                  onClick={() => {
                    setMultiSelected(new Set());
                  }}
                >
                  {t('common.cancel')}
                </button>
                <small className="wb-multi-hint">{v2.batchDragHint}</small>
              </div>
            )}

            <div className="workspace-summary">
              <span>
                {loading && !currentListing && !virtualMode
                  ? copy.loading
                  : replace(copy.showing, {count: entries.length, total: filtered.length})}
              </span>
              {currentListing?.truncated && <small className="wb-truncated-note">{v2.truncatedHint}</small>}
              <small className="wb-summary-hint">{v2.quickLookHint}</small>
            </div>

            {failed ? (
              <p role="alert" className="workspace-error">
                {copy.readError}
                <button type="button" className="button secondary" onClick={() => setRefresh(value => value + 1)}>
                  {t('studio.refresh')}
                </button>
              </p>
            ) : !entries.length && !loading ? (
              <EmptyState icon="folder-open" title={copy.noResults} />
            ) : view === 'grid' ? (
              <div
                ref={entriesContainerRef}
                className="workspace-grid"
                aria-busy={loading}
                onClick={event => {
                  if (event.target === event.currentTarget && multiSelected.size > 0) {
                    setMultiSelected(new Set());
                  }
                }}
              >
                {entries.map((entry, idx) => {
                  const key = entryUniqueKey(entry, folderId);
                  const activeFocusKey = selected && entries.some(item => entryUniqueKey(item, folderId) === selected) ? selected : entryUniqueKey(entries[0], folderId);
                  const entryFid = resolveFolderId(entry)!;
                  const showSubpath =
                    (virtualMode && (entry.folderAlias || entry.parentDir)) ||
                    (recursive && entry.parentDir);
                  return (
                    <article
                      {...(entry.kind !== 'FOLDER' ? drag.bind(entry) : {})}
                      key={key}
                      data-kind={entry.kind}
                      className={`workspace-card${isSelectedKey(key) ? ' is-selected' : ''}${entry.starred ? ' is-starred' : ''}${isPlayableAudioEntry(entry) && playingAudioKey === `ws:${entryFid}:${entry.relativePath}` ? ' is-audio-playing' : ''}`}
                      onContextMenu={e => openContextMenu(e, entry)}
                    >
                      <button
                        data-native-drag-surface
                        data-entry-key={key}
                        tabIndex={key === activeFocusKey || (idx === 0 && !activeFocusKey) ? 0 : -1}
                        className="workspace-entry-open"
                        type="button"
                        title={entry.fileName}
                        aria-label={entry.fileName}
                        disabled={busy}
                        onClick={e => handleSelectEntry(entry, e)}
                        onDoubleClick={() => openEntry(entry)}
                        onKeyDown={event => {
                          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                            event.preventDefault();
                            openEntry(entry);
                          }
                        }}
                      >
                        {entry.kind === 'IMAGE' || entry.kind === 'PSD' || entry.kind === 'VIDEO' ? (
                          <WorkspaceThumbnail folderId={entryFid} entry={entry} active={active} />
                        ) : (
                          <span className="workspace-file-art">
                            <Icon name={icons[entry.kind]} />
                            {entry.extension && <strong>{entry.extension.toUpperCase()}</strong>}
                          </span>
                        )}
                        <WorkspaceFileName entry={entry} />
                      </button>
                      {showSubpath && (
                        <small
                          className="wb-entry-subpath"
                          title={[entry.folderAlias, entry.parentDir].filter(Boolean).join(' / ')}
                        >
                          {[virtualMode ? entry.folderAlias : null, entry.parentDir].filter(Boolean).join(' / ')}
                        </small>
                      )}
                      {((entry.tags && entry.tags.length > 0) || entry.note) && (
                        <div className="wb-entry-custom-meta">
                          {entry.tags?.slice(0, 2).map(tag => (
                            <span key={tag} className="wb-file-tag">
                              {tag}
                            </span>
                          ))}
                          {entry.tags && entry.tags.length > 2 && (
                            <span className="wb-file-tag">+{entry.tags.length - 2}</span>
                          )}
                          {entry.note && (
                            <span className="wb-file-note-snippet" title={entry.note}>
                              {entry.note}
                            </span>
                          )}
                        </div>
                      )}
                      <div className="workspace-card-meta">
                        <span>{copy[kindKeys[entry.kind]]}</span>
                        {entry.kind !== 'FOLDER' && <span>{formatBytes(entry.fileSize)}</span>}
                      </div>
                      <div className="wb-card-footer-row">
                        {entry.kind !== 'FOLDER' ? (
                          <div className="wb-card-quick-tools">
                            <button
                              className={`icon-button wb-file-star-btn${entry.starred ? ' is-starred' : ''}`}
                              type="button"
                              disabled={busy}
                              aria-pressed={Boolean(entry.starred)}
                              title={entry.starred ? v2.unstarFile : v2.starFile}
                              aria-label={`${entry.starred ? v2.unstarFile : v2.starFile}: ${entry.fileName}`}
                              onClick={e => {
                                e.stopPropagation();
                                toggleStarEntry(entry);
                              }}
                            >
                              <Icon name="star" />
                            </button>
                            {canInlinePreviewEntry(entry) && (
                              <button
                                className="icon-button"
                                type="button"
                                disabled={busy}
                                title={`${v2.quickLook} (Space)`}
                                aria-label={`${v2.quickLook}: ${entry.fileName}`}
                                onClick={e => {
                                  e.stopPropagation();
                                  setQuickLookKey(key);
                                }}
                              >
                                <Icon name="search" />
                              </button>
                            )}
                          </div>
                        ) : (
                          <span />
                        )}
                        {entryActions(entry)}
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div ref={entriesContainerRef} className="workspace-table-wrap" role="region" aria-labelledby={`${id}-caption`} tabIndex={0}>
                <table className="workspace-table" aria-busy={loading}>
                  <caption id={`${id}-caption`} className="sr-only">
                    {copy.title}
                  </caption>
                  <colgroup>
                    <col className="workspace-name-col" />
                    <col />
                    <col />
                    <col />
                    <col className="workspace-actions-col" />
                  </colgroup>
                  <thead>
                    <tr>
                      {(Object.keys(sortKeys) as WorkspaceSort[]).map(column => (
                        <th
                          key={column}
                          scope="col"
                          aria-sort={sort === column ? (descending ? 'descending' : 'ascending') : undefined}
                        >
                          <button type="button" onClick={() => changeSort(column)}>
                            {copy[sortKeys[column]]}
                            {sort === column && <span aria-hidden="true">{descending ? ' ↓' : ' ↑'}</span>}
                          </button>
                        </th>
                      ))}
                      <th scope="col">{copy.actions}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {entries.map(entry => {
                      const key = entryUniqueKey(entry, folderId);
                      const showSubpath =
                        (virtualMode && (entry.folderAlias || entry.parentDir)) ||
                        (recursive && entry.parentDir);
                      return (
                        <tr
                          {...(entry.kind !== 'FOLDER' ? drag.bind(entry) : {})}
                          key={key}
                          data-kind={entry.kind}
                          className={`${isSelectedKey(key) ? 'is-selected' : ''}${isPlayableAudioEntry(entry) && playingAudioKey === `ws:${resolveFolderId(entry) ?? 0}:${entry.relativePath}` ? ' is-audio-playing' : ''}`.trim() || undefined}
                          onContextMenu={e => openContextMenu(e, entry)}
                          onClick={event => {
                            if (event.target instanceof Element && event.target.closest('button,a')) return;
                            handleSelectEntry(entry, event);
                          }}
                          onDoubleClick={event => {
                            if (event.target instanceof Element && event.target.closest('.workspace-entry-actions')) {
                              return;
                            }
                            openEntry(entry);
                          }}
                        >
                          <th scope="row">
                            <button
                              type="button"
                              data-native-drag-surface
                              data-entry-key={key}
                              tabIndex={key === (selected && entries.some(item => entryUniqueKey(item, folderId) === selected) ? selected : entryUniqueKey(entries[0], folderId)) ? 0 : -1}
                              className="workspace-row-name"
                              aria-label={entry.fileName}
                              title={entry.fileName}
                              disabled={busy}
                              onClick={e => handleSelectEntry(entry, e)}
                              onKeyDown={event => {
                                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                                  event.preventDefault();
                                  openEntry(entry);
                                }
                              }}
                            >
                              <Icon name={icons[entry.kind]} />
                              <span className="wb-row-title-stack">
                                <WorkspaceFileName entry={entry} />
                                {showSubpath && (
                                  <small className="wb-entry-subpath">
                                    {[virtualMode ? entry.folderAlias : null, entry.parentDir]
                                      .filter(Boolean)
                                      .join(' / ')}
                                  </small>
                                )}
                                {entry.note && <small className="wb-file-note-snippet">{entry.note}</small>}
                              </span>
                            </button>
                          </th>
                          <td>
                            {entry.extension ? (
                              <span className="workspace-extension">{entry.extension.toUpperCase()}</span>
                            ) : (
                              copy[kindKeys[entry.kind]]
                            )}
                          </td>
                          <td>{entry.kind === 'FOLDER' ? '—' : formatBytes(entry.fileSize)}</td>
                          <td>
                            <time dateTime={entry.modifiedAt}>{formatDate(entry.modifiedAt)}</time>
                          </td>
                          <td>{entryActions(entry)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {entries.length < filtered.length && (
              <button
                type="button"
                className="button secondary workspace-more"
                onClick={() => setLimit(value => value + 80)}
              >
                {copy.more}
              </button>
            )}
          </>
        )}
      </div>

      {active && contextMenu && (
        <WorkbenchContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          label={contextMenu.entry.fileName}
          items={contextMenuItems}
          onClose={() => setContextMenu(null)}
        />
      )}

      {active && folderContextMenu && (
        <WorkbenchContextMenu
          x={folderContextMenu.x}
          y={folderContextMenu.y}
          label={folderContextMenu.folder.alias}
          items={folderContextMenuItems}
          onClose={() => setFolderContextMenu(null)}
        />
      )}

      {active && quickLookEntry && quickLookFolderId !== null && (
        <WorkspaceQuickLook
          entry={quickLookEntry}
          folderId={quickLookFolderId}
          position={quickLookIndex + 1}
          total={previewableEntries.length}
          hasPrevious={quickLookIndex > 0}
          hasNext={quickLookIndex < previewableEntries.length - 1}
          onPrevious={() => {
            if (quickLookIndex > 0) {
              const prev = previewableEntries[quickLookIndex - 1];
              setQuickLookKey(entryUniqueKey(prev, folderId));
            }
          }}
          onNext={() => {
            if (quickLookIndex < previewableEntries.length - 1) {
              const next = previewableEntries[quickLookIndex + 1];
              setQuickLookKey(entryUniqueKey(next, folderId));
            }
          }}
          onClose={() => setQuickLookKey(null)}
          onOpenDefault={() => openDefaultApp(quickLookEntry)}
          onReveal={() => reveal(quickLookEntry)}
          onCopyPath={() => copyPath(quickLookEntry)}
          onCopyImage={() => copyImage(quickLookEntry)}
          onSetCover={
            quickLookEntry.kind === 'IMAGE' || quickLookEntry.kind === 'PSD' || quickLookEntry.kind === 'VIDEO'
              ? () => openSetCoverModal(quickLookEntry)
              : undefined
          }
          onMetaUpdated={applyMetaPatch}
          onError={onError}
        />
      )}

      {active && coverModal && (
        <WorkCoverPickerModal
          defaultTarget={coverModal.defaultTarget}
          source={{
            kind: 'WORKSPACE',
            folderId: coverModal.folderId,
            relativePath: coverModal.entry.relativePath,
            revision: coverModal.entry.revision,
            fileName: coverModal.entry.fileName,
          }}
          onClose={() => setCoverModal(null)}
          onError={onError}
        />
      )}

      {active && manage && !editing && (
        <FeatureModal title={copy.manage} onClose={() => setManage(false)} className="workspace-manager">
          <div className="studio-folder-manager-list">
            {folders.map(item => {
              const pinLabel = item.pinned ? v2.unpinFolder : v2.pinFolder;
              return (
                <div key={item.id} className="wb-folder-manager-item">
                  <button
                    type="button"
                    className="studio-folder-manager-row"
                    onClick={() => setEditing(item)}
                  >
                    <Icon name="folder" />
                    <span>
                      <strong>{item.alias}</strong>
                      <small>{item.path}</small>
                    </span>
                    <Icon name="chevron" />
                  </button>
                  <button
                    type="button"
                    className={`icon-button wb-folder-manager-pin${item.pinned ? ' is-pinned' : ''}`}
                    aria-pressed={Boolean(item.pinned)}
                    aria-label={pinLabel}
                    title={pinLabel}
                    disabled={locked}
                    onClick={() => togglePinFolder(item)}
                  >
                    <Icon name="pin" />
                  </button>
                </div>
              );
            })}
          </div>
          <div className="wb-folder-manager-footer">
            <button
              type="button"
              className="button secondary"
              disabled={locked}
              onClick={() => {
                setManage(false);
                importFolder();
              }}
            >
              <Icon name="plus" />
              {copy.import}
            </button>
          </div>
        </FeatureModal>
      )}
      {active && manage && editing && (
        <WorkspaceFolderEditor
          key={editing.id}
          folder={editing}
          busy={locked}
          onClose={() => {
            if (!locked) {
              setManage(false);
              setEditing(null);
            }
          }}
          onRemove={() => {
            setManage(false);
            setRemove(editing);
          }}
          onSave={(alias, note, target) =>
            void run(async () => {
              await api.updateWorkspaceFolder(editing.id, alias, note, target);
              await readFolders();
              if (alive.current) {
                setManage(false);
                setEditing(null);
              }
            })
          }
        />
      )}
      <ConfirmDialog
        open={active && !!remove}
        title={copy.remove}
        description={copy.removeHint}
        destructive
        busy={locked}
        onClose={() => {
          if (!locked) setRemove(null);
        }}
        onConfirm={() =>
          void run(async () => {
            await api.removeWorkspaceFolder(remove!.id);
            await readFolders();
            if (alive.current) setRemove(null);
          })
        }
      />
    </section>
  );
}

function WorkspaceFolderEditor({
  folder,
  busy,
  onClose,
  onSave,
  onRemove,
}: {
  folder: WorkspaceFolder;
  busy: boolean;
  onClose: () => void;
  onSave: (alias: string, note: string, target: CollectionTarget | null) => void;
  onRemove: () => void;
}) {
  const {t, language} = useI18n();
  const copy = workspaceCopy[language];
  const [alias, setAlias] = useState(folder.alias);
  const [note, setNote] = useState(folder.note);
  const [target, setTarget] = useState(folder.target);
  const [confirmClose, setConfirmClose] = useState(false);
  const dirty =
    alias !== folder.alias || note !== folder.note || JSON.stringify(target) !== JSON.stringify(folder.target);
  const close = () => {
    if (busy) return;
    if (dirty) setConfirmClose(true);
    else onClose();
  };
  return (
    <FeatureModal title={copy.manage} onClose={close} className="studio-folder-dialog workspace-folder-editor">
      <p className="studio-folder-path">{folder.path}</p>
      <label>
        {copy.alias}
        <input value={alias} maxLength={200} disabled={busy} onChange={event => setAlias(event.target.value)} />
      </label>
      <label>
        {copy.note}
        <textarea rows={4} value={note} maxLength={10000} disabled={busy} onChange={event => setNote(event.target.value)} />
      </label>
      <div className="studio-link-field">
        <span>{t('studio.linkWork')}</span>
        <WorkPicker value={target} valueNodeId={folder.nodeId} disabled={busy} onChange={setTarget} />
      </div>
      {confirmClose && (
        <div className="studio-unsaved">
          <p>{t('studio.unsaved')}</p>
          <button type="button" className="button secondary" onClick={onClose}>
            {t('studio.discard')}
          </button>
        </div>
      )}
      <div className="dialog-actions">
        <button type="button" className="button ghost" disabled={busy} onClick={onRemove}>
          {copy.remove}
        </button>
        <button
          type="button"
          className="button primary"
          disabled={busy || !alias.trim()}
          onClick={() => onSave(alias, note, target)}
        >
          {t('note.save')}
        </button>
      </div>
    </FeatureModal>
  );
}
