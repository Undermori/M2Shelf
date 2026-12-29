import {isTauri} from '@tauri-apps/api/core';
import {api} from './api';
import type {ResourceFile} from '../types/media';

const PREVIEWABLE_AUDIO_EXTS = new Set(['mp3', 'flac', 'wav', 'm4a', 'aac', 'ogg', 'opus', 'webm']);
export const MAX_AUDIO_STREAM_BYTES = 4 * 1024 * 1024 * 1024;
const PREFS_KEY = 'm2shelf.audioPlayer.prefs.v1';

export type AudioSourceKind = 'RESOURCE' | 'WORKSPACE';
export type AudioRepeatMode = 'off' | 'all' | 'one';
export type AudioDrawerTab = 'none' | 'queue' | 'lyrics';

export interface AudioSourceInput {
  sourceKind: AudioSourceKind;
  resourceFileId?: number | null;
  folderId?: number | null;
  relativePath?: string | null;
}

export interface LyricLine {
  time: number;
  text: string;
  translation: string | null;
}

export interface AudioCueTrack {
  trackNumber: number;
  title: string;
  performer: string;
  startSec: number;
  endSec: number | null;
}

export interface AudioTrackMetadata {
  title: string;
  artist: string;
  album: string;
  trackNumber: number | null;
  discNumber: number | null;
  durationSecs: number | null;
  sampleRate: number | null;
  bitDepth: number | null;
  bitrateKbps: number | null;
  channels: number | null;
  codec: string;
  fileSize: number;
  hasCover: boolean;
  lyrics: LyricLine[];
  cueTracks: AudioCueTrack[];
}

export interface ResolvedCueAlbum {
  albumTitle: string;
  albumPerformer: string;
  sourceKind: AudioSourceKind;
  resourceFileId: number | null;
  folderId: number | null;
  relativePath: string | null;
  fileName: string;
  extension: string;
  fileSize: number;
  tracks: AudioCueTrack[];
}

export interface AudioTrack {
  /** Stable unique identifier within the player queue. */
  id?: string;
  sourceKind?: AudioSourceKind;
  resourceFileId?: number;
  folderId?: number;
  relativePath?: string;
  title: string;
  extension: string;
  fileSize?: number;
  artist?: string;
  album?: string;
  sourceLabel?: string;
  fallbackCoverUrl?: string | null;
  cueTrackNumber?: number;
  cueStartSec?: number;
  cueEndSec?: number | null;
}

export interface AudioPlayerSnapshot {
  queue: readonly AudioTrack[];
  index: number;
  loading: boolean;
  playing: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  repeatMode: AudioRepeatMode;
  shuffle: boolean;
  drawerTab: AudioDrawerTab;
  metadata: AudioTrackMetadata | null;
  coverUrl: string | null;
  error: string;
}

export function isPreviewableAudioExtension(ext: string): boolean {
  return PREVIEWABLE_AUDIO_EXTS.has(ext.replace(/^\./, '').toLowerCase());
}

export function isCueExtension(ext: string): boolean {
  return ext.replace(/^\./, '').toLowerCase() === 'cue';
}

export function isPreviewableAudioResource(file: ResourceFile): boolean {
  return isPreviewableAudioExtension(file.extension) && file.fileSize > 0 && file.fileSize <= MAX_AUDIO_STREAM_BYTES;
}

export function trackSourceKey(track: AudioTrack): string {
  const kind = track.sourceKind ?? 'RESOURCE';
  if (kind === 'WORKSPACE') {
    return `ws:${track.folderId ?? 0}:${track.relativePath ?? ''}`;
  }
  return `res:${track.resourceFileId ?? 0}`;
}

export function trackIdentity(track: AudioTrack): string {
  if (track.id) return track.id;
  const base = trackSourceKey(track);
  return track.cueTrackNumber != null ? `${base}#t${track.cueTrackNumber}` : base;
}

export function audioStreamUrl(track: AudioTrack): string {
  const kind = track.sourceKind ?? 'RESOURCE';
  if (kind === 'WORKSPACE' && track.folderId && track.relativePath) {
    return `http://m2audio.localhost/workspace/${track.folderId}?p=${encodeURIComponent(track.relativePath)}`;
  }
  return `http://m2audio.localhost/resource/${track.resourceFileId ?? 0}`;
}

export function audioCoverUrl(track: AudioTrack): string {
  const kind = track.sourceKind ?? 'RESOURCE';
  if (kind === 'WORKSPACE' && track.folderId && track.relativePath) {
    return `http://m2audio.localhost/cover/workspace/${track.folderId}?p=${encodeURIComponent(track.relativePath)}`;
  }
  return `http://m2audio.localhost/cover/resource/${track.resourceFileId ?? 0}`;
}

export function formatAudioSpecBadge(meta: AudioTrackMetadata | null, fallbackExt: string): string {
  const codec = (meta?.codec || fallbackExt.replace(/^\./, '')).toUpperCase();
  const parts: string[] = [];
  if (codec) parts.push(codec);
  if (meta?.bitDepth && meta?.sampleRate) {
    const khz = meta.sampleRate % 1000 === 0
      ? `${meta.sampleRate / 1000}kHz`
      : `${(meta.sampleRate / 1000).toFixed(1)}kHz`;
    parts.push(`${meta.bitDepth}bit/${khz}`);
  } else if (meta?.sampleRate) {
    const khz = meta.sampleRate % 1000 === 0
      ? `${meta.sampleRate / 1000}kHz`
      : `${(meta.sampleRate / 1000).toFixed(1)}kHz`;
    parts.push(khz);
  } else if (meta?.bitrateKbps) {
    parts.push(`${meta.bitrateKbps}kbps`);
  }
  return parts.join(' · ');
}

function mimeForAudioExt(ext: string): string {
  switch (ext.replace(/^\./, '').toLowerCase()) {
    case 'mp3': return 'audio/mpeg';
    case 'flac': return 'audio/flac';
    case 'wav': return 'audio/wav';
    case 'm4a':
    case 'aac': return 'audio/mp4';
    case 'ogg': return 'audio/ogg';
    case 'opus': return 'audio/opus';
    case 'webm': return 'audio/webm';
    default: return 'application/octet-stream';
  }
}

interface SavedAudioPrefs {
  volume: number;
  muted: boolean;
  repeatMode: AudioRepeatMode;
  shuffle: boolean;
}

function loadSavedPrefs(): SavedAudioPrefs {
  const defaults: SavedAudioPrefs = {volume: 0.85, muted: false, repeatMode: 'off', shuffle: false};
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = JSON.parse(window.localStorage.getItem(PREFS_KEY) ?? 'null') as Partial<SavedAudioPrefs> | null;
    if (!raw || typeof raw !== 'object') return defaults;
    return {
      volume: typeof raw.volume === 'number' && Number.isFinite(raw.volume) ? Math.max(0, Math.min(1, raw.volume)) : defaults.volume,
      muted: typeof raw.muted === 'boolean' ? raw.muted : defaults.muted,
      repeatMode: raw.repeatMode === 'all' || raw.repeatMode === 'one' || raw.repeatMode === 'off' ? raw.repeatMode : defaults.repeatMode,
      shuffle: typeof raw.shuffle === 'boolean' ? raw.shuffle : defaults.shuffle,
    };
  } catch {
    return defaults;
  }
}

function savePrefs(prefs: SavedAudioPrefs) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota or private mode restrictions.
  }
}

const initialPrefs = loadSavedPrefs();

const initialSnapshot: AudioPlayerSnapshot = {
  queue: [],
  index: -1,
  loading: false,
  playing: false,
  currentTime: 0,
  duration: 0,
  volume: initialPrefs.volume,
  muted: initialPrefs.muted,
  repeatMode: initialPrefs.repeatMode,
  shuffle: initialPrefs.shuffle,
  drawerTab: 'none',
  metadata: null,
  coverUrl: null,
  error: '',
};

let state: AudioPlayerSnapshot = initialSnapshot;
let audioEl: HTMLAudioElement | null = null;
let activeBlobUrl: string | null = null;
let loadedSourceKey: string | null = null;
let loadGen = 0;
let cueAdvancing = false;
const metadataCache = new Map<string, AudioTrackMetadata>();
const listeners = new Set<() => void>();

function emit(patch: Partial<AudioPlayerSnapshot>) {
  state = {...state, ...patch};
  for (const listener of listeners) listener();
}

function revokeBlobUrl() {
  if (activeBlobUrl) {
    URL.revokeObjectURL(activeBlobUrl);
    activeBlobUrl = null;
  }
}

function currentTrack(): AudioTrack | undefined {
  return state.queue[state.index];
}

function cueBounds(track: AudioTrack | undefined, mediaDuration: number): {start: number; end: number} | null {
  if (!track || track.cueStartSec == null) return null;
  const start = Math.max(0, track.cueStartSec);
  const end = track.cueEndSec != null && track.cueEndSec > start
    ? track.cueEndSec
    : (Number.isFinite(mediaDuration) && mediaDuration > start ? mediaDuration : 0);
  return {start, end};
}

function syncMediaSession(track: AudioTrack | undefined, meta: AudioTrackMetadata | null, cover: string | null) {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || !navigator.mediaSession) return;
  const ms = navigator.mediaSession;
  if (!track) {
    ms.metadata = null;
    ms.playbackState = 'none';
    return;
  }
  try {
    if (typeof MediaMetadata !== 'undefined') {
      ms.metadata = new MediaMetadata({
        title: track.cueTrackNumber != null ? track.title : (meta?.title || track.title),
        artist: track.artist || meta?.artist || track.sourceLabel || '',
        album: track.album || meta?.album || track.sourceLabel || '',
        artwork: cover ? [{src: cover}] : [],
      });
    }
    ms.playbackState = state.playing ? 'playing' : 'paused';
  } catch {
    // MediaSession is best-effort across WebView builds.
  }
}

function registerMediaSessionHandlers() {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || !navigator.mediaSession) return;
  const ms = navigator.mediaSession;
  const safeSet = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
    try {
      ms.setActionHandler(action, handler);
    } catch {
      // Unsupported action in current runtime.
    }
  };
  safeSet('play', () => audioPlayer.play());
  safeSet('pause', () => audioPlayer.pause());
  safeSet('previoustrack', () => audioPlayer.previous());
  safeSet('nexttrack', () => audioPlayer.next());
  safeSet('seekto', details => {
    if (typeof details.seekTime === 'number') audioPlayer.seek(details.seekTime);
  });
}

function pickNextIndex(manual: boolean): number | null {
  const len = state.queue.length;
  if (len === 0) return null;
  if (!manual && state.repeatMode === 'one') {
    return state.index;
  }
  if (state.shuffle && len > 1) {
    let candidate = state.index;
    for (let tries = 0; tries < 8 && candidate === state.index; tries++) {
      candidate = Math.floor(Math.random() * len);
    }
    return candidate;
  }
  if (state.index + 1 < len) {
    return state.index + 1;
  }
  if (state.repeatMode === 'all' || (manual && len > 1 && state.repeatMode !== 'off')) {
    return 0;
  }
  return null;
}

function ensureAudio(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
  if (audioEl) return audioEl;
  const el = new Audio();
  el.preload = 'auto';
  el.volume = state.muted ? 0 : state.volume;
  el.muted = state.muted;
  el.addEventListener('timeupdate', () => {
    const track = currentTrack();
    const rawTime = el.currentTime || 0;
    const rawDur = Number.isFinite(el.duration) ? el.duration : 0;
    const bounds = cueBounds(track, rawDur);
    if (bounds) {
      const relTime = Math.max(0, rawTime - bounds.start);
      const relDur = bounds.end > bounds.start ? bounds.end - bounds.start : state.duration;
      emit({currentTime: relTime, duration: relDur});
      if (bounds.end > bounds.start && rawTime >= bounds.end - 0.15 && !cueAdvancing) {
        cueAdvancing = true;
        handleTrackCompleted();
        window.setTimeout(() => { cueAdvancing = false; }, 250);
      }
      return;
    }
    emit({currentTime: rawTime});
  });
  el.addEventListener('durationchange', () => {
    const track = currentTrack();
    const rawDur = Number.isFinite(el.duration) ? el.duration : 0;
    const bounds = cueBounds(track, rawDur);
    if (bounds) {
      emit({duration: bounds.end > bounds.start ? bounds.end - bounds.start : 0});
    } else {
      emit({duration: rawDur});
    }
  });
  el.addEventListener('canplay', () => {
    if (state.loading) emit({loading: false});
  });
  el.addEventListener('play', () => {
    emit({playing: true, loading: false});
    syncMediaSession(currentTrack(), state.metadata, state.coverUrl);
  });
  el.addEventListener('pause', () => {
    emit({playing: false});
    syncMediaSession(currentTrack(), state.metadata, state.coverUrl);
  });
  el.addEventListener('ended', () => {
    handleTrackCompleted();
  });
  el.addEventListener('error', () => {
    if (!el.getAttribute('src') || state.index < 0) return;
    emit({loading: false, playing: false, error: 'AUDIO_PLAY_FAILED'});
  });
  registerMediaSessionHandlers();
  audioEl = el;
  return el;
}

function handleTrackCompleted() {
  const nextIdx = pickNextIndex(false);
  if (nextIdx === null) {
    if (audioEl && !audioEl.paused) audioEl.pause();
    emit({playing: false});
    return;
  }
  if (nextIdx === state.index) {
    audioPlayer.seek(0);
    audioPlayer.play();
    return;
  }
  void loadTrackAt(nextIdx);
}

function toSourceInput(track: AudioTrack): AudioSourceInput {
  const kind = track.sourceKind ?? 'RESOURCE';
  if (kind === 'WORKSPACE') {
    return {sourceKind: 'WORKSPACE', folderId: track.folderId ?? null, relativePath: track.relativePath ?? null};
  }
  return {sourceKind: 'RESOURCE', resourceFileId: track.resourceFileId ?? null};
}

async function fetchMetadataForTrack(track: AudioTrack, token: number) {
  const key = trackSourceKey(track);
  let meta = metadataCache.get(key) ?? null;
  if (!meta && typeof api.inspectAudioTrack === 'function') {
    try {
      meta = await api.inspectAudioTrack(toSourceInput(track));
      if (meta) {
        if (metadataCache.size > 200) {
          const firstKey = metadataCache.keys().next().value;
          if (firstKey !== undefined) metadataCache.delete(firstKey);
        }
        metadataCache.set(key, meta);
      }
    } catch {
      meta = null;
    }
  }
  if (token !== loadGen) return;

  const cover = meta?.hasCover && isTauri()
    ? audioCoverUrl(track)
    : (track.fallbackCoverUrl ?? null);

  // If this single audio file is actually a whole-disc CUE image, automatically expand its tracks.
  if (meta && meta.cueTracks.length >= 2 && track.cueTrackNumber == null) {
    const idx = state.index;
    if (state.queue[idx] && trackSourceKey(state.queue[idx]) === key) {
      const expanded: AudioTrack[] = meta.cueTracks.map(ct => ({
        ...track,
        id: `${key}#t${ct.trackNumber}`,
        title: ct.title,
        artist: ct.performer || meta!.artist || track.artist,
        album: meta!.album || track.album,
        cueTrackNumber: ct.trackNumber,
        cueStartSec: ct.startSec,
        cueEndSec: ct.endSec,
      }));
      const nextQueue = [
        ...state.queue.slice(0, idx),
        ...expanded,
        ...state.queue.slice(idx + 1),
      ];
      const firstTrack = expanded[0];
      const firstDur = firstTrack.cueEndSec != null
        ? Math.max(0, firstTrack.cueEndSec - (firstTrack.cueStartSec ?? 0))
        : state.duration;
      emit({
        queue: nextQueue,
        metadata: meta,
        coverUrl: cover,
        duration: firstDur || meta.durationSecs || state.duration,
      });
      syncMediaSession(firstTrack, meta, cover);
      return;
    }
  }

  const nextDuration = state.duration > 0
    ? state.duration
    : (track.cueStartSec != null && track.cueEndSec != null
        ? Math.max(0, track.cueEndSec - track.cueStartSec)
        : (meta?.durationSecs ?? 0));
  emit({
    metadata: meta,
    coverUrl: cover,
    duration: nextDuration,
  });
  syncMediaSession(track, meta, cover);
}

async function loadTrackAt(index: number) {
  const track = state.queue[index];
  if (!track) return;
  const token = ++loadGen;
  const el = ensureAudio();
  const key = trackSourceKey(track);
  const sameUnderlyingStream = Boolean(el && loadedSourceKey === key && el.src && track.cueStartSec != null);

  const cachedMeta = metadataCache.get(key) ?? null;
  const initialCover = cachedMeta?.hasCover && isTauri()
    ? audioCoverUrl(track)
    : (track.fallbackCoverUrl ?? null);
  const initialDur = track.cueStartSec != null && track.cueEndSec != null
    ? Math.max(0, track.cueEndSec - track.cueStartSec)
    : (cachedMeta?.durationSecs ?? 0);

  if (sameUnderlyingStream && el) {
    const rawDur = Number.isFinite(el.duration) ? el.duration : (cachedMeta?.durationSecs ?? 0);
    const bounds = cueBounds(track, rawDur);
    const nextDur = bounds && bounds.end > bounds.start
      ? bounds.end - bounds.start
      : (initialDur || state.duration);
    emit({
      index,
      loading: false,
      currentTime: 0,
      duration: nextDur,
      metadata: cachedMeta,
      coverUrl: initialCover,
      error: '',
    });
    el.currentTime = Math.max(0, track.cueStartSec ?? 0);
    el.volume = state.muted ? 0 : state.volume;
    el.muted = state.muted;
    await el.play().catch(() => undefined);
    syncMediaSession(track, cachedMeta, initialCover);
    if (!cachedMeta) void fetchMetadataForTrack(track, token);
    return;
  }

  if (el) {
    el.pause();
    el.removeAttribute('src');
    el.load();
  }
  revokeBlobUrl();
  loadedSourceKey = null;

  emit({
    index,
    loading: true,
    playing: false,
    currentTime: 0,
    duration: initialDur,
    metadata: cachedMeta,
    coverUrl: initialCover,
    error: '',
  });

  // Start metadata/lyrics/CUE fetch in parallel with audio stream opening.
  void fetchMetadataForTrack(track, token);

  try {
    if (isTauri()) {
      const streamUrl = audioStreamUrl(track);
      loadedSourceKey = key;
      if (el) {
        el.src = streamUrl;
        el.volume = state.muted ? 0 : state.volume;
        el.muted = state.muted;
        if (track.cueStartSec != null && track.cueStartSec > 0) {
          const targetStart = track.cueStartSec;
          const onMeta = () => {
            if (token === loadGen) el.currentTime = targetStart;
          };
          el.addEventListener('loadedmetadata', onMeta, {once: true});
        }
        await el.play().catch(() => undefined);
      }
      if (token === loadGen) {
        emit({loading: false});
        syncMediaSession(track, state.metadata, state.coverUrl);
      }
      return;
    }

    // Non-Tauri fallback (Vitest / browser fixture compatibility).
    if ((track.sourceKind ?? 'RESOURCE') === 'RESOURCE' && track.resourceFileId != null) {
      const bytes = await api.readAudioResource(track.resourceFileId);
      if (token !== loadGen) return;
      const url = URL.createObjectURL(new Blob([bytes], {type: mimeForAudioExt(track.extension)}));
      activeBlobUrl = url;
      loadedSourceKey = key;
      if (el) {
        el.src = url;
        el.volume = state.muted ? 0 : state.volume;
        el.muted = state.muted;
        await el.play().catch(() => undefined);
      }
      if (token === loadGen) {
        emit({loading: false});
      }
      return;
    }
    if (token === loadGen) {
      emit({loading: false, playing: false, error: 'AUDIO_UNSUPPORTED'});
    }
  } catch (err) {
    if (token === loadGen) {
      emit({loading: false, playing: false, error: String(err)});
    }
  }
}

export const audioPlayer = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  getSnapshot(): AudioPlayerSnapshot {
    return state;
  },
  playQueue(tracks: readonly AudioTrack[], startIndex = 0) {
    if (!tracks.length) return;
    const normalized = tracks.map(t => ({...t, id: trackIdentity(t)}));
    const idx = Math.max(0, Math.min(normalized.length - 1, startIndex));
    emit({queue: normalized, index: idx});
    void loadTrackAt(idx);
  },
  playOrToggle(tracks: readonly AudioTrack[], startIndex = 0) {
    const target = tracks[startIndex];
    const active = currentTrack();
    if (target && active && trackIdentity(target) === trackIdentity(active)) {
      this.togglePlay();
      return;
    }
    this.playQueue(tracks, startIndex);
  },
  async playCueFile(input: AudioSourceInput, sourceLabel?: string, fallbackCoverUrl?: string | null) {
    const token = ++loadGen;
    const resolved = await api.resolveAudioCue(input);
    if (token !== loadGen) return;
    const tracks: AudioTrack[] = resolved.tracks.map(ct => ({
      id: `${resolved.sourceKind === 'WORKSPACE' ? `ws:${resolved.folderId}:${resolved.relativePath}` : `res:${resolved.resourceFileId}`}#t${ct.trackNumber}`,
      sourceKind: resolved.sourceKind,
      resourceFileId: resolved.resourceFileId ?? undefined,
      folderId: resolved.folderId ?? undefined,
      relativePath: resolved.relativePath ?? undefined,
      title: ct.title,
      artist: ct.performer || resolved.albumPerformer || undefined,
      album: resolved.albumTitle || sourceLabel,
      extension: resolved.extension,
      fileSize: resolved.fileSize,
      sourceLabel: resolved.albumTitle || sourceLabel,
      fallbackCoverUrl,
      cueTrackNumber: ct.trackNumber,
      cueStartSec: ct.startSec,
      cueEndSec: ct.endSec,
    }));
    if (tracks.length > 0) {
      this.playQueue(tracks, 0);
    }
  },
  appendQueue(tracks: readonly AudioTrack[]) {
    if (!tracks.length) return;
    if (state.queue.length === 0 || state.index < 0) {
      this.playQueue(tracks, 0);
      return;
    }
    const existing = new Set(state.queue.map(trackIdentity));
    const additions = tracks
      .map(t => ({...t, id: trackIdentity(t)}))
      .filter(t => !existing.has(t.id!));
    if (additions.length) {
      emit({queue: [...state.queue, ...additions]});
    }
  },
  enqueueNext(track: AudioTrack) {
    if (state.queue.length === 0 || state.index < 0) {
      this.playQueue([track], 0);
      return;
    }
    const item = {...track, id: trackIdentity(track)};
    const curId = trackIdentity(state.queue[state.index]);
    if (curId === item.id) return;
    const filtered = state.queue.filter(t => trackIdentity(t) !== item.id);
    const newCurIdx = Math.max(0, filtered.findIndex(t => trackIdentity(t) === curId));
    const nextQueue = [
      ...filtered.slice(0, newCurIdx + 1),
      item,
      ...filtered.slice(newCurIdx + 1),
    ];
    emit({queue: nextQueue, index: newCurIdx});
  },
  jumpTo(index: number) {
    if (index < 0 || index >= state.queue.length) return;
    if (index === state.index) {
      this.togglePlay();
      return;
    }
    void loadTrackAt(index);
  },
  removeAt(index: number) {
    if (index < 0 || index >= state.queue.length) return;
    const nextQueue = state.queue.filter((_, i) => i !== index);
    if (nextQueue.length === 0) {
      this.close();
      return;
    }
    if (index === state.index) {
      const nextIndex = Math.min(index, nextQueue.length - 1);
      emit({queue: nextQueue, index: nextIndex});
      void loadTrackAt(nextIndex);
      return;
    }
    const nextIndex = index < state.index ? state.index - 1 : state.index;
    emit({queue: nextQueue, index: nextIndex});
  },
  play() {
    const el = ensureAudio();
    if (!el || state.index < 0) return;
    void el.play().catch(() => undefined);
  },
  pause() {
    if (audioEl) audioEl.pause();
  },
  togglePlay() {
    const el = ensureAudio();
    if (!el || state.index < 0) return;
    if (el.paused) void el.play().catch(() => undefined);
    else el.pause();
  },
  next() {
    const nextIdx = pickNextIndex(true);
    if (nextIdx !== null && nextIdx !== state.index) {
      void loadTrackAt(nextIdx);
    } else if (nextIdx === state.index) {
      this.seek(0);
      this.play();
    }
  },
  previous() {
    // Standard desktop player behavior: past 3s restarts current track unless already near start.
    if (state.currentTime > 3 && state.index >= 0) {
      this.seek(0);
      return;
    }
    if (state.index > 0) {
      void loadTrackAt(state.index - 1);
    } else if (state.repeatMode === 'all' && state.queue.length > 1) {
      void loadTrackAt(state.queue.length - 1);
    } else if (state.index === 0) {
      this.seek(0);
    }
  },
  seek(seconds: number) {
    const el = ensureAudio();
    if (!el || !Number.isFinite(seconds)) return;
    const track = currentTrack();
    const maxRel = state.duration > 0 ? state.duration : seconds;
    const clampedRel = Math.max(0, Math.min(maxRel, seconds));
    const targetAbsolute = (track?.cueStartSec ?? 0) + clampedRel;
    el.currentTime = targetAbsolute;
    emit({currentTime: clampedRel});
  },
  setVolume(volume: number) {
    const clamped = Math.max(0, Math.min(1, volume));
    const muted = clamped === 0 ? true : false;
    if (audioEl) {
      audioEl.volume = clamped;
      audioEl.muted = muted;
    }
    emit({volume: clamped, muted});
    savePrefs({volume: clamped, muted, repeatMode: state.repeatMode, shuffle: state.shuffle});
  },
  toggleMute() {
    const muted = !state.muted;
    const vol = !muted && state.volume === 0 ? 0.5 : state.volume;
    if (audioEl) {
      audioEl.muted = muted;
      audioEl.volume = muted ? 0 : vol;
    }
    emit({muted, volume: vol});
    savePrefs({volume: vol, muted, repeatMode: state.repeatMode, shuffle: state.shuffle});
  },
  cycleRepeatMode() {
    const order: AudioRepeatMode[] = ['off', 'all', 'one'];
    const next = order[(order.indexOf(state.repeatMode) + 1) % order.length];
    emit({repeatMode: next});
    savePrefs({volume: state.volume, muted: state.muted, repeatMode: next, shuffle: state.shuffle});
  },
  toggleShuffle() {
    const shuffle = !state.shuffle;
    emit({shuffle});
    savePrefs({volume: state.volume, muted: state.muted, repeatMode: state.repeatMode, shuffle});
  },
  setDrawerTab(tab: AudioDrawerTab) {
    emit({drawerTab: state.drawerTab === tab ? 'none' : tab});
  },
  closeDrawer() {
    if (state.drawerTab !== 'none') emit({drawerTab: 'none'});
  },
  close() {
    loadGen++;
    loadedSourceKey = null;
    if (audioEl) {
      audioEl.pause();
      audioEl.removeAttribute('src');
      audioEl.load();
    }
    revokeBlobUrl();
    state = {
      ...initialSnapshot,
      volume: state.volume,
      muted: state.muted,
      repeatMode: state.repeatMode,
      shuffle: state.shuffle,
    };
    syncMediaSession(undefined, null, null);
    for (const listener of listeners) listener();
  },
};
