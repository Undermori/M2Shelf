import type {CollectionTarget} from '../types/collection';
export type StudioLink =
  | {view: 'notes'; target: CollectionTarget; nodeId?: number}
  | {view: 'notes'; freeNotePath: string; freeNoteRootKey?: string}
  | {view: 'notes'; action?: 'open-external' | 'add-folder' | 'new-note' | 'toggle-focus'}
  | {view: 'gallery'; screenshotId?: number; target?: CollectionTarget | null; nodeId?: number}
  | {view: 'files'; folderId?: number; relativeDir?: string};
let pending: StudioLink | null = null;
export function takeStudioLink() {const link = pending; pending = null; return link;}
export function openStudio(link: StudioLink) {
  pending = link;
  window.dispatchEvent(new CustomEvent<StudioLink>('m2shelf-open-studio', {detail: link}));
}
