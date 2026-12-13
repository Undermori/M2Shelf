import {api} from './api';
import type {SearchHit} from '../types/media';
import type {WorkNoteEntry, ScreenshotImage} from '../types/workbench';
import type {FreeNoteSummary, WorkspaceEntry} from '../types/workspace';

export type KnowledgeSearchSource = '' | 'works' | 'notes' | 'free-notes' | 'screenshots' | 'files';

export interface KnowledgeResults {
  works: SearchHit[];
  notes: WorkNoteEntry[];
  freeNotes?: FreeNoteSummary[];
  screenshots: ScreenshotImage[];
  starredFiles?: WorkspaceEntry[];
  failed: boolean;
}

const isNotConfiguredFreeNotesError = (err: unknown) => {
  if (!err) return false;
  if (typeof err === 'string') return err.includes('FREE_NOTE_NOT_CONFIGURED');
  if (typeof err === 'object') {
    const rec = err as {code?: unknown; message?: unknown};
    return String(rec.code ?? '') === 'FREE_NOTE_NOT_CONFIGURED' || String(rec.message ?? '').includes('FREE_NOTE_NOT_CONFIGURED');
  }
  return false;
};

/** Each source has its own budget, so a large works result cannot crowd out notes. */
export async function searchKnowledge(
  query: string,
  includeWorks = true,
  rootId?: number,
  source: KnowledgeSearchSource = '',
): Promise<KnowledgeResults> {
  const keyword = query.trim().slice(0, 200);
  if (!keyword) return {works: [], notes: [], freeNotes: [], screenshots: [], starredFiles: [], failed: false};
  const wantWorks = includeWorks && (source === '' || source === 'works');
  const wantNotes = source === '' || source === 'notes';
  const wantScreenshots = rootId == null && (source === '' || source === 'screenshots');
  const wantFreeNotes = rootId == null && (source === '' || source === 'free-notes');
  const wantFiles = rootId == null && (source === '' || source === 'files');
  const results = await Promise.allSettled([
    wantWorks ? Promise.resolve().then(() => api.search(keyword, rootId)) : Promise.resolve([] as SearchHit[]),
    wantNotes
      ? Promise.resolve().then(() => api.listWorkNotes({notesOnly: true, rootId: rootId ?? null, mediaKind: null, query: keyword, offset: 0, limit: 12}))
      : Promise.resolve({items: [] as WorkNoteEntry[], total: 0}),
    wantScreenshots
      ? Promise.resolve().then(() => api.screenshots({folderId: null, query: keyword, target: null, starredOnly: false, offset: 0, limit: 12}))
      : Promise.resolve({items: [] as ScreenshotImage[], total: 0}),
    wantFreeNotes
      ? Promise.resolve()
          .then(async () => {
            if (typeof api.listFreeNoteFolders === 'function') {
              const folders = await api.listFreeNoteFolders(keyword, 'recent');
              const merged: FreeNoteSummary[] = [];
              for (const folder of folders) {
                const folderName = folder.name || folder.directory?.split(/[/\\]/).filter(Boolean).pop() || '';
                for (const item of folder.items) {
                  merged.push({...item, rootKey: folder.rootKey, folderName});
                }
              }
              merged.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
              return {items: merged};
            }
            const single = await api.listFreeNotes(keyword, null, 'recent');
            return {items: single.items};
          })
          .catch(err => {
            if (isNotConfiguredFreeNotesError(err)) return {items: [] as FreeNoteSummary[]};
            throw err;
          })
      : Promise.resolve({items: [] as FreeNoteSummary[]}),
    wantFiles
      ? Promise.resolve().then(() => api.workspaceVirtual('STARRED', keyword, 'MODIFIED', true))
      : Promise.resolve([] as WorkspaceEntry[]),
  ]);
  const seen = new Set<string>();
  return {
    works: results[0].status === 'fulfilled' ? results[0].value.filter(hit => {
      const key = hit.comicBook ? `BOOK:${hit.comicBook.id}` : `NODE:${hit.node.id}`;
      if (seen.has(key)) return false; seen.add(key); return true;
    }).slice(0, 12) : [],
    notes: results[1].status === 'fulfilled' ? results[1].value.items : [],
    screenshots: results[2].status === 'fulfilled' ? results[2].value.items : [],
    freeNotes: results[3].status === 'fulfilled' ? results[3].value.items.slice(0, 10) : [],
    starredFiles: results[4].status === 'fulfilled' ? results[4].value.slice(0, 10) : [],
    failed: results.some(result => result.status === 'rejected'),
  };
}
