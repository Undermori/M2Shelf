import {api} from './api';
import type {FreeNoteDocument} from '../types/workspace';

export interface FreeNoteSessionValue {
  document: FreeNoteDocument;
  body: string;
  saving: boolean;
  error: unknown | null;
  conflict: FreeNoteDocument | null;
  readError: boolean;
}
export interface FreeNoteSession {
  readonly rootKey: string;
  readonly path: string;
  readonly key: string;
  value: FreeNoteSessionValue;
  listeners: Set<() => void>;
  generation: number;
  readGeneration: number;
  saveSequence: number;
  timer: ReturnType<typeof setTimeout> | null;
  pending: Promise<boolean> | null;
}

const sessions = new Map<string, FreeNoteSession>();
const MAX_INACTIVE_CLEAN_SESSIONS = 128;
let activeRootKeys = new Set<string>();
export const freeNoteIdentity = (rootKey: string, path: string) => JSON.stringify([rootKey, path]);
export function setFreeNoteActiveRoot(rootKey: string) { activeRootKeys = rootKey ? new Set([rootKey]) : new Set(); }
export function setFreeNoteActiveRoots(rootKeys: string[]) { activeRootKeys = new Set(rootKeys.filter(Boolean)); }
function publish(s: FreeNoteSession, patch: Partial<FreeNoteSessionValue>) {
  s.value = {...s.value, ...patch};
  s.listeners.forEach(listener => listener());
}
function dirty(s: FreeNoteSession) { return s.value.body !== s.value.document.body; }
function retainedDraft(s: FreeNoteSession) { return dirty(s) || Boolean(s.value.conflict); }
function current(s: FreeNoteSession) { return sessions.get(s.key) === s && activeRootKeys.has(s.rootKey); }
function trimCleanSessions() {
  const inactive = [...sessions.values()].filter(s => !s.listeners.size && !s.pending && !s.value.saving && !retainedDraft(s));
  for (const old of inactive.slice(0, Math.max(0, inactive.length - MAX_INACTIVE_CLEAN_SESSIONS))) {
    if (old.timer) clearTimeout(old.timer);
    old.readGeneration++;
    sessions.delete(old.key);
  }
}
function touch(s: FreeNoteSession) { sessions.delete(s.key); sessions.set(s.key, s); }
export function findFreeNoteSession(rootKey: string, path: string) {
  const result = sessions.get(freeNoteIdentity(rootKey, path));
  if (result) touch(result);
  return result;
}
export function getFreeNoteSession(rootKey: string, document: FreeNoteDocument): FreeNoteSession {
  if (!rootKey || document.rootKey !== rootKey || !document.relativePath) throw new Error('FREE_NOTE_RECEIPT_MISMATCH');
  const key = freeNoteIdentity(rootKey, document.relativePath);
  const existing = sessions.get(key);
  if (existing) { touch(existing); return existing; }
  const s: FreeNoteSession = {rootKey, path: document.relativePath, key,
    value: {document, body: document.body, saving: false, error: null, conflict: null, readError: false},
    listeners: new Set(), generation: 0, readGeneration: 0, saveSequence: 0, timer: null, pending: null};
  sessions.set(key, s);
  trimCleanSessions();
  return s;
}
export function changeFreeNote(s: FreeNoteSession, body: string) {
  if (s.value.document.readOnly || sessions.get(s.key) !== s) return;
  s.generation++;
  touch(s);
  publish(s, {body, error: null});
  if (s.timer) clearTimeout(s.timer);
  s.timer = setTimeout(() => { s.timer = null; void flushFreeNote(s); }, 650);
}
function code(error: unknown) {
  return String(error && typeof error === 'object' && 'causeValue' in error ? error.causeValue : error);
}

/** Read completion is fenced against later reads, writes, removal and root changes. */
async function readDisk(s: FreeNoteSession, preserveDraft = false): Promise<'updated' | 'unchanged' | 'conflict' | 'failed'> {
  const request = ++s.readGeneration;
  try {
    const fresh = await api.readFreeNote(s.path, s.rootKey);
    if (request !== s.readGeneration || !current(s)) return 'unchanged';
    if (fresh.rootKey !== s.rootKey || fresh.relativePath !== s.path || !fresh.revision) throw new Error('FREE_NOTE_RECEIPT_MISMATCH');
    if (fresh.revision === s.value.document.revision) { publish(s, {readError: false, conflict: null}); return 'unchanged'; }
    if (preserveDraft || s.pending || retainedDraft(s)) {
      if (s.timer) { clearTimeout(s.timer); s.timer = null; }
      publish(s, {conflict: fresh, readError: false});
      return 'conflict';
    }
    publish(s, {document: fresh, body: fresh.body, error: null, conflict: null, readError: false});
    return 'updated';
  } catch {
    if (request === s.readGeneration && current(s)) publish(s, {readError: true});
    return 'failed';
  }
}

/** One writer per root/path. Every waiter shares the complete drain, not one save receipt. */
export function flushFreeNote(s: FreeNoteSession): Promise<boolean> {
  if (s.timer) { clearTimeout(s.timer); s.timer = null; }
  if (s.pending) return s.pending;
  if (s.value.conflict) return Promise.resolve(false);
  if (!dirty(s)) return Promise.resolve(true);
  if (s.value.document.readOnly) return Promise.resolve(false);
  // Start in a microtask so pending is installed before subscribers can reenter.
  const operation = Promise.resolve().then(async (): Promise<boolean> => {
    publish(s, {saving: true, error: null});
    try {
      for (;;) {
        if (s.value.conflict || s.value.document.readOnly) return false;
        if (!dirty(s)) {
          // Include edits queued by another save/read completion before declaring
          // the navigation/close barrier clean.
          await Promise.resolve();
          if (!retainedDraft(s)) return true;
          continue;
        }
        if (!current(s)) throw new Error('FREE_NOTE_ROOT_CHANGED');
        const body = s.value.body;
        const generation = s.generation;
        const revision = s.value.document.revision;
        if (!revision) throw new Error('FREE_NOTE_CONFLICT');
        const sequence = ++s.saveSequence;
        s.readGeneration++;
        const receipt = await api.saveFreeNote(s.path, body, revision, s.rootKey);
        if (sessions.get(s.key) !== s || sequence !== s.saveSequence || receipt.rootKey !== s.rootKey || receipt.relativePath !== s.path ||
            !receipt.revision || receipt.readOnly || receipt.body !== body || generation > s.generation) {
          throw new Error('FREE_NOTE_RECEIPT_MISMATCH');
        }
        s.readGeneration++;
        publish(s, {document: receipt, body: generation === s.generation ? body : s.value.body,
          conflict: null, readError: false});
      }
    } catch (error) {
      publish(s, {error});
      if (current(s) && /FREE_NOTE_(CONFLICT|ENCODING)/.test(code(error))) await readDisk(s, true);
      return false;
    }
  }).then(result => {
    if (s.pending === operation) s.pending = null;
    publish(s, {saving: false});
    trimCleanSessions();
    // A subscriber may have made a final synchronous edit; never release a
    // navigation guard merely because the previous revision was acknowledged.
    return result && !retainedDraft(s);
  });
  s.pending = operation;
  return operation;
}

/** Reconcile after an in-flight write, including external changes newer than its receipt. */
export async function refreshFreeNote(s: FreeNoteSession): Promise<'updated' | 'unchanged' | 'conflict' | 'failed'> {
  if (s.pending) await s.pending;
  if (!current(s)) return 'unchanged';
  return readDisk(s);
}
export function acceptFreeNoteDiskVersion(s: FreeNoteSession) {
  const fresh = s.value.conflict;
  if (!fresh || s.pending || !current(s)) return;
  if (s.timer) { clearTimeout(s.timer); s.timer = null; }
  s.generation++; s.readGeneration++;
  publish(s, {document: fresh, body: fresh.body, conflict: null, error: null, readError: false});
}
export async function overwriteFreeNoteWithDraft(s: FreeNoteSession): Promise<boolean> {
  if (!s.value.conflict || s.value.conflict.readOnly || s.pending || !current(s)) return false;
  s.readGeneration++;
  publish(s, {document: s.value.conflict, conflict: null, error: null});
  return flushFreeNote(s);
}
export function removeFreeNoteSession(s: FreeNoteSession) {
  if (s.timer) clearTimeout(s.timer);
  s.readGeneration++; s.saveSequence++;
  sessions.delete(s.key);
}
export function removeFreeNoteSessionsForRoot(rootKey: string) {
  for (const s of [...sessions.values()]) {
    if (s.rootKey === rootKey) removeFreeNoteSession(s);
  }
}
export function removeFreeNoteSessionsInSubfolder(rootKey: string, subfolder: string) {
  const prefix = `${subfolder.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')}/`;
  if (prefix === '/') return;
  for (const s of [...sessions.values()]) {
    if (s.rootKey === rootKey && s.path.startsWith(prefix)) removeFreeNoteSession(s);
  }
}
export async function flushFreeNotes(): Promise<boolean> {
  const results = await Promise.all([...sessions.values()].map(flushFreeNote));
  return results.every(Boolean) && !hasUnsavedFreeNotes();
}
export function hasUnsavedFreeNotes() { return [...sessions.values()].some(s => Boolean(s.pending) || s.value.saving || retainedDraft(s)); }

/** Only tests use this; real unmounts retain drafts, including failed writes. */
export function resetFreeNoteSessionsForTests() {
  sessions.forEach(s => { if (s.timer) clearTimeout(s.timer); });
  sessions.clear(); activeRootKeys = new Set();
}
