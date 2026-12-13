import {useEffect, useId, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {api} from '../lib/api';
import {errorMessage} from '../lib/format';
import {useI18n} from '../lib/i18n';
import {notifyToast} from '../lib/toast';
import {round8GalleryCopy} from '../lib/round8GalleryCopy';
import {workbenchV2Copy} from '../lib/workbenchV2Copy';
import {useModalFocus} from '../hooks/useModalFocus';
import type {ScreenshotImage} from '../types/workbench';
import {Icon} from './Icon';

type CompareSlot = {status: 'loading' | 'ready' | 'error'; url: string | null};

export function ScreenshotCompareModal({
  pair,
  onClose,
  onToggleStar,
  onError,
}: {
  pair: [ScreenshotImage, ScreenshotImage];
  onClose: () => void;
  onToggleStar: (image: ScreenshotImage) => Promise<void>;
  onError: (message: string) => void;
}) {
  const {t, language} = useI18n();
  const copy = round8GalleryCopy[language];
  const v2 = workbenchV2Copy[language];
  const id = useId();
  const backdrop = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLElement>(null);
  const leftScroll = useRef<HTMLDivElement>(null);
  const rightScroll = useRef<HTMLDivElement>(null);
  const syncing = useRef(false);

  const [actual, setActual] = useState(false);
  const [slots, setSlots] = useState<[CompareSlot, CompareSlot]>([
    {status: 'loading', url: null},
    {status: 'loading', url: null},
  ]);
  const [retries, setRetries] = useState<[number, number]>([0, 0]);

  useModalFocus(backdrop, dialog, onClose, '[data-modal-initial-focus]');

  useEffect(() => {
    const img = pair[0];
    let live = true;
    let allocated: string | null = null;
    setSlots(prev => [{status: 'loading', url: null}, prev[1]]);
    void api
      .readScreenshot(img.id, img.revision, false)
      .then(bytes => {
        if (!live) return;
        const url = URL.createObjectURL(new Blob([bytes]));
        if (!live) {
          URL.revokeObjectURL(url);
          return;
        }
        allocated = url;
        setSlots(prev => [{status: 'ready', url}, prev[1]]);
      })
      .catch(() => {
        if (live) setSlots(prev => [{status: 'error', url: null}, prev[1]]);
      });
    return () => {
      live = false;
      if (allocated) URL.revokeObjectURL(allocated);
    };
  }, [pair[0].id, pair[0].revision, retries[0]]);

  useEffect(() => {
    const img = pair[1];
    let live = true;
    let allocated: string | null = null;
    setSlots(prev => [prev[0], {status: 'loading', url: null}]);
    void api
      .readScreenshot(img.id, img.revision, false)
      .then(bytes => {
        if (!live) return;
        const url = URL.createObjectURL(new Blob([bytes]));
        if (!live) {
          URL.revokeObjectURL(url);
          return;
        }
        allocated = url;
        setSlots(prev => [prev[0], {status: 'ready', url}]);
      })
      .catch(() => {
        if (live) setSlots(prev => [prev[0], {status: 'error', url: null}]);
      });
    return () => {
      live = false;
      if (allocated) URL.revokeObjectURL(allocated);
    };
  }, [pair[1].id, pair[1].revision, retries[1]]);

  const retrySlot = (index: number) => {
    setRetries(prev => (index === 0 ? [prev[0] + 1, prev[1]] : [prev[0], prev[1] + 1]));
  };

  const syncScroll = (source: HTMLDivElement | null, target: HTMLDivElement | null) => {
    if (!actual || syncing.current || !source || !target) return;
    syncing.current = true;
    const maxX = Math.max(1, source.scrollWidth - source.clientWidth);
    const maxY = Math.max(1, source.scrollHeight - source.clientHeight);
    const ratioX = source.scrollLeft / maxX;
    const ratioY = source.scrollTop / maxY;
    target.scrollLeft = ratioX * Math.max(0, target.scrollWidth - target.clientWidth);
    target.scrollTop = ratioY * Math.max(0, target.scrollHeight - target.clientHeight);
    requestAnimationFrame(() => {
      syncing.current = false;
    });
  };

  const copyImage = (img: ScreenshotImage) => {
    void api
      .copyScreenshotToClipboard(img.id, img.revision)
      .then(() => notifyToast('success', v2.copiedImage))
      .catch(err => onError(errorMessage(err)));
  };

  return createPortal(
    <div
      ref={backdrop}
      className="modal-backdrop studio-lightbox-backdrop"
      onPointerDown={e => {
        if (e.target === backdrop.current) onClose();
      }}
    >
      <section ref={dialog} className="studio-lightbox wb-compare-modal" tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={id}>
        <header>
          <div>
            <h2 id={id}>{v2.compareTitle}</h2>
            <span>{v2.compareHint}</span>
          </div>
          <div className="wb-compare-header-actions">
            <button type="button" className="button secondary" aria-pressed={!actual} onClick={() => setActual(false)}>{copy.fit}</button>
            <button type="button" className="button secondary" aria-pressed={actual} onClick={() => setActual(true)}>{copy.actual}</button>
            <button data-modal-initial-focus className="icon-button" type="button" aria-label={t('common.close')} onClick={onClose}>
              <Icon name="close" />
            </button>
          </div>
        </header>
        <div className="wb-compare-grid">
          {pair.map((img, index) => (
            <div key={img.id} className="wb-compare-pane">
              <div className="wb-compare-pane-bar">
                <div className="wb-compare-pane-title">
                  <strong title={img.fileName}>{img.fileName}</strong>
                  <small>{img.width} × {img.height}</small>
                </div>
                <div className="wb-compare-pane-tools">
                  <button
                    type="button"
                    className="icon-button studio-card-star"
                    aria-pressed={img.starred}
                    title={t(img.starred ? 'studio.unstar' : 'studio.star')}
                    onClick={() => void onToggleStar(img)}
                  >
                    <Icon name="star" />
                  </button>
                  <button type="button" className="icon-button" title={v2.copyImage} onClick={() => copyImage(img)}>
                    <Icon name="image" />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    title={v2.revealFile}
                    onClick={() => void api.revealScreenshot(img.id, img.revision).catch(err => onError(errorMessage(err)))}
                  >
                    <Icon name="folder-open" />
                  </button>
                </div>
              </div>
              <div
                ref={index === 0 ? leftScroll : rightScroll}
                className={`wb-compare-viewport${actual ? ' is-actual' : ''}`}
                onScroll={e => syncScroll(e.currentTarget, index === 0 ? rightScroll.current : leftScroll.current)}
              >
                {slots[index].status === 'ready' && slots[index].url ? (
                  <img src={slots[index].url!} alt={img.fileName} draggable={false} />
                ) : slots[index].status === 'error' ? (
                  <div className="wb-quicklook-fallback" role="alert">
                    <p>{v2.imageLoadFailed}</p>
                    <button type="button" className="button secondary" onClick={() => retrySlot(index)}>
                      {v2.retryLoad}
                    </button>
                  </div>
                ) : (
                  <span role="status">{t('comic.loading')}</span>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>,
    document.body,
  );
}
