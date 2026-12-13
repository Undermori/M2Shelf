import type {FreeNoteSummary, FreeNotesListing} from '../types/workspace';

export interface FreeNoteTreeNode {
  kind: 'folder';
  rootKey: string;
  path: string;
  name: string;
  depth: number;
  children: FreeNoteTreeNode[];
  notes: FreeNoteSummary[];
  totalNotes: number;
  totalSubfolders: number;
}

export interface FreeFolderTree {
  rootKey: string;
  name: string;
  directory: string;
  unavailable: boolean;
  truncated: boolean;
  rootNotes: FreeNoteSummary[];
  children: FreeNoteTreeNode[];
  totalNotes: number;
  subfolders: string[];
}

const TREE_COLLAPSED_KEY = 'm2shelf.notes.treeCollapsed.v1';
const MAX_COLLAPSED_ENTRIES = 200;

export function folderDisplayName(directory: string | null | undefined, explicitName?: string): string {
  if (explicitName && explicitName.trim()) return explicitName.trim();
  if (!directory) return '';
  const trimmed = directory.replace(/[/\\]+$/, '');
  const parts = trimmed.split(/[/\\]/).filter(Boolean);
  return parts[parts.length - 1] ?? directory;
}

export function normalizeRelativePath(value: string): string {
  return value.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

export function stripNoteInputExtension(raw: string): string {
  const trimmed = raw.trim();
  if (/\.md$/i.test(trimmed)) return trimmed.slice(0, -3);
  if (/\.txt$/i.test(trimmed)) return trimmed.slice(0, -4);
  return trimmed;
}

const WINDOWS_RESERVED = new Set([
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
]);

export function sanitizeNoteSegmentPreview(raw: string): {clean: string; valid: boolean} {
  let cleaned = '';
  for (const ch of raw.trim()) {
    const code = ch.charCodeAt(0);
    if (code >= 0x20 && code !== 0x7f) cleaned += ch;
  }
  const trimmed = cleaned.trim().replace(/[. ]+$/, '');
  if (
    !trimmed ||
    [...trimmed].length > 120 ||
    trimmed === '.' ||
    trimmed === '..' ||
    /[/\\:<>"|?*]/.test(trimmed) ||
    trimmed.startsWith('.m2shelf-freenote-') ||
    WINDOWS_RESERVED.has(trimmed.toUpperCase())
  ) {
    return {clean: trimmed, valid: false};
  }
  return {clean: trimmed, valid: true};
}

export function joinDiskPath(baseDirectory: string, ...segments: Array<string | null | undefined>): string {
  const sep = baseDirectory.includes('\\') && !baseDirectory.includes('/') ? '\\' : '/';
  const base = baseDirectory.replace(/[/\\]+$/, '');
  const parts = segments
    .flatMap(seg => (seg ? seg.split(/[/\\]/).filter(Boolean) : []))
    .filter(Boolean);
  if (!parts.length) return base || baseDirectory;
  return `${base}${sep}${parts.join(sep)}`;
}

export function previewNewNotePath(
  baseDirectory: string | null | undefined,
  subfolder: string,
  rawTitle: string,
  fallbackName = 'untitled',
): string {
  const stem = stripNoteInputExtension(rawTitle);
  const {clean} = sanitizeNoteSegmentPreview(stem);
  const fileName = `${clean || fallbackName}.md`;
  const normalizedSub = normalizeRelativePath(subfolder);
  if (!baseDirectory) {
    return normalizedSub ? `${normalizedSub}/${fileName}` : fileName;
  }
  return joinDiskPath(baseDirectory, normalizedSub, fileName);
}

export function previewNewSubfolderPath(
  baseDirectory: string | null | undefined,
  parentSubfolder: string,
  rawFolderName: string,
  fallbackName = 'new-folder',
): string {
  const {clean} = sanitizeNoteSegmentPreview(rawFolderName);
  const segment = clean || fallbackName;
  const normalizedParent = normalizeRelativePath(parentSubfolder);
  if (!baseDirectory) {
    return normalizedParent ? `${normalizedParent}/${segment}` : segment;
  }
  return joinDiskPath(baseDirectory, normalizedParent, segment);
}

export function previewRenameNotePath(
  baseDirectory: string | null | undefined,
  currentRelativePath: string,
  rawNewTitle: string,
): string {
  const normalized = normalizeRelativePath(currentRelativePath);
  const lastSlash = normalized.lastIndexOf('/');
  const subfolder = lastSlash >= 0 ? normalized.slice(0, lastSlash) : '';
  const currentStem = stripNoteInputExtension(lastSlash >= 0 ? normalized.slice(lastSlash + 1) : normalized);
  return previewNewNotePath(baseDirectory, subfolder, rawNewTitle, currentStem || 'untitled');
}

export function buildFolderTree(listing: FreeNotesListing): FreeFolderTree {
  const rootKey = listing.rootKey;
  const directory = listing.directory ?? '';
  const name = folderDisplayName(directory, listing.name);
  const nodeMap = new Map<string, FreeNoteTreeNode>();
  const topFolders: FreeNoteTreeNode[] = [];
  const rootNotes: FreeNoteSummary[] = [];

  const ensureFolder = (folderPath: string): FreeNoteTreeNode | null => {
    const normalized = normalizeRelativePath(folderPath);
    if (!normalized) return null;
    const existing = nodeMap.get(normalized);
    if (existing) return existing;
    const parts = normalized.split('/');
    let parent: FreeNoteTreeNode | null = null;
    let currentPath = '';
    for (let i = 0; i < parts.length; i++) {
      currentPath = currentPath ? `${currentPath}/${parts[i]}` : parts[i];
      let node = nodeMap.get(currentPath);
      if (!node) {
        node = {
          kind: 'folder',
          rootKey,
          path: currentPath,
          name: parts[i],
          depth: i,
          children: [],
          notes: [],
          totalNotes: 0,
          totalSubfolders: 0,
        };
        nodeMap.set(currentPath, node);
        if (parent) parent.children.push(node);
        else topFolders.push(node);
      }
      parent = node;
    }
    return parent;
  };

  for (const sub of listing.subfolders) {
    ensureFolder(sub);
  }

  for (const item of listing.items) {
    const normalizedSub = normalizeRelativePath(item.subfolder);
    if (!normalizedSub) {
      rootNotes.push(item);
    } else {
      const folderNode = ensureFolder(normalizedSub);
      if (folderNode) folderNode.notes.push(item);
      else rootNotes.push(item);
    }
  }

  const computeCounts = (node: FreeNoteTreeNode): {notes: number; subfolders: number} => {
    node.children.sort((a, b) => a.name.localeCompare(b.name, undefined, {numeric: true, sensitivity: 'base'}));
    let notes = node.notes.length;
    let subfolders = node.children.length;
    for (const child of node.children) {
      const counts = computeCounts(child);
      notes += counts.notes;
      subfolders += counts.subfolders;
    }
    node.totalNotes = notes;
    node.totalSubfolders = subfolders;
    return {notes, subfolders};
  };

  topFolders.sort((a, b) => a.name.localeCompare(b.name, undefined, {numeric: true, sensitivity: 'base'}));
  let totalNotes = rootNotes.length;
  for (const child of topFolders) {
    totalNotes += computeCounts(child).notes;
  }

  return {
    rootKey,
    name,
    directory,
    unavailable: Boolean(listing.unavailable),
    truncated: listing.truncated,
    rootNotes,
    children: topFolders,
    totalNotes,
    subfolders: listing.subfolders,
  };
}

export function treeCollapseKey(rootKey: string, subfolder = ''): string {
  const sub = normalizeRelativePath(subfolder);
  return sub ? `${rootKey}::${sub}` : rootKey;
}

export function loadCollapsedNoteTree(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(TREE_COLLAPSED_KEY) ?? '[]') as unknown;
    if (Array.isArray(raw)) {
      return new Set(raw.filter((item): item is string => typeof item === 'string').slice(0, MAX_COLLAPSED_ENTRIES));
    }
  } catch {
    /* Fall back cleanly to expanded tree. */
  }
  return new Set();
}

export function saveCollapsedNoteTree(keys: Set<string>) {
  try {
    localStorage.setItem(TREE_COLLAPSED_KEY, JSON.stringify([...keys].slice(0, MAX_COLLAPSED_ENTRIES)));
  } catch {
    /* Restricted storage must not block tree toggling. */
  }
}
