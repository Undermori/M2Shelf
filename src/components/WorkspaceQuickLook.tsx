import {useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties} from 'react';
import {createPortal} from 'react-dom';
import {api} from '../lib/api';
import {formatBytes, formatDate} from '../lib/format';
import {useI18n, type MessageKey} from '../lib/i18n';
import {
  loadPdfPageColorAdapt,
  loadPdfReaderSkin,
  PDF_READER_SKIN_ORDER,
  READING_SKIN_CHANGE_EVENT,
  readingSkinCssVars,
  savePdfReaderSkin,
  type PdfReaderSkinId,
} from '../lib/readingSkins';
import {notifyToast} from '../lib/toast';
import {workspaceCopy, workspaceError} from '../lib/workspaceCopy';
import {workbenchV2Copy} from '../lib/workbenchV2Copy';
import {useModalFocus} from '../hooks/useModalFocus';
import type {
  WorkspaceEntry,
  WorkspaceFileMeta,
  WorkspaceFilePreviewInfo,
  WorkspaceTextPreview,
} from '../types/workspace';
import {Icon} from './Icon';
import {ReadingSkinPicker} from './ReadingSkinPicker';

const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'ass', 'ssa', 'srt', 'vtt', 'csv', 'tsv', 'json',
  'xml', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'log', 'nfo', 'css',
  'html', 'htm', 'svg', 'js', 'ts', 'tsx', 'jsx', 'rs', 'py', 'c', 'cpp',
  'h', 'hpp', 'java', 'go', 'sql', 'sh', 'ps1', 'bat', 'cmd', 'rtf',
]);

export function canInlinePreviewEntry(entry: WorkspaceEntry): boolean {
  if (entry.kind === 'FOLDER') return false;
  if (entry.kind === 'IMAGE' || entry.kind === 'PSD' || entry.kind === 'VIDEO') return true;
  const ext = entry.extension.toLowerCase();
  return ext === 'pdf' || TEXT_EXTENSIONS.has(ext);
}

function PdfPreviewStage({
  folderId,
  entry,
  skin,
}: {
  folderId: number;
  entry: WorkspaceEntry;
  skin: PdfReaderSkinId;
}) {
  const {language} = useI18n();
  const v2 = workbenchV2Copy[language];
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [pageNum, setPageNum] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retrySeq, setRetrySeq] = useState(0);
  const docRef = useRef<{getPage: (n: number) => Promise<any>} | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setPageNum(1);
    setTotalPages(0);
    let destroyDoc: (() => Promise<void>) | null = null;
    void (async () => {
      try {
        const pdf = await import('pdfjs-dist');
        const {default: workerUrl} = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
        if (cancelled) return;
        pdf.GlobalWorkerOptions.workerSrc = workerUrl;
        const size = entry.fileSize;
        const initial = new Uint8Array(
          await api.readWorkspacePdfRange(folderId, entry.relativePath, entry.revision, 0, Math.min(65536, size)),
        );
        if (cancelled) return;
        let chain = Promise.resolve();
        class WorkspacePdfTransport extends pdf.PDFDataRangeTransport {
          override requestDataRange(begin: number, end: number) {
            chain = chain.then(async () => {
              for (let at = begin; at < end && !cancelled;) {
                const next = Math.min(end, at + 2 * 1024 * 1024);
                const bytes = new Uint8Array(
                  await api.readWorkspacePdfRange(folderId, entry.relativePath, entry.revision, at, next),
                );
                if (!cancelled) this.onDataRange(at, bytes);
                at = next;
              }
            }).catch(err => {
              if (!cancelled) {
                setError(workspaceError(err, language));
                setLoading(false);
                void destroyDoc?.().catch(() => {});
              }
            });
          }
          override abort() {
            cancelled = true;
          }
        }
        const transport = new WorkspacePdfTransport(size, initial, true);
        const loadingTask = pdf.getDocument({
          range: transport,
          rangeChunkSize: 256 * 1024,
          disableAutoFetch: true,
          disableStream: true,
          useSystemFonts: true,
          disableFontFace: true,
          enableXfa: false,
          stopAtErrors: true,
          cMapUrl: new URL('/pdf-resources/cmaps/', window.location.href).href,
          cMapPacked: true,
          wasmUrl: new URL('/pdf-resources/wasm/', window.location.href).href,
        });
        destroyDoc = () => loadingTask.destroy();
        const doc = await loadingTask.promise;
        if (cancelled) {
          await loadingTask.destroy().catch(() => {});
          return;
        }
        docRef.current = doc;
        setTotalPages(doc.numPages);
        setLoading(false);
      } catch (e) {
        if (!cancelled) {
          setError(workspaceError(e, language));
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
      docRef.current = null;
      void destroyDoc?.().catch(() => {});
    };
  }, [folderId, entry.relativePath, entry.revision, entry.fileSize, language, retrySeq]);

  useEffect(() => {
    const doc = docRef.current;
    const canvas = canvasRef.current;
    if (!doc || !canvas || totalPages === 0 || error) return;
    let active = true;
    let cancelRender: (() => void) | null = null;
    void (async () => {
      try {
        const page = await doc.getPage(pageNum);
        if (!active) {
          page.cleanup();
          return;
        }
        const natural = page.getViewport({scale: 1});
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const scale = Math.min(1100 / natural.width, 1400 / natural.height) * dpr;
        const viewport = page.getViewport({scale});
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        canvas.style.maxWidth = '100%';
        canvas.style.maxHeight = '100%';
        canvas.style.width = 'auto';
        canvas.style.height = 'auto';
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          page.cleanup();
          return;
        }
        const task = page.render({canvas, canvasContext: ctx, viewport, background: '#ffffff'});
        cancelRender = () => task.cancel();
        await task.promise;
        page.cleanup();
      } catch (err) {
        const name = err && typeof err === 'object' && 'name' in err ? String((err as {name?: unknown}).name) : '';
        if (active && name !== 'RenderingCancelledException') {
          setError(workspaceError(err, language));
        }
      }
    })();
    return () => {
      active = false;
      cancelRender?.();
    };
  }, [pageNum, totalPages, error, language, retrySeq]);

  if (error) {
    return (
      <div className="wb-quicklook-fallback" role="alert">
        <Icon name="file" />
        <p>{error}</p>
        <button type="button" className="button secondary" onClick={() => setRetrySeq(v => v + 1)}>
          {v2.retryLoad}
        </button>
      </div>
    );
  }
  if (loading) return <div className="wb-quicklook-fallback"><p role="status">{v2.pdfLoading}</p></div>;
  const hasSkin = skin !== 'ORIGINAL';
  const adaptPage = loadPdfPageColorAdapt();
  const isLightPaper = adaptPage && ['PAPER', 'SEPIA', 'SOLARIZED', 'GREEN'].includes(skin);
  const isDarkSkin = adaptPage && ['DUSK', 'NORD', 'NIGHT'].includes(skin);
  return (
    <div
      className={`wb-quicklook-pdf${hasSkin ? ' has-reading-skin' : ''}${isDarkSkin ? ' is-pdf-dark-skin' : ''}`}
      data-reading-skin={hasSkin ? skin : undefined}
      style={hasSkin ? readingSkinCssVars(skin) : undefined}
    >
      <div className="wb-quicklook-pdf-stage">
        <div className="wb-quicklook-pdf-stage-inner">
          <canvas ref={canvasRef} />
          {isLightPaper && <span className="pdf-paper-tint" aria-hidden="true" />}
        </div>
      </div>
      {totalPages > 1 && (
        <div className="wb-quicklook-pdf-bar">
          <button type="button" className="button secondary" aria-label={v2.pdfPreviousPage} title={v2.pdfPreviousPage} disabled={pageNum <= 1} onClick={() => setPageNum(p => Math.max(1, p - 1))}><Icon name="arrow-left" /></button>
          <span>{v2.pdfPageStatus.replace('{current}', String(pageNum)).replace('{total}', String(totalPages))}</span>
          <button type="button" className="button secondary" aria-label={v2.pdfNextPage} title={v2.pdfNextPage} disabled={pageNum >= totalPages} onClick={() => setPageNum(p => Math.min(totalPages, p + 1))}><Icon name="chevron" /></button>
        </div>
      )}
    </div>
  );
}

type QuickLookDraft = {
  folderId: number;
  relativePath: string;
  starred: boolean;
  note: string;
  tagsText: string;
  dirty: boolean;
  baseline: {
    starred: boolean;
    note: string;
    tagsText: string;
    metaUpdatedAt: string | null;
  };
  error: string | null;
};
const quickLookDrafts = new Map<string, QuickLookDraft>();
export function resetQuickLookDraftsForTests() {
  quickLookDrafts.clear();
}

export function WorkspaceQuickLook({
  entry,
  folderId,
  position,
  total,
  hasPrevious,
  hasNext,
  onPrevious,
  onNext,
  onClose,
  onOpenDefault,
  onReveal,
  onCopyPath,
  onCopyImage,
  onSetCover,
  onMetaUpdated,
  onError,
}: {
  entry: WorkspaceEntry;
  folderId: number;
  position: number;
  total: number;
  hasPrevious: boolean;
  hasNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
  onClose: () => void;
  onOpenDefault: () => void;
  onReveal: () => void;
  onCopyPath: () => void;
  onCopyImage: () => void;
  onSetCover?: () => void;
  onMetaUpdated: (meta: WorkspaceFileMeta) => void;
  onError: (msg: string) => void;
}) {
  const {t, language} = useI18n();
  const copy = workspaceCopy[language];
  const v2 = workbenchV2Copy[language];
  const id = useId();
  const backdrop = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLElement>(null);

  const [actual, setActual] = useState(false);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [imageLoading, setImageLoading] = useState(false);
  const [textPreview, setTextPreview] = useState<WorkspaceTextPreview | null>(null);
  const [textError, setTextError] = useState<string | null>(null);
  const [textLoading, setTextLoading] = useState(false);
  const [info, setInfo] = useState<WorkspaceFilePreviewInfo | null>(null);
  const [docSkin, setDocSkin] = useState<PdfReaderSkinId>(() => loadPdfReaderSkin());
  const [skinOpen, setSkinOpen] = useState(false);
  const skinWrapRef = useRef<HTMLDivElement>(null);
  const changeDocSkin = (next: PdfReaderSkinId) => {
    setDocSkin(next);
    savePdfReaderSkin(next);
  };
  useEffect(() => {
    const sync = () => setDocSkin(loadPdfReaderSkin());
    window.addEventListener(READING_SKIN_CHANGE_EVENT, sync);
    return () => window.removeEventListener(READING_SKIN_CHANGE_EVENT, sync);
  }, []);
  useEffect(() => {
    if (!skinOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!skinWrapRef.current?.contains(event.target as Node)) setSkinOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setSkinOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [skinOpen]);

  // Per-file metadata editor state with serialized save queue & immutable target identity
  const draftKey = `${folderId}:${entry.relativePath}`;
  const parseTags = (raw: string) => [...new Set(raw.split(/[,，]/).map(v => v.trim()).filter(Boolean))];
  const normalizeDraftDirty = (draft: QuickLookDraft) =>
    draft.starred !== draft.baseline.starred ||
    draft.note !== draft.baseline.note ||
    parseTags(draft.tagsText).join('\0') !== parseTags(draft.baseline.tagsText).join('\0');

  const initialBaseline = {
    starred: Boolean(entry.starred),
    note: entry.note ?? '',
    tagsText: (entry.tags ?? []).join(', '),
    metaUpdatedAt: entry.metaUpdatedAt ?? null,
  };
  const [starred, setStarred] = useState(Boolean(entry.starred));
  const [note, setNote] = useState(entry.note ?? '');
  const [tagsText, setTagsText] = useState((entry.tags ?? []).join(', '));
  const [savingMeta, setSavingMeta] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const pendingLeaveRef = useRef<(() => void) | null>(null);

  const mountedRef = useRef(true);
  const generationRef = useRef(0);
  const saveTimerRef = useRef(0);
  const inflightRef = useRef<Promise<boolean> | null>(null);
  const navigationLockRef = useRef(false);
  const callbacksRef = useRef({onMetaUpdated, onError, language});
  callbacksRef.current = {onMetaUpdated, onError, language};
  const draftRef = useRef<QuickLookDraft>({
    folderId,
    relativePath: entry.relativePath,
    starred: initialBaseline.starred,
    note: initialBaseline.note,
    tagsText: initialBaseline.tagsText,
    dirty: false,
    baseline: initialBaseline,
    error: null,
  });

  const isVisual = entry.kind === 'IMAGE' || entry.kind === 'PSD' || entry.kind === 'VIDEO';
  const isVideo = entry.kind === 'VIDEO';
  const ext = entry.extension.toLowerCase();
  const isPdf = ext === 'pdf';
  const isText = !isVisual && !isPdf && TEXT_EXTENSIONS.has(ext);
  const pdfSkinOptions = PDF_READER_SKIN_ORDER.map(id => ({
    id,
    label: t((id === 'ORIGINAL' ? 'text.pdfSkinORIGINAL' : `text.theme${id}`) as MessageKey),
  }));
  const hasDocSkin = (isPdf || isText) && docSkin !== 'ORIGINAL';
  const docSkinStyle: CSSProperties | undefined = hasDocSkin ? readingSkinCssVars(docSkin) : undefined;

  const clearMetaTimer = () => {
    window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = 0;
  };

  const flush = useCallback((): Promise<boolean> => {
    clearMetaTimer();
    if (inflightRef.current) return inflightRef.current;
    const activeDraft = draftRef.current;
    if (!normalizeDraftDirty(activeDraft)) {
      if (activeDraft.error) {
        activeDraft.error = null;
        if (mountedRef.current) setSaveError(null);
      }
      return Promise.resolve(true);
    }
    const token = generationRef.current;
    const identity = {folderId: activeDraft.folderId, relativePath: activeDraft.relativePath};
    if (mountedRef.current) {
      setSavingMeta(true);
      setSaveError(null);
    }
    const task = (async () => {
      try {
        while (token === generationRef.current && normalizeDraftDirty(draftRef.current)) {
          const snapshot = draftRef.current;
          const saved = await api.updateWorkspaceFileMeta(
            identity.folderId,
            identity.relativePath,
            snapshot.starred,
            snapshot.note,
            parseTags(snapshot.tagsText),
            snapshot.baseline.metaUpdatedAt ?? null,
          );
          if (token !== generationRef.current) return false;
          const latest = draftRef.current;
          latest.baseline = {
            starred: saved.starred,
            note: saved.note,
            tagsText: saved.tags.join(', '),
            metaUpdatedAt: saved.metaUpdatedAt ?? null,
          };
          latest.error = null;
          latest.dirty = normalizeDraftDirty(latest);
          if (latest.dirty) {
            quickLookDrafts.set(`${identity.folderId}:${identity.relativePath}`, {...latest, baseline: {...latest.baseline}});
          } else {
            quickLookDrafts.delete(`${identity.folderId}:${identity.relativePath}`);
          }
          callbacksRef.current.onMetaUpdated(saved);
        }
        if (mountedRef.current && token === generationRef.current) {
          setSaveError(null);
        }
        return true;
      } catch (err) {
        if (token === generationRef.current) {
          const msg = workspaceError(err, callbacksRef.current.language);
          draftRef.current.error = msg;
          draftRef.current.dirty = normalizeDraftDirty(draftRef.current);
          quickLookDrafts.set(`${identity.folderId}:${identity.relativePath}`, {
            ...draftRef.current,
            baseline: {...draftRef.current.baseline},
          });
          if (mountedRef.current) {
            setSaveError(msg);
            callbacksRef.current.onError(msg);
          } else {
            notifyToast('error', msg);
          }
        }
        return false;
      } finally {
        if (token === generationRef.current) {
          inflightRef.current = null;
          if (mountedRef.current) setSavingMeta(false);
        }
      }
    })();
    inflightRef.current = task;
    return task;
  }, []);

  const flushRef = useRef(flush);
  flushRef.current = flush;

  const requestAction = useCallback((action: () => void) => {
    if (navigationLockRef.current) return;
    const cur = draftRef.current;
    if (!normalizeDraftDirty(cur) && !inflightRef.current && !cur.error) {
      pendingLeaveRef.current = null;
      action();
      return;
    }
    pendingLeaveRef.current = action;
    navigationLockRef.current = true;
    setLeaving(true);
    void flushRef.current().then(ok => {
      if (ok && mountedRef.current) {
        pendingLeaveRef.current = null;
        action();
      }
    }).finally(() => {
      navigationLockRef.current = false;
      if (mountedRef.current) setLeaving(false);
    });
  }, []);

  const discardAndContinue = useCallback(() => {
    clearMetaTimer();
    const cur = draftRef.current;
    const key = `${cur.folderId}:${cur.relativePath}`;
    quickLookDrafts.delete(key);
    cur.starred = cur.baseline.starred;
    cur.note = cur.baseline.note;
    cur.tagsText = cur.baseline.tagsText;
    cur.dirty = false;
    cur.error = null;
    setStarred(cur.baseline.starred);
    setNote(cur.baseline.note);
    setTagsText(cur.baseline.tagsText);
    setSaveError(null);
    const pending = pendingLeaveRef.current;
    pendingLeaveRef.current = null;
    pending?.();
  }, []);

  useModalFocus(backdrop, dialog, () => requestAction(onClose), '[data-modal-initial-focus]', leaving);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearMetaTimer();
      void flushRef.current();
    };
  }, []);

  useLayoutEffect(() => {
    generationRef.current++;
    clearMetaTimer();
    navigationLockRef.current = false;
    inflightRef.current = null;
    pendingLeaveRef.current = null;
    setLeaving(false);
    setActual(false);

    const retained = quickLookDrafts.get(draftKey);
    const freshBaseline = {
      starred: Boolean(entry.starred),
      note: entry.note ?? '',
      tagsText: (entry.tags ?? []).join(', '),
      metaUpdatedAt: entry.metaUpdatedAt ?? null,
    };
    const nextDraft: QuickLookDraft = retained
      ? {...retained, baseline: {...retained.baseline}}
      : {
          folderId,
          relativePath: entry.relativePath,
          starred: freshBaseline.starred,
          note: freshBaseline.note,
          tagsText: freshBaseline.tagsText,
          dirty: false,
          baseline: freshBaseline,
          error: null,
        };
    draftRef.current = nextDraft;
    setStarred(nextDraft.starred);
    setNote(nextDraft.note);
    setTagsText(nextDraft.tagsText);
    setSaveError(nextDraft.error);
    setSavingMeta(false);
  }, [draftKey]);

  useEffect(() => {
    let live = true;
    setInfo(null);
    void api.inspectWorkspaceFile(folderId, entry.relativePath, entry.revision).then(data => {
      if (!live) return;
      if (draftRef.current.folderId !== folderId || draftRef.current.relativePath !== entry.relativePath) return;
      setInfo(data);
      const cur = draftRef.current;
      const serverTagsText = data.tags.join(', ');
      cur.baseline = {
        starred: data.starred,
        note: data.note,
        tagsText: serverTagsText,
        metaUpdatedAt: data.metaUpdatedAt ?? cur.baseline.metaUpdatedAt,
      };
      if (!cur.dirty) {
        cur.starred = data.starred;
        cur.note = data.note;
        cur.tagsText = serverTagsText;
        setStarred(data.starred);
        setNote(data.note);
        setTagsText(serverTagsText);
      }
    }).catch(() => {});
    return () => { live = false; };
  }, [folderId, entry.relativePath, entry.revision]);

  useEffect(() => {
    if (!isVisual) {
      setImageUrl(null);
      setImageError(null);
      setImageLoading(false);
      return;
    }
    let live = true;
    let allocated: string | null = null;
    setImageLoading(true);
    setImageError(null);
    setImageUrl(null);
    void api.readWorkspacePreview(folderId, entry.relativePath, entry.revision).then(bytes => {
      if (!live) return;
      const url = URL.createObjectURL(new Blob([bytes]));
      allocated = url;
      setImageUrl(url);
      setImageLoading(false);
    }).catch(err => {
      if (!live) return;
      setImageError(workspaceError(err, language));
      setImageLoading(false);
    });
    return () => {
      live = false;
      if (allocated) URL.revokeObjectURL(allocated);
    };
  }, [isVisual, folderId, entry.relativePath, entry.revision, language]);

  useEffect(() => {
    if (!isText) {
      setTextPreview(null);
      setTextError(null);
      setTextLoading(false);
      return;
    }
    let live = true;
    setTextLoading(true);
    setTextError(null);
    setTextPreview(null);
    void api.readWorkspaceTextPreview(folderId, entry.relativePath, entry.revision).then(result => {
      if (!live) return;
      setTextPreview(result);
      setTextLoading(false);
    }).catch(err => {
      if (!live) return;
      setTextError(workspaceError(err, language));
      setTextLoading(false);
    });
    return () => { live = false; };
  }, [isText, folderId, entry.relativePath, entry.revision, language]);

  const editMeta = (patch: Partial<{starred: boolean; note: string; tagsText: string}>, immediate = false) => {
    const cur = draftRef.current;
    if (patch.starred !== undefined) {
      cur.starred = patch.starred;
      setStarred(patch.starred);
    }
    if (patch.note !== undefined) {
      cur.note = patch.note;
      setNote(patch.note);
    }
    if (patch.tagsText !== undefined) {
      cur.tagsText = patch.tagsText;
      setTagsText(patch.tagsText);
    }
    cur.dirty = normalizeDraftDirty(cur);
    cur.error = null;
    setSaveError(null);
    const key = `${cur.folderId}:${cur.relativePath}`;
    if (cur.dirty) {
      quickLookDrafts.set(key, {...cur, baseline: {...cur.baseline}});
    } else {
      quickLookDrafts.delete(key);
    }
    clearMetaTimer();
    if (immediate) {
      void flushRef.current();
    } else {
      saveTimerRef.current = window.setTimeout(() => void flushRef.current(), 450);
    }
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      const el = event.target instanceof HTMLElement ? event.target : null;
      if (el?.closest('input,textarea,select,[contenteditable="true"]')) return;
      if (event.key === ' ') {
        event.preventDefault();
        requestAction(onClose);
      } else if (event.key === 'ArrowLeft' && hasPrevious) {
        event.preventDefault();
        requestAction(onPrevious);
      } else if (event.key === 'ArrowRight' && hasNext) {
        event.preventDefault();
        requestAction(onNext);
      } else if (event.key.toLowerCase() === 'f' && isVisual) {
        event.preventDefault();
        setActual(v => !v);
      } else if (event.key.toLowerCase() === 's') {
        event.preventDefault();
        editMeta({starred: !draftRef.current.starred}, true);
      } else if (event.key.toLowerCase() === 'c' && isVisual) {
        event.preventDefault();
        onCopyImage();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hasPrevious, hasNext, onPrevious, onNext, onClose, isVisual, onCopyImage, requestAction]);

  const subtitleParts: string[] = [
    `${position} / ${total}`,
    formatBytes(entry.fileSize),
    formatDate(entry.modifiedAt),
  ];
  if (info?.psd) {
    subtitleParts.push(
      v2.psdMeta
        .replace('{kind}', info.psd.isPsb ? 'PSB' : 'PSD')
        .replace('{w}', String(info.psd.width))
        .replace('{h}', String(info.psd.height))
        .replace('{mode}', info.psd.colorMode)
        .replace('{depth}', String(info.psd.depth))
        .replace('{channels}', String(info.psd.channels)),
    );
  } else if (info?.width && info?.height) {
    subtitleParts.push(`${info.width} × ${info.height}`);
  }

  return createPortal(
    <div
      ref={backdrop}
      className="modal-backdrop studio-lightbox-backdrop"
      onPointerDown={e => {
        if (e.target === backdrop.current) requestAction(onClose);
      }}
    >
      <section ref={dialog} className="studio-lightbox wb-quicklook" tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={id} aria-busy={leaving}>
        <header>
          <div>
            <h2 id={id}>{entry.fileName}</h2>
            <span>{subtitleParts.join(' · ')}</span>
          </div>
          <button data-modal-initial-focus className="icon-button" type="button" aria-label={t('common.close')} disabled={leaving} onClick={() => requestAction(onClose)}>
            <Icon name="close" />
          </button>
        </header>
        <div className="studio-lightbox-content">
          <div className={`studio-lightbox-stage${actual ? ' is-actual' : ''}`}>
            <div className="studio-zoom-tools">
              {isVisual && (
                <>
                  <button type="button" className="button secondary" aria-pressed={!actual} onClick={() => setActual(false)}>{v2.fitWindow}</button>
                  <button type="button" className="button secondary" aria-pressed={actual} onClick={() => setActual(true)}>100%</button>
                </>
              )}
              {isVideo && entry.canOpenDefault && (
                <button type="button" className="button primary" onClick={onOpenDefault}>
                  <Icon name="play" />{v2.playVideo}
                </button>
              )}
              {isText && textPreview && (
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => {
                    void navigator.clipboard.writeText(textPreview.text).then(() => notifyToast('success', t('knowledge.copied')));
                  }}
                >
                  <Icon name="file" />{t('knowledge.copy')}
                </button>
              )}
              {(isPdf || isText) && (
                <div className="wb-quicklook-skin-wrap" ref={skinWrapRef}>
                  <button
                    type="button"
                    className="button secondary wb-quicklook-skin-trigger"
                    aria-label={v2.readingSkin}
                    title={v2.readingSkin}
                    aria-expanded={skinOpen}
                    onClick={() => setSkinOpen(v => !v)}
                  >
                    <Icon name="palette" />
                    <span>{v2.skinShortLabel}</span>
                  </button>
                  {skinOpen && (
                    <div className="wb-quicklook-skin-popover" role="dialog" aria-label={v2.readingSkin}>
                      <ReadingSkinPicker
                        showLabels
                        ariaLabel={v2.readingSkin}
                        options={pdfSkinOptions}
                        value={docSkin}
                        onChange={changeDocSkin}
                      />
                    </div>
                  )}
                </div>
              )}
              <small>{v2.quickLookHint}</small>
            </div>
            <div className="wb-quicklook-body">
              {isVisual ? (
                <div className="studio-raster studio-raster-full">
                  {imageLoading ? (
                    <span role="status">{t('comic.loading')}</span>
                  ) : imageUrl ? (
                    <img src={imageUrl} alt={entry.fileName} draggable={false} />
                  ) : isVideo ? (
                    <div className="wb-quicklook-fallback">
                      <Icon name="play" />
                      <strong>{(entry.extension || 'VIDEO').toUpperCase()}</strong>
                      <p>{v2.previewUnsupported}</p>
                      {entry.canOpenDefault && (
                        <button type="button" className="button primary" onClick={onOpenDefault}>
                          <Icon name="play" />{v2.playVideo}
                        </button>
                      )}
                    </div>
                  ) : (
                    <span role="status">{imageError ?? copy.formatError}</span>
                  )}
                </div>
              ) : isPdf ? (
                <PdfPreviewStage folderId={folderId} entry={entry} skin={docSkin} />
              ) : isText ? (
                <div
                  className={`wb-quicklook-text${hasDocSkin ? ' has-reading-skin' : ''}`}
                  data-reading-skin={hasDocSkin ? docSkin : undefined}
                  style={docSkinStyle}
                >
                  {textLoading ? (
                    <p role="status">{t('comic.loading')}</p>
                  ) : textError ? (
                    <p role="alert">{textError}</p>
                  ) : textPreview ? (
                    <>
                      <div className="wb-quicklook-text-bar">
                        <span>{textPreview.encoding} · {formatBytes(textPreview.totalBytes)}</span>
                        {textPreview.truncated && <span>{v2.textTruncated}</span>}
                      </div>
                      <pre>{textPreview.text}</pre>
                    </>
                  ) : null}
                </div>
              ) : (
                <div className="wb-quicklook-fallback">
                  <Icon name="file" />
                  <strong>{entry.extension ? entry.extension.toUpperCase() : copy.otherKind}</strong>
                  <p>{v2.previewUnsupported}</p>
                  {entry.canOpenDefault && (
                    <button type="button" className="button primary" onClick={onOpenDefault}>
                      <Icon name="external" />{copy.open}
                    </button>
                  )}
                </div>
              )}
            </div>
            <div className="studio-image-nav">
              <button className="button secondary" type="button" disabled={!hasPrevious || leaving} onClick={() => requestAction(onPrevious)}>
                <Icon name="arrow-left" />{t('studio.previous')}
              </button>
              <button className="button secondary" type="button" disabled={!hasNext || leaving} onClick={() => requestAction(onNext)}>
                {t('studio.next')}<Icon name="chevron" />
              </button>
            </div>
          </div>
          <aside className="studio-image-inspector">
            <button
              type="button"
              className="button secondary studio-star-button"
              aria-pressed={starred}
              disabled={leaving}
              onClick={() => editMeta({starred: !starred}, true)}
            >
              <Icon name="star" />{starred ? v2.unstarFile : v2.starFile}
            </button>
            {entry.parentDir && (
              <div className="wb-inspector-path">
                <span>{entry.folderAlias ?? ''}</span>
                <small>{entry.parentDir}</small>
              </div>
            )}
            <label>
              {v2.fileNote}
              <textarea
                rows={5}
                maxLength={4000}
                placeholder={v2.fileNotePlaceholder}
                value={note}
                disabled={leaving}
                onChange={e => editMeta({note: e.target.value})}
                onBlur={() => void flushRef.current()}
              />
            </label>
            <label>
              {v2.fileTags}
              <input
                value={tagsText}
                maxLength={1000}
                disabled={leaving}
                onChange={e => editMeta({tagsText: e.target.value})}
                onBlur={() => void flushRef.current()}
              />
            </label>
            {saveError && (
              <div className="studio-unsaved" role="alert">
                <p>{pendingLeaveRef.current ? v2.quickLookUnsavedBanner : saveError}</p>
                <div className="wb-unsaved-actions">
                  <button
                    type="button"
                    className="button primary"
                    disabled={savingMeta}
                    onClick={() => {
                      const pending = pendingLeaveRef.current;
                      void flushRef.current().then(ok => {
                        if (ok && mountedRef.current && pending) {
                          pendingLeaveRef.current = null;
                          pending();
                        }
                      });
                    }}
                  >
                    {v2.quickLookRetrySave}
                  </button>
                  <button type="button" className="button ghost" disabled={savingMeta} onClick={discardAndContinue}>
                    {v2.quickLookDiscardClose}
                  </button>
                </div>
              </div>
            )}
            <div className="studio-inspector-actions">
              {savingMeta && <small role="status">{t('note.saving')}</small>}
              {isVisual && (
                <button type="button" className="button secondary" onClick={onCopyImage}>
                  <Icon name="image" />{v2.copyImage}
                </button>
              )}
              {isVisual && onSetCover && (
                <button type="button" className="button secondary" onClick={onSetCover}>
                  <Icon name="work" />{v2.setAsCover}
                </button>
              )}
              {entry.canOpenDefault && (
                <button type="button" className="button secondary" onClick={onOpenDefault}>
                  <Icon name="external" />{copy.open}
                </button>
              )}
              <button type="button" className="button ghost" onClick={onReveal}>
                <Icon name="folder-open" />{copy.reveal}
              </button>
              <button type="button" className="button ghost" onClick={onCopyPath}>
                <Icon name="file" />{copy.copy}
              </button>
            </div>
          </aside>
        </div>
      </section>
    </div>,
    document.body,
  );
}
