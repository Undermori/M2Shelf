import {useEffect} from 'react';
import {getCurrentWindow} from '@tauri-apps/api/window';
import {desktopAvailable} from '../lib/api';
import {flushFreeNotes, hasUnsavedFreeNotes} from '../lib/freeNoteSessions';
import {flushPrivateNotes, hasUnsavedPrivateNotes} from './PrivateNote';
import {FreeNotesLifecycle} from './FreeNotesLifecycle';
import {useAppSettings} from '../lib/settingsStore';

/** One close transaction owns all note queues; independent guards cannot release each other. */
export async function flushAllNoteDrafts(): Promise<boolean> {
  const results = await Promise.allSettled([flushPrivateNotes(), flushFreeNotes()]);
  return results.every(result => result.status === 'fulfilled' && result.value !== false) && !hasUnsavedFreeNotes() && !hasUnsavedPrivateNotes();
}
export function NotesLifecycle() {
  const {flush: flushSettings} = useAppSettings();
  useEffect(() => {
    if (!desktopAvailable) return;
    let disposed = false, allowed = false, busy = false;
    let stop: (() => void) | undefined;
    const native = getCurrentWindow();
    void native.onCloseRequested(async event => {
      if (allowed && !hasUnsavedPrivateNotes() && !hasUnsavedFreeNotes()) return;
      allowed = false;
      event.preventDefault();
      if (busy) return;
      busy = true;
      try {
        await flushSettings();
        if (!await flushAllNoteDrafts()) throw new Error('NOTE_CONFLICT');
        if (!disposed) { allowed = true; await native.close(); }
      } catch {
        allowed = false;
        window.dispatchEvent(new Event('m2shelf-note-save-failed'));
      } finally { busy = false; }
    }).then(unlisten => { if (disposed) unlisten(); else stop = unlisten; }).catch(() => undefined);
    return () => { disposed = true; stop?.(); };
  }, [flushSettings]);
  return <FreeNotesLifecycle/>;
}
