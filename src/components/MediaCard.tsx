import {isBookKind} from "../types/media";
import {useCardProgress,cardProgressLabel} from '../lib/cardProgress';
import {useCollection} from '../lib/collectionState';
import { memo, useEffect, useRef, useState } from "react";
import type { MediaNode, ViewMode } from "../types/media";
import { canBindBangumi, canBindTmdb, formatDate, nodeDisplayTitle, mediaBadge } from "../lib/format";
import { FileModifiedTime } from "./FileModifiedTime";
import { Icon } from "./Icon";
import { useCoverDataUrl } from "../hooks/useCoverDataUrl";
import { usePosterViewportLifecycle } from "../hooks/usePosterViewportLifecycle";
import { useI18n } from "../lib/i18n";
import { useSeriesCoverMode } from "../lib/settingsStore";
import { PosterImage } from "./PosterImage";
import { hasDerivedSeriesCover, SeriesCoverArtwork } from "./SeriesCoverArtwork";

interface MediaCardProps {
  node: MediaNode;
  viewMode: ViewMode;
  onOpen: (node: MediaNode) => void;
  onMenu: (event: React.MouseEvent, node: MediaNode) => void;
  onBangumi: (node: MediaNode) => void;
  onRetryCover: (node: MediaNode, imageDecodeFailed?: boolean) => void;
  coverRevision: number;
  watchedAt?: string;
  showModifiedTime?: boolean;
  editMode?: boolean;
  selected?: boolean;
  onSelect?: (node: MediaNode) => void;
}

// A progress/status update owns this text only; it must not rerender the
// artwork, its observers or its measurement/decoding hooks.
function CardSummary({node}:{node:MediaNode}) {
  const {t}=useI18n();
  const collection=useCollection();
  const progress=useCardProgress(node,true);
  const states=collection?.nodeTargets(node).map(target=>collection.get(target));
  const status=states?.length&&states.every(s=>s==='COMPLETED')?'COMPLETED':states?.length===1?states[0]:undefined;
  const book=['COMIC','EBOOK','DOUJIN','ARTBOOK'].includes(node.mediaKind??'');
  const label=cardProgressLabel(t,book,progress,status||undefined);
  const videos=node.totalVideoCount??node.directVideoCount??0;
  const container=node.nodeType==='CONTAINER'||node.nodeType==='MIXED';
  const seriesWorks=node.nodeType==='CONTAINER'&&!book?(node.childMediaBranchCount??0):0;
  return <small className="card-summary" title={label||undefined}>
    {label&&<>{label}<span aria-hidden="true"> · </span></>}{book?t('comic.books',{count:node.totalComicBookCount??0}):seriesWorks>0?t('card.workCount',{count:seriesWorks}):videos>0?t('card.videoCount',{count:videos}):container?t('card.childCount',{count:node.childMediaBranchCount??0}):t('card.awaitingScan')}
  </small>;
}

function MediaCardComponent({ node, viewMode, onOpen, onMenu, onBangumi, onRetryCover, coverRevision, watchedAt, showModifiedTime = false, editMode = false, selected = false, onSelect }: MediaCardProps) {
  const { t } = useI18n();
  const seriesCoverMode = useSeriesCoverMode();
  const cardRef = useRef<HTMLElement>(null);
  const hasCachedCover = Boolean(node.coverCachePath ?? node.binding?.coverCachePath) || hasDerivedSeriesCover(node) || ["COMIC","EBOOK","DOUJIN","ARTBOOK"].includes(node.mediaKind ?? "") && (node.totalComicBookCount ?? 0) > 0;
  const { coverRequested, coverVisible, visibleRef } = usePosterViewportLifecycle(cardRef, node.id, {
    activationMarginPx: 3_000,
    retentionEnabled: hasCachedCover,
    retentionMarginPx: 4_200,
  });
  const { coverFrameRef, coverCacheKey, coverUrl: cover, coverFailed: coverReadFailed, coverLoading, onCoverError } = useCoverDataUrl(node, coverRevision, coverRequested,undefined,visibleRef);
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => setImageFailed(false), [cover]);
  const container = node.nodeType === "CONTAINER" || node.nodeType === "MIXED";
  const isMultiWorkSeriesCard = node.nodeType === "CONTAINER" && !isBookKind(node.mediaKind) && (node.childMediaBranchCount ?? 0) > 0;
  const bindable = canBindBangumi(node);
  const multipleProviders = canBindTmdb(node);
  const title = nodeDisplayTitle(node);
  const coverFailed = coverReadFailed || imageFailed;
  const showDirectCover = Boolean(cover && !coverFailed);
  const showDerivedSeriesCover = !showDirectCover && hasDerivedSeriesCover(node);
  const coverError = node.binding != null && !coverLoading && (Boolean(node.binding.coverDownloadError) || !cover || coverFailed);
  const placeholderCover = (
    <span className="cover-placeholder">
      <span className="cover-art"><Icon name={container ? "folder-open" : isBookKind(node.mediaKind) ? "book" : "work"} /></span>
      <small>{coverError ? t("card.coverFailed") : container ? t("card.resourceContainer") : t("card.noCover")}</small>
    </span>
  );

  return (
    <article
      ref={cardRef}
      className={`media-card media-card-${viewMode} ${watchedAt ? "has-watch-time" : ""} ${showModifiedTime ? "has-modified-time" : ""} ${editMode ? "is-editing" : ""} ${selected ? "is-selected" : ""}`}
      onContextMenu={(event) => { event.preventDefault(); onMenu(event, node); }}
    >
      <button aria-pressed={editMode ? selected : undefined} className="media-card-open" onClick={() => editMode ? onSelect?.(node) : onOpen(node)} type="button">
        <span ref={coverFrameRef} className={`cover-frame ${showDirectCover || showDerivedSeriesCover ? "has-cover" : ""} ${container ? "is-container" : ""}`}>
          {showDirectCover ? <PosterImage active={coverVisible} alt={t("card.coverAlt", { title })} cacheKey={coverCacheKey} onError={() => {setImageFailed(true);onCoverError?.();}} src={cover!} /> : showDerivedSeriesCover ? (
            <SeriesCoverArtwork
              active={coverVisible}
              alt={t("card.coverAlt", { title })}
              coverRevision={coverRevision}
              fallback={placeholderCover}
              mode={seriesCoverMode}
              node={node}
            />
          ) : placeholderCover}
          {viewMode === "grid" && <span className="type-pill system-tag" title={mediaBadge(node)}>{mediaBadge(node)}</span>}
          {editMode && <span aria-hidden="true" className="selection-indicator"><Icon name={selected ? "check" : "plus"} /></span>}
        </span>
        <span className="media-card-copy">
          <strong title={title}>{title}</strong>
          {watchedAt && <time className="media-card-watch-time" dateTime={watchedAt}>{t("comic.openedAt", { time: formatDate(watchedAt) })}</time>}
          {showModifiedTime && <FileModifiedTime value={node.latestFileModifiedAt} />}
          <span className="media-card-meta">
            {viewMode === "list" && <span className="type-pill system-tag">{mediaBadge(node)}</span>}
            <CardSummary node={node}/>
            {node.userTags.length > 0 && <span aria-label={t("card.customTags")} className="media-card-tags" title={node.userTags.map((tag) => tag.name).join(" · ")}>
              <span className="user-tag-pill">{node.userTags[0].name}</span>
              {node.userTags.length > 1 && <span className="media-card-tag-overflow">+{node.userTags.length - 1}</span>}
            </span>}
          </span>
          {viewMode === "list" && !node.binding && <span className="card-path">{node.absolutePath}</span>}
        </span>
      </button>
      {!editMode && bindable && !isMultiWorkSeriesCard && !node.binding && !node.tmdbBinding?.active && (
        <button className="quick-bind" onClick={() => onBangumi(node)} title={t(multipleProviders ? "detail.searchAdd" : "card.searchCover")} type="button"><Icon name={multipleProviders ? "match" : "bangumi"} /><span>{t(multipleProviders ? "layout.match" : "provider.bangumi")}</span></button>
      )}
      {!editMode && bindable && node.binding && coverError && (
        <button className="quick-bind is-retry" onClick={() => onRetryCover(node, imageFailed)} title={t("card.retryCover")} type="button"><Icon name="refresh" /><span>{t("card.retryShort")}</span></button>
      )}
      {!editMode && <button className="card-menu" aria-label={t("card.moreActions", { title })} onClick={(event) => onMenu(event, node)} type="button"><Icon name="more" /></button>}
    </article>
  );
}

export const MediaCard = memo(MediaCardComponent);
