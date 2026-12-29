import type {CollectionTarget} from './collection';

export type WorkspaceKind = 'FOLDER' | 'IMAGE' | 'PSD' | 'DOCUMENT' | 'SUBTITLE' | 'AUDIO' | 'VIDEO' | 'PROJECT' | 'ARCHIVE' | 'OTHER';
export type WorkspaceSort = 'NAME' | 'TYPE' | 'SIZE' | 'MODIFIED';
export type WorkspaceVirtualMode = 'STARRED' | 'RECENT_PROJECTS' | 'SEARCH';

export interface WorkspaceFolder {
  id: number;
  path: string;
  alias: string;
  note: string;
  target: CollectionTarget | null;
  nodeId: number | null;
  createdAt: string;
  pinned?: boolean;
}

export interface WorkspaceEntry {
  folderId?: number;
  folderAlias?: string;
  relativePath: string;
  parentDir?: string;
  fileName: string;
  extension: string;
  fileSize: number;
  modifiedAt: string;
  kind: WorkspaceKind;
  canOpenDefault: boolean;
  revision: string;
  starred?: boolean;
  note?: string;
  tags?: string[];
  metaUpdatedAt?: string | null;
}

export interface WorkspaceFileMeta {
  folderId: number;
  relativePath: string;
  starred: boolean;
  note: string;
  tags: string[];
  metaUpdatedAt?: string | null;
}

export interface WorkspaceStarTarget {
  folderId: number;
  relativePath: string;
  expectedMetaUpdatedAt?: string | null;
}

export interface PsdInfo {
  isPsb: boolean;
  width: number;
  height: number;
  channels: number;
  depth: number;
  colorMode: string;
}

export interface WorkspaceFilePreviewInfo {
  width: number | null;
  height: number | null;
  psd: PsdInfo | null;
  starred: boolean;
  note: string;
  tags: string[];
  metaUpdatedAt?: string | null;
}

export interface WorkspaceTextPreview {
  text: string;
  encoding: string;
  totalBytes: number;
  truncated: boolean;
}

export interface WorkspaceDragItem {
  folderId: number;
  relativePath: string;
  revision: string;
}

export interface WorkspaceBreadcrumb {
  name: string;
  relativePath: string;
}

export interface WorkspaceListing {
  folderId: number;
  relativeDir: string;
  entries: WorkspaceEntry[];
  breadcrumbs: WorkspaceBreadcrumb[];
  total: number;
  truncated: boolean;
}

export interface WorkspaceRequest {
  folderId: number;
  relativeDir?: string;
  sequence: number;
}

export interface WorkspaceLocation {
  folderId: number | null;
  relativeDir: string;
}

export interface WorkbenchLocation {
  view: 'notes' | 'gallery' | 'files';
  workspace: WorkspaceLocation;
  gallery?: import('./workbench').ScreenshotSession;
}

export interface FreeNoteFolderInfo {
  rootKey: string;
  directory: string;
  name: string;
}

export interface FreeNoteSummary {
  relativePath: string;
  title: string;
  subfolder: string;
  excerpt: string;
  modifiedAt: string;
  fileSize: number;
  revision: string;
  rootKey?: string;
  folderName?: string;
}

export interface FreeNotesListing {
  rootKey: string;
  directory: string | null;
  name?: string;
  subfolders: string[];
  items: FreeNoteSummary[];
  total: number;
  truncated: boolean;
  unavailable?: boolean;
}

export interface FreeNoteDocument {
  rootKey: string;
  readOnly: boolean;
  encoding: string;
  relativePath: string;
  title: string;
  subfolder: string;
  body: string;
  modifiedAt: string;
  revision: string;
}

export interface TargetWorkbenchLinks {
  screenshotCount: number;
  screenshots: import('./workbench').ScreenshotImage[];
  workspaceFolders: WorkspaceFolder[];
  noteLength: number;
}

export interface WorkbenchFsChanged {
  scope: 'files' | 'gallery' | 'free-notes';
  folderId: number | null;
}
