import {useEffect} from 'react';
import {flushFreeNotes, hasUnsavedFreeNotes} from '../lib/freeNoteSessions';

/** Native close/reload is awaited by App. Browser unload cannot await asynchronous IPC. */
export function FreeNotesLifecycle() {
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!hasUnsavedFreeNotes()) return;
      event.preventDefault(); event.returnValue = '';
      void flushFreeNotes();
    };
    const pageHide = () => { void flushFreeNotes(); };
    window.addEventListener('beforeunload', beforeUnload);
    window.addEventListener('pagehide', pageHide);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      window.removeEventListener('pagehide', pageHide);
    };
  }, []);
  return null;
}
