import {useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties} from 'react';
import {
  audioPlayer,
  formatAudioSpecBadge,
  trackIdentity,
  type AudioTrack,
} from '../lib/audioPlayer';
import {formatBytes} from '../lib/format';
import {useI18n} from '../lib/i18n';
import {Icon} from './Icon';

function fmtTime(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function trackDisplayTitle(track: AudioTrack, metaTitle?: string | null): string {
  if (track.cueTrackNumber != null) return track.title;
  return metaTitle?.trim() || track.title;
}

export function MiniAudioPlayer({compact = false}: {compact?: boolean}) {
  const {t} = useI18n();
  const snap = useSyncExternalStore(
    audioPlayer.subscribe,
    audioPlayer.getSnapshot,
    audioPlayer.getSnapshot,
  );
  const track = snap.queue[snap.index];
  const [coverBroken, setCoverBroken] = useState(false);
  const activeLyricRef = useRef<HTMLButtonElement | null>(null);
  const activeQueueRowRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setCoverBroken(false);
  }, [snap.coverUrl, snap.index]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (track) document.documentElement.dataset.audioActive = 'true';
    else delete document.documentElement.dataset.audioActive;
    return () => {
      delete document.documentElement.dataset.audioActive;
    };
  }, [Boolean(track)]);

  useEffect(() => {
    if (snap.drawerTab === 'none') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        audioPlayer.closeDrawer();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [snap.drawerTab]);

  const lyrics = snap.metadata?.lyrics ?? [];
  const activeLyricIndex = useMemo(() => {
    if (!lyrics.length) return -1;
    let active = -1;
    for (let i = 0; i < lyrics.length; i++) {
      if (lyrics[i].time <= snap.currentTime + 0.2) active = i;
      else break;
    }
    return active;
  }, [lyrics, snap.currentTime]);

  useEffect(() => {
    if (snap.drawerTab === 'lyrics' && activeLyricIndex >= 0) {
      activeLyricRef.current?.scrollIntoView?.({block: 'center', behavior: 'smooth'});
    }
  }, [snap.drawerTab, activeLyricIndex]);

  useEffect(() => {
    if (snap.drawerTab === 'queue') {
      activeQueueRowRef.current?.scrollIntoView?.({block: 'nearest'});
    }
  }, [snap.drawerTab, snap.index]);

  if (!track) return null;

  const maxDur = snap.duration > 0 ? snap.duration : 1;
  const clampedCur = Math.min(maxDur, Math.max(0, snap.currentTime));
  const progressPct = `${Math.round((clampedCur / maxDur) * 1000) / 10}%`;
  const effectiveVolume = snap.muted ? 0 : snap.volume;
  const volumePct = `${Math.round(effectiveVolume * 100)}%`;

  const displayTitle = trackDisplayTitle(track, snap.metadata?.title);
  const subParts = [
    track.artist || snap.metadata?.artist || '',
    track.album || snap.metadata?.album || track.sourceLabel || '',
  ].filter((v, i, arr) => Boolean(v) && arr.indexOf(v) === i);
  const subtitle = subParts.join(' · ');
  const specBadge = formatAudioSpecBadge(snap.metadata, track.extension);
  const showCover = Boolean(snap.coverUrl && !coverBroken);

  const repeatLabel =
    snap.repeatMode === 'one'
      ? t('audio.repeatOne')
      : snap.repeatMode === 'all'
        ? t('audio.repeatAll')
        : t('audio.repeatOff');

  return (
    <>
      {!compact && snap.drawerTab !== 'none' && (
        <section
          className="audio-drawer"
          role="region"
          aria-label={snap.drawerTab === 'queue' ? t('audio.queue') : t('audio.lyrics')}
        >
          <header className="audio-drawer-header">
            <div className="audio-drawer-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={snap.drawerTab === 'queue'}
                className={snap.drawerTab === 'queue' ? 'is-active' : undefined}
                onClick={() => {
                  if (snap.drawerTab !== 'queue') audioPlayer.setDrawerTab('queue');
                }}
              >
                <Icon name="queue" />
                <span>{t('audio.queue')}</span>
                <small>{snap.queue.length}</small>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={snap.drawerTab === 'lyrics'}
                className={snap.drawerTab === 'lyrics' ? 'is-active' : undefined}
                onClick={() => {
                  if (snap.drawerTab !== 'lyrics') audioPlayer.setDrawerTab('lyrics');
                }}
              >
                <Icon name="lyrics" />
                <span>{t('audio.lyrics')}</span>
              </button>
            </div>
            <div className="audio-drawer-actions">
              {snap.drawerTab === 'queue' && snap.queue.length > 0 && (
                <button
                  type="button"
                  className="button ghost audio-drawer-clear"
                  onClick={() => audioPlayer.close()}
                >
                  {t('audio.clearQueue')}
                </button>
              )}
              <button
                type="button"
                className="icon-button"
                aria-label={t('common.close')}
                title={t('common.close')}
                onClick={() => audioPlayer.closeDrawer()}
              >
                <Icon name="close" />
              </button>
            </div>
          </header>

          {snap.drawerTab === 'queue' ? (
            <div className="audio-queue-list" role="list">
              {snap.queue.map((item, idx) => {
                const isCurrent = idx === snap.index;
                const itemKey = `${trackIdentity(item)}:${idx}`;
                const itemDur =
                  item.cueStartSec != null && item.cueEndSec != null
                    ? fmtTime(Math.max(0, item.cueEndSec - item.cueStartSec))
                    : null;
                return (
                  <div
                    key={itemKey}
                    ref={isCurrent ? activeQueueRowRef : null}
                    role="listitem"
                    className={`audio-queue-row${isCurrent ? ' is-active' : ''}`}
                  >
                    <button
                      type="button"
                      className="audio-queue-open"
                      onClick={() => audioPlayer.jumpTo(idx)}
                    >
                      <span className="audio-queue-index">
                        {isCurrent ? (
                          <Icon name={snap.playing ? 'pause' : 'play'} />
                        ) : (
                          String(item.cueTrackNumber ?? idx + 1).padStart(2, '0')
                        )}
                      </span>
                      <span className="audio-queue-copy">
                        <strong title={item.title}>{item.title}</strong>
                        {(item.artist || item.sourceLabel) && (
                          <small>{item.artist || item.sourceLabel}</small>
                        )}
                      </span>
                      <span className="audio-queue-meta">
                        {itemDur ?? item.extension.replace(/^\./, '').toUpperCase()}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="icon-button audio-queue-remove"
                      aria-label={`${t('audio.removeTrack')}: ${item.title}`}
                      title={t('audio.removeTrack')}
                      onClick={e => {
                        e.stopPropagation();
                        audioPlayer.removeAt(idx);
                      }}
                    >
                      <Icon name="close" />
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="audio-lyrics-panel">
              <div className="audio-now-card">
                <div className="audio-now-art">
                  {showCover ? (
                    <img
                      src={snap.coverUrl!}
                      alt={displayTitle}
                      onError={() => setCoverBroken(true)}
                    />
                  ) : (
                    <Icon name="audio" />
                  )}
                </div>
                <div className="audio-now-meta">
                  <strong title={displayTitle}>{displayTitle}</strong>
                  {subtitle && <p title={subtitle}>{subtitle}</p>}
                  <div className="audio-spec-chips">
                    {specBadge && <span>{specBadge}</span>}
                    {snap.metadata?.bitrateKbps && !specBadge.includes('kbps') && (
                      <span>{snap.metadata.bitrateKbps} kbps</span>
                    )}
                    {snap.metadata?.channels && (
                      <span>{snap.metadata.channels === 2 ? 'Stereo' : `${snap.metadata.channels}ch`}</span>
                    )}
                    {(snap.metadata?.fileSize || track.fileSize) && (
                      <span>{formatBytes(snap.metadata?.fileSize || track.fileSize || 0)}</span>
                    )}
                  </div>
                </div>
              </div>

              {lyrics.length > 0 ? (
                <div className="audio-lyrics-scroll">
                  {lyrics.map((line, idx) => (
                    <button
                      key={`${line.time}:${idx}`}
                      ref={idx === activeLyricIndex ? activeLyricRef : null}
                      type="button"
                      className={`audio-lyric-line${idx === activeLyricIndex ? ' is-active' : ''}`}
                      onClick={() => audioPlayer.seek(line.time)}
                    >
                      <span>{line.text}</span>
                      {line.translation && <small>{line.translation}</small>}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="audio-lyrics-empty">{t('audio.noLyrics')}</p>
              )}
            </div>
          )}
        </section>
      )}

      <aside
        className={`mini-audio-player${compact ? ' is-compact' : ''}`}
        role="region"
        aria-label={t('audio.playerAria')}
      >
        <div className="mini-audio-left">
          <button
            type="button"
            className="mini-audio-art"
            aria-label={t('audio.lyrics')}
            title={t('audio.lyrics')}
            onClick={() => {
              if (!compact) audioPlayer.setDrawerTab('lyrics');
            }}
          >
            {showCover ? (
              <img
                src={snap.coverUrl!}
                alt=""
                onError={() => setCoverBroken(true)}
              />
            ) : (
              <Icon name="audio" />
            )}
          </button>
          <div className="mini-audio-track">
            <div className="mini-audio-title-row">
              <strong title={displayTitle}>{displayTitle}</strong>
              {specBadge && <span className="mini-audio-spec">{specBadge}</span>}
            </div>
            {!compact && (
              <small title={snap.error ? t('audio.playError') : subtitle} className={snap.error ? 'is-error' : undefined}>
                {snap.error ? t('audio.playError') : subtitle || track.extension.replace(/^\./, '').toUpperCase()}
              </small>
            )}
          </div>
        </div>

        <div className="mini-audio-center">
          <div className="mini-audio-controls">
            {!compact && (
              <button
                type="button"
                className={`icon-button mini-audio-mode${snap.shuffle ? ' is-active' : ''}`}
                aria-pressed={snap.shuffle}
                aria-label={t('audio.shuffle')}
                title={t('audio.shuffle')}
                onClick={() => audioPlayer.toggleShuffle()}
              >
                <Icon name="shuffle" />
              </button>
            )}
            <button
              type="button"
              className="icon-button"
              disabled={snap.index <= 0 && snap.currentTime <= 3 && snap.repeatMode !== 'all'}
              aria-label={t('audio.previous')}
              title={t('audio.previous')}
              onClick={() => audioPlayer.previous()}
            >
              <Icon name="skip-prev" />
            </button>
            <button
              type="button"
              className="button primary mini-audio-play"
              disabled={snap.loading}
              aria-label={snap.playing ? t('audio.pause') : t('audio.play')}
              title={snap.playing ? t('audio.pause') : t('audio.play')}
              onClick={() => audioPlayer.togglePlay()}
            >
              <Icon name={snap.playing ? 'pause' : 'play'} />
            </button>
            <button
              type="button"
              className="icon-button"
              disabled={snap.index + 1 >= snap.queue.length && snap.repeatMode !== 'all' && !snap.shuffle}
              aria-label={t('audio.next')}
              title={t('audio.next')}
              onClick={() => audioPlayer.next()}
            >
              <Icon name="skip-next" />
            </button>
            {!compact && (
              <button
                type="button"
                className={`icon-button mini-audio-mode${snap.repeatMode !== 'off' ? ' is-active' : ''}`}
                aria-pressed={snap.repeatMode !== 'off'}
                aria-label={repeatLabel}
                title={repeatLabel}
                onClick={() => audioPlayer.cycleRepeatMode()}
              >
                <Icon name={snap.repeatMode === 'one' ? 'repeat-one' : 'repeat'} />
              </button>
            )}
          </div>

          <div className="mini-audio-progress">
            <span>{fmtTime(snap.currentTime)}</span>
            <input
              type="range"
              aria-label={t('audio.seek')}
              min={0}
              max={maxDur}
              step={0.5}
              value={clampedCur}
              style={{'--range-pct': progressPct} as CSSProperties}
              onChange={e => audioPlayer.seek(Number(e.target.value))}
            />
            <span>{snap.duration > 0 ? fmtTime(snap.duration) : '--:--'}</span>
          </div>
        </div>

        <div className="mini-audio-right">
          {!compact && (
            <>
              <button
                type="button"
                className={`icon-button mini-audio-drawer-btn${snap.drawerTab === 'lyrics' ? ' is-active' : ''}`}
                aria-pressed={snap.drawerTab === 'lyrics'}
                aria-label={t('audio.lyrics')}
                title={t('audio.lyrics')}
                onClick={() => audioPlayer.setDrawerTab('lyrics')}
              >
                <Icon name="lyrics" />
              </button>
              <button
                type="button"
                className={`icon-button mini-audio-queue-btn${snap.drawerTab === 'queue' ? ' is-active' : ''}`}
                aria-pressed={snap.drawerTab === 'queue'}
                aria-label={t('audio.queue')}
                title={t('audio.queue')}
                onClick={() => audioPlayer.setDrawerTab('queue')}
              >
                <Icon name="queue" />
                <span>{snap.index + 1}/{snap.queue.length}</span>
              </button>
            </>
          )}
          <div className="mini-audio-volume">
            <button
              type="button"
              className="icon-button"
              aria-pressed={snap.muted}
              aria-label={snap.muted ? t('audio.unmute') : t('audio.mute')}
              title={snap.muted ? t('audio.unmute') : t('audio.mute')}
              onClick={() => audioPlayer.toggleMute()}
            >
              <Icon name={snap.muted || effectiveVolume === 0 ? 'volume-mute' : 'volume'} />
            </button>
            <input
              type="range"
              aria-label={t('audio.volume')}
              min={0}
              max={1}
              step={0.05}
              value={effectiveVolume}
              style={{'--range-pct': volumePct} as CSSProperties}
              onChange={e => audioPlayer.setVolume(Number(e.target.value))}
            />
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label={t('audio.close')}
            title={t('audio.close')}
            onClick={() => audioPlayer.close()}
          >
            <Icon name="close" />
          </button>
        </div>
      </aside>
    </>
  );
}
