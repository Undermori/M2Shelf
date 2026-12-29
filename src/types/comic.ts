import type { MediaNode } from "./media";
export interface ComicReaderSettings {direction: 'RTL'|'LTR'; layout: 'SINGLE'|'DOUBLE'; mode: 'PAGED'|'SCROLL'|'WEBTOON'; widePageAlone:boolean; coverPageAlone?:boolean;}
export const defaultComicReaderSettings:ComicReaderSettings={direction:'LTR',layout:'DOUBLE',mode:'PAGED',widePageAlone:true,coverPageAlone:false};

export interface TextPosition {blockIndex:number;characterOffset:number;}
export type HighlightColor = 'yellow'|'green'|'blue'|'red';
export interface BookHighlight {
  id: number;
  comicBookId: number;
  pageIndex: number;
  blockIndex: number;
  startOffset: number;
  endOffset: number;
  selectedText: string;
  note: string;
  color: HighlightColor;
  createdAt: string;
}
export interface AddBookHighlightInput {
  bookId: number;
  revision: string;
  pageIndex: number;
  blockIndex: number;
  startOffset: number;
  endOffset: number;
  selectedText: string;
  note?: string;
  color?: HighlightColor;
}
export interface ComicProgress { comicBookId: number; lastPageIndex: number; lastReadAt: string; textPosition?:TextPosition|null; }
export interface ComicBook {
  sourceSize?:number;
  sourcePath?:string;
  documentFormat?: 'PDF'|'EPUB'|'TXT'|'MOBI'|'AZW3'|null;
  revision:string;
  id: number; nodeId: number; sourceKind: "IMAGE_FOLDER" | "ZIP_ARCHIVE";
  displayName: string; pageCount: number; modifiedAt: string;
  indexError: string | null; progress: ComicProgress | null;
}
export interface ComicPage { pageIndex: number; pageName: string; }
export interface ComicOpenResult { book: ComicBook; pages: ComicPage[]; bookmarks: number[]; bookmarkPositions?:Record<number,TextPosition>; navigation?:Array<{pageIndex:number;title:string;fragment:string|null}>; }
export interface RecentActivityEntry {
  node: MediaNode; kind: "VIDEO_WATCH" | "COMIC_READ"; occurredAt: string;
  comicBookId: number | null; comicPageIndex: number | null;
}
