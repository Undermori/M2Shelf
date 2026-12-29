import {freeNoteIdentity} from './freeNoteSessions';
import {isPresetReadingSkinId, type PresetReadingSkinId} from './readingSkins';

export interface ReadingPosition {block: string; offset: number; scrollTop: number; heading: string;}
export interface NoteTypography {fontSize: number; lineHeight: number; width: '720' | '920' | 'full'; skin: PresetReadingSkinId; speechRateCpm?: number;}
export interface FreeNotePreferences {
  typography: NoteTypography;
  pinned: string[];
  recent: string[];
  last: Record<string, string>;
  positions: Record<string, ReadingPosition>;
  sidebarCollapsed: boolean;
}
export const DEFAULT_SPEECH_RATE_CPM = 280;
export const DEFAULT_NOTE_TYPOGRAPHY: NoteTypography = {fontSize: 16, lineHeight: 1.8, width: '720', skin: 'APP', speechRateCpm: DEFAULT_SPEECH_RATE_CPM};
const KEY = 'm2shelf.freeNotes.reading.v1';
export const FREE_NOTE_PREFERENCES_EVENT = 'm2shelf:note-reading-preferences';
const empty = (): FreeNotePreferences => ({typography: {...DEFAULT_NOTE_TYPOGRAPHY}, pinned: [], recent: [], last: {}, positions: {}, sidebarCollapsed: false});
function object(value: unknown): value is Record<string, unknown> { return Boolean(value) && typeof value === 'object' && !Array.isArray(value); }
export function loadFreeNotePreferences(): FreeNotePreferences {
  const result = empty();
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? 'null');
    if (!object(raw)) return result;
    if (object(raw.typography)) {
      if (typeof raw.typography.fontSize === 'number' && Number.isFinite(raw.typography.fontSize)) result.typography.fontSize = Math.max(13, Math.min(22, raw.typography.fontSize));
      if (typeof raw.typography.lineHeight === 'number' && Number.isFinite(raw.typography.lineHeight)) result.typography.lineHeight = Math.max(1.5, Math.min(2.2, raw.typography.lineHeight));
      if (raw.typography.width === '720' || raw.typography.width === '920' || raw.typography.width === 'full') result.typography.width = raw.typography.width;
      if (isPresetReadingSkinId(raw.typography.skin)) result.typography.skin = raw.typography.skin;
      if (typeof raw.typography.speechRateCpm === 'number' && Number.isFinite(raw.typography.speechRateCpm)) {
        result.typography.speechRateCpm = Math.max(150, Math.min(450, Math.round(raw.typography.speechRateCpm / 10) * 10));
      }
    }
    if (typeof raw.sidebarCollapsed === 'boolean') result.sidebarCollapsed = raw.sidebarCollapsed;
    for (const field of ['pinned', 'recent'] as const) {
      if (Array.isArray(raw[field])) result[field] = [...new Set(raw[field].filter((value): value is string => typeof value === 'string' && value.length < 8192))].slice(0, field === 'pinned' ? 100 : 30);
    }
    if (object(raw.last)) result.last = Object.fromEntries(Object.entries(raw.last).filter((entry): entry is [string, string] => typeof entry[1] === 'string').slice(-20));
    if (object(raw.positions)) {
      for (const [key, value] of Object.entries(raw.positions).slice(-50)) {
        if (object(value) && typeof value.block === 'string' && typeof value.heading === 'string' && typeof value.offset === 'number' && Number.isFinite(value.offset) && typeof value.scrollTop === 'number' && Number.isFinite(value.scrollTop)) {
          result.positions[key] = {block: value.block, heading: value.heading, offset: value.offset, scrollTop: Math.max(0, value.scrollTop)};
        }
      }
    }
  } catch { /* Restricted storage and malformed historical preferences use defaults. */ }
  return result;
}
export function saveFreeNotePreferences(prefs: FreeNotePreferences) {
  try { window.localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* Preferences never gate note saving. */ }
  window.dispatchEvent(new CustomEvent<FreeNotePreferences>(FREE_NOTE_PREFERENCES_EVENT, {detail: prefs}));
}
export function rememberFreeNote(prefs: FreeNotePreferences, root: string, path: string): FreeNotePreferences {
  const key = freeNoteIdentity(root, path);
  return {...prefs, recent: [key, ...prefs.recent.filter(item => item !== key)].slice(0, 30),
    last: Object.fromEntries([...Object.entries(prefs.last).filter(([key]) => key !== root), [root, path]].slice(-20))};
}
export function rememberFreeNotePosition(prefs: FreeNotePreferences, root: string, path: string, position: ReadingPosition): FreeNotePreferences {
  const key = freeNoteIdentity(root, path);
  return {...prefs, positions: Object.fromEntries([...Object.entries(prefs.positions).filter(([item]) => item !== key), [key, position]].slice(-50))};
}
