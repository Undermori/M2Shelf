import {useEffect, useMemo, useState, useSyncExternalStore} from 'react';
import {isTauri} from '@tauri-apps/api/core';
import type {MediaNode, ResourceFile} from '../types/media';
import {api} from '../lib/api';
import {
  audioPlayer,
  isCueExtension,
  isPreviewableAudioResource,
  trackIdentity,
  trackSourceKey,
  type AudioTrack,
  type ResolvedCueAlbum,
} from '../lib/audioPlayer';
import {formatBytes, naturalCompare} from '../lib/format';
import {useI18n} from '../lib/i18n';
import {notifyToast} from '../lib/toast';
import {Icon} from './Icon';
import {OtherResourceList} from './OtherResourceList';

interface CdsTrackPanelProps {
  sourceLabel: string;
  sourceRootPath: string;
  fallbackCoverUrl?: string | null;
  expandedFolderIds?: number[];
  files: ResourceFile[];
  folders: MediaNode[];
  onOpenFile: (file: ResourceFile) => void;
  onRevealFile: (file: ResourceFile) => void;
  onOpenFolder: (node: MediaNode) => void;
  onFolderMenu: (event: React.MouseEvent, node: MediaNode) => void;
}

function relativeDiscGroup(filePath?: string | null, rootPath?: string | null): string {
  const normFile = (filePath ?? '').replaceAll('\\', '/');
  const normRoot = (rootPath ?? '').replaceAll('\\', '/').replace(/\/+$/, '');
  if (!normFile) return '';
  const prefix = normRoot ? `${normRoot}/` : '';
  const rel = prefix && normFile.toLowerCase().startsWith(prefix.toLowerCase())
    ? normFile.slice(prefix.length)
    : normFile;
  const idx = rel.lastIndexOf('/');
  if (idx <= 0) return '';
  return rel.slice(0, idx);
}

function fmtTrackDuration(startSec: number, endSec: number | null): string | null {
  if (endSec == null || endSec <= startSec) return null;
  const total = Math.round(endSec - startSec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function CdsTrackPanel({
  sourceLabel,
  sourceRootPath,
  fallbackCoverUrl,
  expandedFolderIds,
  files,
  folders,
  onOpenFile,
  onRevealFile,
  onOpenFolder,
  onFolderMenu,
}: CdsTrackPanelProps) {
  const {t} = useI18n();
  const snap = useSyncExternalStore(
    audioPlayer.subscribe,
    audioPlayer.getSnapshot,
    audioPlayer.getSnapshot,
  );
  const activeTrack = snap.queue[snap.index];
  const currentId = activeTrack ? trackIdentity(activeTrack) : null;
  const currentSourceKey = activeTrack ? trackSourceKey(activeTrack) : null;

  const {audioFiles, cueFiles, otherFiles} = useMemo(() => {
    const audio: ResourceFile[] = [];
    const cue: ResourceFile[] = [];
    const rest: ResourceFile[] = [];
    for (const file of files) {
      if (isPreviewableAudioResource(file)) audio.push(file);
      else if (isCueExtension(file.extension)) cue.push(file);
      else rest.push(file);
    }
    const sortByPathThenName = (a: ResourceFile, b: ResourceFile) =>
      naturalCompare(relativeDiscGroup(a.absolutePath, sourceRootPath), relativeDiscGroup(b.absolutePath, sourceRootPath)) ||
      naturalCompare(a.fileName, b.fileName);
    audio.sort(sortByPathThenName);
    cue.sort(sortByPathThenName);
    return {audioFiles: audio, cueFiles: cue, otherFiles: rest};
  }, [files, sourceRootPath]);

  const [resolvedCues, setResolvedCues] = useState<Record<number, ResolvedCueAlbum>>({});
  const cueSignature = useMemo(() => cueFiles.map(f => f.id).join(','), [cueFiles]);

  useEffect(() => {
    if (!isTauri() || !cueFiles.length || typeof api.resolveAudioCue !== 'function') {
      setResolvedCues({});
      return;
    }
    let alive = true;
    void Promise.all(
      cueFiles.slice(0, 12).map(async file => {
        try {
          const album = await api.resolveAudioCue({sourceKind: 'RESOURCE', resourceFileId: file.id});
          return album.tracks.length > 0 ? ([file.id, album] as const) : null;
        } catch {
          return null;
        }
      }),
    ).then(entries => {
      if (!alive) return;
      const map: Record<number, ResolvedCueAlbum> = {};
      for (const pair of entries) {
        if (pair) map[pair[0]] = pair[1];
      }
      setResolvedCues(map);
    });
    return () => {
      alive = false;
    };
  }, [cueSignature]);

  const cueCoveredAudioIds = useMemo(() => {
    const ids = new Set<number>();
    for (const album of Object.values(resolvedCues)) {
      if (album.resourceFileId != null) ids.add(album.resourceFileId);
    }
    return ids;
  }, [resolvedCues]);

  const standaloneAudioFiles = useMemo(
    () => audioFiles.filter(file => !cueCoveredAudioIds.has(file.id)),
    [audioFiles, cueCoveredAudioIds],
  );

  const cueAlbumEntries = useMemo(() => {
    return cueFiles.map(file => {
      const album = resolvedCues[file.id] ?? null;
      const cueTracks: AudioTrack[] = album
        ? album.tracks.map(ct => ({
            id: `res:${album.resourceFileId ?? 0}#t${ct.trackNumber}`,
            sourceKind: 'RESOURCE',
            resourceFileId: album.resourceFileId ?? undefined,
            title: ct.title,
            artist: ct.performer || album.albumPerformer || undefined,
            album: album.albumTitle || sourceLabel,
            extension: album.extension,
            fileSize: album.fileSize,
            sourceLabel: album.albumTitle || sourceLabel,
            fallbackCoverUrl,
            cueTrackNumber: ct.trackNumber,
            cueStartSec: ct.startSec,
            cueEndSec: ct.endSec,
          }))
        : [];
      return {file, album, tracks: cueTracks};
    });
  }, [cueFiles, resolvedCues, sourceLabel, fallbackCoverUrl]);

  const standaloneTracks = useMemo<AudioTrack[]>(
    () =>
      standaloneAudioFiles.map(file => ({
        sourceKind: 'RESOURCE',
        resourceFileId: file.id,
        title: file.fileName.replace(/\.[^.]+$/, '') || file.fileName,
        extension: file.extension,
        fileSize: file.fileSize,
        sourceLabel,
        fallbackCoverUrl,
      })),
    [standaloneAudioFiles, sourceLabel, fallbackCoverUrl],
  );

  const allPlayableTracks = useMemo<AudioTrack[]>(() => {
    const merged: AudioTrack[] = [];
    for (const item of cueAlbumEntries) {
      merged.push(...item.tracks);
    }
    merged.push(...standaloneTracks);
    return merged;
  }, [cueAlbumEntries, standaloneTracks]);

  const groupedAudio = useMemo(() => {
    const groups = new Map<string, {file: ResourceFile; trackIndex: number}[]>();
    standaloneAudioFiles.forEach((file, idx) => {
      const group = relativeDiscGroup(file.absolutePath, sourceRootPath);
      const list = groups.get(group) ?? [];
      list.push({file, trackIndex: idx});
      groups.set(group, list);
    });
    return [...groups.entries()];
  }, [standaloneAudioFiles, sourceRootPath]);

  const totalAudioBytes = useMemo(
    () => audioFiles.reduce((sum, f) => sum + (f.fileSize || 0), 0),
    [audioFiles],
  );

  const playStandaloneIndex = (index: number) => {
    if (!isTauri()) {
      const target = standaloneAudioFiles[index];
      if (target) onOpenFile(target);
      return;
    }
    audioPlayer.playOrToggle(standaloneTracks, index);
  };

  const playAll = () => {
    if (!allPlayableTracks.length) {
      if (audioFiles[0]) onOpenFile(audioFiles[0]);
      return;
    }
    if (!isTauri()) {
      if (audioFiles[0]) onOpenFile(audioFiles[0]);
      return;
    }
    audioPlayer.playQueue(allPlayableTracks, 0);
  };

  const appendAll = () => {
    if (!allPlayableTracks.length) return;
    audioPlayer.appendQueue(allPlayableTracks);
    notifyToast('success', t('audio.addedToQueue'));
  };

  const openUnresolvedCue = (file: ResourceFile) => {
    if (!isTauri()) {
      onOpenFile(file);
      return;
    }
    void audioPlayer
      .playCueFile(
        {sourceKind: 'RESOURCE', resourceFileId: file.id},
        sourceLabel,
        fallbackCoverUrl,
      )
      .catch(() => onOpenFile(file));
  };

  const showGroupHeadings = groupedAudio.length > 1;
  const displayTrackCount = allPlayableTracks.length || audioFiles.length;

  return (
    <div className="cds-album-panel">
      {(displayTrackCount > 0 || cueFiles.length > 0) && (
        <div className="cds-album-toolbar">
          <div className="cds-album-actions">
            {displayTrackCount > 0 && (
              <>
                <button type="button" className="button primary" onClick={playAll}>
                  <Icon name="play" />
                  <span>{t('audio.playAll')}</span>
                </button>
                <button type="button" className="button secondary" onClick={appendAll}>
                  <Icon name="queue" />
                  <span>{t('audio.addToQueue')}</span>
                </button>
              </>
            )}
          </div>
          {displayTrackCount > 0 && (
            <span className="cds-album-summary">
              {t('audio.trackCount', {count: displayTrackCount})} · {formatBytes(totalAudioBytes)}
            </span>
          )}
        </div>
      )}

      {cueAlbumEntries.map(({file, album, tracks: cueTracks}) => {
        if (!album || cueTracks.length === 0) {
          return (
            <div key={`cue-raw-${file.id}`} className="cds-cue-list">
              <div className="cds-track-row is-cue">
                <button
                  type="button"
                  className="cds-track-main"
                  onClick={() => openUnresolvedCue(file)}
                  onDoubleClick={() => {
                    if (!isTauri()) onOpenFile(file);
                  }}
                  title={file.absolutePath}
                >
                  <span className="cds-track-play">
                    <Icon name="play" />
                  </span>
                  <span className="cds-track-copy">
                    <strong>{file.fileName}</strong>
                    <small>{t('audio.cueDisc')}</small>
                  </span>
                  <span className="cds-track-badge">CUE</span>
                </button>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t('files.revealNamed', {name: file.fileName})}
                  title={t('files.reveal')}
                  onClick={() => onRevealFile(file)}
                >
                  <Icon name="external" />
                </button>
              </div>
            </div>
          );
        }

        const ext = album.extension.replace(/^\./, '').toUpperCase();
        return (
          <div key={`cue-album-${file.id}`} className="cds-disc-group cds-cue-album">
            <div className="cds-cue-album-head">
              <div className="cds-cue-album-copy">
                <strong title={album.albumTitle || file.fileName}>
                  {album.albumTitle || file.fileName.replace(/\.cue$/i, '')}
                </strong>
                <small>
                  {[
                    album.albumPerformer,
                    `${ext} · CUE`,
                    t('audio.trackCount', {count: cueTracks.length}),
                    formatBytes(album.fileSize),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label={t('files.revealNamed', {name: file.fileName})}
                title={t('files.reveal')}
                onClick={() => onRevealFile(file)}
              >
                <Icon name="external" />
              </button>
            </div>
            <div className="cds-track-list" role="list">
              {cueTracks.map((track, idx) => {
                const active = currentId === trackIdentity(track);
                const dur = fmtTrackDuration(track.cueStartSec ?? 0, track.cueEndSec ?? null);
                return (
                  <div
                    key={trackIdentity(track)}
                    role="listitem"
                    className={`cds-track-row${active ? ' is-active' : ''}`}
                  >
                    <button
                      type="button"
                      className="cds-track-main"
                      onClick={() => audioPlayer.playOrToggle(cueTracks, idx)}
                      title={track.title}
                    >
                      <span className="cds-track-index">
                        {active ? (
                          <Icon name={snap.playing ? 'pause' : 'play'} />
                        ) : (
                          <>
                            <span className="cds-track-num">
                              {String(track.cueTrackNumber ?? idx + 1).padStart(2, '0')}
                            </span>
                            <Icon name="play" className="cds-track-hover-play" />
                          </>
                        )}
                      </span>
                      <span className="cds-track-copy">
                        <strong>{track.title}</strong>
                        {track.artist && track.artist !== album.albumPerformer && (
                          <small>{track.artist}</small>
                        )}
                      </span>
                      {dur && <span className="cds-track-size">{dur}</span>}
                    </button>
                    <div className="cds-track-actions">
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={`${t('audio.playNext')}: ${track.title}`}
                        title={t('audio.playNext')}
                        onClick={e => {
                          e.stopPropagation();
                          audioPlayer.enqueueNext(track);
                          notifyToast('success', t('audio.addedToQueue'));
                        }}
                      >
                        <Icon name="queue" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}

      {groupedAudio.map(([group, rows]) => (
        <div key={group || 'root'} className="cds-disc-group">
          {showGroupHeadings && group && <h3 className="cds-disc-heading">{group}</h3>}
          <div className="cds-track-list" role="list">
            {rows.map(({file, trackIndex}, localIdx) => {
              const active = currentSourceKey === `res:${file.id}`;
              const ext = file.extension.replace(/^\./, '').toUpperCase();
              return (
                <div
                  key={`track-${file.id}`}
                  role="listitem"
                  className={`cds-track-row${active ? ' is-active' : ''}`}
                >
                  <button
                    type="button"
                    className="cds-track-main"
                    onClick={() => playStandaloneIndex(trackIndex)}
                    onDoubleClick={() => {
                      if (!isTauri()) onOpenFile(file);
                    }}
                    title={file.absolutePath}
                  >
                    <span className="cds-track-index">
                      {active ? (
                        <Icon name={snap.playing ? 'pause' : 'play'} />
                      ) : (
                        <>
                          <span className="cds-track-num">{String(localIdx + 1).padStart(2, '0')}</span>
                          <Icon name="play" className="cds-track-hover-play" />
                        </>
                      )}
                    </span>
                    <span className="cds-track-copy">
                      <strong>{file.fileName}</strong>
                    </span>
                    <span className="cds-track-badge">{ext}</span>
                    <span className="cds-track-size">{formatBytes(file.fileSize)}</span>
                  </button>
                  <div className="cds-track-actions">
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`${t('audio.playNext')}: ${file.fileName}`}
                      title={t('audio.playNext')}
                      onClick={e => {
                        e.stopPropagation();
                        audioPlayer.enqueueNext(standaloneTracks[trackIndex]);
                        notifyToast('success', t('audio.addedToQueue'));
                      }}
                    >
                      <Icon name="queue" />
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={t('files.revealNamed', {name: file.fileName})}
                      title={t('files.reveal')}
                      onClick={e => {
                        e.stopPropagation();
                        onRevealFile(file);
                      }}
                    >
                      <Icon name="external" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}

      {(otherFiles.length > 0 || folders.length > 0) && (
        <OtherResourceList
          expandedFolderIds={expandedFolderIds}
          files={otherFiles}
          folders={folders}
          onOpenFile={onOpenFile}
          onRevealFile={onRevealFile}
          onOpenFolder={onOpenFolder}
          onFolderMenu={onFolderMenu}
        />
      )}
    </div>
  );
}
