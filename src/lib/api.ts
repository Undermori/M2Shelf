import {beginCardProgressSnapshot,seedCardProgressResponse} from './cardProgress';
import {invalidatePosterResources,observePosterCacheDirectory,markPosterNodesChanged} from './posterResource';
import type {SearchFilters,TidyIssue,PdfCoverRequest} from "../types/incremental";
import type {BookCatalogue,BookCorrection} from '../types/catalogue';
import type {WorkNoteEntry, WorkNoteQuery, ScreenshotFolder, ScreenshotImage, ScreenshotQuery, StudioPage, WorkbenchSortPreferences, WorkbenchSortUpdate} from '../types/workbench';
import type {CollectionTarget} from '../types/collection';
import type {
  WorkspaceFolder,
  WorkspaceListing,
  WorkspaceSort,
  WorkspaceEntry,
  WorkspaceFileMeta,
  WorkspaceStarTarget,
  WorkspaceFilePreviewInfo,
  WorkspaceTextPreview,
  WorkspaceDragItem,
  WorkspaceVirtualMode,
  FreeNoteFolderInfo,
  FreeNotesListing,
  FreeNoteDocument,
  TargetWorkbenchLinks,
  WorkbenchFsChanged,
} from '../types/workspace';
import {workspaceCopy,workspaceError} from './workspaceCopy';
import {workbenchV2Copy, freeNoteError} from './workbenchV2Copy';
import type {TmdbMovie,TmdbBinding,TmdbSearch,TmdbCredentialStatus} from '../types/tmdb';
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  AppBootstrap,
  AppSettings,
  AllResourcesResult,
  BangumiSubject,
  BangumiSearchPrefill,
  BatchMutationResult,
  BrowseResult,
  CacheStats,
  PosterCacheStatus,
  PosterCacheFailure,
  CollectionSort,
  CollectionSortPreferences,
  CollectionSortScope,
  FavoriteFolder,
  LibraryRoot,
  LibraryRecognitionMode,
  MediaNode,
  WorkTarget,
  MetadataBinding,
  NodeDetail,
  PlayerTestResult,
  RebuildResult,
  RecentlyWatchedEntry,
  ScanProgress,
  ScanStarted,
  SearchHit,
  UserTag,
  UserTagMembership,
  UpdateCheckResult,
  UpdateDownloadStatus,
  UpdateRecoveryNotice,
} from "../types/media";
import { getActiveLanguage, translateActive } from "./i18n";
import {bookErrorKey} from './bookMessages';
import type { ComicBook, ComicOpenResult, TextPosition } from '../types/comic';
import type { LibraryMediaKind } from '../types/media';

export interface PlaybackPositionItem {
  mediaFileId: number;
  positionSeconds: number;
  durationSeconds: number;
  updatedAt: string;
}

export class DesktopOnlyError extends Error {
  constructor() {
    super(translateActive("error.desktopOnly"));
    this.name = "DesktopOnlyError";
  }
}

export class M2ShelfError extends Error {
  constructor(message: string, readonly causeValue?: unknown, readonly command?: string) {
    super(message);
    this.name = "M2ShelfError";
  }
}

export function isStaleWorkError(error: unknown): boolean {
  return error instanceof M2ShelfError && String(error.causeValue).includes("WORK_TARGET_STALE");
}

export function isUnavailableNodeError(error: unknown): boolean {
  return String(error instanceof M2ShelfError ? error.causeValue : error).includes("NODE_NOT_VISIBLE");
}

export function isScanBusyError(error: unknown): boolean {
  return String(error instanceof M2ShelfError ? error.causeValue : error).includes("SCAN_WORKER_BUSY");
}

const commandErrorKeys = {
  get_app_bootstrap: "error.initializationFailed",
  search_library: "error.localSearchFailed",
  list_recently_watched: "error.recentFailed",
  start_scan: "error.scanFailed",
  cancel_scan: "error.scanFailed",
  get_scan_status: "error.scanFailed",
  rebuild_index: "error.scanFailed",
  match_existing_content: "error.matchFailed",
  get_bangumi_search_prefill: "error.bangumiFailed",
  search_bangumi: "error.bangumiFailed",
  bind_bangumi: "error.bangumiFailed",
  bind_work_bangumi: "error.bangumiFailed",
  clear_work_bangumi_binding: "error.bangumiFailed",
  retry_work_bangumi_cover: "error.coverFailed",
  clear_bangumi_binding: "error.bangumiFailed",
  retry_bangumi_cover: "error.coverFailed",
  sync_pending_bangumi_aliases: "error.bangumiFailed",
  set_container_cover: "error.coverFailed",
  clear_node_cover: "error.coverFailed",
  get_cover_data_url: "error.coverFailed",
  play_media: "error.playerFailed",
  test_mpv: "error.playerFailed",
  open_library_root_in_explorer: "error.fileFailed",
  open_node_in_explorer: "error.fileFailed",
  open_media_in_explorer: "error.fileFailed",
  open_comic_in_explorer: "error.fileFailed",
  open_resource_file: "error.fileFailed",
  open_resource_in_explorer: "error.fileFailed",
  get_settings: "error.settingsFailed",
  update_settings: "error.settingsFailed",
  get_text_reader_settings: "error.settingsFailed",
  update_text_reader_settings: "error.settingsFailed",
  get_collection_sort_preferences: "error.settingsFailed",
  update_collection_sort_preference: "error.settingsFailed",
  get_cache_stats: "error.cacheFailed",
  get_poster_cache_status: "error.cacheFailed",
  get_poster_cache_failures: "error.cacheFailed",
  retry_poster_cache: "error.cacheFailed",
  open_cover_cache_directory: "error.cacheFailed",
  clear_cover_cache: "error.cacheFailed",
  open_bangumi_subject: "error.externalLinkFailed",
  open_external_url: "error.externalLinkFailed",
  list_user_tags: "error.tagsFailed",
  create_or_assign_user_tag: "error.tagsFailed",
  assign_user_tag: "error.tagsFailed",
  rename_user_tag: "error.tagsFailed",
  unassign_user_tag: "error.tagsFailed",
  delete_user_tag: "error.tagsFailed",
  batch_set_node_type: "error.batchFailed",
  batch_reset_node_type: "error.batchFailed",
  batch_assign_tag: "error.batchFailed",
  batch_create_and_assign_tag: "error.batchFailed",
  list_favorite_folders: "error.favoritesFailed",
  create_favorite_folder: "error.favoritesFailed",
  rename_favorite_folder: "error.favoritesFailed",
  delete_favorite_folder: "error.favoritesFailed",
  list_favorite_folder_nodes: "error.favoritesFailed",
  batch_add_nodes_to_favorite: "error.favoritesFailed",
  batch_remove_nodes_from_favorite: "error.favoritesFailed",
  check_for_update: "error.updateCheckFailed",
  download_update: "error.updateDownloadFailed",
  get_update_download_status: "error.updateDownloadFailed",
  install_downloaded_update: "error.updateInstallFailed",
  acknowledge_update_recovery_notice: "error.updateRecoveryAcknowledgeFailed",
} as const;

function commandErrorMessage(command: string): string {
  const key = commandErrorKeys[command as keyof typeof commandErrorKeys] ?? "error.commandFailed";
  return translateActive(key);
}

const posterMutationCommands=new Set(['bind_bangumi','clear_bangumi_binding','retry_bangumi_cover','bind_work_bangumi','clear_work_bangumi_binding','retry_work_bangumi_cover','set_container_cover','clear_node_cover','tmdb_bind','tmdb_clear','tmdb_retry_cover']);
async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauri()) throw new DesktopOnlyError();
  try {
    const progressSnapshot=beginCardProgressSnapshot();
    const result=await invoke<T>(command, args);
    seedCardProgressResponse(result,progressSnapshot);
    if(posterMutationCommands.has(command)){
      const ids=typeof args?.nodeId==='number'?[args.nodeId]:(args?.target as WorkTarget|undefined)?.sourceNodeIds??[];
      markPosterNodesChanged(ids);
    }
    return result;
  } catch (error) {
    if(String(error).includes('FREE_NOTE_'))throw new M2ShelfError(freeNoteError(error,getActiveLanguage()),error,command);
    if(String(error).includes('WORKSPACE_'))throw new M2ShelfError(workspaceError(error,getActiveLanguage()),error,command);
    if (String(error).includes('SCREENSHOT_')) {
      const code=String(error);
      const key=code.includes('SCREENSHOT_PATH')?'studio.pathUnsafe':code.includes('SCREENSHOT_LIMIT')?'studio.imageLimit':code.includes('SCREENSHOT_FORMAT')?'studio.imageFormat':code.includes('SCREENSHOT_CHANGED')?'studio.imageChanged':'studio.imageUnavailable';
      throw new M2ShelfError(translateActive(key),error,command);
    }
    if (isScanBusyError(error)) throw new M2ShelfError(translateActive("app.scanAlreadyRunning"), error, command);
    if (String(error).includes('COMIC_') || String(error).includes('BOOK_KINDLE_') || String(error).includes('EPUB_')) {
      const key=bookErrorKey(error);
      throw new M2ShelfError(translateActive(key),error,command);
    }
    // Rust keeps precise diagnostics for logs/tests. UI receives stable localized copy instead
    // of leaking a Chinese backend string into English, Japanese, or Korean interfaces.
    throw new M2ShelfError(String(error).includes("WORK_TARGET_STALE") ? translateActive("works.changed") : commandErrorMessage(command), error, command);
  }
}

export const desktopAvailable = isTauri();

const READER_BUSY_DELAYS_MS = [25, 60, 120, 220, 380, 600];

async function callReaderBinary<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      const text = error instanceof Error ? `${error.name}:${error.message}` : String(error);
      if (text.includes('COMIC_READER_BUSY') && attempt < READER_BUSY_DELAYS_MS.length) {
        await new Promise<void>(resolve => setTimeout(resolve, READER_BUSY_DELAYS_MS[attempt]));
        continue;
      }
      throw error;
    }
  }
}

export const api = {
  episodeWatchSnapshot:(nodeId:number,workView:boolean)=>call<import('../types/episodes').EpisodeWatchSnapshot>('episode_watch_snapshot',{nodeId,workView}),
  markEpisodeWatched:(nodeId:number,workView:boolean,fileId:number,watched:boolean,snapshot:string)=>call<import('../types/episodes').EpisodeWatchSnapshot>('set_episode_watched',{nodeId,workView,fileId,watched,snapshot}),
  clearEpisodeWatch:(nodeId:number,workView:boolean,snapshot:string)=>call<import('../types/episodes').EpisodeWatchSnapshot>('clear_episode_watch',{nodeId,workView,snapshot}),
  onMpvPlayback:(handler:(event:import('../types/episodes').MpvPlaybackEvent)=>void):Promise<UnlistenFn>=>isTauri()?listen<import('../types/episodes').MpvPlaybackEvent>('mpv-playback',({payload})=>handler(payload)):Promise.resolve(()=>undefined),
  confirmNextVolume:(comicBookId:number,expectedRevision:string,nextBookId:number,snapshot:string)=>call<import('../types/readerFeatures').NextVolumeResult>('confirm_next_volume',{comicBookId,expectedRevision,nextBookId,snapshot}),
  nextVolume:(comicBookId:number,expectedRevision:string)=>call<import('../types/readerFeatures').NextVolumeResult>('get_next_volume',{comicBookId,expectedRevision}),
  getBookCatalogue:(rootId:number)=>call<BookCatalogue>('get_book_catalogue',{rootId}),
  correctBookOrganization:(rootId:number,relativePath:string,action:BookCorrection,target:string|null,expectedRevision:number)=>call<void>('correct_book_organization',{rootId,relativePath,action,target,expectedRevision}),
  tmdbStatus:()=>call<boolean>('tmdb_status'),
  tmdbCredentialStatus:()=>call<TmdbCredentialStatus>('tmdb_credential_status'),
  tmdbSelectSource:(source:'DEFAULT'|'PERSONAL')=>call<TmdbCredentialStatus>('tmdb_select_source',{source}),
  tmdbVerify:()=>call<TmdbCredentialStatus>('tmdb_verify'),
  tmdbDeletePersonal:(title:string,message:string)=>call<boolean>('tmdb_delete_personal',{title,message}),
  tmdbMatchDiagnostics:()=>call<import('../types/tmdb').TmdbMatchDiagnostic[]>('tmdb_match_diagnostics'),
  tmdbOpenPage:(nodeId:number)=>call<void>('tmdb_open_page',{nodeId}),
  tmdbCancel:()=>call<void>('tmdb_cancel'),
  tmdbConfigure:(title:string,message:string)=>call<boolean>('tmdb_configure',{title,message}),
  tmdbSearch:(nodeId:number,query:string,year:number|null,language:string,mediaType?:'MOVIE'|'TV')=>call<TmdbSearch>('tmdb_search',{nodeId,query,year,language,mediaType:mediaType??null}),
  tmdbDetail:(movieId:number,language:string,mediaType:"MOVIE"|"TV"="MOVIE")=>call<TmdbMovie>('tmdb_detail',{movieId,language,mediaType}),
  tmdbBind:(nodeId:number,movieId:number,language:string,expectedSnapshot:string,mediaType:"MOVIE"|"TV"="MOVIE")=>call<TmdbBinding>('tmdb_bind',{nodeId,movieId,language,expectedSnapshot,mediaType}),
  tmdbClear:(nodeId:number)=>call<void>('tmdb_clear',{nodeId}),
  tmdbRetryCover:(nodeId:number)=>call<TmdbBinding>('tmdb_retry_cover',{nodeId}),
  revealComicBook: (comicBookId:number)=>call<void>('open_comic_in_explorer',{comicBookId}),
  comicDetail: (nodeId:number)=>call<ComicBook[]>('get_comic_detail',{nodeId}),
  openComicBook: (comicBookId:number)=>call<ComicOpenResult>('open_comic_book',{comicBookId}),
  readBookDocument: (comicBookId:number,pageIndex:number,expectedRevision:string)=>callReaderBinary(()=>call<ArrayBuffer>('read_book_document',{comicBookId,pageIndex,expectedRevision})),
  readEpubIllustration: (comicBookId:number,pageIndex:number,expectedRevision:string,blockIndex:number)=>callReaderBinary(()=>call<ArrayBuffer>('read_epub_illustration',{comicBookId,pageIndex,expectedRevision,blockIndex})),
  readPdfRange: (comicBookId:number,begin:number,end:number,expectedRevision:string)=>callReaderBinary(()=>call<ArrayBuffer>('read_pdf_range',{comicBookId,begin,end,expectedRevision})),
  readComicPage: (comicBookId:number,pageIndex:number,expectedRevision?:string)=>callReaderBinary(()=>call<ArrayBuffer>('read_comic_page',{comicBookId,pageIndex,expectedRevision:expectedRevision??null})),
  updateComicProgress: (comicBookId:number,pageIndex:number,expectedRevision?:string,textPosition?:TextPosition)=>call<void>('update_comic_progress',{comicBookId,pageIndex,expectedRevision:expectedRevision??null,textPosition:textPosition??null}),
  comicBookmarks: (comicBookId:number)=>call<number[]>('list_comic_bookmarks',{comicBookId}),
  addComicBookmark: (comicBookId:number,pageIndex:number,expectedRevision?:string,textPosition?:TextPosition)=>call<number[]>('add_comic_bookmark',{comicBookId,pageIndex,expectedRevision:expectedRevision??null,textPosition:textPosition??null}),
  removeComicBookmark: (comicBookId:number,pageIndex:number,expectedRevision?:string)=>call<number[]>('remove_comic_bookmark',{comicBookId,pageIndex,expectedRevision:expectedRevision??null}),
  bindWorkBangumi: (target: WorkTarget, subject: BangumiSubject) => call<MetadataBinding>("bind_work_bangumi", { target, subject }),
  retryWorkBangumiCover: (target: WorkTarget, failedSourceNodeIds: number[] = []) => call<MetadataBinding>("retry_work_bangumi_cover", { target, failedSourceNodeIds }),
  clearWorkBangumi: (target: WorkTarget) => call<void>("clear_work_bangumi_binding", { target }),
  bootstrap: () => call<AppBootstrap>("get_app_bootstrap"),
  acknowledgeUpdateRecoveryNotice: (notice: UpdateRecoveryNotice) =>
    call<void>("acknowledge_update_recovery_notice", { notice }),
  showMainWindow: () => call<void>("show_main_window"),
  listRoots: () => call<LibraryRoot[]>("list_library_roots"),
  setLibraryScanWarningsIgnored: (rootId: number, ignored: boolean) => call<LibraryRoot>("set_library_scan_warnings_ignored", {rootId, ignored}),
  addRoot: (path: string, recognitionMode: LibraryRecognitionMode, mediaKind:LibraryMediaKind='VIDEO', autoBangumi?: boolean, bookOrganizationStrategy: 'LEGACY'|'SMART_MIXED'='LEGACY') =>
    call<LibraryRoot>("add_library_root", { path, displayName: null, recognitionMode,mediaKind,autoBangumi,bookOrganizationStrategy }),
  setLibraryHiddenFromAll: (rootId: number, hidden: boolean) => call<LibraryRoot>("set_library_hidden_from_all", {rootId,hidden}),
  setRootAutoBangumi: (rootId: number, enabled: boolean) => call<LibraryRoot>("set_library_auto_bangumi", {rootId,enabled}),
  removeRoot: (rootId: number) => call<void>("remove_library_root", { rootId }),
  renameRoot: (rootId: number, displayName: string) =>
    call<LibraryRoot>("update_library_root_name", { rootId, displayName }),
  openRootInExplorer: (rootId: number) =>
    call<void>("open_library_root_in_explorer", { rootId }),
  browse: (rootId: number, parentNodeId: number | null = null) =>
    call<BrowseResult>("browse_library", { rootId, parentNodeId }),
  allResources: () => call<AllResourcesResult>("get_all_resources"),
  cardProgress:(requests:import("../types/cardProgress").CardProgressRequest[])=>call<import("../types/cardProgress").CardProgress[]>("card_progress",{requests}),
  removeRecentActivity: (targets: import('../types/collection').CollectionTarget[]) => call<void>("remove_recent_activity",{targets}),
  previewLibraryRelocation:(rootId:number,path:string)=>call<import("../types/next6").RelocationPreview>("preview_library_relocation",{rootId,path}),
  applyLibraryRelocation:(token:string)=>call<void>("apply_library_relocation",{token}),
  discardLibraryRelocation:(token:string)=>call<void>("discard_library_relocation",{token}),
  previewEmbeddedCover:(token:string)=>call<string|null>("preview_embedded_cover",{token}),
  beginCoverSelection:(target:import('../types/collection').CollectionTarget)=>call<string>("begin_cover_selection",{target}),
  discardCoverSelection:(token:string)=>call<void>("discard_cover_selection",{token}),
  coverSelectionCandidates:(token:string)=>call<import("../types/next6").CoverCandidate[]>("cover_selection_candidates",{token}),
  applyCoverSelection:(token:string,options:{local?:string;index?:number;page?:number;raster?:string;clear?:boolean})=>call<void>("apply_cover_selection",{token,local:options.local??null,index:options.index??null,page:options.page??null,raster:options.raster??null,clear:options.clear??false}),
  validateLibraryPath:(path:string)=>call<string>("validate_library_path",{path}),
  getNote:(target:import('../types/collection').CollectionTarget)=>call<import("../types/next6").NoteResult>("get_private_note",{target}),
  listWorkNotes: (query: WorkNoteQuery) => call<StudioPage<WorkNoteEntry>>('list_work_notes', {...query}),
  exportWorkNoteEntries: () => call<WorkNoteEntry[]>('export_work_note_entries'),
  saveNoteMarkdown: (destination: string, markdown: string) => call<void>('save_note_markdown', {destination, markdown}),
  workspaceFolders: () => call<WorkspaceFolder[]>('list_workspace_folders'),
  importWorkspaceFolder: (path:string) => call<WorkspaceFolder>('import_workspace_folder',{path}),
  updateWorkspaceFolder: (folderId:number,alias:string,note:string,target:CollectionTarget|null) => call<WorkspaceFolder>('update_workspace_folder',{folderId,alias,note,target}),
  removeWorkspaceFolder: (folderId:number) => call<void>('remove_workspace_folder',{folderId}),
  setWorkspaceFolderPinned: (folderId:number,pinned:boolean) => call<WorkspaceFolder[]>('set_workspace_folder_pinned',{folderId,pinned}),
  workspaceEntries: (folderId:number,relativeDir:string,sortBy:WorkspaceSort='NAME',descending=false,recursive=false) => call<WorkspaceListing>('list_workspace_entries',{folderId,relativeDir,sortBy,descending,recursive}),
  workspaceVirtual: (mode:WorkspaceVirtualMode,query='',sortBy:WorkspaceSort='MODIFIED',descending=true) => call<WorkspaceEntry[]>('list_workspace_virtual',{mode,query,sortBy,descending}),
  updateWorkspaceFileMeta: (folderId:number,relativePath:string,starred:boolean,note:string,tags:string[],expectedMetaUpdatedAt:string|null=null) => call<WorkspaceFileMeta>('update_workspace_file_meta',{folderId,relativePath,starred,note,tags,expectedMetaUpdatedAt}),
  batchUpdateWorkspaceStarred: (items:WorkspaceStarTarget[],starred:boolean) => call<WorkspaceFileMeta[]>('batch_update_workspace_starred',{items,starred}),
  readWorkspaceThumbnail: (folderId:number,relativePath:string,revision:string) => call<ArrayBuffer>('read_workspace_thumbnail',{folderId,relativePath,revision}),
  readWorkspacePreview: (folderId:number,relativePath:string,revision:string) => call<ArrayBuffer>('read_workspace_preview',{folderId,relativePath,revision}),
  inspectWorkspaceFile: (folderId:number,relativePath:string,revision:string) => call<WorkspaceFilePreviewInfo>('inspect_workspace_file',{folderId,relativePath,revision}),
  readWorkspaceTextPreview: (folderId:number,relativePath:string,revision:string) => call<WorkspaceTextPreview>('read_workspace_text_preview',{folderId,relativePath,revision}),
  readWorkspacePdfRange: (folderId:number,relativePath:string,revision:string,begin:number,end:number) => call<ArrayBuffer>('read_workspace_pdf_range',{folderId,relativePath,revision,begin,end}),
  copyWorkspaceImageToClipboard: (folderId:number,relativePath:string,revision:string) => call<void>('copy_workspace_image_to_clipboard',{folderId,relativePath,revision}),
  openWorkspaceFile: (folderId:number,relativePath:string) => call<void>('open_workspace_file',{folderId,relativePath}),
  dragWorkspaceFile: (folderId:number,relativePath:string,revision:string) => isTauri() ? call<boolean>('drag_workspace_file',{folderId,relativePath,revision}) : Promise.resolve(false),
  dragWorkspaceFiles: (items:WorkspaceDragItem[]) => isTauri() ? call<boolean>('drag_workspace_files',{items}) : Promise.resolve(false),
  revealWorkspaceFile: (folderId:number,relativePath:string) => call<void>('reveal_workspace_file',{folderId,relativePath}),
  workspaceFilePath: (folderId:number,relativePath:string) => call<string>('workspace_file_path',{folderId,relativePath}),
  dragScreenshots: (selection:Array<{id:number;revision:string}>) => isTauri() ? call<boolean>('drag_screenshots',{selection}) : Promise.resolve(false),
  copyScreenshotToClipboard: (imageId:number,revision:string) => call<void>('copy_screenshot_to_clipboard',{imageId,revision}),
  targetWorkbenchLinks: (target:CollectionTarget) => call<TargetWorkbenchLinks>('get_target_workbench_links',{target}),
  applyWorkbenchCover: async (options:{target:CollectionTarget;sourceKind:'SCREENSHOT'|'WORKSPACE';screenshotId?:number;folderId?:number;relativePath?:string;revision:string}) => {
    const nodeId = await call<number>('apply_workbench_cover',{
      target: options.target,
      sourceKind: options.sourceKind,
      screenshotId: options.screenshotId ?? null,
      folderId: options.folderId ?? null,
      relativePath: options.relativePath ?? null,
      revision: options.revision,
    });
    markPosterNodesChanged([nodeId]);
    window.dispatchEvent(new CustomEvent('m2shelf-cover-changed',{detail:{target:options.target,nodeId}}));
    window.dispatchEvent(new Event('m2shelf-metadata-changed'));
    return nodeId;
  },
  setWorkbenchWatchActive: (active:boolean) => isTauri() ? call<void>('set_workbench_watch_active',{active}) : Promise.resolve(),
  onWorkbenchFsChanged: (handler:(event:WorkbenchFsChanged)=>void):Promise<UnlistenFn> => isTauri() ? listen<WorkbenchFsChanged>('workbench-fs-changed',({payload})=>handler(payload)) : Promise.resolve(()=>undefined),
  getFreeNotesDirectory: () => call<string|null>('get_free_notes_directory'),
  setFreeNotesDirectory: (directory:string|null) => call<string|null>('set_free_notes_directory',{directory}),
  openFreeNotesDirectory: () => call<void>('open_free_notes_directory'),
  listFreeNotes: (query='',subfolder:string|null=null,sort:'recent'|'title'='recent') => call<FreeNotesListing>('list_free_notes',{query,subfolder,sort}),
  listFreeNoteFolders: (query='',sort:'recent'|'title'='recent') => call<FreeNotesListing[]>('list_free_note_folders',{query,sort}),
  addFreeNoteFolder: (directory:string) => call<FreeNoteFolderInfo>('add_free_note_folder',{directory}),
  removeFreeNoteFolder: (rootKey:string) => call<void>('remove_free_note_folder',{rootKey}),
  openFreeNoteFolder: (rootKey:string,subfolder:string|null=null) => call<void>('open_free_note_folder',{rootKey,subfolder}),
  deleteFreeNoteFolder: (subfolder:string,expectedRootKey:string,allowNonEmpty=false) => call<void>('delete_free_note_folder',{subfolder,expectedRootKey,allowNonEmpty}),
  readFreeNote: (relativePath:string,expectedRootKey:string) => call<FreeNoteDocument>('read_free_note',{relativePath,expectedRootKey}),
  createFreeNote: (subfolder:string,title:string,initialBody:string,expectedRootKey:string) => call<FreeNoteDocument>('create_free_note',{subfolder,title,initialBody,expectedRootKey}),
  createFreeNoteFolder: (parentSubfolder:string,folderName:string,expectedRootKey:string) => call<string>('create_free_note_folder',{parentSubfolder,folderName,expectedRootKey}),
  saveFreeNote: (relativePath:string,body:string,expectedRevision:string,expectedRootKey:string) => call<FreeNoteDocument>('save_free_note',{relativePath,body,expectedRevision,expectedRootKey}),
  renameFreeNote: (relativePath:string,newTitle:string,expectedRootKey:string) => call<FreeNoteDocument>('rename_free_note',{relativePath,newTitle,expectedRootKey}),
  deleteFreeNote: (relativePath:string,expectedRevision:string,expectedRootKey:string) => call<void>('delete_free_note',{relativePath,expectedRevision,expectedRootKey}),
  revealFreeNote: (relativePath:string,expectedRootKey:string) => call<void>('reveal_free_note',{relativePath,expectedRootKey}),
  openFreeNoteExternal: (relativePath:string,expectedRootKey:string) => call<void>('open_free_note_external',{relativePath,expectedRootKey}),
  readFreeNoteAsset: (relativePath:string,assetPath:string,expectedRootKey:string) => call<ArrayBuffer>('read_free_note_asset',{relativePath,assetPath,expectedRootKey}),
  readExternalMarkdownFile: (path:string) => call<FreeNoteDocument>('read_external_markdown_file',{path}),
  autoMatchScreenshots: (folderId:number|null) => call<import('../types/workbench').AutoMatchScreenshotsResult>('auto_match_screenshots',{folderId}),
  screenshotFolders: () => call<ScreenshotFolder[]>('list_screenshot_folders'),
  importScreenshotFolder: (path: string) => call<ScreenshotFolder>('import_screenshot_folder', {path}),
  refreshScreenshotFolder: (folderId: number) => call<ScreenshotFolder>('refresh_screenshot_folder', {folderId}),
  updateScreenshotFolder: (folderId: number, alias: string, note: string, target: CollectionTarget | null) => call<ScreenshotFolder>('update_screenshot_folder', {folderId, alias, note, target}),
  removeScreenshotFolder: (folderId: number) => call<void>('remove_screenshot_folder', {folderId}),
  screenshots: (query: ScreenshotQuery) => call<StudioPage<ScreenshotImage>>('list_screenshots', {...query}),
  locateScreenshot: (imageId: number, sort: import('../types/workbench').ScreenshotSort = 'MODIFIED', descending = true) => call<import('../types/workbench').ScreenshotLocation>('locate_screenshot', {imageId, sort, descending}),
  batchUpdateScreenshots: (images: ScreenshotImage[], action: import('../types/workbench').ScreenshotBatchAction) => call<ScreenshotImage[]>('batch_update_screenshots', {selection: images.map(({id,revision,note,tags,starred,ownTarget})=>({id,revision,note,tags,starred,ownTarget:ownTarget??null})), action}),
  updateScreenshot: (image: ScreenshotImage) => call<ScreenshotImage>('update_screenshot', {imageId: image.id, revision: image.revision, note: image.note, tags: image.tags, starred: image.starred, target: image.ownTarget??null}),
  setScreenshotStarred: (imageId: number, revision: string, starred: boolean) => call<ScreenshotImage>('set_screenshot_starred', {imageId, revision, starred}),
  readScreenshot: (imageId: number, revision: string, thumbnail: boolean) => call<ArrayBuffer>('read_screenshot_image', {imageId, revision, thumbnail}),
  revealScreenshot: (imageId: number, revision: string) => call<void>('reveal_screenshot', {imageId, revision}),
  saveNote:(target:import('../types/collection').CollectionTarget,body:string,revision:number)=>call<import("../types/next6").NoteResult>("save_private_note",{target,body,revision}),
  collectionStatuses:()=>call<import('../types/collection').CollectionSnapshot>("collection_statuses"),
  setCollectionStatus:(target:import('../types/collection').CollectionTarget,status:import('../types/collection').CollectionStatus|null)=>call<void>("set_collection_status",{target,status}),
  clearRecentActivity: () => call<void>("clear_recent_activity"),
  exportCollectionBackup: (destination:string)=>call<void>("export_collection_backup",{destination}),
  prepareCollectionRestore: (source:string)=>call<import('../types/collection').BackupPreview>("prepare_collection_restore",{source}),
  discardCollectionRestore: (token:string)=>call<void>("discard_collection_restore",{token}),
  applyCollectionRestore: (token:string)=>call<void>("apply_collection_restore",{token}),
  collectionRestoreNotice: ()=>call<string|null>("collection_restore_notice"),
  listRecentlyWatched: () => call<RecentlyWatchedEntry[]>("list_recently_watched"),
  nodeDetail: async (nodeId: number, workView = false) => {
    const detail = workView
      ? await call<NodeDetail>("get_work_detail", { nodeId })
      : await call<NodeDetail>("get_node_detail", { nodeId });
    if (workView) { detail.node.workView = true; detail.node.workTarget = detail.workTarget ?? undefined; }
    return detail;
  },
  organizeIssues:()=>call<TidyIssue[]>('organize_issues'),
  setIssueReminder:(nodeId:number,kind:string,ignored:boolean)=>call<void>('set_issue_reminder',{nodeId,kind,ignored}),
  searchExtensions:(rootId?:number)=>call<string[]>('search_extensions',{rootId:rootId??null}),
  search: (query: string, rootId?: number, filters?:SearchFilters) =>
    call<SearchHit[]>("search_library", { query, rootId: rootId ?? null, filters: filters ?? null }),
  startScan: (rootId?: number, nodeId?: number, background = false) =>
    call<ScanStarted>("start_scan", { rootId: rootId ?? null, nodeId: nodeId ?? null, background }),
  cancelScan: (scanId: string) => call<boolean>("cancel_scan", { scanId }),
  scanStatus: () => call<ScanProgress | null>("get_scan_status"),
  setNodeType: (nodeId: number, nodeType: "WORK" | "CONTAINER" | "MIXED") =>
    call<MediaNode>("set_node_type", { nodeId, nodeType }),
  ignoreNode: (nodeId: number) => call<MediaNode>("set_node_type", { nodeId, nodeType: "IGNORED" }),
  listHiddenNodes: () => call<MediaNode[]>("list_hidden_nodes"),
  resetNodeType: (nodeId: number) => call<MediaNode>("reset_node_type", { nodeId }),
  renameNode: (nodeId: number, displayName: string) =>
    call<MediaNode>("set_node_display_name", { nodeId, displayName }),
  bangumiPrefill: (nodeId: number) =>
    call<BangumiSearchPrefill>("get_bangumi_search_prefill", { nodeId }),
  searchBangumi: (keyword: string, limit = 20, nodeId?:number) =>
    call<BangumiSubject[]>("search_bangumi", { keyword, limit,nodeId:nodeId??null }),
  bindBangumi: (nodeId: number, subject: BangumiSubject) =>
    call<MetadataBinding>("bind_bangumi", { nodeId, subject }),
  syncPendingBangumiAliases: () => call<boolean>("sync_pending_bangumi_aliases"),
  retryBangumiCover: (nodeId: number) =>
    call<MetadataBinding>("retry_bangumi_cover", { nodeId }),
  clearBangumi: (nodeId: number) => call<MediaNode>("clear_bangumi_binding", { nodeId }),
  setContainerCover: (nodeId: number, sourcePath: string) =>
    call<MediaNode>("set_container_cover", { nodeId, sourcePath }),
  clearNodeCover: (nodeId: number) => call<MediaNode>("clear_node_cover", { nodeId }),
  getCoverDataUrl: (nodeId: number, width = 512) => call<string | null>("get_cover_data_url", { nodeId, width }),
  beginPdfCover:(nodeId?:number,bookId?:number,revision?:string)=>call<PdfCoverRequest|null>('begin_pdf_cover',{nodeId:nodeId??null,comicBookId:bookId??null,expectedRevision:revision??null}),
  commitPdfCover:(ticket:string,pngBase64:string)=>call<boolean>('commit_pdf_cover',{ticket,pngBase64}),
  cancelPdfCover:(ticket:string)=>call<void>('cancel_pdf_cover',{ticket}),
  getBookCoverDataUrl: (comicBookId:number, expectedRevision:string, width=512) => call<string|null>('get_book_cover_data_url',{comicBookId,expectedRevision,width}),
  playMedia: (mediaFileId: number, startSeconds?: number) =>
    call<void>("play_media", startSeconds !== undefined ? { mediaFileId, startSeconds } : { mediaFileId }),
  listPlaybackPositions: (fileIds: number[]) =>
    call<PlaybackPositionItem[]>("list_playback_positions", { fileIds }),
  clearPlaybackPosition: (mediaFileId: number) =>
    call<void>("clear_playback_position", { mediaFileId }),
  openInExplorer: (nodeId: number) => call<void>("open_node_in_explorer", { nodeId }),
  openMediaInExplorer: (mediaFileId: number) => call<void>("open_media_in_explorer", { mediaFileId }),
  openResourceFile: (resourceFileId: number) =>
    call<ComicBook|null>("open_resource_file", { resourceFileId }),
  readAudioResource: (resourceFileId: number) =>
    call<ArrayBuffer>("read_audio_resource", { resourceFileId }),
  inspectAudioTrack: (input: import("./audioPlayer").AudioSourceInput) =>
    call<import("./audioPlayer").AudioTrackMetadata>("inspect_audio_track", { input }),
  resolveAudioCue: (input: import("./audioPlayer").AudioSourceInput) =>
    call<import("./audioPlayer").ResolvedCueAlbum>("resolve_audio_cue", { input }),
  openResourceInExplorer: (resourceFileId: number) =>
    call<void>("open_resource_in_explorer", { resourceFileId }),
  getSettings: () => call<AppSettings>("get_settings").then(settings=>{observePosterCacheDirectory(settings.coverCacheDirectory);return settings;}),
  getTextReaderSettings: () => call<import("../types/textReader").TextReaderSettings>("get_text_reader_settings"),
  updateTextReaderSettings: (settings: import("../types/textReader").TextReaderSettings) => call<import("../types/textReader").TextReaderSettings>("update_text_reader_settings", {settings}),
  listSystemFonts: () => call<string[]>("list_system_fonts"),
  listBookHighlights: (bookId: number) =>
    call<import("../types/comic").BookHighlight[]>("list_book_highlights", { bookId }),
  addBookHighlight: (input: import("../types/comic").AddBookHighlightInput) =>
    call<import("../types/comic").BookHighlight>("add_book_highlight", { input }),
  removeBookHighlight: (bookId: number, revision: string, highlightId: number) =>
    call<import("../types/comic").BookHighlight[]>("remove_book_highlight", { bookId, revision, highlightId }),
  updateSettings: (settings: AppSettings) => call<AppSettings>("update_settings", { settings }).then(saved=>{observePosterCacheDirectory(saved.coverCacheDirectory);return saved;}),
  getCollectionSortPreferences: () =>
    call<CollectionSortPreferences>("get_collection_sort_preferences"),
  updateCollectionSortPreference: (scope: CollectionSortScope, sort: CollectionSort) =>
    call<CollectionSort>("update_collection_sort_preference", { scope, sort }),
  getWorkbenchSortPreferences: () =>
    call<WorkbenchSortPreferences>("get_workbench_sort_preferences"),
  updateWorkbenchSortPreference: (update: WorkbenchSortUpdate) =>
    call<WorkbenchSortPreferences>("update_workbench_sort_preference", { update }),
  testMpv: (path?: string) => call<PlayerTestResult>("test_mpv", { path: path ?? null }),
  cacheStats: () => call<CacheStats>("get_cache_stats"),
  posterCacheStatus: () => call<PosterCacheStatus>("get_poster_cache_status"),
  posterCacheFailures: () => call<PosterCacheFailure[]>("get_poster_cache_failures"),
  retryPosterCache: () => call<void>("retry_poster_cache"),
  openCoverCacheDirectory: () => call<void>("open_cover_cache_directory"),
  clearCoverCache: () => call<CacheStats>("clear_cover_cache").then(stats=>{invalidatePosterResources();return stats;}),
  rebuildIndex: () => call<RebuildResult>("rebuild_index"),
  matchExistingContent: (nodeIds: number[] | null = null, rematchExisting = false) =>
    call<ScanStarted>("match_existing_content", { nodeIds, rematchExisting }),
  openBangumiSubject: (nodeId: number) => call<void>("open_bangumi_subject", { nodeId }),
  openExternalUrl: (url: string) => call<void>("open_external_url", { url }),
  listUserTags: (nodeId: number) =>
    call<UserTagMembership[]>("list_user_tags", { nodeId }),
  createOrAssignUserTag: (nodeId: number, name: string) =>
    call<UserTag>("create_or_assign_user_tag", { nodeId, name }),
  assignUserTag: (nodeId: number, tagId: number) =>
    call<UserTag>("assign_user_tag", { nodeId, tagId }),
  renameUserTag: (tagId: number, name: string) =>
    call<UserTag>("rename_user_tag", { tagId, name }),
  unassignUserTag: (nodeId: number, tagId: number) =>
    call<void>("unassign_user_tag", { nodeId, tagId }),
  deleteUserTag: (tagId: number) => call<void>("delete_user_tag", { tagId }),
  batchSetNodeType: (nodeIds: number[], nodeType: "WORK" | "CONTAINER" | "MIXED" | "IGNORED") =>
    call<BatchMutationResult>("batch_set_node_type", { nodeIds, nodeType }),
  batchResetNodeType: (nodeIds: number[]) =>
    call<BatchMutationResult>("batch_reset_node_type", { nodeIds }),
  batchAssignTag: (nodeIds: number[], tagId: number) =>
    call<BatchMutationResult>("batch_assign_tag", { nodeIds, tagId }),
  batchCreateAndAssignTag: (nodeIds: number[], name: string) =>
    call<BatchMutationResult>("batch_create_and_assign_tag", { nodeIds, name }),
  listFavoriteFolders: () => call<FavoriteFolder[]>("list_favorite_folders"),
  createFavoriteFolder: (name: string) =>
    call<FavoriteFolder>("create_favorite_folder", { name }),
  renameFavoriteFolder: (folderId: number, name: string) =>
    call<FavoriteFolder>("rename_favorite_folder", { folderId, name }),
  deleteFavoriteFolder: (folderId: number) =>
    call<void>("delete_favorite_folder", { folderId }),
  listFavoriteFolderNodes: (folderId: number) =>
    call<MediaNode[]>("list_favorite_folder_nodes", { folderId }),
  batchAddNodesToFavorite: (folderId: number, nodeIds: number[]) =>
    call<BatchMutationResult>("batch_add_nodes_to_favorite", { folderId, nodeIds }),
  batchRemoveNodesFromFavorite: (folderId: number, nodeIds: number[]) =>
    call<BatchMutationResult>("batch_remove_nodes_from_favorite", { folderId, nodeIds }),
  checkForUpdate: () => call<UpdateCheckResult>("check_for_update"),
  downloadUpdate: (version: string) =>
    call<UpdateDownloadStatus>("download_update", { version }),
  getUpdateDownloadStatus: () =>
    call<UpdateDownloadStatus>("get_update_download_status"),
  installDownloadedUpdate: (version: string) =>
    call<void>("install_downloaded_update", { version }),
};

export async function chooseDirectory(): Promise<string | null> {
  if (!isTauri()) throw new DesktopOnlyError();
  const selected = await localizedOpen({ directory: true, multiple: false, title: translateActive("dialog.mediaDirectory") });
  return typeof selected === "string" ? selected : null;
}

export async function chooseScreenshotDirectories(): Promise<string[]> {
  if (!isTauri()) throw new DesktopOnlyError();
  const selected = await localizedOpen({directory: true, multiple: true, title: translateActive('studio.import')});
  return typeof selected === 'string' ? [selected] : selected ?? [];
}

export async function chooseWorkspaceDirectory():Promise<string|null> {
  if(!isTauri())throw new DesktopOnlyError();
  const selected=await localizedOpen({directory:true,multiple:false,title:workspaceCopy[getActiveLanguage()].import});
  return typeof selected==='string'?selected:null;
}

export async function chooseFreeNotesDirectory():Promise<string|null> {
  if(!isTauri())throw new DesktopOnlyError();
  const selected=await localizedOpen({directory:true,multiple:false,title:workbenchV2Copy[getActiveLanguage()].chooseFreeNotesDir});
  return typeof selected==='string'?selected:null;
}

export async function chooseExternalMarkdownFile(): Promise<string | null> {
  if (!isTauri()) throw new DesktopOnlyError();
  const selected = await localizedOpen({
    directory: false,
    multiple: false,
    title: workbenchV2Copy[getActiveLanguage()].openExternalMarkdown,
    filters: [{ name: workbenchV2Copy[getActiveLanguage()].freeNoteFileFilter, extensions: ["md", "markdown", "txt"] }],
  });
  return typeof selected === "string" ? selected : null;
}

export async function choosePlayerExecutable(): Promise<string | null> {
  if (!isTauri()) throw new DesktopOnlyError();
  const selected = await localizedOpen({
    directory: false,
    multiple: false,
    title: translateActive("dialog.playerExecutable"),
    filters: [{ name: translateActive("dialog.windowsProgram"), extensions: ["exe"] }],
  });
  return typeof selected === "string" ? selected : null;
}

export async function chooseCoverImage(): Promise<string | null> {
  if (!isTauri()) throw new DesktopOnlyError();
  const selected = await localizedOpen({
    directory: false,
    multiple: false,
    title: translateActive("dialog.containerCover"),
    filters: [{ name: translateActive("dialog.images"), extensions: ["jpg", "jpeg", "png", "webp"] }],
  });
  return typeof selected === "string" ? selected : null;
}

export async function chooseCoverCacheDirectory(): Promise<string | null> {
  if (!isTauri()) throw new DesktopOnlyError();
  const selected = await localizedOpen({
    directory: true,
    multiple: false,
    title: translateActive("dialog.coverCacheDirectory"),
  });
  return typeof selected === "string" ? selected : null;
}

async function localizedOpen(options: Parameters<typeof open>[0]) {
  try {
    return await open(options);
  } catch (error) {
    throw new M2ShelfError(translateActive("error.dialogFailed"), error);
  }
}

export function onScanProgress(handler: (progress: ScanProgress) => void): Promise<UnlistenFn> {
  if (!isTauri()) return Promise.resolve(() => undefined);
  return listen<ScanProgress>("scan-progress", ({ payload }) => handler(payload));
}

export function onScanFinished(handler: (progress: ScanProgress) => void): Promise<UnlistenFn> {
  if (!isTauri()) return Promise.resolve(() => undefined);
  return listen<ScanProgress>("scan-completed", ({ payload }) => handler(payload));
}
