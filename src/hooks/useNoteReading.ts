import {useCallback, useEffect, useRef, useState, useSyncExternalStore} from 'react';
import {getCurrentWindow} from '@tauri-apps/api/window';
import {desktopAvailable} from '../lib/api';
import {FREE_NOTE_PREFERENCES_EVENT, loadFreeNotePreferences, saveFreeNotePreferences, type FreeNotePreferences, type NoteTypography} from '../lib/freeNotePreferences';

let topState = {alwaysOnTop: false, topBusy: false};
const topListeners = new Set<() => void>();
const subscribeTop = (listener: () => void) => { topListeners.add(listener); return () => { topListeners.delete(listener); }; };
const publishTop = (next: typeof topState) => { topState = next; topListeners.forEach(listener => listener()); };

/** Topmost is a single native window setting, shared by both note surfaces. */
export function useNoteAlwaysOnTop(onError: () => void) {
  const state = useSyncExternalStore(subscribeTop, () => topState);
  const errorRef = useRef(onError); errorRef.current = onError;
  const toggleTop = useCallback(async () => {
    if (!desktopAvailable || topState.topBusy) return;
    const next = !topState.alwaysOnTop;
    publishTop({...topState, topBusy: true});
    try { await getCurrentWindow().setAlwaysOnTop(next); publishTop({alwaysOnTop: next, topBusy: false}); }
    catch { publishTop({...topState, topBusy: false}); errorRef.current(); }
  }, []);
  return {...state, toggleTop};
}

export function useNoteTypography() {
  const [typography, setValue] = useState(() => loadFreeNotePreferences().typography);
  useEffect(() => {
    const refresh = (event: Event) => setValue((event as CustomEvent<FreeNotePreferences>).detail?.typography ?? loadFreeNotePreferences().typography);
    window.addEventListener(FREE_NOTE_PREFERENCES_EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => { window.removeEventListener(FREE_NOTE_PREFERENCES_EVENT, refresh); window.removeEventListener('storage', refresh); };
  }, []);
  const setTypography = useCallback((patch: Partial<NoteTypography>) => {
    const current = loadFreeNotePreferences();
    const next = {...current.typography, ...patch};
    setValue(next); saveFreeNotePreferences({...current, typography: next});
  }, []);
  return {typography, setTypography};
}
