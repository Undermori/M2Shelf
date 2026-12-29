import {useEffect, useState} from 'react';

const STORAGE_KEY = 'm2shelf.posterGrid.minWidth.v1';
const CHANGE_EVENT = 'm2shelf:poster-density-change';

export const POSTER_WIDTH_MIN = 116;
export const POSTER_WIDTH_MAX = 260;
export const POSTER_WIDTH_DEFAULT = 164;
export const POSTER_WIDTH_STEP = 16;

let memoryWidth = POSTER_WIDTH_DEFAULT;

export function clampPosterWidth(value: number): number {
  if (!Number.isFinite(value)) return POSTER_WIDTH_DEFAULT;
  return Math.max(POSTER_WIDTH_MIN, Math.min(POSTER_WIDTH_MAX, Math.round(value)));
}

export function loadPosterGridWidth(): number {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw !== null) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed)) {
        memoryWidth = clampPosterWidth(parsed);
        return memoryWidth;
      }
    }
  } catch { /* Restricted storage falls back to session memory. */ }
  return memoryWidth;
}

export function savePosterGridWidth(next: number): number {
  const clamped = clampPosterWidth(next);
  memoryWidth = clamped;
  try {
    window.localStorage.setItem(STORAGE_KEY, String(clamped));
  } catch { /* Never block interaction. */ }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }
  return clamped;
}

export function stepPosterGridWidth(deltaSteps: number): number {
  return savePosterGridWidth(loadPosterGridWidth() + deltaSteps * POSTER_WIDTH_STEP);
}

export function usePosterGridWidth(): [number, (next: number) => void] {
  const [width, setWidth] = useState<number>(() => loadPosterGridWidth());
  useEffect(() => {
    const sync = () => setWidth(loadPosterGridWidth());
    window.addEventListener(CHANGE_EVENT, sync);
    return () => window.removeEventListener(CHANGE_EVENT, sync);
  }, []);
  const update = (next: number) => {
    setWidth(savePosterGridWidth(next));
  };
  return [width, update];
}
