// @vitest-environment jsdom
import {act, cleanup, render} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {flushAllNoteDrafts, NotesLifecycle} from '../components/NotesLifecycle';

const mocks = vi.hoisted(() => ({
  privateFlush: vi.fn<() => Promise<void>>(),
  freeFlush: vi.fn<() => Promise<boolean>>(),
  settingsFlush: vi.fn<() => Promise<void>>(),
  privateDirty: vi.fn<() => boolean>(),
  freeDirty: vi.fn<() => boolean>(),
  close: vi.fn<() => Promise<void>>(),
  unsubscribe: vi.fn(),
  handler: null as null | ((event: {preventDefault: () => void}) => Promise<void>),
}));
vi.mock('../lib/api', () => ({desktopAvailable: true}));
vi.mock('../components/PrivateNote', () => ({flushPrivateNotes: mocks.privateFlush, hasUnsavedPrivateNotes: mocks.privateDirty}));
vi.mock('../lib/freeNoteSessions', () => ({flushFreeNotes: mocks.freeFlush, hasUnsavedFreeNotes: mocks.freeDirty}));
vi.mock('../lib/settingsStore', () => ({useAppSettings: () => ({flush: mocks.settingsFlush})}));
vi.mock('../components/FreeNotesLifecycle', () => ({FreeNotesLifecycle: () => null}));
vi.mock('@tauri-apps/api/window', () => ({getCurrentWindow: () => ({
  close: mocks.close,
  onCloseRequested: async (handler: typeof mocks.handler) => {mocks.handler = handler; return mocks.unsubscribe;},
})}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(yes => {resolve = yes;});
  return {promise, resolve};
}
async function mount() {
  const view = render(<NotesLifecycle/>);
  await act(async () => {await Promise.resolve();});
  expect(mocks.handler).not.toBeNull();
  return view;
}
const closeEvent = () => ({preventDefault: vi.fn()});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.handler = null;
  mocks.privateFlush.mockResolvedValue(undefined);
  mocks.freeFlush.mockResolvedValue(true);
  mocks.settingsFlush.mockResolvedValue(undefined);
  mocks.privateDirty.mockReturnValue(false);
  mocks.freeDirty.mockReturnValue(false);
  mocks.close.mockResolvedValue(undefined);
});
afterEach(cleanup);

describe('one native close transaction for every note queue', () => {
  it('awaits both independent queues even if one rejects', async () => {
    const free = deferred<boolean>();
    mocks.privateFlush.mockRejectedValueOnce(new Error('NOTE_CONFLICT'));
    mocks.freeFlush.mockReturnValueOnce(free.promise);
    let settled = false;
    const result = flushAllNoteDrafts().then(value => {settled = true; return value;});
    await Promise.resolve();
    expect(settled).toBe(false);
    free.resolve(true);
    expect(await result).toBe(false);
  });

  it('keeps the window open and reports a failed folder draft', async () => {
    mocks.freeFlush.mockResolvedValueOnce(false);
    const failed = vi.fn();
    window.addEventListener('m2shelf-note-save-failed', failed);
    try {
      await mount();
      const event = closeEvent();
      await act(async () => {await mocks.handler!(event);});
      expect(event.preventDefault).toHaveBeenCalledOnce();
      expect(mocks.close).not.toHaveBeenCalled();
      expect(failed).toHaveBeenCalledOnce();
    } finally {window.removeEventListener('m2shelf-note-save-failed', failed);}
  });

  it('coalesces repeated close requests while a save is pending', async () => {
    const free = deferred<boolean>();
    mocks.freeFlush.mockReturnValueOnce(free.promise);
    await mount();
    const first = mocks.handler!(closeEvent());
    const secondEvent = closeEvent();
    await mocks.handler!(secondEvent);
    expect(secondEvent.preventDefault).toHaveBeenCalledOnce();
    expect(mocks.close).not.toHaveBeenCalled();
    await act(async () => {free.resolve(true); await first;});
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.settingsFlush).toHaveBeenCalledOnce();
  });

  it('drains edits made while the settings save was pending before closing', async () => {
    const settings = deferred<void>();
    mocks.settingsFlush.mockReturnValueOnce(settings.promise);
    let dirty = false;
    mocks.freeDirty.mockImplementation(() => dirty);
    mocks.freeFlush.mockImplementation(async () => {dirty = false; return true;});
    mocks.close.mockImplementation(async () => {expect(dirty).toBe(false);});
    await mount();
    const pending = mocks.handler!(closeEvent());
    await act(async () => {await Promise.resolve(); await Promise.resolve();});
    expect(mocks.settingsFlush).toHaveBeenCalledOnce();
    dirty = true;
    await act(async () => {settings.resolve(undefined); await pending;});
    expect(dirty).toBe(false);
    expect(mocks.freeFlush.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it('rechecks new edits even after an earlier close was authorized', async () => {
    let dirty = false;
    mocks.freeDirty.mockImplementation(() => dirty);
    mocks.freeFlush.mockImplementation(async () => {dirty = false; return true;});
    mocks.close.mockImplementation(async () => {expect(dirty).toBe(false);});
    await mount();
    await act(async () => {await mocks.handler!(closeEvent());});
    dirty = true;
    const newer = closeEvent();
    await act(async () => {await mocks.handler!(newer);});
    expect(newer.preventDefault).toHaveBeenCalledOnce();
    expect(dirty).toBe(false);
    expect(mocks.close).toHaveBeenCalledTimes(2);
  });

  it('does not report all drafts clean if a finished queue is edited while another waits', async () => {
    const privateQueue = deferred<void>();
    mocks.privateFlush.mockReturnValueOnce(privateQueue.promise);
    const pending = flushAllNoteDrafts();
    await Promise.resolve();
    mocks.freeDirty.mockReturnValue(true);
    privateQueue.resolve(undefined);
    expect(await pending).toBe(false);
  });

  it('does not close a disposed owner after its pending save completes', async () => {
    const free = deferred<boolean>();
    mocks.freeFlush.mockReturnValueOnce(free.promise);
    const view = await mount();
    const pending = mocks.handler!(closeEvent());
    view.unmount();
    await act(async () => {free.resolve(true); await pending;});
    expect(mocks.close).not.toHaveBeenCalled();
    expect(mocks.unsubscribe).toHaveBeenCalledOnce();
  });

  it('permits a deliberate retry after a native close failure', async () => {
    mocks.close.mockRejectedValueOnce(new Error('native close failed'));
    await mount();
    await act(async () => {await mocks.handler!(closeEvent());});
    await act(async () => {await mocks.handler!(closeEvent());});
    expect(mocks.close).toHaveBeenCalledTimes(2);
  });
});
