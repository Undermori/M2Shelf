type FocusShortcutEvent = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;

/** Physical codes keep these commands usable when an IME changes the printed key. */
export function isNoteFocusShortcut(event: FocusShortcutEvent): boolean {
  const key = event.key.toLowerCase();
  if (event.metaKey) return false;
  if (event.ctrlKey && !event.altKey && !event.shiftKey) return event.code === 'Backslash' || key === '\\';
  if (!event.ctrlKey && !event.altKey && !event.shiftKey) return event.code === 'F11' || key === 'f11';
  return event.altKey && !event.ctrlKey && (event.code === 'KeyZ' || key === 'z');
}

export function noteFocusShortcutBlocked(event: KeyboardEvent): boolean {
  return event.defaultPrevented || event.repeat || event.isComposing
    || Boolean(document.querySelector('[aria-modal="true"], dialog[open]'))
    || (event.target instanceof Element && Boolean(event.target.closest('input, select')));
}

const FREE_NOTE_MODE_KEY = 'm2shelf.freeNotes.mdMode.v1';
export type NoteMode = 'edit' | 'split' | 'preview';
export function loadFreeNoteMode(): NoteMode {
  try {
    const mode = window.localStorage.getItem(FREE_NOTE_MODE_KEY);
    if (mode === 'edit' || mode === 'split' || mode === 'preview') return mode;
  } catch { /* Restricted storage uses reading-first defaults. */ }
  return 'preview';
}
export function saveFreeNoteMode(mode: NoteMode) {
  try { window.localStorage.setItem(FREE_NOTE_MODE_KEY, mode); } catch { /* Mode never gates saving. */ }
}
