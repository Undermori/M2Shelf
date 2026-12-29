import type { MediaNode, ViewMode } from "../types/media";
import { MediaCard } from "./MediaCard";
import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { stepPosterGridWidth, usePosterGridWidth } from '../lib/posterDensity';

interface PosterGridProps {
  nodes: MediaNode[];
  showModifiedTime?: boolean;
  viewMode: ViewMode;
  onOpen: (node: MediaNode) => void;
  onMenu: (event: React.MouseEvent, node: MediaNode) => void;
  onBangumi: (node: MediaNode) => void;
  onRetryCover: (node: MediaNode, imageDecodeFailed?: boolean) => void;
  coverRevision: number;
  watchedAtByNodeId?: ReadonlyMap<number, string>;
  editMode?: boolean;
  selectedNodeIds?: ReadonlySet<number>;
  onSelect?: (node: MediaNode) => void;
  children?: ReactNode;
}

export function PosterGrid(props: PosterGridProps) {
  const [posterWidth] = usePosterGridWidth();
  const gridRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = gridRef.current;
    if (!el || props.viewMode !== "grid") return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey || event.defaultPrevented) return;
      if (document.querySelector('[aria-modal="true"], dialog[open]')) return;
      if (event.deltaY === 0) return;
      event.preventDefault();
      stepPosterGridWidth(event.deltaY < 0 ? 1 : -1);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [props.viewMode]);
  const style = props.viewMode === "grid"
    ? ({ "--poster-card-min-width": `${posterWidth}px` } as CSSProperties)
    : undefined;
  return (
    <div ref={gridRef} className={`poster-grid poster-grid-${props.viewMode}`} style={style}>
      {props.nodes.map((node) => <MediaCard showModifiedTime={props.showModifiedTime} key={node.id} node={node} viewMode={props.viewMode} onOpen={props.onOpen} onMenu={props.onMenu} onBangumi={props.onBangumi} onRetryCover={props.onRetryCover} coverRevision={props.coverRevision} watchedAt={props.watchedAtByNodeId?.get(node.id)} editMode={props.editMode} selected={props.selectedNodeIds?.has(node.id)} onSelect={props.onSelect} />)}
      {props.children}
    </div>
  );
}
