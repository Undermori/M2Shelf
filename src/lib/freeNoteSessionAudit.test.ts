import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {api} from './api';
import {acceptFreeNoteDiskVersion, changeFreeNote, findFreeNoteSession, flushFreeNote, flushFreeNotes, getFreeNoteSession, hasUnsavedFreeNotes, overwriteFreeNoteWithDraft, refreshFreeNote, removeFreeNoteSession, resetFreeNoteSessionsForTests, setFreeNoteActiveRoot} from './freeNoteSessions';
import type {FreeNoteDocument} from '../types/workspace';

vi.mock('./api', () => ({api: {saveFreeNote: vi.fn(), readFreeNote: vi.fn()}}));
const document = (body = 'original', revision = 'r0', relativePath = 'a.md', rootKey = 'root-a'): FreeNoteDocument => ({rootKey, relativePath, title: relativePath, subfolder: '', body, revision, modifiedAt: '', readOnly: false, encoding: 'UTF-8'});
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(yes => {resolve = yes;}); return {promise, resolve}; }
async function tick() { await Promise.resolve(); await Promise.resolve(); }
beforeEach(() => {vi.useFakeTimers(); vi.resetAllMocks(); resetFreeNoteSessionsForTests(); setFreeNoteActiveRoot('root-a');});
afterEach(() => {resetFreeNoteSessionsForTests(); vi.useRealTimers();});

describe('folder draft session audit', () => {
  it('deduplicates the whole save drain and serializes edits against the previous receipt revision', async () => {
    const first = deferred<FreeNoteDocument>();
    const s = getFreeNoteSession('root-a', document());
    vi.mocked(api.saveFreeNote).mockReturnValueOnce(first.promise).mockResolvedValueOnce(document('second', 'r2'));
    changeFreeNote(s, 'first');
    const save = flushFreeNote(s);
    expect(flushFreeNote(s)).toBe(save);
    await tick();
    changeFreeNote(s, 'second');
    expect(flushFreeNote(s)).toBe(save);
    first.resolve(document('first', 'r1'));
    expect(await save).toBe(true);
    expect(api.saveFreeNote).toHaveBeenNthCalledWith(1, 'a.md', 'first', 'r0', 'root-a');
    expect(api.saveFreeNote).toHaveBeenNthCalledWith(2, 'a.md', 'second', 'r1', 'root-a');
    expect(s.value.body).toBe('second');
    expect(hasUnsavedFreeNotes()).toBe(false);
  });

  it.each(['body', 'root', 'path', 'revision'] as const)('retains the draft on a mismatched %s receipt', async field => {
    const s = getFreeNoteSession('root-a', document());
    const receipt = document('draft', 'r1');
    if (field === 'body') receipt.body = 'unrelated';
    if (field === 'root') receipt.rootKey = 'root-b';
    if (field === 'path') receipt.relativePath = 'b.md';
    if (field === 'revision') receipt.revision = '';
    vi.mocked(api.saveFreeNote).mockResolvedValue(receipt);
    changeFreeNote(s, 'draft');
    expect(await flushFreeNote(s)).toBe(false);
    expect(s.value.body).toBe('draft');
    expect(s.value.document.body).toBe('original');
    expect(String(s.value.error)).toContain('FREE_NOTE_RECEIPT_MISMATCH');
  });

  it('a delayed receipt only acknowledges its original root/path session', async () => {
    const first = deferred<FreeNoteDocument>();
    vi.mocked(api.saveFreeNote).mockReturnValue(first.promise);
    const a = getFreeNoteSession('root-a', document());
    changeFreeNote(a, 'saved a');
    const saving = flushFreeNote(a); await tick();
    setFreeNoteActiveRoot('root-b');
    const b = getFreeNoteSession('root-b', document('b original', 'b0', 'a.md', 'root-b'));
    changeFreeNote(b, 'b draft');
    first.resolve(document('saved a', 'r1'));
    expect(await saving).toBe(true);
    expect(a.value.document.body).toBe('saved a');
    expect(b.value.body).toBe('b draft');
    expect(b.value.document.body).toBe('b original');
  });

  it('does not resurrect a removed session when its old receipt arrives', async () => {
    const pending = deferred<FreeNoteDocument>();
    vi.mocked(api.saveFreeNote).mockReturnValue(pending.promise);
    const old = getFreeNoteSession('root-a', document());
    changeFreeNote(old, 'old draft');
    const saving = flushFreeNote(old); await tick();
    removeFreeNoteSession(old);
    const replacement = getFreeNoteSession('root-a', document('replacement', 'new'));
    pending.resolve(document('old draft', 'r1'));
    expect(await saving).toBe(false);
    expect(replacement.value.body).toBe('replacement');
  });

  it('reads the disk after a CAS failure and keeps the local draft until explicit resolution', async () => {
    const s = getFreeNoteSession('root-a', document());
    vi.mocked(api.saveFreeNote).mockRejectedValueOnce(Object.assign(new Error('localized message'), {causeValue: 'FREE_NOTE_CONFLICT'}));
    vi.mocked(api.readFreeNote).mockResolvedValue(document('external', 'r2'));
    changeFreeNote(s, 'local');
    expect(await flushFreeNote(s)).toBe(false);
    expect(s.value.body).toBe('local');
    expect(s.value.conflict?.body).toBe('external');
    expect(hasUnsavedFreeNotes()).toBe(true);
    acceptFreeNoteDiskVersion(s);
    expect(s.value.body).toBe('external');
    expect(hasUnsavedFreeNotes()).toBe(false);
  });

  it('explicit overwrite uses the latest conflict revision and never an empty revision', async () => {
    const s = getFreeNoteSession('root-a', document());
    changeFreeNote(s, 'local');
    vi.mocked(api.readFreeNote).mockResolvedValue(document('external', 'r2'));
    expect(await refreshFreeNote(s)).toBe('conflict');
    vi.mocked(api.saveFreeNote).mockResolvedValue(document('local', 'r3'));
    expect(await overwriteFreeNoteWithDraft(s)).toBe(true);
    expect(api.saveFreeNote).toHaveBeenCalledWith('a.md', 'local', 'r2', 'root-a');
  });

  it('waits for an in-flight save before reconciling a newer external version', async () => {
    const pending = deferred<FreeNoteDocument>();
    const s = getFreeNoteSession('root-a', document());
    vi.mocked(api.saveFreeNote).mockReturnValue(pending.promise);
    vi.mocked(api.readFreeNote).mockResolvedValue(document('newer external', 'r2'));
    changeFreeNote(s, 'saved local');
    const saving = flushFreeNote(s); await tick();
    const refresh = refreshFreeNote(s); await tick();
    expect(api.readFreeNote).not.toHaveBeenCalled();
    pending.resolve(document('saved local', 'r1'));
    expect(await saving).toBe(true);
    expect(await refresh).toBe('updated');
    expect(s.value.body).toBe('newer external');
    expect(s.value.document.revision).toBe('r2');
  });

  it('keeps the draft if editing starts during an external read, and ignores older reads', async () => {
    const older = deferred<FreeNoteDocument>();
    const newer = deferred<FreeNoteDocument>();
    const s = getFreeNoteSession('root-a', document());
    vi.mocked(api.readFreeNote).mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    const first = refreshFreeNote(s); const second = refreshFreeNote(s);
    changeFreeNote(s, 'local during read');
    newer.resolve(document('newer disk', 'r2'));
    expect(await second).toBe('conflict');
    older.resolve(document('older disk', 'r1'));
    expect(await first).toBe('unchanged');
    expect(s.value.body).toBe('local during read');
    expect(s.value.conflict?.revision).toBe('r2');
  });

  it('keeps the last successful text on temporary read failures', async () => {
    const s = getFreeNoteSession('root-a', document());
    vi.mocked(api.readFreeNote).mockRejectedValue(new Error('FREE_NOTE_NOT_FOUND'));
    expect(await refreshFreeNote(s)).toBe('failed');
    expect(s.value.body).toBe('original');
    expect(s.value.readError).toBe(true);
  });

  it('never releases a successful guard for a new edit made by a completion subscriber', async () => {
    const s = getFreeNoteSession('root-a', document());
    vi.mocked(api.saveFreeNote).mockResolvedValue(document('first', 'r1'));
    let changed = false;
    s.listeners.add(() => {if (!changed && !s.value.saving && s.value.document.revision === 'r1') {changed = true; changeFreeNote(s, 'later draft');}});
    changeFreeNote(s, 'first');
    expect(await flushFreeNote(s)).toBe(false);
    expect(s.value.body).toBe('later draft');
    expect(hasUnsavedFreeNotes()).toBe(true);
  });

  it('flush-all notices a new edit on a queue that finished before another queue', async () => {
    const second = deferred<FreeNoteDocument>();
    const a = getFreeNoteSession('root-a', document());
    const b = getFreeNoteSession('root-a', document('b', 'b0', 'b.md'));
    vi.mocked(api.saveFreeNote).mockResolvedValueOnce(document('a saved', 'r1')).mockReturnValueOnce(second.promise);
    changeFreeNote(a, 'a saved'); changeFreeNote(b, 'b saved');
    const all = flushFreeNotes();
    for (let i = 0; i < 8; i++) await tick();
    changeFreeNote(a, 'new a draft');
    second.resolve(document('b saved', 'b1', 'b.md'));
    expect(await all).toBe(false);
    expect(a.value.body).toBe('new a draft');
  });

  it('bounds inactive clean sessions without evicting failed drafts or mounted notes', () => {
    const draft = getFreeNoteSession('root-a', document('draft original', 'r0', 'draft.md'));
    changeFreeNote(draft, 'unsaved');
    const mounted = getFreeNoteSession('root-a', document('mounted', 'r0', 'mounted.md'));
    mounted.listeners.add(() => {});
    for (let i = 0; i < 140; i++) getFreeNoteSession('root-a', document('clean', 'r0', `clean-${i}.md`));
    expect(findFreeNoteSession('root-a', 'draft.md')).toBe(draft);
    expect(findFreeNoteSession('root-a', 'mounted.md')).toBe(mounted);
    expect(findFreeNoteSession('root-a', 'clean-0.md')).toBeUndefined();
    const count = Array.from({length: 140}, (_, i) => findFreeNoteSession('root-a', `clean-${i}.md`)).filter(Boolean).length;
    expect(count).toBe(128);
  });
});
