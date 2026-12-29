import {EpisodeWatchControl,type EpisodeWatchController} from './EpisodeWatchControl';
import type { CollectionSort, MediaFile } from "../types/media";
import { compareFileModifiedTimes, formatBytes, formatDuration, naturalCompare } from "../lib/format";
import { FileModifiedTime } from "./FileModifiedTime";
import { Icon } from "./Icon";
import { useI18n } from "../lib/i18n";
import { api } from "../lib/api";
import { isTauri } from "@tauri-apps/api/core";
import { useEffect, useMemo, useState } from 'react';
import { formatTimestampForTypora } from '../lib/typoraSnippets';
import { workbenchV2Copy } from '../lib/workbenchV2Copy';
import { notifyToast } from '../lib/toast';

function formatClockSeconds(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

interface MediaFileListProps {
  watch?: EpisodeWatchController;
  modifiedSort?: CollectionSort;
  relativePaths?: Record<number, string>;
  directorySortKeys?: Record<number, string>;
  files: MediaFile[];
  onPlay: (file: MediaFile) => void | boolean | Promise<boolean>;
  onReveal: (file: MediaFile) => void;
}

export function MediaFileList({ watch, relativePaths, directorySortKeys, modifiedSort, files, onPlay, onReveal }: MediaFileListProps) {
  const { t,language } = useI18n();
  const states=useMemo(()=>new Map(watch?.data?.rows.map(row=>[row.fileId,row])??[]),[watch?.data?.rows]);
  const [positions, setPositions] = useState<Map<number, { positionSeconds: number; durationSeconds: number }>>(new Map());
  const fileIdKey = useMemo(() => files.map(f => f.id).join(','), [files]);
  useEffect(() => {
    if (!isTauri() || !files.length || typeof api.listPlaybackPositions !== 'function') {
      setPositions(new Map());
      return;
    }
    let active = true;
    const load = () => {
      void api.listPlaybackPositions(files.map(f => f.id))
        .then(rows => {
          if (!active || !Array.isArray(rows)) return;
          setPositions(new Map(rows.map(r => [r.mediaFileId, { positionSeconds: r.positionSeconds, durationSeconds: r.durationSeconds }])));
        })
        .catch(() => undefined);
    };
    load();
    window.addEventListener('focus', load);
    return () => { active = false; window.removeEventListener('focus', load); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileIdKey]);
  const sorted = useMemo(()=>[...files].sort((a, b) => (modifiedSort ? compareFileModifiedTimes(a.modifiedAt, b.modifiedAt, modifiedSort) : 0) || (directorySortKeys ? naturalCompare(directorySortKeys[a.id] ?? "", directorySortKeys[b.id] ?? "",language) : 0) || naturalCompare(a.fileName, b.fileName,language) || a.id - b.id),[files,modifiedSort,directorySortKeys,language]);
  return (
    <div className={`media-file-list${watch?" has-episode-watch":""}`}>
      <div className="file-list-heading"><span>#</span><span>{t("files.fileName")}</span><span>{t("files.info")}</span><span /></div>
      {sorted.map((file, index) => {
        const duration = formatDuration(file.durationMs);
        const resume = positions.get(file.id);
        return (
          <div
            className={`media-file-row${!modifiedSort&&!file.durationMs&&!resume?' is-layout-contained':''}`}
            data-file-id={file.id}
            key={file.id}
            onDoubleClick={(event) => { if(event.target instanceof Element&&event.target.closest('button'))return;event.preventDefault(); if(watch)void watch.playAndMark(file.id,()=>onPlay(file));else void onPlay(file); }}
            onMouseDown={(event) => { if (event.detail > 1) event.preventDefault(); }}
            title={`${file.absolutePath} · ${t("files.doubleClickPlay")}`}
          >
            <span className="file-index">{String(index + 1).padStart(2, "0")}</span>
            <span className="file-name"><Icon name="file" /><span><strong>{file.fileName}</strong>{resume&&resume.positionSeconds>=5&&<span className="file-resume-badge"><span className="file-resume-time">{t('playback.resumeAt',{time:resume.durationSeconds>0?`${formatClockSeconds(resume.positionSeconds)} / ${formatClockSeconds(resume.durationSeconds)}`:formatClockSeconds(resume.positionSeconds)})}</span><button type="button" className="file-resume-copy" aria-label={workbenchV2Copy[language].copyTimestampSnippet} title={workbenchV2Copy[language].copyTimestampSnippet} onClick={event=>{event.stopPropagation();const snippet=formatTimestampForTypora({seconds:resume.positionSeconds,fileName:file.fileName});void navigator.clipboard?.writeText(snippet).then(()=>notifyToast('success',workbenchV2Copy[language].copiedTyporaSnippet)).catch(()=>undefined);}}>⧉</button><button type="button" className="file-resume-clear" aria-label={t('playback.clearResume')} title={t('playback.clearResume')} onClick={event=>{event.stopPropagation();void api.clearPlaybackPosition?.(file.id).then(()=>setPositions(prev=>{const next=new Map(prev);next.delete(file.id);return next;})).catch(()=>undefined);}}>×</button></span>}{modifiedSort && <FileModifiedTime value={file.modifiedAt} />}{relativePaths?.[file.id]&&<small className="file-origin">{relativePaths[file.id]}</small>}<small className="file-path">{file.absolutePath}</small></span></span>
            <span className="file-meta">{duration && <span>{duration}</span>}<span>{formatBytes(file.fileSize)}</span><span>{file.extension.replace(/^\./, "").toUpperCase()}</span></span>
            <span className="file-actions">
              {watch&&states.has(file.id)&&<EpisodeWatchControl row={states.get(file.id)!} name={file.fileName} busy={watch.busy} onChange={watched=>void watch.mark(file.id,watched)}/>}
              <button aria-label={t("files.playNamed", { name: relativePaths?.[file.id] ? `${relativePaths[file.id]} / ${file.fileName}` : file.fileName })} onClick={(event) => { event.stopPropagation(); onPlay(file); }} title={t("files.play")} type="button"><Icon name="play" /></button>
              <button aria-label={t("files.revealNamed", { name: relativePaths?.[file.id] ? `${relativePaths[file.id]} / ${file.fileName}` : file.fileName })} onClick={(event) => { event.stopPropagation(); onReveal(file); }} title={t("files.reveal")} type="button"><Icon name="external" /></button>
            </span>
          </div>
        );
      })}
    </div>
  );
}
