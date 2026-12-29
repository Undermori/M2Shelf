import {canImportLibraryDrop} from './lib/libraryDrop';
import {subscribeToasts} from './lib/toast';
import type {WorkbenchLocation} from './types/workspace';
import {menuPoint} from './lib/menuPoint';
import type {ReaderSessionPreferences} from './types/readerFeatures';
import {mpvNoticeTransition,type MpvNoticeState} from './lib/mpvPlaybackState';
import {NavigationStage, type NavigationDirection} from './components/NavigationStage';
import {CoverSelector} from './components/CoverSelector';
import {CommandPalette, openCommandPalette} from './components/CommandPalette';
import {ShortcutHelp} from './components/ShortcutHelp';
import {LibraryDropImport,LibraryPathDialog} from './components/LibraryDropImport';
import {useCollection} from './lib/collectionState';
import {OrganizePage} from "./pages/OrganizePage";
import {flushFreeNotes, hasUnsavedFreeNotes} from './lib/freeNoteSessions';
import {flushAllNoteDrafts} from './components/NotesLifecycle';
import {workbenchV2Copy} from './lib/workbenchV2Copy';
import {openStudio, type StudioLink} from './lib/openStudio';
import {workspaceCopy} from './lib/workspaceCopy';
import {DEFAULT_WORKBENCH_SORT_PREFERENCES, type WorkbenchSortPreferences, type WorkbenchSortUpdate} from './types/workbench';
import type {SearchFilters} from "./types/incremental";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {RecentActivityStore} from './lib/recentActivity';
import {ScrollCommitBoundary} from './components/ScrollCommitBoundary';
import type { AllResourcesResult, AppBootstrap, AppSettings, AppTheme, BatchMutationResult, BrowseResult, CollectionSort, CollectionSortPreferences, CollectionSortScope, DetailViewState, FavoriteFolder, LibraryRecognitionMode, LibraryRoot, MediaFile, MediaNode, MetadataBinding, NodeDetail, ResourceFile, ScanProgress, SearchHit, UpdateCheckResult, UpdateDownloadStatus, UpdateRecoveryNotice, ViewMode } from "./types/media";
import { api, isScanBusyError, isStaleWorkError, isUnavailableNodeError, chooseDirectory, desktopAvailable, onScanFinished, onScanProgress } from "./lib/api";
import { canBindBangumi, errorMessage, nodeDisplayTitle } from "./lib/format";
import { SettingsSaveError, useAppSettings } from "./lib/settingsStore";
import { SourceChoiceDialog } from "./components/SourceChoiceDialog";
import { BangumiModal } from "./components/BangumiModal";
import { BatchContextMenu, type BatchNodeAction } from "./components/BatchContextMenu";
import { BatchTagDialog } from "./components/BatchTagDialog";
import { HiddenNodesDialog } from "./components/HiddenNodesDialog";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { ContextMenu, type NodeAction } from "./components/ContextMenu";
import { EmptyState } from "./components/EmptyState";
import { FavoriteAssignmentDialog } from "./components/FavoriteAssignmentDialog";
import { FavoriteFolderDialog } from "./components/FavoriteFolderDialog";
import { Icon } from "./components/Icon";
import { LibraryRootContextMenu, type LibraryRootAction } from "./components/LibraryRootContextMenu";
import { LibraryRootRenameDialog } from "./components/LibraryRootRenameDialog";
import { LibraryRecognitionModeDialog } from "./components/LibraryRecognitionModeDialog";
import { RenameDialog } from "./components/RenameDialog";
import { ScanBanner } from "./components/ScanBanner";
import { Sidebar, type AppPage } from "./components/Sidebar";
import { TagManagerDialog } from "./components/TagManagerDialog";
import { ToastStack, type ToastKind, type ToastMessage } from "./components/Toast";
import { MiniAudioPlayer } from "./components/MiniAudioPlayer";
import { extractWikiLinks } from "./lib/markdownDoc";
import { UpdateBanner } from "./components/UpdateBanner";
import { UpdateDialog } from "./components/UpdateDialog";
import { UpdateRecoveryDialog } from "./components/UpdateRecoveryDialog";
import type { UpdateFailureAction } from "./components/UpdateDialog";
import { BrowsePage } from "./pages/BrowsePage";
import { AllResourcesPage } from "./pages/AllResourcesPage";
import { OnboardingPage } from "./pages/OnboardingPage";
import { SearchPage } from "./pages/SearchPage";
import { RecentlyWatchedPage } from "./pages/RecentlyWatchedPage";
import { FavoritesPage } from "./pages/FavoritesPage";
import { SettingsPage } from "./pages/SettingsPage";
import {useDirectionalHeader} from "./hooks/useDirectionalHeader";
import {WindowTitlebar} from "./components/WindowTitlebar";
import type {ReaderMenuActions} from "./types/readerMenu";
import { WorkDetailPage } from "./pages/WorkDetailPage";
import { ComicDetailPage } from './pages/ComicDetailPage';
import { LoadingState } from "./components/LoadingState";
import type {ComicBook} from './types/comic';
import { useI18n } from "./lib/i18n";
import {allCollectionEntries, type BookDestination, type BookCollectionEntry} from './lib/bookCollection';

const ComicReaderPage = lazy(() => import('./pages/ComicReaderPage').then(m => ({ default: m.ComicReaderPage })));

type ContextState = { node: MediaNode; x: number; y: number } | null;
type RootContextState = { root: LibraryRoot; x: number; y: number } | null;
type BatchContextState = { x: number; y: number } | null;
type ConfirmState = { title: string; description: string; confirmLabel?: string; destructive?: boolean; run: () => Promise<void> } | null;
type PendingRootAdd = { path: string; onboarding: boolean; playerPath: string | null } | null;
type NavigationSnapshot = {
  sectionKey: BrowsingSectionKey;
  workbenchLocation: WorkbenchLocation;
  readerBookId:number|null;
  readerBookList?:ComicBook[];
  allMediaKind: 'ALL'|'ANIMATION'|'LIVE_ACTION'|'COMIC'|'EBOOK'|'DOUJIN'|'ARTBOOK';
  page: AppPage;
  selectedRootId: number | null;
  browseData: BrowseResult | null;
  currentNode: MediaNode | null;
  detail: NodeDetail | null;
  searchFilters?:SearchFilters;
  searchSource?:string;
  searchQuery: string;
  searchRootId: number | null;
  viewMode: ViewMode;
  allFilter: string;
  allTagFilterId: number | null;
  allSort: CollectionSort;
  browseFilter: string;
  browseTagFilterId: number | null;
  browseSort: CollectionSort;
  selectedFavoriteFolderId: number | null;
  favoriteNodes: MediaNode[] | null;
  favoriteFilter: string;
  favoriteSort: CollectionSort;
  scrollTop: number;
  detailViewState?: DetailViewState;
  capturedAtDirtyEpoch?: number;
};
type BrowsingSectionKey = "all" | "search" | "recent" | "favorites" | "organize" | "settings" | `library:${number}`;
type HydratedNavigation = { snapshot: NavigationSnapshot; favoriteFolders?: FavoriteFolder[] };
type SavedReloadLocation = {
  page: AppPage;
  sectionKey: BrowsingSectionKey;
  selectedRootId: number | null;
  workbenchLocation: WorkbenchLocation;
};
const RELOAD_LOCATION_KEY = "m2shelf.reload.location.v1";

function saveReloadLocation(state: SavedReloadLocation) {
  try {
    window.sessionStorage?.setItem(RELOAD_LOCATION_KEY, JSON.stringify(state));
  } catch {
    // Private/restricted storage is ignored safely.
  }
}

function consumeReloadLocation(): SavedReloadLocation | null {
  try {
    const raw = window.sessionStorage?.getItem(RELOAD_LOCATION_KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(RELOAD_LOCATION_KEY);
    const parsed = JSON.parse(raw) as Partial<SavedReloadLocation> | null;
    if (!parsed || typeof parsed.page !== "string") return null;
    if (!["all", "search", "recent", "favorites", "organize", "settings", "library"].includes(parsed.page)) return null;
    const wb = parsed.workbenchLocation;
    const view = wb && ["notes", "gallery", "files"].includes(wb.view) ? wb.view : "notes";
    const workspace = wb?.workspace && typeof wb.workspace.relativeDir === "string"
      ? { folderId: typeof wb.workspace.folderId === "number" ? wb.workspace.folderId : null, relativeDir: wb.workspace.relativeDir }
      : { folderId: null, relativeDir: "" };
    return {
      page: parsed.page as AppPage,
      sectionKey: typeof parsed.sectionKey === "string" ? parsed.sectionKey as BrowsingSectionKey : (parsed.page === "library" && typeof parsed.selectedRootId === "number" ? `library:${parsed.selectedRootId}` : parsed.page as BrowsingSectionKey),
      selectedRootId: typeof parsed.selectedRootId === "number" ? parsed.selectedRootId : null,
      workbenchLocation: { view, workspace, ...(wb?.gallery ? { gallery: wb.gallery } : {}) },
    };
  } catch {
    return null;
  }
}

const idleUpdateStatus: UpdateDownloadStatus = {
  phase: "IDLE",
  version: null,
  downloadedBytes: 0,
  totalBytes: null,
  error: null,
  canInstall: false,
};

function snapshotSort(snapshot: NavigationSnapshot, scope: CollectionSortScope): CollectionSort {
  if (scope === "all") return snapshot.allSort;
  if (scope === "browse") return snapshot.browseSort;
  return snapshot.favoriteSort;
}

function withSnapshotSort(snapshot: NavigationSnapshot, scope: CollectionSortScope, sort: CollectionSort): NavigationSnapshot {
  if (scope === "all") return { ...snapshot, allSort: sort };
  if (scope === "browse") return { ...snapshot, browseSort: sort };
  return { ...snapshot, favoriteSort: sort };
}

function withoutRemovedRoot(snapshot: NavigationSnapshot, rootId: number): NavigationSnapshot {
  if (snapshot.page === "library" && snapshot.selectedRootId === rootId) {
    return {
      ...snapshot,
      page: "all",
      sectionKey: "all",
      selectedRootId: null,
      browseData: null,
      currentNode: null,
      detail: null,
      searchRootId: null,
      scrollTop: 0,
    };
  }
  if (snapshot.selectedRootId !== rootId && snapshot.searchRootId !== rootId) return snapshot;
  return {
    ...snapshot,
    selectedRootId: snapshot.selectedRootId === rootId ? null : snapshot.selectedRootId,
    searchRootId: snapshot.searchRootId === rootId ? null : snapshot.searchRootId,
  };
}

function withoutRemovedFavoriteFolder(snapshot: NavigationSnapshot, folderId: number): NavigationSnapshot {
  if (snapshot.page !== "favorites" || snapshot.selectedFavoriteFolderId !== folderId) return snapshot;
  return {
    ...snapshot,
    selectedFavoriteFolderId: null,
    favoriteNodes: null,
    favoriteFilter: "",
    scrollTop: 0,
  };
}

function patchNodeList(nodes: MediaNode[], nodeId: number, update: (node: MediaNode) => MediaNode): MediaNode[] {
  const index = nodes.findIndex((node) => node.id === nodeId);
  if (index < 0) return nodes;
  const next = nodes.slice();
  next[index] = update(nodes[index]);
  return next;
}

function nodeWithBinding(node: MediaNode, binding: MetadataBinding): MediaNode {
  if (node.id !== binding.nodeId) return node;
  const manualCover = node.coverSource === "MANUAL";
  const coverCachePath = manualCover ? node.coverCachePath : binding.coverCachePath;
  return {
    ...node,
    tmdbBinding:node.tmdbBinding?{...node.tmdbBinding,active:false}:null,
    binding,
    coverCachePath,
    coverSource: manualCover ? "MANUAL" : coverCachePath ? "BANGUMI" : "PLACEHOLDER",
    updatedAt: binding.updatedAt,
    clientCoverRevision: (node.clientCoverRevision ?? 0) + 1,
  };
}

function nodeWithRefreshedCover(current: MediaNode, refreshed: MediaNode): MediaNode {
  return {
    ...refreshed,
    clientCoverRevision: (current.clientCoverRevision ?? 0) + 1,
  };
}

function browsingSectionKey(snapshot: NavigationSnapshot): BrowsingSectionKey { return snapshot.sectionKey; }
function isSectionTop(snapshot: NavigationSnapshot): boolean {
  return !snapshot.readerBookId && !snapshot.detail && (snapshot.page !== 'library' || !snapshot.currentNode)
    && (snapshot.page !== 'favorites' || snapshot.selectedFavoriteFolderId === null)
    && (snapshot.page !== 'organize' || snapshot.workbenchLocation.view !== 'files' || !snapshot.workbenchLocation.workspace.relativeDir);
}

function patchNavigationSnapshot(snapshot: NavigationSnapshot, nodeId: number, update: (node: MediaNode) => MediaNode): NavigationSnapshot {
  const browseNodes = snapshot.browseData ? patchNodeList(snapshot.browseData.nodes, nodeId, update) : null;
  const browseData = snapshot.browseData && browseNodes !== snapshot.browseData.nodes
    ? { ...snapshot.browseData, nodes: browseNodes! }
    : snapshot.browseData;
  const snapshotNode = snapshot.currentNode?.id === nodeId ? update(snapshot.currentNode) : snapshot.currentNode;
  const detailNode = snapshot.detail?.node.id === nodeId ? update(snapshot.detail.node) : snapshot.detail?.node;
  const detailChildren = snapshot.detail ? patchNodeList(snapshot.detail.children, nodeId, update) : null;
  const snapshotDetail = snapshot.detail && (detailNode !== snapshot.detail.node || detailChildren !== snapshot.detail.children)
    ? { ...snapshot.detail, node: detailNode!, children: detailChildren!, binding: detailNode?.id === nodeId ? detailNode.binding ?? null : snapshot.detail.binding }
    : snapshot.detail;
  const favoriteNodes = snapshot.favoriteNodes ? patchNodeList(snapshot.favoriteNodes, nodeId, update) : null;
  if (browseData === snapshot.browseData && snapshotNode === snapshot.currentNode && snapshotDetail === snapshot.detail && favoriteNodes === snapshot.favoriteNodes) return snapshot;
  return { ...snapshot, browseData, currentNode: snapshotNode, detail: snapshotDetail, favoriteNodes };
}

function App() {
  const { language, setLanguage, t, number } = useI18n();
  const { settings: sharedSettings, failure: settingsFailure, load: loadSettings, save: saveSettings, flush: flushSettings } = useAppSettings();
  const reportedSettingsFailure = useRef(0);
  const [bootstrap, setBootstrap] = useState<AppBootstrap | null>(null);
  const [initialized, setInitialized] = useState(false);
  const [startupPresentationReady, setStartupPresentationReady] = useState(!desktopAvailable);
  const [mainWindowShown, setMainWindowShown] = useState(!desktopAvailable);
  const [roots, setRoots] = useState<LibraryRoot[]>([]);
  const [rootsLoading, setRootsLoading] = useState(desktopAvailable);
  const [page, setPage] = useState<AppPage>("all");
  const [navDirection, setNavDirection] = useState<NavigationDirection>('section');
  const [selectedRootId, setSelectedRootId] = useState<number | null>(null);
  const [browseData, setBrowseData] = useState<BrowseResult | null>(null);
  const [logicalCounts,setLogicalCounts]=useState<Record<number,number>>({});
  const updateLogicalCount=useCallback((rootId:number,count:number)=>setLogicalCounts(current=>current[rootId]===count?current:{...current,[rootId]:count}),[]);
  const [allResources, setAllResources] = useState<AllResourcesResult | null>(null);
  const [allResourcesLoading, setAllResourcesLoading] = useState(desktopAvailable);
  const collection=useCollection();
  const [recentActivity] = useState(() => new RecentActivityStore(() => desktopAvailable ? api.listRecentlyWatched() : Promise.resolve([])));
  // Off-page preparation must not rerender the visible catalogue on read start/finish.
  // Real invalidations still wake its idle preparation; the active Recent page observes all states.
  const recentView = useSyncExternalStore(recentActivity.subscribe, useCallback(
    () => page === "recent" ? recentActivity.getSnapshot() : recentActivity.getRevision(), [page, recentActivity]));
  const recentSnapshot = typeof recentView === "number" ? recentActivity.getSnapshot() : recentView;
  const recentlyWatched = recentSnapshot.entries;
  const recentlyWatchedLoading = recentSnapshot.loading;
  const recentIdleAttempt = useRef<number | null>(null);
  const [favoriteFolders, setFavoriteFolders] = useState<FavoriteFolder[] | null>(null);
  const [favoriteNodes, setFavoriteNodes] = useState<MediaNode[] | null>(null);
  const [selectedFavoriteFolderId, setSelectedFavoriteFolderId] = useState<number | null>(null);
  const [favoritesLoading, setFavoritesLoading] = useState(false);
  const [favoriteFilter, setFavoriteFilter] = useState("");
  const [favoriteSort, setFavoriteSort] = useState<CollectionSort>("title-asc");
  const [currentNode, setCurrentNode] = useState<MediaNode | null>(null);
  const [detail, setDetail] = useState<NodeDetail | null>(null);
  const [detailViewState, setDetailViewState] = useState<DetailViewState>({});
  const detailMutationEpochRef = useRef(0);
  const [aboutRequest,setAboutRequest]=useState(0);
  const [readerBookId,setReaderBookId]=useState<number|null>(null);
  const [readerBookList,setReaderBookList]=useState<ComicBook[]|undefined>();
  const [readerPreferences,setReaderPreferences]=useState<ReaderSessionPreferences|undefined>(undefined);
  const [readerMenuActions,setReaderMenuActions]=useState<ReaderMenuActions|null>(null);
  const [allMediaKind,setAllMediaKind]=useState<'ALL'|'ANIMATION'|'LIVE_ACTION'|'COMIC'|'EBOOK'|'DOUJIN'|'ARTBOOK'>('ALL');
  const [contentLoading, setContentLoading] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>("grid");
  const [allFilter, setAllFilter] = useState("");
  const [allTagFilterId, setAllTagFilterId] = useState<number | null>(null);
  const [allResourcesFlattened, setAllResourcesFlattened] = useState(false);
  const allGrouping = allResourcesFlattened ? "works" : "folders";
  const startupScanAttempted = useRef(false);
  const [startupScanSettled, setStartupScanSettled] = useState(false);
  const refreshWorkGroupsRef = useRef<(nodeId: number) => void>(() => undefined);
  const [startupScanEnabled, setStartupScanEnabled] = useState(false);
  const [scanListenersReady, setScanListenersReady] = useState(false);
  const [allSort, setAllSort] = useState<CollectionSort>("title-asc");
  const [browseFilter, setBrowseFilter] = useState("");
  const [browseTagFilterId, setBrowseTagFilterId] = useState<number | null>(null);
  const [browseSort, setBrowseSort] = useState<CollectionSort>("title-asc");
  const [theme, setTheme] = useState<AppTheme>("system");
  // Per-node updatedAt/binding.updatedAt cache keys invalidate only the changed cover.
  const coverRevision = 0;
  const [tidyRevision,setTidyRevision]=useState(0);
  const [scan, setScan] = useState<ScanProgress | null>(null);
  const [context, setContext] = useState<ContextState>(null);
  const [rootContext, setRootContext] = useState<RootContextState>(null);
  const [batchContext, setBatchContext] = useState<BatchContextState>(null);
  const [editMode, setEditMode] = useState(false);
  const [selectedNodeIds, setSelectedNodeIds] = useState<Set<number>>(() => new Set());
  const [batchTagsOpen, setBatchTagsOpen] = useState(false);
  const [favoriteAssignmentNodeIds, setFavoriteAssignmentNodeIds] = useState<number[]>([]);
  const [favoriteFolderDialog, setFavoriteFolderDialog] = useState<FavoriteFolder | "new" | null>(null);
  const [favoriteBusy, setFavoriteBusy] = useState(false);
  const [matchBusy, setMatchBusy] = useState(false);
  const [sourceChoice, setSourceChoice] = useState<{ action: NodeAction; sources: MediaNode[] } | null>(null);
  const [bangumiNode, setBangumiNode] = useState<MediaNode | null>(null);
  const [tagNode, setTagNode] = useState<MediaNode | null>(null);
  const [renameNode, setRenameNode] = useState<MediaNode | null>(null);
  const [renameRoot, setRenameRoot] = useState<LibraryRoot | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState>(null);
  const [dialogBusy, setDialogBusy] = useState(false);
  const [hiddenNodesOpen, setHiddenNodesOpen] = useState(false);
  const [coverTarget,setCoverTarget]=useState<import("./types/collection").CollectionTarget|null>(null);
  const [pathDialogOpen,setPathDialogOpen]=useState(false);
  const [pathDialogContext,setPathDialogContext]=useState<PendingRootAdd>(null);
  const [folderQueue,setFolderQueue]=useState<string[]>([]);
  const [pendingRootAdd, setPendingRootAdd] = useState<PendingRootAdd>(null);
  const [rootAddBusy, setRootAddBusy] = useState(false);
  const [addedRootScanQueue, setAddedRootScanQueue] = useState<number[]>([]);
  const [addedRootScanAttempt, setAddedRootScanAttempt] = useState(0);
  const addedRootScanInFlight = useRef(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [autoCheckUpdates, setAutoCheckUpdates] = useState(false);
  const [updateCheckResult, setUpdateCheckResult] = useState<UpdateCheckResult | null>(null);
  const [updateDownloadStatus, setUpdateDownloadStatus] = useState<UpdateDownloadStatus>(idleUpdateStatus);
  const [updateFailureAction, setUpdateFailureAction] = useState<UpdateFailureAction>(null);
  const [updateDialogOpen, setUpdateDialogOpen] = useState(false);
  const [updateBannerDismissed, setUpdateBannerDismissed] = useState(false);
  const [updateInstallRequest, setUpdateInstallRequest] = useState(0);
  const [updateRecoveryBusy, setUpdateRecoveryBusy] = useState(false);
  const [updateRecoveryError, setUpdateRecoveryError] = useState(false);
  const [searchFilters,setSearchFilters]=useState<SearchFilters>({});
  const [searchQuery, setSearchQuery] = useState("");
  const [searchRootId, setSearchRootId] = useState<number | null>(null);
  const toastSequence = useRef(0);
  const updateCheckInFlight = useRef(false);
  const updateDownloadInFlight = useRef(false);
  const updateInstallInFlight = useRef(false);
  const updateRecoveryAcknowledgeInFlight = useRef(false);
  const autoUpdateCheckStarted = useRef(false);
  const updateBannerDismissedRef = useRef(false);
  const settingsAppearanceRef = useRef({ language, theme, autoCheckUpdates, allResourcesFlattened });
  settingsAppearanceRef.current = { language, theme, autoCheckUpdates, allResourcesFlattened };
  const mainWindowShowRequested = useRef(false);
  const contentScrollRef = useRef<HTMLDivElement>(null);
  const navigationSnapshots = useRef<Map<number, NavigationSnapshot>>(new Map());
  const sectionSnapshots = useRef<Map<BrowsingSectionKey, NavigationSnapshot>>(new Map());
  const sectionTopSnapshots = useRef<Map<BrowsingSectionKey, NavigationSnapshot>>(new Map());
  const [searchSource,setSearchSource]=useState('');
  const [sectionKey,setSectionKey]=useState<BrowsingSectionKey>('all');
  const [workbenchLocation,setWorkbenchLocation]=useState<WorkbenchLocation>({view:'notes',workspace:{folderId:null,relativeDir:''}});
  const visitedWorkbench=useRef(false),visitedSettings=useRef(false);
  if(page==='organize')visitedWorkbench.current=true;
  if(page==='settings')visitedSettings.current=true;
  const historyTrail = useRef<number[]>([0]);
  const historyCursor = useRef(0);
  const historySeek=useRef<number|null>(null);
  const modalHistoryGuard = useRef<{ snapshot: string | null; returning: { snapshot: string | null; sequence: number; direction: 1 | -1; resume?:()=>void } | null }>({ snapshot: null, returning: null });
  const navigationSequence = useRef(0);
  const navigationGeneration = useRef(0);
  const rootsLoadGeneration = useRef(0);
  const allResourcesLoadGeneration = useRef(0);
  const favoriteFoldersLoadGeneration = useRef(0);
  const favoriteNodesLoadGeneration = useRef(0);
  const currentRefreshGeneration = useRef(0);
  const favoritesLoadingState = useRef({ epoch: 0, sequence: 0, pending: new Set<number>() });
  const pendingScrollTop = useRef<number | null>(null);
  const matchOnlyScanIds = useRef<Set<string>>(new Set());
  // A match-only run can finish before its Tauri command Promise resolves (especially when
  // there are no eligible Nodes). Remember completed IDs so that the command continuation
  // cannot resurrect an already-finished run as a synthetic RUNNING banner.
  const finishedScanIds = useRef<Set<string>>(new Set());
  const [scrollRestoreEpoch, setScrollRestoreEpoch] = useState(0);
  const persistedSortPreferences = useRef<CollectionSortPreferences>({ all: "title-asc", browse: "title-asc", favorites: "title-asc" });
  const currentSortPreferences = useRef<CollectionSortPreferences>({ all: "title-asc", browse: "title-asc", favorites: "title-asc" });
  const displayedSortPreferences = useRef<CollectionSortPreferences>({ all: allSort, browse: browseSort, favorites: favoriteSort });
  displayedSortPreferences.current = { all: allSort, browse: browseSort, favorites: favoriteSort };
  const sortSaveRevisions = useRef<Record<CollectionSortScope, number>>({ all: 0, browse: 0, favorites: 0 });
  const sortSaveQueue = useRef<Promise<void>>(Promise.resolve());
  const [workbenchSort, setWorkbenchSort] = useState<WorkbenchSortPreferences>(DEFAULT_WORKBENCH_SORT_PREFERENCES);
  const persistedWorkbenchSort = useRef<WorkbenchSortPreferences>(DEFAULT_WORKBENCH_SORT_PREFERENCES);
  const currentWorkbenchSort = useRef<WorkbenchSortPreferences>(DEFAULT_WORKBENCH_SORT_PREFERENCES);
  const workbenchSortSaveRevisions = useRef<{ files: number; gallery: number; notes: number }>({ files: 0, gallery: 0, notes: 0 });
  const workbenchSortSaveQueue = useRef<Promise<void>>(Promise.resolve());
  const activeSectionKey = sectionKey;
  const activeSectionKeyRef = useRef<BrowsingSectionKey | null>(activeSectionKey);
  activeSectionKeyRef.current = activeSectionKey;

  const beginFavoritesLoading = useCallback(() => {
    const state = favoritesLoadingState.current;
    const token = ++state.sequence;
    state.pending.add(token);
    setFavoritesLoading(true);
    return { epoch: state.epoch, token };
  }, []);

  const endFavoritesLoading = useCallback((request: { epoch: number; token: number }) => {
    const state = favoritesLoadingState.current;
    if (state.epoch !== request.epoch) return;
    state.pending.delete(request.token);
    if (state.pending.size === 0) setFavoritesLoading(false);
  }, []);

  const invalidateFavoritesLoads = useCallback(() => {
    const state = favoritesLoadingState.current;
    state.epoch += 1;
    state.pending.clear();
    favoriteFoldersLoadGeneration.current += 1;
    favoriteNodesLoadGeneration.current += 1;
    setFavoritesLoading(false);
  }, []);

  const queueScroll = useCallback((scrollTop: number) => {
    pendingScrollTop.current = scrollTop;
    setScrollRestoreEpoch((epoch) => epoch + 1);
  }, []);

  const applyPendingScroll = useCallback(() => {
    if (pendingScrollTop.current == null || !contentScrollRef.current) return;
    contentScrollRef.current.scrollTop = pendingScrollTop.current;
    pendingScrollTop.current = null;
  }, []);

  const captureNavigation = useCallback((): NavigationSnapshot => ({
    sectionKey,workbenchLocation,
    readerBookId,readerBookList,allMediaKind,
    page,
    selectedRootId,
    browseData,
    currentNode,
    detail,
    searchSource,searchFilters,searchQuery,
    searchRootId,
    viewMode,
    allFilter,
    allTagFilterId,
    allSort,
    browseFilter,
    browseTagFilterId,
    browseSort,
    selectedFavoriteFolderId,
    favoriteNodes,
    favoriteFilter,
    favoriteSort,
    scrollTop: contentScrollRef.current?.scrollTop ?? 0,
    detailViewState,
    capturedAtDirtyEpoch: detailMutationEpochRef.current,
  }), [searchSource,sectionKey,workbenchLocation,readerBookId,readerBookList,allMediaKind,allFilter, allSort, allTagFilterId, browseData, browseFilter, browseSort, browseTagFilterId, currentNode, detail, detailViewState, favoriteFilter, favoriteNodes, favoriteSort, page, searchFilters, searchQuery, searchRootId, selectedFavoriteFolderId, selectedRootId, viewMode]);
  const captureNavigationRef = useRef(captureNavigation);
  captureNavigationRef.current = captureNavigation;

  const rememberSectionNavigation = useCallback((snapshot: NavigationSnapshot) => {
    const key = browsingSectionKey(snapshot);
    sectionSnapshots.current.set(key, snapshot);
    if(isSectionTop(snapshot))sectionTopSnapshots.current.set(key,snapshot);
  }, []);

  const rememberNavigation = useCallback((snapshot: NavigationSnapshot, direction: NavigationDirection = 'forward') => {
    setNavDirection(direction);
    rememberSectionNavigation(snapshot);
    const currentSequence = historyTrail.current[historyCursor.current];
    navigationSnapshots.current.set(currentSequence, snapshot);
    const nextSequence = ++navigationSequence.current;
    historyTrail.current = [
      ...historyTrail.current.slice(0, historyCursor.current + 1),
      nextSequence,
    ];
    historyCursor.current = historyTrail.current.length - 1;
    window.history.pushState(
      { m2ShelfNavigation: true, sequence: nextSequence },
      "",
      window.location.href,
    );
  }, [rememberSectionNavigation]);

  const restorePreviousNavigation = useCallback((previous: NavigationSnapshot) => {
    setSectionKey(previous.sectionKey);
    if(previous.page==='organize')setWorkbenchLocation(previous.workbenchLocation);
    setReaderBookId(previous.readerBookId);setReaderBookList(previous.readerBookList);setAllMediaKind(previous.allMediaKind);
    setPage(previous.page);
    setSelectedRootId(previous.selectedRootId);
    setBrowseData(previous.browseData);
    setCurrentNode(previous.currentNode);
    setDetail(previous.detail);
    setDetailViewState(previous.detailViewState ?? {});
    setSearchSource(previous.searchSource??'');setSearchFilters(previous.searchFilters??{});
    setSearchQuery(previous.searchQuery);
    setSearchRootId(previous.searchRootId);
    setViewMode(previous.viewMode);
    setAllFilter(previous.allFilter);
    setAllTagFilterId(previous.allTagFilterId);
    setAllSort(currentSortPreferences.current.all);
    setBrowseFilter(previous.browseFilter);
    setBrowseTagFilterId(previous.browseTagFilterId);
    setBrowseSort(currentSortPreferences.current.browse);
    setSelectedFavoriteFolderId(previous.selectedFavoriteFolderId);
    setFavoriteNodes(previous.favoriteNodes);
    setFavoriteFilter(previous.favoriteFilter);
    setFavoriteSort(currentSortPreferences.current.favorites);
    queueScroll(previous.scrollTop);
  }, [queueScroll]);

  const restoreSectionNavigation = useCallback((previous: NavigationSnapshot) => {
    setNavDirection('section');
    restorePreviousNavigation(previous);
  }, [restorePreviousNavigation]);

  useLayoutEffect(() => {
    if (page === "search") return;
    if ((page === "all" && allResourcesLoading)
      || (page === "recent" && recentlyWatchedLoading)
      || (page === "favorites" && favoritesLoading)
      || (page === "library" && contentLoading)
      || (page === "organize" && workbenchLocation.view === "files")) return;
    applyPendingScroll();
  }, [allResourcesLoading, applyPendingScroll, contentLoading, currentNode?.id, detail?.node.id, favoritesLoading, page, recentlyWatchedLoading, scrollRestoreEpoch,workbenchLocation.view]);

  useLayoutEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const resolved = theme === "system" ? (media.matches ? "dark" : "light") : theme;
      document.documentElement.dataset.theme = resolved;
      document.documentElement.dataset.themePreference = theme;
      document.documentElement.style.colorScheme = resolved;
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [theme]);

  useEffect(() => {
    // Chromium also matches text inputs against :focus-visible after a mouse click.
    // Track navigation modality so typing does not inherit the keyboard outline.
    const pointer = () => { document.documentElement.dataset.inputModality = 'pointer'; };
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === 'Tab' || event.key.startsWith('Arrow')) {
        document.documentElement.dataset.inputModality = 'keyboard';
      }
    };
    document.addEventListener('pointerdown', pointer, true);
    document.addEventListener('keydown', keyboard, true);
    return () => {
      document.removeEventListener('pointerdown', pointer, true);
      document.removeEventListener('keydown', keyboard, true);
    };
  }, []);

  useEffect(() => {
    if (!desktopAvailable || !startupPresentationReady || !initialized || rootsLoading || allResourcesLoading || mainWindowShowRequested.current) return;
    mainWindowShowRequested.current = true;
    // Passive effects run after React has committed the shell, and the layout effect above has
    // already applied the persisted theme. Keep the window hidden until the sidebar and initial
    // catalogue have committed too, so opening the app does not expose an extra loading screen.
    void api.showMainWindow().then(() => setMainWindowShown(true)).catch((error) => {
      mainWindowShowRequested.current = false;
      console.error("failed to show the prepared main window", error);
    });
  }, [startupPresentationReady, initialized, rootsLoading, allResourcesLoading]);

  const toast = useCallback((text: string, kind: ToastKind = "info") => {
    const id = ++toastSequence.current;
    setToasts((items) => [...items, { id, text, kind }].slice(-4));
    return id;
  }, []);

  const [noteFocused, setNoteFocused] = useState(false);
  const [canNoteFocus, setCanNoteFocus] = useState(false);
  const noteLeaveGeneration = useRef(0);
  // Only the latest requested destination may continue after an asynchronous save.
  const deferNoteNavigation = useCallback((resume: () => void): boolean => {
    const generation = ++noteLeaveGeneration.current;
    if (!hasUnsavedFreeNotes()) return false;
    void flushFreeNotes().then(ok => {
      if (generation !== noteLeaveGeneration.current) return;
      if (ok) resume();
      else toast(workbenchV2Copy[language].draftUnsaved, 'error');
    });
    return true;
  }, [language, toast]);

  const applySettingsAppearance = useCallback((settings: AppSettings) => {
    if (settingsAppearanceRef.current.allResourcesFlattened !== settings.allResourcesFlattened) {
      setEditMode(false);
      setSelectedNodeIds(new Set());
    }
    settingsAppearanceRef.current = {
      language: settings.language,
      theme: settings.theme,
      autoCheckUpdates: settings.autoCheckUpdates,
      allResourcesFlattened: settings.allResourcesFlattened,
    };
    setLanguage(settings.language);
    setTheme(settings.theme);
    setAutoCheckUpdates(settings.autoCheckUpdates);
    setStartupScanEnabled(settings.autoScanOnStartup ?? true);
    setAllResourcesFlattened(settings.allResourcesFlattened);
  }, [setLanguage]);

  useLayoutEffect(() => {
    if (sharedSettings) applySettingsAppearance(sharedSettings);
  }, [sharedSettings, applySettingsAppearance]);

  useEffect(() => {
    if (!settingsFailure || settingsFailure.sequence === reportedSettingsFailure.current) return;
    reportedSettingsFailure.current = settingsFailure.sequence;
    toast(settingsFailure.message, "error");
  }, [settingsFailure, toast]);

  const acknowledgeUpdateRecoveryNotice = useCallback(async (notice: UpdateRecoveryNotice) => {
    if (updateRecoveryAcknowledgeInFlight.current) return;
    updateRecoveryAcknowledgeInFlight.current = true;
    setUpdateRecoveryBusy(true);
    setUpdateRecoveryError(false);
    try {
      await api.acknowledgeUpdateRecoveryNotice(notice);
      setBootstrap((current) => current?.updateRecoveryNotice === notice
        ? { ...current, updateRecoveryNotice: null }
        : current);
    } catch {
      // The modal isolates the background (including ToastStack), so keep this localized error
      // inside the active alertdialog where keyboard and assistive-technology users can reach it.
      setUpdateRecoveryError(true);
    } finally {
      updateRecoveryAcknowledgeInFlight.current = false;
      setUpdateRecoveryBusy(false);
    }
  }, []);

  const checkForUpdate = useCallback(async (manual: boolean) => {
    if (!desktopAvailable || updateCheckInFlight.current || updateDownloadInFlight.current || updateInstallInFlight.current) return;
    // Any explicit or automatic check consumes the one startup check for this app session. This
    // prevents the delayed startup timer from clearing a just-verified download selected by the
    // user during the first second after launch.
    autoUpdateCheckStarted.current = true;
    updateCheckInFlight.current = true;
    setUpdateFailureAction(null);
    setUpdateDownloadStatus({ ...idleUpdateStatus, phase: "CHECKING" });
    try {
      const result = await api.checkForUpdate();
      setUpdateCheckResult(result);
      setUpdateDownloadStatus(idleUpdateStatus);
      if (result.update) {
        if (manual) {
          setUpdateDialogOpen(true);
          setUpdateInstallRequest(0);
        } else if (!updateBannerDismissedRef.current) {
          setUpdateBannerDismissed(false);
        }
      } else {
        setUpdateBannerDismissed(true);
        if (manual) toast(t("update.currentSummary", { version: result.currentVersion }), "success");
      }
    } catch {
      // Startup checks are deliberately silent: offline use and missing release metadata must
      // never interrupt the first frame or surface an error. Manual checks use a localized toast
      // without exposing the native diagnostic string or opening an empty update dialog.
      if (manual) {
        setUpdateFailureAction(null);
        setUpdateDownloadStatus(idleUpdateStatus);
        toast(t("error.updateCheckFailed"), "error");
      } else {
        setUpdateDownloadStatus(idleUpdateStatus);
      }
    } finally {
      updateCheckInFlight.current = false;
    }
  }, [t, toast]);

  const downloadUpdate = useCallback(async (version: string) => {
    if (updateDownloadInFlight.current || updateInstallInFlight.current || updateCheckInFlight.current) return;
    updateDownloadInFlight.current = true;
    setUpdateFailureAction(null);
    updateBannerDismissedRef.current = true;
    setUpdateBannerDismissed(true);
    setUpdateDialogOpen(true);
    setUpdateDownloadStatus({ phase: "DOWNLOADING", version, downloadedBytes: 0, totalBytes: null, error: null, canInstall: false });
    try {
      const status = await api.downloadUpdate(version);
      setUpdateDownloadStatus({ ...status, error: null });
      if (status.phase === "FAILED") setUpdateFailureAction("download");
    } catch {
      setUpdateFailureAction("download");
      setUpdateDownloadStatus({ phase: "FAILED", version, downloadedBytes: 0, totalBytes: null, error: null, canInstall: false });
    } finally {
      updateDownloadInFlight.current = false;
    }
  }, []);

  const installDownloadedUpdate = useCallback(async (version: string) => {
    if (updateInstallInFlight.current || updateDownloadInFlight.current || updateCheckInFlight.current) return;
    updateInstallInFlight.current = true;
    setUpdateFailureAction(null);
    setUpdateDownloadStatus((status) => ({ ...status, phase: "APPLYING", version, error: null }));
    try {
      await api.installDownloadedUpdate(version);
    } catch {
      setUpdateFailureAction("install");
      setUpdateDownloadStatus((status) => ({ ...status, phase: "FAILED", version, error: null, canInstall: true }));
    } finally {
      updateInstallInFlight.current = false;
    }
  }, []);

  const requestUpdateInstallation = useCallback(() => {
    setUpdateDialogOpen(true);
    setUpdateInstallRequest((request) => request + 1);
  }, []);

  const retryUpdate = useCallback(() => {
    const version = updateDownloadStatus.version ?? updateCheckResult?.update?.version;
    if (updateFailureAction === "download" && version) {
      void downloadUpdate(version);
      return;
    }
    if (updateFailureAction === "install" && version) {
      setUpdateFailureAction(null);
      setUpdateDownloadStatus((status) => ({ ...status, phase: "READY", error: null, canInstall: true }));
      requestUpdateInstallation();
      return;
    }
    void checkForUpdate(true);
  }, [checkForUpdate, downloadUpdate, requestUpdateInstallation, updateCheckResult?.update?.version, updateDownloadStatus.version, updateFailureAction]);

  const closeUpdateDialog = useCallback(() => {
    setUpdateDialogOpen(false);
    setUpdateInstallRequest(0);
    updateBannerDismissedRef.current = true;
    setUpdateBannerDismissed(true);
  }, []);

  useEffect(() => {
    if (updateDownloadStatus.phase !== "DOWNLOADING") return;
    let active = true;
    let timer = 0;
    const poll = async () => {
      try {
        const status = await api.getUpdateDownloadStatus();
        if (!active) return;
        setUpdateDownloadStatus({ ...status, error: null });
        if (status.phase === "FAILED") {
          setUpdateFailureAction("download");
          return;
        }
        if (status.phase === "DOWNLOADING") timer = window.setTimeout(() => void poll(), 650);
      } catch {
        if (!active) return;
        // A progress-poll failure is not authoritative: the long-running download command still
        // owns completion and failure. Retry the read without enabling a duplicate download.
        timer = window.setTimeout(() => void poll(), 1000);
      }
    };
    timer = window.setTimeout(() => void poll(), 650);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [updateDownloadStatus.phase, updateDownloadStatus.version]);

  const hydrateNavigationSnapshot = useCallback(async (snapshot: NavigationSnapshot): Promise<HydratedNavigation> => {
    if (!desktopAvailable) return { snapshot };
    if (snapshot.page === "recent") {
      await recentActivity.ensureFresh();
      return { snapshot };
    }
    if (snapshot.page === "search") {
      const searchRootId = snapshot.searchRootId != null && roots.some((root) => root.id === snapshot.searchRootId)
        ? snapshot.searchRootId
        : null;
      return {
        snapshot: {
          ...snapshot,
          searchRootId,
          selectedRootId: searchRootId ?? (snapshot.selectedRootId != null && roots.some((root) => root.id === snapshot.selectedRootId) ? snapshot.selectedRootId : roots[0]?.id ?? null),
        },
      };
    }
    if (snapshot.page === "favorites") {
      const folders = await api.listFavoriteFolders();
      const selectedFavoriteFolderId = snapshot.selectedFavoriteFolderId != null
        && folders.some((folder) => folder.id === snapshot.selectedFavoriteFolderId)
        ? snapshot.selectedFavoriteFolderId
        : null;
      const favoriteNodes = selectedFavoriteFolderId != null
        ? await api.listFavoriteFolderNodes(selectedFavoriteFolderId)
        : null;
      return {
        snapshot: {
          ...snapshot,
          selectedFavoriteFolderId,
          favoriteNodes,
          scrollTop: selectedFavoriteFolderId == null && snapshot.selectedFavoriteFolderId != null ? 0 : snapshot.scrollTop,
        },
        favoriteFolders: folders,
      };
    }
    if (snapshot.page !== "library" || snapshot.selectedRootId == null) return { snapshot };
    const rootId = snapshot.selectedRootId;
    if (!roots.some((root) => root.id === rootId)) return { snapshot: withoutRemovedRoot(snapshot, rootId) };
    if (snapshot.detail) {
      try {
        const detail = await api.nodeDetail(snapshot.detail.node.id, snapshot.detail.node.workView);
        return { snapshot: { ...snapshot, detail, currentNode: detail.node } };
      } catch {
        const browseData = await api.browse(rootId, null);
        return { snapshot: { ...snapshot, browseData, currentNode: null, detail: null, scrollTop: 0 } };
      }
    }
    const parentNodeId = snapshot.currentNode?.id ?? null;
    try {
      const [browseData, currentNode] = await Promise.all([
        api.browse(rootId, parentNodeId),
        parentNodeId != null ? api.nodeDetail(parentNodeId).then((value) => value.node) : Promise.resolve(null),
      ]);
      return { snapshot: { ...snapshot, browseData, currentNode } };
    } catch (error) {
      if (parentNodeId == null) throw error;
      const browseData = await api.browse(rootId, null);
      return { snapshot: { ...snapshot, browseData, currentNode: null, detail: null, scrollTop: 0 } };
    }
  }, [recentActivity, roots]);

  const persistCollectionSort = useCallback((scope: CollectionSortScope, sort: CollectionSort, rollback: (value: CollectionSort) => void) => {
    const revision = ++sortSaveRevisions.current[scope];
    const sourceSectionKey = activeSectionKeyRef.current;
    const sourceSequence = historyTrail.current[historyCursor.current];
    currentSortPreferences.current = { ...currentSortPreferences.current, [scope]: sort };
    if (!desktopAvailable) return;
    sortSaveQueue.current = sortSaveQueue.current
      .catch(() => undefined)
      .then(async () => {
        try {
          const saved = await api.updateCollectionSortPreference(scope, sort);
          persistedSortPreferences.current = { ...persistedSortPreferences.current, [scope]: saved };
        } catch (error) {
          // An older failed request must never undo a newer A -> B -> A choice or
          // report an error for a preference that has already been superseded.
          if (sortSaveRevisions.current[scope] !== revision) return;
          const persisted = persistedSortPreferences.current[scope];
          currentSortPreferences.current = { ...currentSortPreferences.current, [scope]: persisted };
          if (activeSectionKeyRef.current === sourceSectionKey && displayedSortPreferences.current[scope] === sort) {
            displayedSortPreferences.current = { ...displayedSortPreferences.current, [scope]: persisted };
            rollback(persisted);
          }
          if (sourceSectionKey) {
            const sectionSnapshot = sectionSnapshots.current.get(sourceSectionKey);
            if (sectionSnapshot && snapshotSort(sectionSnapshot, scope) === sort) {
              sectionSnapshots.current.set(sourceSectionKey, withSnapshotSort(sectionSnapshot, scope, persisted));
            }
            const sourceSnapshot = navigationSnapshots.current.get(sourceSequence);
            if (sourceSnapshot && browsingSectionKey(sourceSnapshot) === sourceSectionKey && snapshotSort(sourceSnapshot, scope) === sort) {
              navigationSnapshots.current.set(sourceSequence, withSnapshotSort(sourceSnapshot, scope, persisted));
            }
          }
          toast(errorMessage(error), "error");
        }
      });
  }, [toast]);

  const changeAllSort = useCallback((sort: CollectionSort) => {
    setAllSort(sort);
    persistCollectionSort("all", sort, setAllSort);
  }, [persistCollectionSort]);

  const changeBrowseSort = useCallback((sort: CollectionSort) => {
    setBrowseSort(sort);
    persistCollectionSort("browse", sort, setBrowseSort);
  }, [persistCollectionSort]);

  const changeFavoriteSort = useCallback((sort: CollectionSort) => {
    setFavoriteSort(sort);
    persistCollectionSort("favorites", sort, setFavoriteSort);
  }, [persistCollectionSort]);

  const applyWorkbenchSortUpdate = (prefs: WorkbenchSortPreferences, update: WorkbenchSortUpdate): WorkbenchSortPreferences => {
    if (update.scope === "files") return { ...prefs, filesSort: update.sort, filesDescending: update.descending };
    if (update.scope === "gallery") return { ...prefs, gallerySort: update.sort, galleryDescending: update.descending };
    return { ...prefs, notesSort: update.sort };
  };

  const copyWorkbenchSortScope = (target: WorkbenchSortPreferences, source: WorkbenchSortPreferences, scope: WorkbenchSortUpdate["scope"]): WorkbenchSortPreferences => {
    if (scope === "files") return { ...target, filesSort: source.filesSort, filesDescending: source.filesDescending };
    if (scope === "gallery") return { ...target, gallerySort: source.gallerySort, galleryDescending: source.galleryDescending };
    return { ...target, notesSort: source.notesSort };
  };

  const changeWorkbenchSort = useCallback((update: WorkbenchSortUpdate) => {
    const scope = update.scope;
    const revision = ++workbenchSortSaveRevisions.current[scope];
    currentWorkbenchSort.current = applyWorkbenchSortUpdate(currentWorkbenchSort.current, update);
    setWorkbenchSort((current) => applyWorkbenchSortUpdate(current, update));
    if (update.scope === "gallery") {
      setWorkbenchLocation((current) => current.gallery ? { ...current, gallery: { ...current.gallery, sort: update.sort, descending: update.descending } } : current);
    }
    if (!desktopAvailable || typeof api.updateWorkbenchSortPreference !== "function") return;
    workbenchSortSaveQueue.current = workbenchSortSaveQueue.current
      .catch(() => undefined)
      .then(async () => {
        try {
          const saved = await api.updateWorkbenchSortPreference(update);
          persistedWorkbenchSort.current = copyWorkbenchSortScope(persistedWorkbenchSort.current, saved, scope);
        } catch (error) {
          if (workbenchSortSaveRevisions.current[scope] !== revision) return;
          const persisted = persistedWorkbenchSort.current;
          currentWorkbenchSort.current = copyWorkbenchSortScope(currentWorkbenchSort.current, persisted, scope);
          setWorkbenchSort((current) => copyWorkbenchSortScope(current, persisted, scope));
          toast(errorMessage(error), "error");
        }
      });
  }, [toast]);

  const patchNodeEverywhere = useCallback((nodeId: number, update: (node: MediaNode) => MediaNode, refreshGroups = true) => {
    detailMutationEpochRef.current += 1;
    setTidyRevision(v=>v+1);
    setAllResources((current) => {
      if (!current) return current;
      const nodes = patchNodeList(current.nodes, nodeId, update);
      const comicNodes=current.comicNodes?patchNodeList(current.comicNodes,nodeId,update):undefined;
      const bookLibraries=current.bookLibraries?.map(library=>({...library,catalogue:{...library.catalogue,directoryNodes:patchNodeList(library.catalogue.directoryNodes??[],nodeId,update),groups:library.catalogue.groups.map(group=>group.coverNode?.id===nodeId?{...group,coverNode:update(group.coverNode)}:group)}}));
      return nodes === current.nodes && comicNodes===current.comicNodes && !bookLibraries ? current : { ...current, nodes,comicNodes,bookLibraries };
    });
    setBrowseData((current) => {
      if (!current) return current;
      const nodes = patchNodeList(current.nodes, nodeId, update);
      return nodes === current.nodes ? current : { ...current, nodes };
    });
    recentActivity.update((current) => current?.some(entry => entry.node.id === nodeId)
      ? current.map(entry => entry.node.id === nodeId ? {...entry, node: update(entry.node)} : entry)
      : current);
    setFavoriteNodes((current) => current ? patchNodeList(current, nodeId, update) : current);
    setCurrentNode((current) => current?.id === nodeId ? update(current) : current);
    setBangumiNode((current) => current?.id === nodeId ? update(current) : current);
    setDetail((current) => {
      if (!current) return current;
      const node = current.node.id === nodeId ? update(current.node) : current.node;
      const children = patchNodeList(current.children, nodeId, update);
      if (node === current.node && children === current.children) return current;
      return { ...current, node, children, binding: node.id === nodeId ? node.binding ?? null : current.binding };
    });
    for (const [sequence, snapshot] of navigationSnapshots.current) {
      const patched = patchNavigationSnapshot(snapshot, nodeId, update);
      if (patched !== snapshot) navigationSnapshots.current.set(sequence, patched);
    }
    for (const cache of [sectionSnapshots.current,sectionTopSnapshots.current]) for (const [key, snapshot] of cache) {
      const patched = patchNavigationSnapshot(snapshot, nodeId, update);
      if (patched !== snapshot) cache.set(key, patched);
    }
    // A binding can split or join a work. Recompute that projection while keeping the ordinary
    // source-node patch path (including exact cover revisions) intact.
    if (refreshGroups) refreshWorkGroupsRef.current(nodeId);
  }, [recentActivity]);

  const changeEditMode = useCallback((active: boolean) => {
    setEditMode(active);
    setBatchContext(null);
    setBatchTagsOpen(false);
    setFavoriteAssignmentNodeIds([]);
    if (!active) setSelectedNodeIds(new Set());
  }, []);

  const toggleNodeSelection = useCallback((node: MediaNode) => {
    setSelectedNodeIds((current) => {
      const next = new Set(current);
      if (next.has(node.id)) next.delete(node.id); else next.add(node.id);
      return next;
    });
  }, []);

  const selectNodeIds = useCallback((nodeIds: number[]) => {
    setSelectedNodeIds((current) => new Set([...current, ...nodeIds]));
  }, []);

  const clearNodeSelection = useCallback(() => setSelectedNodeIds(new Set()), []);

  const openNodeMenu = useCallback((event: React.MouseEvent, node: MediaNode) => {
    if (editMode) {
      setSelectedNodeIds((current) => current.has(node.id) ? current : new Set([...current, node.id]));
      setBatchContext({ ...menuPoint(event) });
      return;
    }
    setContext({ node, ...menuPoint(event) });
  }, [editMode]);

  const openBatchMenu = useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    setBatchContext({ x: bounds.right, y: bounds.bottom + 4 });
  }, []);

  useEffect(() => {
    setEditMode(false);
    setSelectedNodeIds(new Set());
    setBatchContext(null);
    setBatchTagsOpen(false);
    setFavoriteAssignmentNodeIds([]);
  }, [currentNode?.id, detail?.node.id, page, selectedFavoriteFolderId, selectedRootId]);

  const loadRoots = useCallback(async (preferredRootId?: number | null) => {
    if (!desktopAvailable) return [] as LibraryRoot[];
    const requestGeneration = ++rootsLoadGeneration.current;
    const nextRoots = await api.listRoots();
    if (requestGeneration !== rootsLoadGeneration.current) return nextRoots;
    setRoots(nextRoots);
    setSelectedRootId((current) => {
      const candidate = preferredRootId ?? current;
      return nextRoots.some((root) => root.id === candidate) ? candidate : nextRoots[0]?.id ?? null;
    });
    return nextRoots;
  }, []);

  const loadAllResources = useCallback(async () => {
    if (!desktopAvailable) return null;
    const requestGeneration = ++allResourcesLoadGeneration.current;
    setAllResourcesLoading(true);
    try {
      const result = await api.allResources();
      if (requestGeneration === allResourcesLoadGeneration.current) setAllResources(result);
      return result;
    } catch (error) {
      if (requestGeneration !== allResourcesLoadGeneration.current) return null;
      throw error;
    } finally {
      if (requestGeneration === allResourcesLoadGeneration.current) setAllResourcesLoading(false);
    }
  }, []);

  const loadRecentlyWatched = useCallback(() => recentActivity.refresh(), [recentActivity]);

  useEffect(() => {
    const invalidate = () => {
      detailMutationEpochRef.current += 1;
      recentActivity.invalidate();
    };
    window.addEventListener('m2shelf-progress-changed', invalidate);
    return () => window.removeEventListener('m2shelf-progress-changed', invalidate);
  }, [recentActivity]);

  useEffect(() => {
    // Optional work starts only after the committed main window is visible.
    // A failed idle attempt is retried by navigation or a later real mutation.
    if (!desktopAvailable || !mainWindowShown || rootsLoading || allResourcesLoading || contentLoading
      || scan || matchBusy || bootstrap?.updateRecoveryNotice || recentSnapshot.fresh
      || recentIdleAttempt.current === recentSnapshot.revision) return;
    let idle: number | undefined;
    const prepare = () => {
      if (recentActivity.getSnapshot().revision !== recentSnapshot.revision) return;
      recentIdleAttempt.current = recentSnapshot.revision;
      void recentActivity.ensureFresh().catch(() => undefined);
    };
    const timer = window.setTimeout(() => {
      if (window.requestIdleCallback) idle = window.requestIdleCallback(prepare);
      else prepare();
    }, 120);
    return () => {
      window.clearTimeout(timer);
      if (idle !== undefined) window.cancelIdleCallback(idle);
    };
  }, [allResourcesLoading, bootstrap?.updateRecoveryNotice, contentLoading, mainWindowShown, matchBusy, recentActivity, recentSnapshot.fresh, recentSnapshot.revision, rootsLoading, scan]);

  const loadFavoriteFolders = useCallback(async () => {
    if (!desktopAvailable) return [] as FavoriteFolder[];
    const requestGeneration = ++favoriteFoldersLoadGeneration.current;
    const loadingRequest = beginFavoritesLoading();
    try {
      const result = await api.listFavoriteFolders();
      if (requestGeneration === favoriteFoldersLoadGeneration.current) {
        setFavoriteFolders(result);
        setSelectedFavoriteFolderId((current) => current != null && result.some((folder) => folder.id === current) ? current : null);
      }
      return result;
    } catch (error) {
      if (requestGeneration !== favoriteFoldersLoadGeneration.current) return [] as FavoriteFolder[];
      throw error;
    } finally {
      endFavoritesLoading(loadingRequest);
    }
  }, [beginFavoritesLoading, endFavoritesLoading]);

  const loadFavoriteFolderNodes = useCallback(async (folderId: number) => {
    if (!desktopAvailable) return [] as MediaNode[];
    const requestGeneration = ++favoriteNodesLoadGeneration.current;
    const loadingRequest = beginFavoritesLoading();
    try {
      const result = await api.listFavoriteFolderNodes(folderId);
      if (requestGeneration === favoriteNodesLoadGeneration.current) setFavoriteNodes(result);
      return result;
    } catch (error) {
      if (requestGeneration !== favoriteNodesLoadGeneration.current) return [] as MediaNode[];
      throw error;
    } finally {
      endFavoritesLoading(loadingRequest);
    }
  }, [beginFavoritesLoading, endFavoritesLoading]);

  useEffect(() => {
    let active = true;
    if (!desktopAvailable) {
      setRootsLoading(false);
      setInitialized(true);
      return;
    }
    const settingsPromise = loadSettings();
    const bootstrapPromise = api.bootstrap();
    // Recovery notices are durable until explicit acknowledgement. Store bootstrap as soon as it
    // resolves so an unrelated index/settings request cannot suppress the warning.
    void bootstrapPromise.then(
      (app) => { if (active) setBootstrap(app); },
      () => undefined,
    );
    // Prepare appearance independently while the hidden window hydrates the initial catalogue.
    void settingsPromise.then(
      (settings) => {
        if (!active) return;
        setViewMode(settings.defaultViewMode === "LIST" ? "list" : "grid");
        setStartupPresentationReady(true);
      },
      () => {
        if (active) setStartupPresentationReady(true);
      },
    );
    const rootsGeneration = ++rootsLoadGeneration.current;
    const initialSortRevisions = { ...sortSaveRevisions.current };
    const initialWorkbenchSortRevisions = { ...workbenchSortSaveRevisions.current };
    const workbenchSortPromise = typeof api.getWorkbenchSortPreferences === "function"
      ? api.getWorkbenchSortPreferences().catch(() => DEFAULT_WORKBENCH_SORT_PREFERENCES)
      : Promise.resolve(DEFAULT_WORKBENCH_SORT_PREFERENCES);
    void Promise.all([bootstrapPromise, api.listRoots(), settingsPromise, api.getCollectionSortPreferences(), api.scanStatus(), workbenchSortPromise])
      .then(([_app, nextRoots, _settings, sortPreferences, activeScan, workbenchSortPreferences]) => {
        if (!active) return;
        if (rootsGeneration === rootsLoadGeneration.current) {
          setRoots(nextRoots);
          setSelectedRootId(nextRoots[0]?.id ?? null);
        }
        // A late bootstrap response must not undo a newer sort edit.
        for (const scope of ["all", "browse", "favorites"] as const) {
          if (sortSaveRevisions.current[scope] !== initialSortRevisions[scope]) continue;
          persistedSortPreferences.current[scope] = sortPreferences[scope];
          currentSortPreferences.current[scope] = sortPreferences[scope];
          if (scope === "all") setAllSort(sortPreferences[scope]);
          else if (scope === "browse") setBrowseSort(sortPreferences[scope]);
          else setFavoriteSort(sortPreferences[scope]);
        }
        for (const scope of ["files", "gallery", "notes"] as const) {
          if (workbenchSortSaveRevisions.current[scope] !== initialWorkbenchSortRevisions[scope]) continue;
          persistedWorkbenchSort.current = copyWorkbenchSortScope(persistedWorkbenchSort.current, workbenchSortPreferences, scope);
          currentWorkbenchSort.current = copyWorkbenchSortScope(currentWorkbenchSort.current, workbenchSortPreferences, scope);
          setWorkbenchSort((current) => copyWorkbenchSortScope(current, workbenchSortPreferences, scope));
        }
        if (activeScan?.status === "RUNNING" || activeScan?.status === "CANCELLING") setScan(activeScan);
      })
      .catch((error) => active && toast(t("app.initializationFailed", { error: errorMessage(error) }), "error"))
      .finally(() => { if (active) { setRootsLoading(false); setInitialized(true); } });
    return () => { active = false; };
  // Bootstrap runs once for this app mount; the initial error uses the startup locale.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setLanguage, toast]);

  useEffect(() => {
    if (!desktopAvailable || allResourcesLoadGeneration.current > 0) return;
    void loadAllResources().catch(error => toast(errorMessage(error), "error"));
  }, [loadAllResources, toast]);

  useEffect(() => {
    if (!desktopAvailable || !initialized || !mainWindowShown || allResourcesLoading || !bootstrap || !autoCheckUpdates || bootstrap.updateRecoveryNotice || autoUpdateCheckStarted.current) return;
    const timer = window.setTimeout(() => {
      if (autoUpdateCheckStarted.current) return;
      autoUpdateCheckStarted.current = true;
      void checkForUpdate(false);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [autoCheckUpdates, bootstrap, checkForUpdate, initialized, mainWindowShown, allResourcesLoading]);

  const refreshCurrent = useCallback(async () => {
    if (!desktopAvailable) return;
    const refreshGeneration = ++currentRefreshGeneration.current;
    const sourceNavigationGeneration = navigationGeneration.current;
    const isCurrentRefresh = () => refreshGeneration === currentRefreshGeneration.current
      && sourceNavigationGeneration === navigationGeneration.current;
    if (page === "recent") {
      await loadRecentlyWatched();
      return;
    }
    if (page === "all") {
      await loadAllResources();
      return;
    }
    if (page === "favorites") {
      invalidateFavoritesLoads();
      await Promise.all([
        loadFavoriteFolders(),
        selectedFavoriteFolderId != null ? loadFavoriteFolderNodes(selectedFavoriteFolderId) : Promise.resolve([] as MediaNode[]),
      ]);
      return;
    }
    if (!selectedRootId || page !== "library") return;
    try {
      if (detail) {
        const next = await api.nodeDetail(detail.node.id, detail.node.workView);
        if (!isCurrentRefresh()) return;
        setDetail(next);
        setCurrentNode(next.node);
        return;
      }
      const rootId = currentNode?.libraryRootId ?? selectedRootId;
      const [next, refreshedNode] = await Promise.all([
        api.browse(rootId, currentNode?.id ?? null),
        currentNode ? api.nodeDetail(currentNode.id).then((value) => value.node) : Promise.resolve(null),
      ]);
      if (!isCurrentRefresh()) return;
      setBrowseData(next);
      if (refreshedNode) setCurrentNode(refreshedNode);
    } catch (error) {
      if (!isUnavailableNodeError(error)) throw error;
      if (!isCurrentRefresh()) return;
      const next = await api.browse(selectedRootId, null);
      if (!isCurrentRefresh()) return;
      setDetail(null);
      setCurrentNode(null);
      setBrowseData(next);
    }
  }, [currentNode, detail, invalidateFavoritesLoads, loadAllResources, loadFavoriteFolderNodes, loadFavoriteFolders, loadRecentlyWatched, page, selectedFavoriteFolderId, selectedRootId]);

  const refreshCurrentAndAllResources = useCallback(async () => {
    recentActivity.invalidate();
    window.dispatchEvent(new Event('m2shelf-progress-changed'));
    setTidyRevision(v=>v+1);
    await Promise.all([
      refreshCurrent(),
      page === "all" ? Promise.resolve(null) : loadAllResources(),
    ]);
  }, [loadAllResources, page, recentActivity, refreshCurrent]);

  refreshWorkGroupsRef.current = (nodeId) => {
    void Promise.all([
      loadAllResources(),
      detail?.workSources?.some((source) => source.id === nodeId) ? refreshCurrent() : Promise.resolve(),
    ]).catch((error) => toast(errorMessage(error), "error"));
  };

  const handleScanProgress = useCallback((progress: ScanProgress) => {
    if (!finishedScanIds.current.has(progress.scanId)) {
      setScan((current) => progress.background && current?.scanId === progress.scanId ? current : progress);
    }
  }, []);

  const handleScanFinished = useCallback((progress: ScanProgress) => {
    const finishedIds = finishedScanIds.current;
    if (finishedIds.has(progress.scanId)) return;
    finishedIds.add(progress.scanId);
    if (finishedIds.size > 32) {
      const oldest = finishedIds.values().next().value;
      if (oldest) finishedIds.delete(oldest);
    }
    setScan((current) => current?.scanId === progress.scanId ? null : current);
    if (progress.background && progress.libraryChanged !== true) {
      void loadRoots(selectedRootId).catch(() => undefined);
      return;
    }
    window.dispatchEvent(new Event('m2shelf-progress-changed'));
    const matchOnly = matchOnlyScanIds.current.delete(progress.scanId)
      || (progress.foldersScanned === 0 && progress.videosFound === 0 && progress.phase === "AUTO_MATCHING");
    const labels: Record<string, string> = { COMPLETED: t("app.scanCompleted"), CANCELLED: t("app.scanCancelled"), FAILED: t("app.scanFailed") };
    const summaryKey=progress.comicBooksFound&&progress.videosFound?'comic.scanMixedSummary':progress.comicBooksFound||(!progress.videosFound&&['COMIC','EBOOK','DOUJIN','ARTBOOK'].includes(roots.find(root=>root.id===progress.rootId)?.mediaKind??'VIDEO'))?'comic.scanSummary':'app.scanSummary';
    const summary = matchOnly ? t(progress.status === "CANCELLED" ? "app.matchCancelled" : progress.status === "FAILED" ? "app.matchFailed" : "app.matchCompleted") : t(summaryKey, {
      status: labels[progress.status] ?? t("app.scanEnded"),
      videos: number(progress.videosFound),
      books: number(progress.comicBooksFound??0),
      errors: progress.errors ? t("app.scanErrorsSuffix", { count: number(progress.errors) }) : "",
    });
    const unmatched = progress.autoMatchUnmatched + (progress.autoMatchPending ?? 0);
    const hasAutoMatchSummary = progress.autoMatchMatched > 0 || unmatched > 0 || progress.autoMatchErrors > 0;
    const autoMatchSummary = hasAutoMatchSummary ? t("app.scanAutoMatchSummary", {
      matched: number(progress.autoMatchMatched),
      unmatched: number(unmatched),
      errors: number(progress.autoMatchErrors),
    }) : null;
    const completionMessage = autoMatchSummary ? `${summary} · ${autoMatchSummary}` : summary;
    if (!progress.background) toast(progress.status === "COMPLETED" ? `${completionMessage} · ${t("poster.scanNotice")}` : completionMessage, progress.status === "FAILED" ? "error" : "success");
    void Promise.all([
      loadRoots(selectedRootId),
      refreshCurrent(),
      page === "all" ? Promise.resolve(null) : loadAllResources(),
      page === "recent" ? Promise.resolve([]) : loadRecentlyWatched(),
    ]).catch((error) => { if (!progress.background) toast(errorMessage(error), "error"); });
  }, [loadAllResources, loadRecentlyWatched, loadRoots, number, page, refreshCurrent, roots, selectedRootId, t, toast]);

  const scanProgressHandlerRef = useRef(handleScanProgress);
  const scanFinishedHandlerRef = useRef(handleScanFinished);
  scanProgressHandlerRef.current = handleScanProgress;
  scanFinishedHandlerRef.current = handleScanFinished;

  useEffect(() => {
    if (!desktopAvailable) return;
    let disposed = false;
    const unlisteners: Array<() => void> = [];
    const attach = async (registration: Promise<() => void>, eventName: string) => {
      try {
        const unlisten = await registration;
        if (disposed) unlisten();
        else unlisteners.push(unlisten);
      } catch (error) {
        if (!disposed) console.error(`failed to subscribe to ${eventName}`, error);
      }
    };
    // Register once for the app lifetime. Latest-handler refs avoid dependency-driven listener
    // churn, while `disposed` closes the async registration/cleanup gap used by StrictMode.
    void Promise.all([
      attach(onScanProgress((progress) => scanProgressHandlerRef.current(progress)), "scan-progress"),
      attach(onScanFinished((progress) => scanFinishedHandlerRef.current(progress)), "scan-completed"),
    ]).then(async () => {
      if (disposed) return;
      // A short scan can finish while the two native listeners are still registering. The native
      // control retains its terminal snapshot, so reconcile once after both subscriptions settle.
      const current = await api.scanStatus();
      if (disposed) return;
      setScanListenersReady(true);
      if (current == null) return;
      if (current.status === "RUNNING" || current.status === "CANCELLING") {
        scanProgressHandlerRef.current(current);
      } else if (!finishedScanIds.current.has(current.scanId)) {
        scanFinishedHandlerRef.current(current);
      }
    }).catch((error) => {
      if (!disposed) console.error("failed to reconcile scan listeners", error);
    });
    return () => {
      disposed = true;
      unlisteners.splice(0).forEach((unlisten) => unlisten());
    };
  }, []);

  const selectRoot = useCallback(async (rootId: number, recordHistory = true, destination?:BookDestination, direction: NavigationDirection = 'section'): Promise<void> => {
    if (deferNoteNavigation(() => void selectRoot(rootId, recordHistory, destination, direction))) return;
    const returnSnapshot = recordHistory ? captureNavigation() : null;
    const requestGeneration = ++navigationGeneration.current;
    invalidateFavoritesLoads();
    setContentLoading(true);
    try {
      const next = await api.browse(rootId, null);
      if (requestGeneration !== navigationGeneration.current) return;
      if (deferNoteNavigation(() => void selectRoot(rootId, recordHistory, destination, direction))) return;
      if (returnSnapshot) rememberNavigation(returnSnapshot, direction);
      else setNavDirection(direction);
      if(destination)window.history.replaceState({...window.history.state,smartMixed:{root:rootId,destination,depth:1,scrollTop:0}},'');
      setPage("library");setSectionKey(`library:${rootId}`);
      setSelectedRootId(rootId);
      setDetail(null);
      setCurrentNode(null);
      setBrowseData(next);
      setBrowseFilter("");
      setBrowseTagFilterId(null);
      setBrowseSort(currentSortPreferences.current.browse);
      queueScroll(0);
    }
    catch (error) {
      if (requestGeneration !== navigationGeneration.current) return;
      setBrowseData(null);
      toast(errorMessage(error), "error");
    }
    finally {
      if (requestGeneration === navigationGeneration.current) setContentLoading(false);
    }
  }, [deferNoteNavigation, captureNavigation, invalidateFavoritesLoads, queueScroll, rememberNavigation, toast]);

  const seekPreviousNavigation=useCallback((matches:(snapshot:NavigationSnapshot)=>boolean)=>{
    if(historySeek.current!==null)return true;
    for(let index=historyCursor.current-1;index>=0;index--){
      const sequence=historyTrail.current[index],snapshot=navigationSnapshots.current.get(sequence);
      if(snapshot&&matches(snapshot)){
        historySeek.current=sequence;
        window.history.back();return true;
      }
    }
    return false;
  },[]);

  const navigateRootSection = useCallback((rootId: number): void => {
    if (deferNoteNavigation(() => navigateRootSection(rootId))) return;
    const current = captureNavigation();
    const targetKey: BrowsingSectionKey = `library:${rootId}`;
    if (browsingSectionKey(current) === targetKey) {
      navigationGeneration.current++;
      invalidateFavoritesLoads();
      setContentLoading(false);
      if(!isSectionTop(current)&&!seekPreviousNavigation(snapshot=>snapshot.sectionKey===targetKey&&isSectionTop(snapshot)))void selectRoot(rootId,false);
      return;
    }
    const previous = sectionSnapshots.current.get(targetKey);
    if (!previous) {
      void selectRoot(rootId);
      return;
    }
    const requestGeneration = ++navigationGeneration.current;
    invalidateFavoritesLoads();
    setContentLoading(false);
    // Keep the real source page mounted until the cached destination has fresh
    // indexed rows. A cancelled request therefore cannot overwrite the saved
    // destination with a transient null/zero-scroll state.
    void hydrateNavigationSnapshot(previous)
      .then(({ snapshot }) => {
        if (requestGeneration !== navigationGeneration.current) return;
        if (deferNoteNavigation(() => navigateRootSection(rootId))) return;
        rememberNavigation(captureNavigationRef.current());
        sectionSnapshots.current.set(targetKey, snapshot);
        restoreSectionNavigation(snapshot);
      })
      .catch((error) => {
        if (requestGeneration === navigationGeneration.current) toast(errorMessage(error), "error");
      });
  }, [deferNoteNavigation, captureNavigation, hydrateNavigationSnapshot, invalidateFavoritesLoads, rememberNavigation, restoreSectionNavigation, seekPreviousNavigation, selectRoot, toast]);

  const navigate = useCallback((next: AppPage): void => {
    if (deferNoteNavigation(() => navigate(next))) return;
    if(next==='library')return;
    const current=captureNavigation(),targetKey:BrowsingSectionKey=next;
    const requestGeneration=++navigationGeneration.current;
    invalidateFavoritesLoads();setContentLoading(false);
    if(current.sectionKey===targetKey){
      if(isSectionTop(current))return;
      if(seekPreviousNavigation(snapshot=>snapshot.sectionKey===targetKey&&isSectionTop(snapshot)))return;
      if(next==='organize'&&current.page==='organize'){
        setWorkbenchLocation(value=>({...value,workspace:{...value.workspace,relativeDir:''}}));queueScroll(0);return;
      }
      const top=sectionTopSnapshots.current.get(targetKey);
      if(top)restoreSectionNavigation(top);
      return;
    }
    const previous=sectionSnapshots.current.get(targetKey);
    const commit=(snapshot?:NavigationSnapshot,folders?:FavoriteFolder[]):void=>{
      if(requestGeneration!==navigationGeneration.current)return;
      if(deferNoteNavigation(()=>commit(snapshot,folders)))return;
      rememberNavigation(captureNavigationRef.current(),'section');
      if(folders)setFavoriteFolders(folders);
      if(snapshot){sectionSnapshots.current.set(targetKey,snapshot);restoreSectionNavigation(snapshot);return;}
      setSectionKey(targetKey);setPage(next);setReaderBookId(null);setDetail(null);setCurrentNode(null);setDetailViewState({});queueScroll(0);
      if(next==='favorites'){setSelectedFavoriteFolderId(null);setFavoriteNodes(null);setFavoriteFilter('');void loadFavoriteFolders().catch(error=>toast(errorMessage(error),'error'));}
      if(next==='search'){setSearchQuery('');setSearchRootId(null);}
      if(next==='all')void loadAllResources().catch(error=>toast(errorMessage(error),'error'));
    };
    if(previous){
      if(!previous.detail&&['all','settings','organize'].includes(previous.page)){commit(previous);return;}
      const epoch=detailMutationEpochRef.current;
      void hydrateNavigationSnapshot(previous).then(async result=>{
        // Mutations completed while fetching cannot be overwritten by that older snapshot.
        if(epoch!==detailMutationEpochRef.current)result=await hydrateNavigationSnapshot(previous);
        commit(result.snapshot,result.favoriteFolders);
      }).catch(error=>{if(requestGeneration===navigationGeneration.current)toast(errorMessage(error),'error');});
    }else if(next==='recent'){
      void recentActivity.ensureFresh().then(()=>commit()).catch(error=>{if(requestGeneration===navigationGeneration.current)toast(errorMessage(error),'error');});
    }else commit();
  },[deferNoteNavigation,captureNavigation,hydrateNavigationSnapshot,invalidateFavoritesLoads,loadAllResources,loadFavoriteFolders,recentActivity,queueScroll,rememberNavigation,restoreSectionNavigation,seekPreviousNavigation,toast]);

  const changeWorkbenchLocation=useCallback((next:WorkbenchLocation,mode:'push'|'replace'|'parent'='push')=>{
    const current=captureNavigationRef.current();
    if(JSON.stringify(current.workbenchLocation)===JSON.stringify(next))return;
    if(current.page==='organize'&&mode!=='replace'){
      if(mode==='parent'){
        if(seekPreviousNavigation(previous=>previous.page==='organize'&&previous.workbenchLocation.view==='files'
          &&previous.workbenchLocation.workspace.folderId===next.workspace.folderId&&previous.workbenchLocation.workspace.relativeDir===next.workspace.relativeDir))return;
        // A location reached without a recorded ancestor is replaced in place, never pushed as Back.
      }else rememberNavigation(current,'forward');
      queueScroll(0);
    }
    setWorkbenchLocation(next);
  },[queueScroll,rememberNavigation,seekPreviousNavigation]);

  useEffect(() => {
    const open = (event: Event) => {
      const link = (event as CustomEvent<StudioLink>).detail;
      if (link && page !== 'organize') navigate('organize');
    };
    window.addEventListener('m2shelf-open-studio', open);
    return () => window.removeEventListener('m2shelf-open-studio', open);
  }, [navigate, page]);

  // Activate the native Windows directory watcher only while the Workbench is open.
  useEffect(() => {
    if (!desktopAvailable || !initialized || typeof api.setWorkbenchWatchActive !== 'function') return;
    const active = page === 'organize';
    void api.setWorkbenchWatchActive(active).catch(() => undefined);
    return () => {
      if (active) void api.setWorkbenchWatchActive(false).catch(() => undefined);
    };
  }, [initialized, page]);

  // Preserve the active location across an explicit WebView reload without changing cold-start behavior.
  const reloadStateRef = useRef<SavedReloadLocation>({ page, sectionKey, selectedRootId, workbenchLocation });
  reloadStateRef.current = { page, sectionKey, selectedRootId, workbenchLocation };
  useEffect(() => {
    const persist = () => {
      saveReloadLocation(reloadStateRef.current);
    };
    window.addEventListener('beforeunload', persist);
    return () => window.removeEventListener('beforeunload', persist);
  }, []);

  const reloadRestoredRef = useRef(false);
  useEffect(() => {
    if (!initialized || rootsLoading || reloadRestoredRef.current) return;
    reloadRestoredRef.current = true;
    if (desktopAvailable && roots.length === 0) return;
    const saved = consumeReloadLocation();
    if (!saved || saved.page === 'all') return;
    if (saved.page === 'organize') {
      visitedWorkbench.current = true;
      setWorkbenchLocation(saved.workbenchLocation);
      setSectionKey('organize');
      setPage('organize');
      return;
    }
    if (saved.page === 'library') {
      if (saved.selectedRootId != null && roots.some(r => r.id === saved.selectedRootId)) {
        void selectRoot(saved.selectedRootId, false);
      }
      return;
    }
    if (saved.page === 'settings') {
      visitedSettings.current = true;
      setSectionKey('settings');
      setPage('settings');
      return;
    }
    if (saved.page === 'favorites') {
      setSectionKey('favorites');
      setPage('favorites');
      void loadFavoriteFolders().catch(() => undefined);
      return;
    }
    if (saved.page === 'recent') {
      setSectionKey('recent');
      setPage('recent');
      void recentActivity.ensureFresh().catch(() => undefined);
      return;
    }
    if (saved.page === 'search') {
      setSectionKey('search');
      setPage('search');
    }
  }, [initialized, loadFavoriteFolders, recentActivity, roots, rootsLoading, selectRoot]);

  const openFavoriteFolder = useCallback(async (folderId: number): Promise<void> => {
    if (deferNoteNavigation(() => void openFavoriteFolder(folderId))) return;
    const returnSnapshot = captureNavigation();
    const requestGeneration = ++navigationGeneration.current;
    invalidateFavoritesLoads();
    const nodesRequestGeneration = ++favoriteNodesLoadGeneration.current;
    const loadingRequest = beginFavoritesLoading();
    try {
      const nodes = await api.listFavoriteFolderNodes(folderId);
      if (requestGeneration !== navigationGeneration.current || nodesRequestGeneration !== favoriteNodesLoadGeneration.current) return;
      if (deferNoteNavigation(() => void openFavoriteFolder(folderId))) return;
      rememberNavigation(returnSnapshot);
      setPage("favorites");
      setSelectedFavoriteFolderId(folderId);
      setFavoriteNodes(nodes);
      setFavoriteFilter("");
      setFavoriteSort(currentSortPreferences.current.favorites);
      queueScroll(0);
    } catch (error) {
      if (requestGeneration === navigationGeneration.current && nodesRequestGeneration === favoriteNodesLoadGeneration.current) toast(errorMessage(error), "error");
    } finally {
      endFavoritesLoading(loadingRequest);
    }
  }, [deferNoteNavigation, beginFavoritesLoading, captureNavigation, endFavoritesLoading, invalidateFavoritesLoads, queueScroll, rememberNavigation, toast]);

  useEffect(() => {
    if (initialized && desktopAvailable && selectedRootId && page === "library" && !detail && !browseData && !contentLoading) void selectRoot(selectedRootId, false);
  }, [browseData, contentLoading, detail, initialized, page, selectRoot, selectedRootId]);

  useEffect(() => {
    if (initialized && desktopAvailable && mainWindowShown && page === "all" && !allResources && !allResourcesLoading && allResourcesLoadGeneration.current === 0) {
      void loadAllResources().catch((error) => toast(errorMessage(error), "error"));
    }
  }, [allResources, allResourcesLoading, initialized, mainWindowShown, loadAllResources, page, toast]);

  const openNode = useCallback(async (node: MediaNode): Promise<void> => {
    if (deferNoteNavigation(() => void openNode(node))) return;
    const returnSnapshot = captureNavigation();
    const opensDetail = node.nodeType === "WORK" || node.nodeType === "AUTO_WORK" || node.nodeType === "CONTAINER";
    const requestGeneration = ++navigationGeneration.current;
    invalidateFavoritesLoads();
    setContentLoading(true);
    try {
      if (opensDetail) {
        const next = await api.nodeDetail(node.id, node.workView);
        if (requestGeneration !== navigationGeneration.current) return;
        if (deferNoteNavigation(() => void openNode(node))) return;
        rememberNavigation(returnSnapshot);
        setPage("library");
        setSelectedRootId(node.libraryRootId);
        setDetail(next); setCurrentNode(next.node);
        setDetailViewState({});
      } else {
        const next = await api.browse(node.libraryRootId, node.id);
        if (requestGeneration !== navigationGeneration.current) return;
        if (deferNoteNavigation(() => void openNode(node))) return;
        rememberNavigation(returnSnapshot);
        setPage("library");
        setSelectedRootId(node.libraryRootId);
        setBrowseData(next); setCurrentNode(node); setDetail(null); setDetailViewState({});
        setBrowseFilter("");
        setBrowseTagFilterId(null);
        setBrowseSort(currentSortPreferences.current.browse);
      }
      queueScroll(0);
    } catch (error) {
      if (requestGeneration === navigationGeneration.current) toast(errorMessage(error), "error");
    }
    finally {
      if (requestGeneration === navigationGeneration.current) setContentLoading(false);
    }
  }, [deferNoteNavigation, captureNavigation, invalidateFavoritesLoads, queueScroll, rememberNavigation, toast]);

  useEffect(() => {
    let wikiGen = 0;
    let timestampGen = 0;
    const onWikiLink = (event: Event) => {
      const target = (event as CustomEvent<{ target?: string }>).detail?.target?.trim();
      if (!target) return;
      const token = ++wikiGen;
      void (async () => {
        try {
          const hits = await api.search(target);
          if (token !== wikiGen) return;
          const lower = target.toLocaleLowerCase(language);
          const exact = hits.find(
            h => h.kind === 'NODE' && (nodeDisplayTitle(h.node, language).toLocaleLowerCase(language) === lower || h.node.displayName.toLocaleLowerCase(language) === lower || h.node.folderName.toLocaleLowerCase(language) === lower),
          );
          const picked = exact ?? hits.find(h => h.kind === 'NODE') ?? hits[0];
          if (picked?.node) {
            await openNode(picked.node);
          } else {
            toast(t('note.wikiLinkNotFound', { title: target }), 'info');
          }
        } catch (error) {
          if (token === wikiGen) toast(errorMessage(error), 'error');
        }
      })();
    };
    const onTimestamp = (event: Event) => {
      const payload = (event as CustomEvent<{ seconds?: number; nodeId?: number | null; body?: string }>).detail;
      const seconds = payload?.seconds;
      if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return;
      const token = ++timestampGen;
      void (async () => {
        try {
          let targetNodeId = payload?.nodeId ?? null;
          if (!targetNodeId && payload?.body) {
            const links = extractWikiLinks(payload.body);
            for (const title of links) {
              const hits = await api.search(title);
              if (token !== timestampGen) return;
              const found = hits.find(h => h.kind === 'NODE' && (h.node.totalVideoCount ?? 0) > 0);
              if (found) {
                targetNodeId = found.node.id;
                break;
              }
            }
          }
          if (!targetNodeId && detail?.node && (detail.mediaFiles.length > 0 || (detail.nestedMediaFiles?.length ?? 0) > 0)) {
            targetNodeId = detail.node.id;
          }
          if (!targetNodeId) {
            toast(t('note.timestampNoVideo'), 'info');
            return;
          }
          const loaded = detail?.node.id === targetNodeId ? detail : await api.nodeDetail(targetNodeId);
          if (token !== timestampGen) return;
          const sections = new Map(loaded.videoSections?.map(entry => [entry.fileId, entry.section]));
          const allFiles = [
            ...loaded.mediaFiles,
            ...(loaded.nestedMediaFiles?.map(entry => entry.file) ?? []),
          ];
          const firstFile = allFiles.find(file => (sections.get(file.id) ?? 'MAIN') === 'MAIN') ?? allFiles[0];
          if (!firstFile) {
            toast(t('note.timestampNoVideo'), 'info');
            return;
          }
          await api.playMedia(firstFile.id, seconds);
        } catch (error) {
          if (token === timestampGen) toast(errorMessage(error), 'error');
        }
      })();
    };
    window.addEventListener('m2shelf:open-wikilink', onWikiLink);
    window.addEventListener('m2shelf:jump-timestamp', onTimestamp);
    return () => {
      wikiGen++;
      timestampGen++;
      window.removeEventListener('m2shelf:open-wikilink', onWikiLink);
      window.removeEventListener('m2shelf:jump-timestamp', onTimestamp);
    };
  }, [detail, language, openNode, t, toast]);

  const openBreadcrumb = useCallback(async (nodeId: number, recordHistory = true) => {
    const returnSnapshot = recordHistory ? captureNavigation() : null;
    const requestGeneration = ++navigationGeneration.current;
    invalidateFavoritesLoads();
    setContentLoading(true);
    try {
      const nextDetail = await api.nodeDetail(nodeId);
      if (requestGeneration !== navigationGeneration.current) return;
      const opensDetail = nextDetail.node.nodeType === "WORK" || nextDetail.node.nodeType === "AUTO_WORK" || nextDetail.node.nodeType === "CONTAINER";
      const nextBrowse = opensDetail ? null : await api.browse(nextDetail.node.libraryRootId, nodeId);
      if (requestGeneration !== navigationGeneration.current) return;
      if (returnSnapshot) rememberNavigation(returnSnapshot, 'backward');
      else setNavDirection('backward');
      setSelectedRootId(nextDetail.node.libraryRootId);
      if (opensDetail) {
        setDetail(nextDetail); setCurrentNode(nextDetail.node); setDetailViewState({});
      } else {
        setBrowseData(nextBrowse); setCurrentNode(nextDetail.node); setDetail(null); setDetailViewState({});
        setBrowseFilter("");
        setBrowseTagFilterId(null);
        setBrowseSort(currentSortPreferences.current.browse);
      }
      queueScroll(0);
    } catch (error) {
      if (requestGeneration === navigationGeneration.current) toast(errorMessage(error), "error");
    }
    finally {
      if (requestGeneration === navigationGeneration.current) setContentLoading(false);
    }
  }, [captureNavigation, invalidateFavoritesLoads, queueScroll, rememberNavigation, toast]);

  const goRoot = useCallback((recordHistory = true) => { if (selectedRootId) void selectRoot(selectedRootId, recordHistory, undefined, 'backward'); }, [selectRoot, selectedRootId]);
  const goBack = useCallback((): void => {
    if (deferNoteNavigation(goBack)) return;
    if(document.querySelector('[aria-modal="true"],dialog[open]'))return;
    if(!window.dispatchEvent(new Event('m2shelf-logical-back',{cancelable:true})))return;
    const current=captureNavigationRef.current();
    if(current.page==='organize'&&current.workbenchLocation.view==='files'&&current.workbenchLocation.workspace.relativeDir){
      changeWorkbenchLocation({...current.workbenchLocation,workspace:{...current.workbenchLocation.workspace,relativeDir:current.workbenchLocation.workspace.relativeDir.split('/').slice(0,-1).join('/')}},'parent');return;
    }
    const previous=navigationSnapshots.current.get(historyTrail.current[historyCursor.current-1]);
    if(!isSectionTop(current)&&previous?.sectionKey!==current.sectionKey){
      const top=sectionTopSnapshots.current.get(current.sectionKey);
      if(seekPreviousNavigation(snapshot=>snapshot.sectionKey===current.sectionKey&&isSectionTop(snapshot)))return;
      if(top){restoreSectionNavigation(top);return;}
    }
    navigationGeneration.current += 1;
    invalidateFavoritesLoads();
    setContentLoading(false);
    if (historyCursor.current > 0) {
      window.history.back();
      return;
    }
    if (page !== "library") return;
    const breadcrumbs = detail?.breadcrumbs ?? browseData?.breadcrumbs ?? [];
    const parent = breadcrumbs.length > 1 ? breadcrumbs[breadcrumbs.length - 2] : null;
    if (parent) void openBreadcrumb(parent.id, false);
  }, [deferNoteNavigation, browseData?.breadcrumbs, changeWorkbenchLocation, detail?.breadcrumbs, invalidateFavoritesLoads, openBreadcrumb, page, rememberNavigation, restoreSectionNavigation, seekPreviousNavigation]);

  useEffect(() => {
    window.history.replaceState(
      { m2ShelfNavigation: true, sequence: 0 },
      "",
      window.location.href,
    );
    const previousScrollRestoration = window.history.scrollRestoration;
    window.history.scrollRestoration = "manual";
    return () => { window.history.scrollRestoration = previousScrollRestoration; };
  }, []);

  useEffect(() => {
    const hasModal = () => Boolean(document.querySelector('[aria-modal="true"],dialog[open]'));
    const rememberModalHistory = () => {
      const guard = modalHistoryGuard.current;
      if (guard.returning) return;
      if (!hasModal()) guard.snapshot = null;
      else if (guard.snapshot === null) guard.snapshot = JSON.stringify(window.history.state);
    };
    // Custom modals are body portals; the native shortcut dialog only changes `open`.
    // Do not observe the application subtree or scan it on each list/card mutation.
    const modalObserver = new MutationObserver(() => {
      document.querySelectorAll('dialog').forEach(dialog => modalObserver.observe(dialog, { attributes: true, attributeFilter: ['open'] }));
      rememberModalHistory();
    });
    modalObserver.observe(document.body, { childList: true });
    document.querySelectorAll('dialog').forEach(dialog => modalObserver.observe(dialog, { attributes: true, attributeFilter: ['open'] }));
    rememberModalHistory();
    const onPopState = (event: PopStateEvent) => {
      const state = event.state as { m2ShelfNavigation?: boolean; sequence?: number } | null;
      const guard = modalHistoryGuard.current;
      if (guard.returning) {
        event.stopImmediatePropagation();
        const returning = guard.returning;
        if (state?.sequence === returning.sequence && (returning.snapshot === null || JSON.stringify(state) === returning.snapshot)) {
          guard.returning = null;
          guard.snapshot = hasModal() ? JSON.stringify(state) : null;
          returning.resume?.();
        } else window.history.go(returning.direction);
        return;
      }
      if (!state?.m2ShelfNavigation || typeof state.sequence !== "number") return;
      if(historySeek.current!==null){
        if(state.sequence!==historySeek.current){event.stopImmediatePropagation();window.history.back();return;}
        historySeek.current=null;
      }
      const targetIndex = historyTrail.current.indexOf(state.sequence);
      if (targetIndex < 0) return;
      if (targetIndex === historyCursor.current) {
        if (hasModal()) guard.snapshot = JSON.stringify(state);
        return;
      }
      if (hasModal()) {
        // A browser/side-button traversal has already moved the real history cursor.
        // Walk back to the exact saved entry: SmartMixed may add several entries with
        // one app sequence, so app-history index deltas are not browser-history deltas.
        event.stopImmediatePropagation();
        const direction = targetIndex < historyCursor.current ? 1 : -1;
        guard.returning = { snapshot: guard.snapshot, sequence: historyTrail.current[historyCursor.current], direction };
        window.history.go(direction);
        return;
      }
      if (hasUnsavedFreeNotes()) {
        event.stopImmediatePropagation();
        const direction = targetIndex < historyCursor.current ? 1 : -1;
        guard.returning = {snapshot: null, sequence: historyTrail.current[historyCursor.current], direction,
          resume: () => { if (!deferNoteNavigation(() => window.history.go(-direction))) window.history.go(-direction); }};
        window.history.go(direction);
        return;
      }
      const previous = navigationSnapshots.current.get(state.sequence);
      if (!previous) return;
      const leaving=captureNavigationRef.current();
      if(targetIndex<historyCursor.current&&previous.sectionKey!==leaving.sectionKey&&!isSectionTop(leaving)){
        event.stopImmediatePropagation();
        guard.returning={snapshot:null,sequence:historyTrail.current[historyCursor.current],direction:1,resume:()=>goBack()};
        window.history.go(1);return;
      }
      const requestGeneration = ++navigationGeneration.current;
      invalidateFavoritesLoads();
      setContentLoading(false);
      const currentSequence = historyTrail.current[historyCursor.current];
      const current = captureNavigation();
      navigationSnapshots.current.set(currentSequence, current);
      rememberSectionNavigation(current);
      setNavDirection(targetIndex < historyCursor.current ? 'backward' : 'forward');
      historyCursor.current = targetIndex;
      restorePreviousNavigation(previous);
      const canReusePreviousDetail = previous.page === "library"
        && previous.detail != null
        && previous.capturedAtDirtyEpoch === detailMutationEpochRef.current;
      if (!canReusePreviousDetail && (previous.page === "library" || previous.page === "favorites" || previous.page === "search")) {
        void hydrateNavigationSnapshot(previous)
          .then(({ snapshot, favoriteFolders: folders }) => {
            if (requestGeneration !== navigationGeneration.current) return;
            navigationSnapshots.current.set(state.sequence!, snapshot);
            rememberSectionNavigation(snapshot);
            if (folders) setFavoriteFolders(folders);
            if (snapshot.page !== previous.page) {
              restorePreviousNavigation(snapshot);
              return;
            }
            if (snapshot.page === "library") {
              const sameTarget = previous.detail?.node.id === snapshot.detail?.node.id
                && previous.currentNode?.id === snapshot.currentNode?.id;
              setSelectedRootId(snapshot.selectedRootId);
              setBrowseData(snapshot.browseData);
              setCurrentNode(snapshot.currentNode);
              setDetail(snapshot.detail);
              if (!sameTarget) queueScroll(snapshot.scrollTop);
            } else if (snapshot.page === "favorites") {
              const sameTarget = previous.selectedFavoriteFolderId === snapshot.selectedFavoriteFolderId;
              setSelectedFavoriteFolderId(snapshot.selectedFavoriteFolderId);
              setFavoriteNodes(snapshot.favoriteNodes);
              if (!sameTarget) queueScroll(snapshot.scrollTop);
            } else if (snapshot.page === "search") {
              setSelectedRootId(snapshot.selectedRootId);
              setSearchRootId(snapshot.searchRootId);
            }
          })
          .catch((error) => {
            if (requestGeneration === navigationGeneration.current) toast(errorMessage(error), "error");
          });
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        !event.defaultPrevented &&
        !event.isComposing &&
        event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        event.key === "ArrowLeft" &&
        !document.querySelector('[aria-modal="true"], dialog[open]') &&
        !(event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable="true"]'))
      ) {
        event.preventDefault();
        goBack();
      }
    };
    const sideDown=(event:MouseEvent)=>{if(event.button===3){event.preventDefault();event.stopImmediatePropagation();goBack();}};
    const sideUp=(event:MouseEvent)=>{if(event.button===3){event.preventDefault();event.stopImmediatePropagation();}};
    window.addEventListener('mousedown',sideDown,true);window.addEventListener('mouseup',sideUp,true);window.addEventListener('auxclick',sideUp,true);
    window.addEventListener("popstate", onPopState, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener('mousedown',sideDown,true);window.removeEventListener('mouseup',sideUp,true);window.removeEventListener('auxclick',sideUp,true);
      modalObserver.disconnect();
      window.removeEventListener("popstate", onPopState, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [captureNavigation, goBack, hydrateNavigationSnapshot, invalidateFavoritesLoads, queueScroll, rememberSectionNavigation, restorePreviousNavigation, toast]);

  const addRoot = useCallback(async () => {
    try { const path=await chooseDirectory();if(path)setPendingRootAdd({path,onboarding:false,playerPath:null}); }
    catch(error){toast(errorMessage(error),'error');}
  }, [toast]);

  const finishOnboarding = async (path: string, mpvPath: string | null) => {
    setPendingRootAdd({ path, onboarding: true, playerPath: mpvPath });
  };

  const confirmRootRecognitionMode = async (mode: LibraryRecognitionMode,kind:import('./types/media').LibraryMediaKind, autoBangumi:boolean,strategy:'LEGACY'|'SMART_MIXED'='LEGACY') => {
    const request = pendingRootAdd;
    if (!request || rootAddBusy) return;
    setRootAddBusy(true);
    let rootCreated = false;
    try {
      const root = await api.addRoot(request.path, mode,kind,autoBangumi,strategy);
      rootCreated = true;
      setPendingRootAdd(null);
      setAddedRootScanQueue(queue => [...queue, root.id]);
      if (request.playerPath) {
        await saveSettings(settings => ({ ...settings, mpvPath: request.playerPath }));
      }
      await loadRoots(root.id);
      await selectRoot(root.id, !request.onboarding);
      toast(t(request.onboarding ? "app.libraryCreated" : "app.rootAdded"), "success");
    } catch (error) {
      if (rootCreated) setPendingRootAdd(null);
      if (!(error instanceof SettingsSaveError)) toast(errorMessage(error), "error");
    } finally {
      setRootAddBusy(false);
    }
  };

  const startScan = useCallback(async (rootId?: number, nodeId?: number, background = false, queued = false) => {
    if (scan) { if (!background && !queued) toast(t("app.scanAlreadyRunning"), "info"); return "RETRY"; }
    try {
      const started = await api.startScan(rootId, nodeId, background);
      if (!finishedScanIds.current.has(started.scanId)) setScan({ background, libraryChanged: false, scanId: started.scanId, rootId: rootId ?? selectedRootId ?? 0, currentPath: t("app.scanPreparing"), foldersScanned: 0, videosFound: 0, errors: 0, status: "RUNNING", phase: "SCANNING", autoMatchCurrent: 0, autoMatchTotal: 0, autoMatchMatched: 0, autoMatchPending: 0, autoMatchUnmatched: 0, autoMatchErrors: 0 });
      return "STARTED";
    } catch (error) { if (queued && isScanBusyError(error)) return "RETRY"; if (!background) toast(errorMessage(error), "error"); return "FAILED"; }
  }, [scan, selectedRootId, t, toast]);

  useEffect(() => {
    if (scan || !scanListenersReady || !addedRootScanQueue.length || addedRootScanInFlight.current) return;
    // A newly added library waits for the current scanner to finish instead of being skipped.
    const rootId = addedRootScanQueue[0];
    const timer = window.setTimeout(() => {
      addedRootScanInFlight.current = true;
      void startScan(rootId, undefined, false, true).then(result => {
        addedRootScanInFlight.current = false;
        if (result === "RETRY") setAddedRootScanAttempt(attempt => attempt + 1);
        else setAddedRootScanQueue(queue => queue.filter(id => id !== rootId));
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [scan, scanListenersReady, addedRootScanQueue, addedRootScanAttempt, startScan]);

  useEffect(() => {
    if (!desktopAvailable || !initialized || !mainWindowShown || allResourcesLoading || !scanListenersReady || !bootstrap
      || bootstrap.updateRecoveryNotice || startupScanAttempted.current) return;
    startupScanAttempted.current = true;
    if (startupScanEnabled && roots.length > 0 && !scan) void startScan(undefined, undefined, true).finally(() => setStartupScanSettled(true));
    else setStartupScanSettled(true);
  }, [bootstrap, initialized, mainWindowShown, allResourcesLoading, roots.length, scan, scanListenersReady, startScan, startupScanEnabled]);

  const aliasSyncBusy = useRef(false);
  const aliasSyncAttempted = useRef(false);
  const refreshAliasResultsRef = useRef(refreshCurrentAndAllResources);
  refreshAliasResultsRef.current = refreshCurrentAndAllResources;
  useEffect(() => {
    if (!desktopAvailable || !initialized || !bootstrap || bootstrap.updateRecoveryNotice || scan || aliasSyncBusy.current || aliasSyncAttempted.current || !scanListenersReady || !startupScanSettled) return;
    const timer = window.setTimeout(() => {
      aliasSyncBusy.current = true;
      aliasSyncAttempted.current = true;
      void api.syncPendingBangumiAliases().then(async changed => {
        if (changed) await refreshAliasResultsRef.current();
      }).catch(() => undefined).finally(() => { aliasSyncBusy.current = false; });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [bootstrap, initialized, scan, scanListenersReady, startupScanSettled]);

  const cancelScan = async () => {
    if (!scan) return;
    setScan({ ...scan, status: "CANCELLING" });
    try { await api.cancelScan(scan.scanId); } catch (error) { toast(errorMessage(error), "error"); }
  };

  const play = async (file: MediaFile) => {
    try { await api.playMedia(file.id); void Promise.all([loadRecentlyWatched(), loadAllResources()]).catch(() => undefined); return true; }
    catch (error) { toast(t("app.playerLaunchFailed", { error: errorMessage(error) }), "error"); return false; }
  };

  const revealMedia = async (file: MediaFile) => {
    try { await api.openMediaInExplorer(file.id); } catch (error) { toast(errorMessage(error), "error"); }
  };

  const openResource = async (file: ResourceFile) => {
    const generation = navigationGeneration.current;
    try { const book=await api.openResourceFile(file.id); if(book&&generation===navigationGeneration.current)openComic(book); }
    catch (error) { toast(t("app.fileOpenFailed", { error: errorMessage(error) }), "error"); }
  };

  const revealResource = async (file: ResourceFile) => {
    try { await api.openResourceInExplorer(file.id); }
    catch (error) { toast(errorMessage(error), "error"); }
  };

  const mutateNode = async (run: () => Promise<unknown>, success: string) => {
    try { await run(); await Promise.all([refreshCurrentAndAllResources(), loadRoots(selectedRootId)]); toast(success, "success"); }
    catch (error) { toast(errorMessage(error), "error"); }
  };

  const retryCover = useCallback(async (node: MediaNode, imageDecodeFailed = false, propagateFailure = false) => {
    try {
      const binding = node.workTarget ? await api.retryWorkBangumiCover(node.workTarget, imageDecodeFailed ? [node.id] : []) : await api.retryBangumiCover(node.id);
      if (node.workTarget) await refreshCurrentAndAllResources();
      patchNodeEverywhere(node.id, (current) => nodeWithBinding(current, binding));
      if (propagateFailure && binding.coverDownloadError) throw new Error(t('error.coverFailed'));
      toast(binding.coverDownloadError ? t("app.coverBindingKept", { error: t("error.coverFailed") }) : t("app.coverRetrieved"), binding.coverDownloadError ? "info" : "success");
    } catch (error) { if (isStaleWorkError(error)) await refreshCurrentAndAllResources(); if (propagateFailure) throw error; toast(t("app.coverRetryFailed", { error: errorMessage(error) }), "error"); }
  }, [patchNodeEverywhere, refreshCurrentAndAllResources, t, toast]);

  const refreshAfterBatch = useCallback(async () => {
    await Promise.all([refreshCurrent(), loadRoots(selectedRootId)]);
    if (page !== "all") void loadAllResources().catch(() => undefined);
    if (page !== "recent") void loadRecentlyWatched().catch(() => undefined);
  }, [loadAllResources, loadRecentlyWatched, loadRoots, page, refreshCurrent, selectedRootId]);

  const matchExisting = useCallback(async (nodeIds: number[] | null, rematchExisting: boolean, propagateFailure = false) => {
    if (scan) { if (propagateFailure) throw new Error(t('app.scanAlreadyRunning')); toast(t("app.scanAlreadyRunning"), "info"); return; }
    if (matchBusy || (nodeIds && nodeIds.length === 0)) { if (propagateFailure) throw new Error(t('app.scanAlreadyRunning')); return; }
    setMatchBusy(true);
    setBatchContext(null);
    try {
      const uniqueNodeIds = nodeIds ? [...new Set(nodeIds)] : null;
      const started = await api.matchExistingContent(uniqueNodeIds, rematchExisting);
      if (!finishedScanIds.current.has(started.scanId)) {
        matchOnlyScanIds.current.add(started.scanId);
      }
      const currentStatus = await api.scanStatus();
      const sameRunIsActive = currentStatus?.scanId === started.scanId
        && (currentStatus.status === "RUNNING" || currentStatus.status === "CANCELLING");
      if (!finishedScanIds.current.has(started.scanId) && sameRunIsActive) {
        setScan(currentStatus);
      }
    } catch (error) {
      if (propagateFailure) throw error;
      toast(errorMessage(error), "error");
    } finally {
      setMatchBusy(false);
    }
  }, [matchBusy, scan, t, toast]);

  const finishBatchMutation = useCallback(async (result: BatchMutationResult) => {
    await refreshAfterBatch();
    toast(t("app.batchUpdated", { updated: number(result.updated), skipped: number(result.skipped) }), "success");
  }, [number, refreshAfterBatch, t, toast]);

  const refreshFavorites = useCallback(async () => {
    invalidateFavoritesLoads();
    await Promise.all([
      loadFavoriteFolders(),
      selectedFavoriteFolderId != null ? loadFavoriteFolderNodes(selectedFavoriteFolderId) : Promise.resolve([] as MediaNode[]),
    ]);
  }, [invalidateFavoritesLoads, loadFavoriteFolderNodes, loadFavoriteFolders, selectedFavoriteFolderId]);

  const handleFavoriteApplied = useCallback(async (result: BatchMutationResult, folder: FavoriteFolder) => {
    await refreshFavorites();
    toast(t("app.favoriteAdded", { updated: number(result.updated), name: folder.name }), "success");
  }, [number, refreshFavorites, t, toast]);

  const saveFavoriteFolder = useCallback(async (name: string) => {
    const target = favoriteFolderDialog;
    if (!target) return;
    setDialogBusy(true);
    try {
      if (target === "new") {
        await api.createFavoriteFolder(name);
        toast(t("app.favoriteFolderCreated"), "success");
      } else {
        await api.renameFavoriteFolder(target.id, name);
        toast(t("app.favoriteFolderRenamed"), "success");
      }
      await loadFavoriteFolders();
      setFavoriteFolderDialog(null);
    } catch (error) {
      toast(errorMessage(error), "error");
    } finally {
      setDialogBusy(false);
    }
  }, [favoriteFolderDialog, loadFavoriteFolders, t, toast]);

  const deleteFavoriteFolder = useCallback((folder: FavoriteFolder) => {
    setConfirm({
      title: t("favorites.deleteTitle", { name: folder.name }),
      description: t("favorites.deleteDescription"),
      confirmLabel: t("favorites.deleteConfirm"),
      destructive: false,
      run: async () => {
        navigationGeneration.current += 1;
        invalidateFavoritesLoads();
        setContentLoading(false);
        await api.deleteFavoriteFolder(folder.id);
        navigationGeneration.current += 1;
        invalidateFavoritesLoads();
        setContentLoading(false);
        const favoriteSnapshot = sectionSnapshots.current.get("favorites");
        if (favoriteSnapshot) sectionSnapshots.current.set("favorites", withoutRemovedFavoriteFolder(favoriteSnapshot, folder.id));
      const favoriteTop=sectionTopSnapshots.current.get("favorites");if(favoriteTop)sectionTopSnapshots.current.set("favorites",withoutRemovedFavoriteFolder(favoriteTop,folder.id));
        for (const [sequence, snapshot] of navigationSnapshots.current) {
          const safeSnapshot = withoutRemovedFavoriteFolder(snapshot, folder.id);
          if (safeSnapshot !== snapshot) navigationSnapshots.current.set(sequence, safeSnapshot);
        }
        if (captureNavigationRef.current().selectedFavoriteFolderId === folder.id) {
          setSelectedFavoriteFolderId(null);
          setFavoriteNodes(null);
          queueScroll(0);
        }
        await loadFavoriteFolders();
        toast(t("app.favoriteFolderDeleted"), "success");
      },
    });
  }, [invalidateFavoritesLoads, loadFavoriteFolders, t, toast]);

  const removeSelectedFromFavorite = useCallback(async () => {
    if (selectedFavoriteFolderId == null || selectedNodeIds.size === 0 || favoriteBusy) return;
    setFavoriteBusy(true);
    try {
      const result = await api.batchRemoveNodesFromFavorite(selectedFavoriteFolderId, [...selectedNodeIds]);
      await refreshFavorites();
      clearNodeSelection();
      toast(t("app.favoriteRemoved", { updated: number(result.updated) }), "success");
    } catch (error) {
      toast(errorMessage(error), "error");
    } finally {
      setFavoriteBusy(false);
    }
  }, [clearNodeSelection, favoriteBusy, number, refreshFavorites, selectedFavoriteFolderId, selectedNodeIds, t, toast]);

  const runBatchType = useCallback(async (nodeType: "WORK" | "CONTAINER" | "MIXED" | "IGNORED" | "AUTO") => {
    const nodeIds = [...selectedNodeIds];
    if (nodeIds.length === 0) return;
    setMatchBusy(true);
    try {
      const result = nodeType === "AUTO"
        ? await api.batchResetNodeType(nodeIds)
        : await api.batchSetNodeType(nodeIds, nodeType);
      await finishBatchMutation(result);
      if (nodeType === "IGNORED") clearNodeSelection();
    } catch (error) {
      toast(errorMessage(error), "error");
    } finally {
      setMatchBusy(false);
    }
  }, [clearNodeSelection, finishBatchMutation, selectedNodeIds, toast]);

  const batchAction = useCallback((action: BatchNodeAction) => {
    const count = selectedNodeIds.size;
    if (count === 0) return;
    if (action === "tags") { setBatchTagsOpen(true); return; }
    if (action === "favorites") { setFavoriteAssignmentNodeIds([...selectedNodeIds]); return; }
    if (action === "rematch") { void matchExisting([...selectedNodeIds], true); return; }
    if (action === "ignore") {
      setConfirm({
        title: t("selection.ignoreTitle"),
        description: t("selection.ignoreDescription", { count: number(count) }),
        confirmLabel: t("selection.ignoreConfirm"),
        destructive: true,
        run: () => runBatchType("IGNORED"),
      });
      return;
    }
    const type = action === "work" ? "WORK" : action === "container" ? "CONTAINER" : action === "other" ? "MIXED" : "AUTO";
    void runBatchType(type);
  }, [matchExisting, number, runBatchType, selectedNodeIds, t]);

  const requestBangumi = useCallback((node: MediaNode) => {
    if (!canBindBangumi(node)) {
      toast(t("app.resourceOnlyNoBangumi"), "info");
      return;
    }
    if (node.workView && !node.workTarget) { toast(t("works.changed"), "info"); return; }
    setBangumiNode(node);
  }, [t, toast]);

  const openSearch = useCallback((query: string, rootId: number | null): void => {
    if (deferNoteNavigation(() => openSearch(query, rootId))) return;
    navigationGeneration.current += 1;
    invalidateFavoritesLoads();
    setContentLoading(false);
    rememberNavigation(captureNavigation());
    setSearchFilters(f=>({...f,scanRootId:undefined}));
    setSearchQuery(query);setSearchSource('');
    setSearchRootId(rootId);
    setPage("search");setSectionKey("search");
    queueScroll(0);
  }, [deferNoteNavigation, captureNavigation, invalidateFavoritesLoads, queueScroll, rememberNavigation]);

  const nodeAction = async (action: NodeAction, node: MediaNode): Promise<void> => {
    if (node.workView && !["bangumi", "retry-cover", "clear-bangumi"].includes(action)) {
      const sources = (detail?.node.id === node.id ? detail.workSources : undefined) ?? allResources?.works.find(work => work.node.id === node.id)?.sources ?? [];
      if (sources.length === 0) { await refreshCurrentAndAllResources(); toast(t("works.changed"), "info"); return; }
      if (sources.length === 1) return nodeAction(action, sources[0]);
      setSourceChoice({ action, sources });
      return;
    }
    switch (action) {
      case "work": await mutateNode(() => api.setNodeType(node.id, "WORK"), t("app.setAsWork")); break;
      case "container": await mutateNode(() => api.setNodeType(node.id, "CONTAINER"), t("app.setAsContainer")); break;
      case "other": await mutateNode(() => api.setNodeType(node.id, "MIXED"), t("app.setAsOtherResources")); break;
      case "reset": await mutateNode(() => api.resetNodeType(node.id), t("app.resetAutomatic")); break;
      case "ignore": setConfirm({ title: t("app.ignoreTitle"), description: t("app.ignoreDescription", { name: node.displayName }), confirmLabel: t("app.ignoreConfirm"), destructive: true, run: async () => { await api.ignoreNode(node.id); await Promise.all([refreshCurrentAndAllResources(), loadRoots(node.libraryRootId)]); toast(t("app.ignored"), "success"); } }); break;
      case "rename": setRenameNode(node); break;
      case "tags": setTagNode(node); break;
      case "favorites": setFavoriteAssignmentNodeIds([node.id]); break;
      case "bangumi": requestBangumi(node); break;
      case "retry-cover": await retryCover(node); break;
      case "clear-bangumi": setConfirm({ title: t("app.clearBindingTitle"), description: t(node.workTarget ? "works.clearDescription" : "app.clearBindingDescription"), confirmLabel: t("app.clearBindingConfirm"), destructive: true, run: async () => { if (node.workTarget) { await api.clearWorkBangumi(node.workTarget); await refreshCurrentAndAllResources(); } else { const refreshed = await api.clearBangumi(node.id); patchNodeEverywhere(node.id, (current) => nodeWithRefreshedCover(current, refreshed)); } toast(t("app.bindingCleared"), "success"); } }); break;
      case "cover": setCoverTarget({kind:'NODE',id:node.id});break;
      case "clear-cover": try { const refreshed = await api.clearNodeCover(node.id); patchNodeEverywhere(node.id, (current) => nodeWithRefreshedCover(current, refreshed)); toast(t("app.customCoverCleared"), "success"); } catch (error) { toast(errorMessage(error), "error"); } break;
      case "explorer": try { await api.openInExplorer(node.id); } catch (error) { toast(errorMessage(error), "error"); } break;
      case "copy-path": try { await navigator.clipboard.writeText(node.absolutePath); toast(t("app.pathCopied"), "success"); } catch (error) { toast(errorMessage(error), "error"); } break;
      case "scan": await startScan(node.libraryRootId, node.id); break;
    }
  };

  const removeRoot = (root: LibraryRoot) => setConfirm({
    title: t("app.removeRootTitle", { name: root.displayName }),
    description: t("app.removeRootDescription"),
    confirmLabel: t("app.removeRootConfirm"),
    destructive: true,
    run: async () => {
      navigationGeneration.current += 1;
      invalidateFavoritesLoads();
      setContentLoading(false);
      await api.removeRoot(root.id);
      recentActivity.update(entries => entries?.filter(entry => entry.node.libraryRootId !== root.id) ?? null);
      const deletionGeneration = ++navigationGeneration.current;
      invalidateFavoritesLoads();
      setContentLoading(false);
      sectionSnapshots.current.delete(`library:${root.id}`);sectionTopSnapshots.current.delete(`library:${root.id}`);
      for (const cache of [sectionSnapshots.current,sectionTopSnapshots.current]) for (const [key, snapshot] of cache) {
        const safeSnapshot = withoutRemovedRoot(snapshot, root.id);
        if (safeSnapshot !== snapshot) cache.set(key, safeSnapshot);
      }
      for (const [sequence, snapshot] of navigationSnapshots.current) {
        const safeSnapshot = withoutRemovedRoot(snapshot, root.id);
        if (safeSnapshot !== snapshot) navigationSnapshots.current.set(sequence, safeSnapshot);
      }
      const liveNavigation = captureNavigationRef.current();
      if (liveNavigation.page === "library" && liveNavigation.selectedRootId === root.id) {
        setBrowseData(null);
        setDetail(null);
        setCurrentNode(null);
      }
      if (liveNavigation.page === "search" && liveNavigation.searchRootId === root.id) {
        setSearchRootId(null);
      }
      const next = await loadRoots();
      await loadAllResources();
      if (!next.length && navigationGeneration.current === deletionGeneration) setPage("all");setSectionKey("all");
      toast(t("app.rootRemoved"), "success");
    },
  });

  const rootAction = async (action: LibraryRootAction, root: LibraryRoot) => {
    switch (action) {
      case "toggle-all-visibility":
        try {
          await api.setLibraryHiddenFromAll(root.id, !root.hiddenFromAll);
          await Promise.all([loadRoots(), loadAllResources()]);
        } catch (error) { toast(errorMessage(error), "error"); }
        break;
      case "rename": setRenameRoot(root); break;
      case "explorer": try { await api.openRootInExplorer(root.id); } catch (error) { toast(errorMessage(error), "error"); } break;
      case "scan": await startScan(root.id); break;
    }
  };

  const runConfirm = async () => {
    if (!confirm) return;
    setDialogBusy(true);
    try { await confirm.run(); setConfirm(null); }
    catch (error) { if (isStaleWorkError(error)) { await refreshCurrentAndAllResources(); setConfirm(null); } toast(errorMessage(error), "error"); }
    finally { setDialogBusy(false); }
  };

  const handleBangumiBound = useCallback(async (binding: MetadataBinding) => {
    if (bangumiNode?.workTarget) await refreshCurrentAndAllResources();
    patchNodeEverywhere(binding.nodeId, (node) => nodeWithBinding(node, binding));
    toast(binding.coverDownloadError ? t("app.bindingSavedCoverFailed", { error: t("error.coverFailed") }) : t("app.bindingSaved"), binding.coverDownloadError ? "info" : "success");
  }, [bangumiNode, patchNodeEverywhere, refreshCurrentAndAllResources, t, toast]);

  const selectedRoot = useMemo(() => roots.find((root) => root.id === selectedRootId) ?? null, [roots, selectedRootId]);
  const ActiveDetailPage=['COMIC','EBOOK','DOUJIN','ARTBOOK'].includes(detail?.node.mediaKind??'')?ComicDetailPage:WorkDetailPage;
  const openComic=(book:ComicBook,list?:ComicBook[]):void=>{if(deferNoteNavigation(()=>openComic(book,list)))return;setReaderBookList(list&&list.length<=4096?[...list]:undefined);rememberNavigation(captureNavigation());setReaderPreferences(undefined);setReaderBookId(book.id);};
  const openBookEntry=(entry:BookCollectionEntry)=>{
    if(entry.group?.kind==='WORK'&&entry.group.books.length===1)openComic(entry.group.books[0]);
    else void selectRoot(entry.root.id,true,{category:entry.group?'':entry.path,group:entry.group?.id??null});
  };
  const allProjectCount = (allResources ? allCollectionEntries(allResources,allGrouping,editMode).length : undefined)
    ?? roots.reduce((sum, root) => sum + (root.nodeCount ?? 0), 0);
  const projectCount = page === "all" || (page === "search" && searchRootId == null)
    ? allProjectCount
    : page === "recent"
      ? recentlyWatched?.length ?? 0
      : page === "favorites"
        ? selectedFavoriteFolderId != null
          ? favoriteNodes?.length ?? 0
          : favoriteFolders?.reduce((sum, folder) => sum + folder.itemCount, 0) ?? 0
    : (page==='library'&&selectedRoot?.bookOrganizationStrategy==='SMART_MIXED'?logicalCounts[selectedRoot.id]:undefined)??selectedRoot?.nodeCount??0;
  const showOnboarding = initialized && desktopAvailable && !rootsLoading && roots.length === 0;

  const mpvHandlers=useRef({loadAllResources,loadRecentlyWatched,t,toast});mpvHandlers.current={loadAllResources,loadRecentlyWatched,t,toast};
  const mpvNotice=useRef<MpvNoticeState>({sessionId:0,phase:'ENDED'}),mpvWarning=useRef<number|null>(null);
  useEffect(()=>{
    if(typeof api.onMpvPlayback!=='function')return;
    let active=true,stop:(()=>void)|undefined,timer:ReturnType<typeof setTimeout>|undefined;
    void api.onMpvPlayback(event=>{
      if(!active)return;
      const decision=mpvNoticeTransition(mpvNotice.current,event);if(!decision.accept)return;mpvNotice.current=decision.state;
      if(decision.dismiss&&mpvWarning.current!==null){const id=mpvWarning.current;setToasts(items=>items.filter(item=>item.id!==id));mpvWarning.current=null;}
      if(event.state==='UNAVAILABLE'&&decision.notify){const {toast,t}=mpvHandlers.current;const reasons={CONNECT_TIMEOUT:'episodes.mpvConnectTimeout',CONNECTION_LOST:'episodes.mpvConnectionLost',RESPONSE_INVALID:'episodes.mpvResponseInvalid',STATE_SAVE_FAILED:'episodes.mpvStateSaveFailed',PROCESS_MISMATCH:'episodes.mpvProcessMismatch'} as const;mpvWarning.current=toast(t('episodes.mpvUnavailable',{reason:t(reasons[event.reason])}),'info');return;}
      if(event.state!=='FILE'&&event.state!=='FINISHED')return;
      recentActivity.invalidate();
      window.dispatchEvent(new CustomEvent('m2shelf-playback-changed',{detail:event}));
      clearTimeout(timer);timer=setTimeout(()=>{const {loadRecentlyWatched,loadAllResources}=mpvHandlers.current;void Promise.all([loadRecentlyWatched(),loadAllResources()]).catch(()=>undefined);},200);
    }).then(unlisten=>{if(active)stop=unlisten;else unlisten();}).catch(()=>undefined);
    return()=>{active=false;clearTimeout(timer);stop?.();};
  },[recentActivity]);
  useEffect(()=>{const refresh=()=>{detailMutationEpochRef.current+=1;void refreshCurrentAndAllResources();};window.addEventListener('m2shelf-metadata-changed',refresh);return()=>window.removeEventListener('m2shelf-metadata-changed',refresh);},[refreshCurrentAndAllResources]);
  useEffect(()=>{const refreshed=()=>{detailMutationEpochRef.current+=1;void Promise.all([loadRoots(),refreshCurrentAndAllResources()]);};window.addEventListener('m2shelf-library-relocated',refreshed);return()=>window.removeEventListener('m2shelf-library-relocated',refreshed);},[loadRoots,refreshCurrentAndAllResources]);
  useEffect(() => subscribeToasts(({kind, text}) => { toast(text, kind); }), [toast]);
  useEffect(()=>{const failed=()=>toast(t('note.failed'),'error');window.addEventListener('m2shelf-note-save-failed',failed);return()=>window.removeEventListener('m2shelf-note-save-failed',failed);},[t,toast]);
  useDirectionalHeader(contentScrollRef,`${page}:${selectedRootId}:${detail?.node.id??currentNode?.id??''}`,pendingScrollTop.current??0);
  const readerBack=useCallback(()=>{goBack();void loadAllResources();},[goBack,loadAllResources]);
  const removeRecent=useCallback(async(targets:import('./types/collection').CollectionTarget[])=>{
    await api.removeRecentActivity(targets);
    recentActivity.update(entries => entries?.filter(entry => !targets.some(target => target.kind === 'BOOK'
      ? entry.comicBookId === target.id : entry.comicBookId == null && entry.node.id === target.id)) ?? null);
    await loadRecentlyWatched();
  },[loadRecentlyWatched,recentActivity]);
  const clearRecent=useCallback(async()=>{
    await api.clearRecentActivity();
    recentActivity.update(()=>[],true);
    await loadRecentlyWatched();
  },[loadRecentlyWatched,recentActivity]);
  useEffect(()=>{if(allResources)void collection?.refresh();},[allResources,collection?.refresh]);
  const readerProgress=useCallback(()=>{window.dispatchEvent(new Event('m2shelf-progress-changed'));void loadRecentlyWatched();},[loadRecentlyWatched]);
  useEffect(()=>{if(pathDialogOpen||pendingRootAdd||rootAddBusy||scan||!folderQueue.length)return;setPendingRootAdd({path:folderQueue[0],onboarding:false,playerPath:null});setFolderQueue(q=>q.slice(1));},[pathDialogOpen,pendingRootAdd,rootAddBusy,scan,folderQueue]);
  const reloadWithNotes = useCallback(async () => {
    if (document.querySelector('[aria-modal="true"],dialog[open],[data-unsaved-edit="true"]')) return;
    try {
      await flushSettings();
      if (!await flushAllNoteDrafts()) { toast(workbenchV2Copy[language].draftUnsaved, 'error'); return; }
      saveReloadLocation(reloadStateRef.current); window.location.reload();
    }
    catch (error) { toast(errorMessage(error), 'error'); }
  }, [flushSettings, language, toast]);
  useEffect(()=>{
    const onGlobalKeyDown=(e:KeyboardEvent)=>{
      if(e.defaultPrevented||e.isComposing||readerBookId!==null||document.querySelector('[aria-modal="true"],dialog[open]'))return;
      if (!e.altKey && !e.metaKey && (e.key === 'F5' || (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'r'))) {
        if (e.ctrlKey && e.target instanceof HTMLElement && e.target.closest('input, textarea, select, [contenteditable="true"]')) return;
        e.preventDefault();
        if (initialized && readerBookId === null && !scan && !rootAddBusy && !matchBusy && !favoriteBusy && !['APPLYING','DOWNLOADING'].includes(updateDownloadStatus.phase)) void reloadWithNotes();
        return;
      }
      if (e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && e.key === ',') {
        if (initialized && !showOnboarding) {
          e.preventDefault();
          navigate('settings');
        }
        return;
      }
      if (e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && e.key.toLowerCase() === 'o') {
        if (desktopAvailable && initialized && !showOnboarding && !rootAddBusy && !dialogBusy && !matchBusy && !favoriteBusy) {
          e.preventDefault();
          openStudio({view: 'notes', action: 'open-external'});
        }
        return;
      }
      if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === 'f') {
        if (initialized && !showOnboarding) {
          e.preventDefault();
          navigate('search');
          window.requestAnimationFrame(() => contentScrollRef.current?.querySelector<HTMLInputElement>('.search-toolbar .search-field input')?.focus());
        }
        return;
      }
      if(e.ctrlKey&&!e.altKey&&!e.metaKey&&!e.shiftKey&&e.key.toLowerCase()==='f'){
        const noteScope = Array.from(document.querySelectorAll<HTMLElement>('[data-note-find-scope]')).find(element => !element.closest('[hidden]'));
        if (noteScope) { e.preventDefault(); noteScope.dispatchEvent(new Event('m2shelf:notes-find')); return; }
        const input=Array.from(contentScrollRef.current?.querySelectorAll<HTMLInputElement>('.page-toolbar .search-field input, .search-toolbar .search-field input, .studio-search input')??[]).find(el=>!el.closest('[hidden]'));
        e.preventDefault();
        if(input){input.focus();input.select();}
        else{navigate('search');window.requestAnimationFrame(()=>contentScrollRef.current?.querySelector<HTMLInputElement>('.search-toolbar .search-field input')?.focus());}
        return;
      }
      if(e.key==='Escape'&&editMode&&!context&&!batchContext&&!rootContext){
        if(e.target instanceof HTMLElement&&e.target.closest('input,textarea,[contenteditable=true]')){(e.target as HTMLElement).blur();return;}
        e.preventDefault();
        changeEditMode(false);
      }
    };
    window.addEventListener('keydown',onGlobalKeyDown);
    return()=>window.removeEventListener('keydown',onGlobalKeyDown);
  },[batchContext,changeEditMode,context,dialogBusy,editMode,favoriteBusy,initialized,matchBusy,navigate,readerBookId,reloadWithNotes,rootAddBusy,rootContext,scan,showOnboarding,updateDownloadStatus.phase]);
  const quickActions=[
    {id:'all',label:t('sidebar.allResources'),run:()=>navigate('all')},
    {id:'search',label:t('common.search'),run:()=>navigate('search')},
    {id:'recent',label:t('sidebar.recentlyWatched'),run:()=>navigate('recent')},
    {id:'favorites',label:t('sidebar.favorites'),run:()=>navigate('favorites')},
    {id:'organize',label:t('studio.title'),run:()=>navigate('organize')},
    {id:'organize-notes',label:`${t('studio.title')} · ${t('studio.notes')}`,run:()=>openStudio({view:'notes'})},
    {id:'organize-gallery',label:`${t('studio.title')} · ${t('studio.gallery')}`,run:()=>openStudio({view:'gallery'})},
    {id:'organize-files',label:`${t('studio.title')} · ${workspaceCopy[language].title}`,run:()=>openStudio({view:'files'})},
    {id:'settings',label:t('sidebar.settings'),run:()=>navigate('settings')},
    ...(desktopAvailable&&!rootAddBusy?[
      {id:'add-library-folder',label:t('menu.addLibraryFolder'),run:()=>void addRoot()},
      {id:'add-workbench-note-folder',label:t('menu.addNoteFolder'),run:()=>openStudio({view:'notes',action:'add-folder'})},
    ]:[]),
    ...(selectedRoot&&!scan?[{id:'scan',label:t('settings.scanNamed',{name:selectedRoot.displayName}),run:()=>{void startScan(selectedRoot.id);}}]:[]),
    ...roots.map(root=>({id:`root-${root.id}`,label:root.displayName,run:()=>navigateRootSection(root.id)}))
  ];
  const titlebar=<><ShortcutHelp enabled={initialized&&!showOnboarding}/><WindowTitlebar actions={{
    back:goBack,canBack:initialized&&!showOnboarding&&(historyCursor.current>0||(detail?.breadcrumbs??browseData?.breadcrumbs??[]).length>1),reader:readerBookId===null?null:readerMenuActions,
    reload:()=>void reloadWithNotes(),
    canReload:initialized&&readerBookId===null&&!scan&&!rootAddBusy&&!matchBusy&&!favoriteBusy&&updateDownloadStatus.phase!=='APPLYING'&&updateDownloadStatus.phase!=='DOWNLOADING',
    addRoot:()=>void addRoot(),
    addNoteFolder:()=>openStudio({view:'notes',action:'add-folder'}),
    openExternalMarkdown:()=>openStudio({view:'notes',action:'open-external'}),
    scanLibrary:()=>void startScan(page==='library'&&selectedRoot?selectedRoot.id:undefined),
    hasSelectedRoot:page==='library'&&Boolean(selectedRoot),
    hasDetail:Boolean(detail),
    canScan:desktopAvailable&&initialized&&!showOnboarding&&readerBookId===null&&roots.length>0&&!scan&&!rootAddBusy&&!matchBusy&&!favoriteBusy,
    revealRoot:()=>{if(detail)void api.openInExplorer(detail.node.id).catch(error=>toast(errorMessage(error),'error'));else if(selectedRoot)void api.openRootInExplorer(selectedRoot.id).catch(error=>toast(errorMessage(error),'error'));},
    navigate,
    openPalette:openCommandPalette,
    canPalette:initialized&&!showOnboarding&&readerBookId===null&&!rootAddBusy&&!dialogBusy&&!matchBusy&&!favoriteBusy&&updateDownloadStatus.phase!=='APPLYING',
    toggleNoteFocus:()=>openStudio({view:'notes',action:'toggle-focus'}),
    canNoteFocus:page==='organize'&&canNoteFocus&&readerBookId===null,
    noteFocused:page==='organize'&&noteFocused,
    about:()=>{navigate('settings');setAboutRequest(value=>value+1);},checkUpdate:()=>void checkForUpdate(true),
    official:()=>{if(bootstrap?.websiteUrl)void api.openExternalUrl(bootstrap.websiteUrl).catch(error=>toast(errorMessage(error),'error'));},
    setView:setViewMode,canBrowse:initialized&&!showOnboarding&&readerBookId===null,canAdd:initialized&&!rootAddBusy&&readerBookId===null,
    canReveal:desktopAvailable&&readerBookId===null&&((page==='library'&&Boolean(selectedRoot))||Boolean(detail)),canView:readerBookId===null&&!detail&&page!=='settings',
    canCheck:initialized&&readerBookId===null&&updateDownloadStatus.phase!=='CHECKING'&&updateDownloadStatus.phase!=='DOWNLOADING'&&updateDownloadStatus.phase!=='APPLYING',viewMode
  }}/></>;
  const updateUi = <>
    {updateCheckResult?.update && !updateDialogOpen && !updateBannerDismissed && <UpdateBanner update={updateCheckResult.update} onOpen={() => { setUpdateDialogOpen(true); setUpdateBannerDismissed(true); }} onDismiss={() => { updateBannerDismissedRef.current = true; setUpdateBannerDismissed(true); }} />}
    <UpdateDialog open={updateDialogOpen && !bootstrap?.updateRecoveryNotice} checkResult={updateCheckResult} downloadStatus={updateDownloadStatus} failureAction={updateFailureAction} confirmInstallRequest={updateInstallRequest} onClose={closeUpdateDialog} onDownload={(version) => void downloadUpdate(version)} onInstall={(version) => void installDownloadedUpdate(version)} onRetry={retryUpdate} />
    <UpdateRecoveryDialog notice={bootstrap?.updateRecoveryNotice ?? null} busy={updateRecoveryBusy} error={updateRecoveryError} onAcknowledge={(notice) => void acknowledgeUpdateRecoveryNotice(notice)} />
  </>;
  const rootModeUi = <><LibraryDropImport enabled={canImportLibraryDrop({initialized,showOnboarding,page,detail,currentNode,readerBookId,rootAddBusy})} onFolders={paths=>setFolderQueue(paths)} onError={message=>toast(message,'error')}/>{pathDialogOpen&&<LibraryPathDialog initialPath={pendingRootAdd?.path??pathDialogContext?.path??""} onChoose={path=>{setPathDialogOpen(false);setPendingRootAdd({...pendingRootAdd??pathDialogContext??{onboarding:false,playerPath:null},path});setPathDialogContext(null);}} onClose={()=>{setPathDialogOpen(false);setPathDialogContext(null);}}/>}
  <LibraryRecognitionModeDialog suspended={pathDialogOpen} onEditPath={()=>{setPathDialogContext(pendingRootAdd);setPathDialogOpen(true);}} path={pendingRootAdd?.path ?? null} busy={rootAddBusy} onChoose={(mode,kind,autoBangumi,strategy) => void confirmRootRecognitionMode(mode,kind,autoBangumi,strategy)} onClose={() => { if (!rootAddBusy) {setPendingRootAdd(null);setFolderQueue([]);} }} />{pendingRootAdd&&folderQueue.length>0&&<div className="folder-queue-status" role="status">{t("drop.remaining",{count:folderQueue.length})}<button className="button ghost" type="button" onClick={()=>setFolderQueue([])}>{t("drop.cancel")}</button></div>}</>;

  if (showOnboarding) return <>{titlebar}<OnboardingPage onComplete={finishOnboarding} onError={(message) => toast(message, "error")} />{rootModeUi}{updateUi}<ToastStack toasts={toasts} onDismiss={(id) => setToasts((items) => items.filter((item) => item.id !== id))} /></>;
  if(readerBookId!==null)return <>{titlebar}<div className="reader-session"><NavigationStage animateInitial className="reader-stage" direction={navDirection} navigationKey={`reader:${readerBookId}`}><Suspense fallback={<LoadingState label={t("comic.loading")}/>}><ComicReaderPage key={readerBookId} bookId={readerBookId} readingList={readerBookList} preferences={readerPreferences} onNextBook={(book,preferences)=>{setReaderPreferences(preferences);setReaderBookId(book.id);}} onBack={readerBack} onProgress={readerProgress} onMenuActions={setReaderMenuActions}/></Suspense></NavigationStage><MiniAudioPlayer compact /></div><ToastStack toasts={toasts} onDismiss={id=>setToasts(items=>items.filter(item=>item.id!==id))}/></>;

  return (
    <>{titlebar}<CommandPalette enabled={initialized&&!showOnboarding&&!rootAddBusy&&!dialogBusy&&!matchBusy&&!favoriteBusy&&updateDownloadStatus.phase!=="APPLYING"} actions={quickActions} onHit={hit=>hit.comicBook?openComic(hit.comicBook):void openNode(hit.node)}/><div className={`app-shell${noteFocused && page === "organize" ? " is-note-focused" : ""}`}>
      <Sidebar page={sectionKey.startsWith("library:")?"library":sectionKey as AppPage} roots={roots} selectedRootId={sectionKey.startsWith("library:")?Number(sectionKey.slice(8)):null} loading={rootsLoading} onNavigate={navigate} onSelectRoot={navigateRootSection} onAddRoot={() => void addRoot()} onRootMenu={(event, root) => setRootContext({ root, ...menuPoint(event) })} projectCount={projectCount} />
      <ScrollCommitBoundary scrollRef={contentScrollRef} pending={pendingScrollTop} ready={!((page === "all" && allResourcesLoading) || (page === "recent" && recentlyWatchedLoading) || (page === "favorites" && favoritesLoading) || (page === "library" && contentLoading))}>
      <main className="main-content">
        {!desktopAvailable && <div className="web-preview-notice"><Icon name="info" />{t("app.previewNotice")}</div>}
        {scan && !scan.background && (scan.status === "RUNNING" || scan.status === "CANCELLING") && <ScanBanner progress={scan} mediaKind={roots.find(root=>root.id===scan.rootId)?.mediaKind} onCancel={() => void cancelScan()} />}
        <div className={`content-scroll${page === "settings" ? " is-settings" : ""}`} ref={contentScrollRef}>
          <NavigationStage animateInitial={navDirection !== 'section'} direction={navDirection} navigationKey={page === "library" ? `${page}:${selectedRootId}:${detail ? `detail-${detail.node.id}-${detail.node.workView === true}` : currentNode?.id ?? "root"}` : page === "favorites" ? `${page}:${selectedFavoriteFolderId ?? "root"}` : page}>
          {page === "all" && <AllResourcesPage onOpenBookEntry={openBookEntry} onRevealBook={book=>{void api.revealComicBook(book.id).catch(error=>toast(errorMessage(error),'error'));}} mediaKind={allMediaKind} onMediaKind={setAllMediaKind} grouping={allGrouping} data={allResources} loading={allResourcesLoading} viewMode={viewMode} onViewMode={setViewMode} filter={allFilter} onFilter={setAllFilter} tagFilterId={allTagFilterId} onTagFilter={setAllTagFilterId} sort={allSort} onSort={changeAllSort} onOpenNode={openNode} onMenu={openNodeMenu} onBangumi={requestBangumi} onRetryCover={retryCover} onScan={() => void startScan()} onAddRoot={() => void addRoot()} coverRevision={coverRevision} editMode={editMode} selectedNodeIds={selectedNodeIds} matchBusy={matchBusy || favoriteBusy || Boolean(scan)} onEditMode={changeEditMode} onToggleSelection={toggleNodeSelection} onSelectAll={selectNodeIds} onClearSelection={clearNodeSelection} onBatchTags={() => setBatchTagsOpen(true)} onBatchFavorites={() => setFavoriteAssignmentNodeIds([...selectedNodeIds])} onBatchMenu={openBatchMenu} onMatch={(nodeIds, rematch) => void matchExisting(nodeIds, rematch)} />}
          {page === "recent" && <RecentlyWatchedPage onRemoveRecent={removeRecent} onClearRecent={clearRecent} onError={message=>toast(message,"error")} onReadBook={openComic} onRevealBook={book=>{void api.revealComicBook(book.id).catch(error=>toast(errorMessage(error),'error'));}} entries={recentlyWatched} loading={recentlyWatchedLoading} viewMode={viewMode} onViewMode={setViewMode} onOpenNode={(node) => {const bookId=recentlyWatched?.find(e=>!e.comicBook&&e.node.id===node.id)?.comicBookId;if(bookId)openComic({id:bookId} as ComicBook);else void openNode(node);}} onMenu={(event, node) => setContext({ node, ...menuPoint(event) })} onBangumi={requestBangumi} onRetryCover={(node, failed) => void retryCover(node, failed)} coverRevision={coverRevision} />}
          {page === "favorites" && <FavoritesPage folders={favoriteFolders} nodes={favoriteNodes} selectedFolderId={selectedFavoriteFolderId} loading={favoritesLoading} viewMode={viewMode} onViewMode={setViewMode} filter={favoriteFilter} onFilter={setFavoriteFilter} sort={favoriteSort} onSort={changeFavoriteSort} onOpenFolder={(folderId) => void openFavoriteFolder(folderId)} onBack={goBack} onCreate={() => setFavoriteFolderDialog("new")} onRename={setFavoriteFolderDialog} onDelete={deleteFavoriteFolder} onOpenNode={openNode} onMenu={openNodeMenu} onBangumi={requestBangumi} onRetryCover={retryCover} coverRevision={coverRevision} editMode={editMode} selectedNodeIds={selectedNodeIds} busy={favoriteBusy || matchBusy || Boolean(scan)} onEditMode={changeEditMode} onToggleSelection={toggleNodeSelection} onSelectAll={selectNodeIds} onClearSelection={clearNodeSelection} onBatchTags={() => setBatchTagsOpen(true)} onBatchFavorites={() => setFavoriteAssignmentNodeIds([...selectedNodeIds])} onBatchMenu={openBatchMenu} onRematch={() => void matchExisting([...selectedNodeIds], true)} onRemoveSelected={() => void removeSelectedFromFavorite()} />}
          {page === "library" && !selectedRoot && <EmptyState eyebrow={t("app.emptyEyebrow")} title={t("app.emptyTitle")} description={desktopAvailable ? t("app.emptyDesktop") : t("app.emptyWeb")} action={<button className="button primary" disabled={!desktopAvailable} onClick={() => void addRoot()} type="button"><Icon name="plus" />{t("app.addMediaDirectory")}</button>} />}
          {page === "library" && selectedRoot && !detail && <BrowsePage onLogicalCount={updateLogicalCount} onReadComic={openComic} onNodeAction={(action,node)=>void nodeAction(action,node)} data={browseData} currentNode={currentNode} loading={contentLoading} viewMode={viewMode} onViewMode={setViewMode} filter={browseFilter} onFilter={setBrowseFilter} tagFilterId={browseTagFilterId} onTagFilter={setBrowseTagFilterId} sort={browseSort} onSort={changeBrowseSort} onRoot={goRoot} onBreadcrumb={(id) => void openBreadcrumb(id)} onOpenNode={openNode} onMenu={openNodeMenu} onBangumi={requestBangumi} onRetryCover={retryCover} onPlay={(file) => play(file)} onRevealMedia={(file) => void revealMedia(file)} onOpenResource={(file) => void openResource(file)} onRevealResource={(file) => void revealResource(file)} onScan={() => void startScan(selectedRoot.id, currentNode?.id)} onAddRoot={() => void addRoot()} coverRevision={coverRevision} editMode={editMode} selectedNodeIds={selectedNodeIds} matchBusy={matchBusy || favoriteBusy || Boolean(scan)} onEditMode={changeEditMode} onToggleSelection={toggleNodeSelection} onSelectAll={selectNodeIds} onClearSelection={clearNodeSelection} onBatchTags={() => setBatchTagsOpen(true)} onBatchFavorites={() => setFavoriteAssignmentNodeIds([...selectedNodeIds])} onBatchMenu={openBatchMenu} onMatch={(nodeIds, rematch) => void matchExisting(nodeIds, rematch)} />}
          {page === "library" && selectedRoot && detail && <ActiveDetailPage onReadComic={openComic} onOpenBangumi={() => { void api.openBangumiSubject(detail.node.id).catch(error => toast(errorMessage(error), "error")); }} detail={detail} loading={contentLoading} rootLabel={selectedRoot.displayName} onRoot={goRoot} onBreadcrumb={(id) => void openBreadcrumb(id)} onBack={goBack} onBangumi={() => requestBangumi(detail.node)} onRetryCover={(failed) => void retryCover(detail.node, failed)} onRetryCoverNode={(node, failed) => void retryCover(node, failed)} onClearBangumi={() => void nodeAction("clear-bangumi", detail.node)} onReveal={() => void nodeAction("explorer", detail.node)} onPlay={(file) => play(file)} onRevealMedia={(file) => void revealMedia(file)} onOpenResource={(file) => void openResource(file)} onRevealResource={(file) => void revealResource(file)} onOpenChild={(node) => void openNode(node)} onBangumiNode={requestBangumi} onMenu={(event, node) => setContext({ node, ...menuPoint(event) })} coverRevision={coverRevision} viewState={detailViewState} onViewStateChange={patch => setDetailViewState(current => ({ ...current, ...patch }))} />}
          {page === "search" && <SearchPage sourceFilter={searchSource} onSourceFilterChange={setSearchSource} filters={searchFilters} onFiltersChange={setSearchFilters} initialQuery={searchQuery} rootId={searchRootId} roots={roots} onRootChange={id=>{setSearchRootId(id);setSearchFilters(f=>({...f,scanRootId:undefined}));}} onQueryChange={setSearchQuery} onOpen={(hit: SearchHit) => hit.comicBook ? openComic(hit.comicBook) : void openNode(hit.node)} onError={(message) => toast(message, "error")} onResultsReady={applyPendingScroll} coverRevision={coverRevision} />}
          {visitedWorkbench.current&&<div hidden={page!=="organize"}><OrganizePage onFocusModeChange={setNoteFocused} onNoteFocusAvailableChange={setCanNoteFocus} onContentReady={applyPendingScroll} active={page==="organize"} location={workbenchLocation} onLocationChange={changeWorkbenchLocation} sortPreferences={workbenchSort} onSortPreferenceChange={changeWorkbenchSort} roots={roots} refreshKey={tidyRevision} revision={coverRevision} busy={matchBusy||Boolean(scan)} onOpenTarget={async(target,nodeId)=>{const id=nodeId??(target.kind==='NODE'?target.id:null);if(id===null)throw new Error(t('studio.loadFailed'));const result=await api.nodeDetail(id);await openNode(result.node);}} onError={message=>toast(message,'error')}/></div>}
          {visitedSettings.current && <div hidden={page!=="settings"}><SettingsPage active={page==='settings'} onScanAdded={rootId=>{openSearch("",rootId);setSearchFilters({scanRootId:rootId});}} aboutRequest={aboutRequest} onRootPolicy={async(root,enabled)=>{try{const updated=await api.setRootAutoBangumi(root.id,enabled);setRoots(current=>current.map(item=>item.id===root.id?{...item,autoBangumi:updated.autoBangumi}:item));toast(t('library.policySaved'),'success');}catch(error){toast(errorMessage(error),'error');}}} onIgnoreScanWarnings={root=>{void api.setLibraryScanWarningsIgnored(root.id,!root.scanHealth?.warningsIgnored).then(()=>loadRoots()).catch(e=>toast(errorMessage(e),'error'));}} onHiddenNodes={() => setHiddenNodesOpen(true)} roots={roots} bootstrap={bootstrap} onAddRoot={() => void addRoot()} onRemoveRoot={removeRoot} onScanRoot={(root) => void startScan(root.id)} updateDownloadStatus={updateDownloadStatus} onCheckForUpdate={() => { if (updateCheckResult?.update && updateDownloadStatus.phase !== "CHECKING" && updateDownloadStatus.phase !== "DOWNLOADING" && updateDownloadStatus.phase !== "APPLYING") { setUpdateDialogOpen(true); setUpdateInstallRequest(0); } else { void checkForUpdate(true); } }} onError={(message) => toast(message, "error")} onSuccess={(message) => toast(message, "success")} /></div>}
          </NavigationStage>
        </div>
        <MiniAudioPlayer />
      </main>
      </ScrollCommitBoundary>

      {context && <ContextMenu onRemoveRecent={page==="recent"?()=>{void removeRecent([{kind:"NODE",id:context.node.id}]).catch(error=>toast(errorMessage(error),"error"));}:undefined} node={context.node} x={context.x} y={context.y} onAction={(action, node) => void nodeAction(action, node)} onClose={() => setContext(null)} />}
      {batchContext && selectedNodeIds.size > 0 && <BatchContextMenu count={selectedNodeIds.size} x={batchContext.x} y={batchContext.y} onAction={batchAction} onClose={() => setBatchContext(null)} />}
      {rootContext && <LibraryRootContextMenu root={rootContext.root} x={rootContext.x} y={rootContext.y} onAction={(action, root) => void rootAction(action, root)} onClose={() => setRootContext(null)} />}
      <TagManagerDialog node={tagNode} onClose={() => setTagNode(null)} onChanged={async () => { const rootId = tagNode?.libraryRootId; await Promise.all([refreshCurrentAndAllResources(), loadRoots(rootId)]); }} />
      {hiddenNodesOpen && <HiddenNodesDialog roots={roots} refreshKey={allResources} onClose={() => setHiddenNodesOpen(false)} onRestored={async () => { await Promise.all([refreshCurrentAndAllResources(), loadRoots(selectedRootId), loadRecentlyWatched()]); }} />}
      <BatchTagDialog nodeIds={batchTagsOpen ? [...selectedNodeIds] : []} onClose={() => setBatchTagsOpen(false)} onApplied={finishBatchMutation} />
      <FavoriteAssignmentDialog nodeIds={favoriteAssignmentNodeIds} onClose={() => setFavoriteAssignmentNodeIds([])} onApplied={handleFavoriteApplied} onFoldersChanged={loadFavoriteFolders} />
      <FavoriteFolderDialog folder={favoriteFolderDialog} busy={dialogBusy} onClose={() => setFavoriteFolderDialog(null)} onSave={(name) => void saveFavoriteFolder(name)} />
      {sourceChoice && <SourceChoiceDialog sources={sourceChoice.sources} onChoose={source => { const action = sourceChoice.action; setSourceChoice(null); void nodeAction(action, source); }} onClose={() => setSourceChoice(null)} />}
      <BangumiModal onMetadataChanged={async()=>{await refreshCurrentAndAllResources();toast(t("match.bound"),"success");}} node={bangumiNode} onClose={() => setBangumiNode(null)} onBound={handleBangumiBound} onStale={async () => { await refreshCurrentAndAllResources(); toast(t("works.changed"), "info"); }} />
      <RenameDialog node={renameNode} busy={dialogBusy} onClose={() => setRenameNode(null)} onSave={(name) => { if (!renameNode) return; setDialogBusy(true); void api.renameNode(renameNode.id, name).then(updated => { patchNodeEverywhere(updated.id, current => ({...current, displayName: updated.displayName, manualDisplayName: updated.manualDisplayName, updatedAt: updated.updatedAt}), false); return refreshCurrentAndAllResources(); }).then(() => { setRenameNode(null); toast(t("app.displayNameUpdated"), "success"); }).catch((error) => toast(errorMessage(error), "error")).finally(() => setDialogBusy(false)); }} />
      <LibraryRootRenameDialog root={renameRoot} busy={dialogBusy} onClose={() => setRenameRoot(null)} onSave={(name) => { if (!renameRoot) return; setDialogBusy(true); void api.renameRoot(renameRoot.id, name).then(() => Promise.all([loadRoots(renameRoot.id), refreshCurrent()])).then(() => { setRenameRoot(null); toast(t("app.rootNameUpdated"), "success"); }).catch((error) => toast(errorMessage(error), "error")).finally(() => setDialogBusy(false)); }} />
      <ConfirmDialog open={Boolean(confirm)} title={confirm?.title ?? ""} description={confirm?.description ?? ""} confirmLabel={confirm?.confirmLabel} destructive={confirm?.destructive} busy={dialogBusy} onConfirm={() => void runConfirm()} onClose={() => !dialogBusy && setConfirm(null)} />
      {coverTarget&&<CoverSelector target={coverTarget} onClose={()=>setCoverTarget(null)}/>}
      {rootModeUi}
      {updateUi}
      <ToastStack toasts={toasts} onDismiss={(id) => setToasts((items) => items.filter((item) => item.id !== id))} />
    </div></>
  );
}

export default App;
