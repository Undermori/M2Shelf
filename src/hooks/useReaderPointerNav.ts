import {useCallback, useRef, useState, type MouseEvent, type PointerEvent, type RefObject} from 'react';

interface ReaderPointerNavOptions {
  viewportRef: RefObject<HTMLDivElement | null>;
  enabled: boolean;
  paged: boolean;
  rtl?: boolean;
  onStep: (delta: number) => void;
  onToggleZoom?: () => void;
}

const DRAG_THRESHOLD_PX = 6;

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(
    target.closest(
      'button, a, input, select, textarea, [role="button"], [role="combobox"], [role="listbox"], [role="menu"], [role="dialog"], .reader-selection-bar, .pdf-text-layer span',
    ),
  );
}

function hasActiveTextSelection(): boolean {
  if (typeof window === 'undefined' || typeof window.getSelection !== 'function') return false;
  const sel = window.getSelection();
  return Boolean(sel && !sel.isCollapsed && sel.toString().trim().length > 0);
}

/**
 * Shared pointer navigation for comic and PDF readers:
 * - Drag-to-pan whenever the zoomed/native viewport overflows its container.
 * - Left/right 30% hot-zone click to turn pages in PAGED mode (RTL-aware).
 * - Center 40% double-click to toggle zoom without delaying edge clicks.
 */
export function useReaderPointerNav({
  viewportRef,
  enabled,
  paged,
  rtl = false,
  onStep,
  onToggleZoom,
}: ReaderPointerNavOptions) {
  const [panning, setPanning] = useState(false);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
    moved: boolean;
  } | null>(null);
  const suppressClickUntilRef = useRef(0);

  const onPointerDown = useCallback((event: PointerEvent<HTMLDivElement>) => {
    if (!enabled || event.button !== 0 || event.pointerType === 'touch') return;
    if (isInteractiveTarget(event.target)) return;
    const el = viewportRef.current;
    if (!el) return;
    const scrollableX = el.scrollWidth > el.clientWidth + 1;
    const scrollableY = el.scrollHeight > el.clientHeight + 1;
    if (!scrollableX && !scrollableY) return;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      scrollLeft: el.scrollLeft,
      scrollTop: el.scrollTop,
      moved: false,
    };
  }, [enabled, viewportRef]);

  const onPointerMove = useCallback((event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const el = viewportRef.current;
    if (!drag || !el || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      drag.moved = true;
      setPanning(true);
      try {
        el.setPointerCapture?.(event.pointerId);
      } catch { /* Pointer capture is best-effort in jsdom and synthetic events. */ }
    }
    el.scrollLeft = drag.scrollLeft - dx;
    el.scrollTop = drag.scrollTop - dy;
  }, [viewportRef]);

  const finishDrag = useCallback((event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const wasDrag = drag.moved;
    dragRef.current = null;
    if (wasDrag) {
      setPanning(false);
      suppressClickUntilRef.current = Date.now() + 220;
      try {
        viewportRef.current?.releasePointerCapture?.(event.pointerId);
      } catch { /* Ignore release mismatch. */ }
    }
  }, [viewportRef]);

  const onClick = useCallback((event: MouseEvent<HTMLDivElement>) => {
    if (!enabled || !paged || event.button !== 0) return;
    if (Date.now() < suppressClickUntilRef.current) return;
    if (isInteractiveTarget(event.target) || hasActiveTextSelection()) return;
    const el = viewportRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = (event.clientX - rect.left) / rect.width;
    if (ratio < 0.3) {
      onStep(rtl ? 1 : -1);
    } else if (ratio > 0.7) {
      onStep(rtl ? -1 : 1);
    }
  }, [enabled, paged, rtl, onStep, viewportRef]);

  const onDoubleClick = useCallback((event: MouseEvent<HTMLDivElement>) => {
    if (!enabled || !onToggleZoom || event.button !== 0) return;
    if (isInteractiveTarget(event.target) || hasActiveTextSelection()) return;
    const el = viewportRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = (event.clientX - rect.left) / rect.width;
    if (!paged || (ratio >= 0.3 && ratio <= 0.7)) {
      event.preventDefault();
      onToggleZoom();
    }
  }, [enabled, onToggleZoom, paged, viewportRef]);

  return {
    panning,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: finishDrag,
      onPointerCancel: finishDrag,
      onClick,
      onDoubleClick,
    },
  };
}
