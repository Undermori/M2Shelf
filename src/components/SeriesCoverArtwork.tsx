import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import type { MediaNode, SeriesCoverMode } from "../types/media";
import { desktopAvailable } from "../lib/api";
import { posterResourceEpoch, posterResourceUrl, posterSelectionRevision, subscribePosterResources } from "../lib/posterResource";
import { usePosterThumbnailSize } from "../hooks/usePosterThumbnailSize";
import { PosterImage } from "./PosterImage";

interface SeriesCoverArtworkProps {
  node: MediaNode;
  mode: SeriesCoverMode;
  coverRevision: number;
  alt: string;
  active?: boolean;
  priority?: "high" | "normal";
  fallback: ReactNode;
}

export function hasDerivedSeriesCover(node: MediaNode | null | undefined): boolean {
  return Boolean(node && node.nodeType === "CONTAINER" && (node.seriesCoverNodeIds?.length ?? 0) > 0);
}

function collageTileTier(containerTier: number): number {
  if (containerTier >= 768) return 512;
  if (containerTier >= 512) return 384;
  return 256;
}

export function SeriesCoverArtwork({
  node,
  mode,
  coverRevision,
  alt,
  active = true,
  priority = "normal",
  fallback,
}: SeriesCoverArtworkProps) {
  const rawIds = node.seriesCoverNodeIds ?? [];
  const candidateIds = useMemo(
    () => (mode === "FIRST" ? rawIds.slice(0, 1) : rawIds.slice(0, 4)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mode, rawIds.join(",")],
  );
  const { tier, measured, currentTier, ref: frameRef } = usePosterThumbnailSize(candidateIds.length > 0);
  const epoch = useSyncExternalStore(
    subscribePosterResources,
    () => `${posterResourceEpoch()}:${candidateIds.map((id) => posterSelectionRevision(String(id))).join(",")}`,
  );
  const [failedIds, setFailedIds] = useState<number[]>([]);
  const resetKey = `${node.id}:${mode}:${candidateIds.join(",")}:${coverRevision}:${epoch}`;
  useEffect(() => {
    setFailedIds([]);
  }, [resetKey]);

  const visibleIds = useMemo(
    () => candidateIds.filter((id) => !failedIds.includes(id)),
    [candidateIds, failedIds],
  );
  const isCollage = mode === "COLLAGE" && visibleIds.length >= 2;
  const effectiveTier = isCollage ? collageTileTier(tier) : tier;
  const readyToBuildUrls = desktopAvailable && measured && currentTier.current === tier;

  const tiles = useMemo(() => {
    if (!readyToBuildUrls) return [];
    return visibleIds
      .map((childId) => {
        const cacheKey = `series:${node.id}:child:${childId}:${coverRevision}:${epoch}:${effectiveTier}`;
        const url = posterResourceUrl("node", childId, effectiveTier, cacheKey);
        return url ? { childId, cacheKey, url } : null;
      })
      .filter((entry): entry is { childId: number; cacheKey: string; url: string } => entry !== null);
  }, [readyToBuildUrls, visibleIds, node.id, coverRevision, epoch, effectiveTier]);

  const markFailed = (childId: number) => {
    setFailedIds((previous) => (previous.includes(childId) ? previous : [...previous, childId]));
  };

  if (candidateIds.length === 0 || visibleIds.length === 0 || !desktopAvailable) {
    return <>{fallback}</>;
  }

  if (tiles.length === 0) {
    return <span ref={frameRef} className="series-cover-slot" aria-hidden="true" />;
  }

  if (tiles.length === 1) {
    const first = tiles[0];
    if (priority === "high") {
      return (
        <span ref={frameRef} className="series-cover-slot">
          <img
            alt={alt}
            className="poster-image"
            decoding="sync"
            fetchPriority="high"
            onError={() => markFailed(first.childId)}
            src={first.url}
          />
        </span>
      );
    }
    return (
      <span ref={frameRef} className="series-cover-slot">
        <PosterImage
          active={active}
          alt={alt}
          cacheKey={first.cacheKey}
          onError={() => markFailed(first.childId)}
          src={first.url}
        />
      </span>
    );
  }

  return (
    <span
      ref={frameRef}
      aria-label={alt}
      className={`series-cover-collage is-count-${tiles.length}`}
      role="img"
    >
      {tiles.map((tile, index) => (
        <span className="series-cover-tile" key={tile.childId}>
          <img
            alt=""
            decoding="async"
            fetchPriority={priority === "high" && index === 0 ? "high" : undefined}
            loading={priority === "high" ? undefined : "lazy"}
            onError={() => markFailed(tile.childId)}
            src={tile.url}
          />
        </span>
      ))}
    </span>
  );
}
