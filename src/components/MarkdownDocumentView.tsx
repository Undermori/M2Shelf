import {createElement, useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {useI18n} from '../lib/i18n';
import {workbenchV2Copy} from '../lib/workbenchV2Copy';
import {
  findMarkdownMatches, parseMarkdownDocument,
  type MarkdownBlock, type MarkdownCallout, type MarkdownDocument, type MarkdownInline, type MarkdownMatch,
} from '../lib/markdownDoc';

function scrollBehavior(): ScrollBehavior {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
}

function CopyButton({text, kind}: {text: string; kind: 'code' | 'link'}) {
  const {language} = useI18n();
  const copy = workbenchV2Copy[language];
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mounted = useRef(true);
  useEffect(() => {mounted.current = true; return () => {mounted.current = false; clearTimeout(timer.current);};}, []);
  const label = kind === 'code' ? copy.mdCopyCode : copy.mdCopyLink;
  const write = async () => {
    clearTimeout(timer.current);
    try {await navigator.clipboard.writeText(text); if (mounted.current) setStatus('copied');}
    catch {if (mounted.current) setStatus('failed');}
    if (mounted.current) timer.current = setTimeout(() => setStatus('idle'), 2000);
  };
  return <><button className="wb-md-copy" type="button" onClick={() => void write()} aria-label={label} title={label}><span role={status === 'copied' ? 'status' : undefined}>{status === 'copied' ? copy.mdCopied : label}</span></button>{status === 'failed' && <span className="wb-md-copy-status" role="alert">{copy.mdCopyFailed}</span>}</>;
}

function ExternalLink({href, children}: {href: string; children: ReactNode}) {
  const {language} = useI18n();
  const copy = workbenchV2Copy[language];
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mounted = useRef(true);
  useEffect(() => {mounted.current = true; return () => {mounted.current = false; clearTimeout(timer.current);};}, []);
  const write = async () => {
    clearTimeout(timer.current);
    try {await navigator.clipboard.writeText(href); if (mounted.current) setStatus('copied');}
    catch {if (mounted.current) setStatus('failed');}
    if (mounted.current) timer.current = setTimeout(() => setStatus('idle'), 2000);
  };
  return <><button type="button" className="wb-md-link" title={`${copy.mdExternalLink} · ${copy.mdCopyLink}: ${href}`} aria-label={`${copy.mdCopyLink}: ${href}`} onClick={() => void write()}>{children}<span aria-hidden="true"> ↗</span></button>{status !== 'idle' && <span className="wb-md-copy-status" role={status === 'failed' ? 'alert' : 'status'}>{status === 'failed' ? copy.mdCopyFailed : copy.mdCopied}</span>}</>;
}

export type MarkdownDocumentViewProps = {
  body: string;
  document?: MarkdownDocument;
  onToggleTask?: (line: number) => void;
  readOnly?: boolean;
  searchQuery?: string;
  activeMatch?: number;
  onMatchCountChange?: (count: number) => void;
  onAnchorNavigate?: (id: string) => void;
  resolveLocalImage?: (assetPath: string) => Promise<ArrayBuffer>;
  assetScopeKey?: string;
  contextNodeId?: number | null;
  onWikiLinkNavigate?: (target: string) => void;
  onTimestampJump?: (seconds: number, raw: string) => void;
  onDoubleClickLine?: (line: number) => void;
};

function detectMarkdownImageMime(bytes: Uint8Array): string | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38
    && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61) return 'image/gif';
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) return 'image/bmp';
  return null;
}

function LocalMarkdownImage({
  src,
  alt,
  altNode,
  resolveLocalImage,
  assetScopeKey,
  figure = false,
}: {
  src: string;
  alt: string;
  altNode: ReactNode;
  resolveLocalImage: (assetPath: string) => Promise<ArrayBuffer>;
  assetScopeKey?: string;
  figure?: boolean;
}) {
  const {language} = useI18n();
  const copy = workbenchV2Copy[language];
  const [state, setState] = useState<{status: 'loading' | 'ready' | 'error'; url: string | null}>({status: 'loading', url: null});

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    setState({status: 'loading', url: null});
    void resolveLocalImage(src)
      .then(buf => {
        if (!active) return;
        const bytes = new Uint8Array(buf);
        const mime = detectMarkdownImageMime(bytes);
        if (!mime) {
          setState({status: 'error', url: null});
          return;
        }
        objectUrl = URL.createObjectURL(new Blob([bytes], {type: mime}));
        if (!active) {
          URL.revokeObjectURL(objectUrl);
          objectUrl = null;
          return;
        }
        setState({status: 'ready', url: objectUrl});
      })
      .catch(() => {
        if (active) setState({status: 'error', url: null});
      });
    return () => {
      active = false;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
        objectUrl = null;
      }
    };
  }, [src, assetScopeKey, resolveLocalImage]);

  if (state.status !== 'ready' || !state.url) {
    return (
      <span className="wb-md-image-note" title={src}>
        {altNode}
        {state.status === 'error' && (
          <span className="wb-md-image-blocked-tag">
            {altNode ? ` · ${copy.mdImageUnavailable}` : copy.mdImageUnavailable}
          </span>
        )}
      </span>
    );
  }

  const img = <img src={state.url} alt={alt} loading="lazy" />;
  if (figure) {
    return (
      <figure className="wb-md-figure">
        {img}
        {alt && <figcaption>{altNode}</figcaption>}
      </figure>
    );
  }
  return <span className="wb-md-inline-image">{img}</span>;
}

/** No HTML injection, remote images, remote navigation or arbitrary DOM mutation. */
export function MarkdownDocumentView({body, document: provided, onToggleTask, readOnly = false, searchQuery = '', activeMatch = 0, onMatchCountChange, onAnchorNavigate, resolveLocalImage, assetScopeKey, contextNodeId, onWikiLinkNavigate, onTimestampJump, onDoubleClickLine}: MarkdownDocumentViewProps) {
  const {language, t} = useI18n();
  const copy = workbenchV2Copy[language];
  const root = useRef<HTMLDivElement>(null);
  const doc = useMemo(() => provided ?? parseMarkdownDocument(body), [provided, body]);
  const matches = useMemo(() => findMarkdownMatches(doc, searchQuery), [doc, searchQuery]);
  const byBlock = useMemo(() => {
    const map = new Map<string, MarkdownMatch[]>();
    for (const match of matches) {const list = map.get(match.blockId) ?? []; list.push(match); map.set(match.blockId, list);}
    return map;
  }, [matches]);
  useEffect(() => {onMatchCountChange?.(matches.length);}, [onMatchCountChange, matches.length]);
  const navigate = (href: string) => {
    let id: string;
    try {id = decodeURIComponent(href.slice(1));} catch {return;}
    const target = Array.from(root.current?.querySelectorAll<HTMLElement>('[data-md-heading]') ?? []).find(node => node.id === id);
    if (!target) return;
    if (onAnchorNavigate) onAnchorNavigate(id);
    else target.scrollIntoView?.({behavior: scrollBehavior(), block: 'start'});
  };
  const renderBlock = (block: MarkdownBlock): ReactNode => {
    const blockMatches = byBlock.get(block.id) ?? [];
    let offset = 0, matchCursor = 0;
    const leaf = (text: string): ReactNode => {
      const begin = offset; offset += text.length;
      while (matchCursor < blockMatches.length && blockMatches[matchCursor].end <= begin) matchCursor++;
      const relevant: MarkdownMatch[] = [];
      for (let index = matchCursor; index < blockMatches.length && blockMatches[index].start < offset; index++) relevant.push(blockMatches[index]);
      if (!relevant.length) return text;
      const parts: ReactNode[] = []; let cursor = 0;
      for (const match of relevant) {
        const start = Math.max(0, match.start - begin), end = Math.min(text.length, match.end - begin);
        if (start > cursor) parts.push(text.slice(cursor, start));
        parts.push(<mark key={`${match.index}:${start}`} className={`wb-md-find-match${match.index === activeMatch ? ' is-active' : ''}`} data-md-match={match.index} data-markdown-match={match.index} aria-current={match.index === activeMatch ? 'true' : undefined}>{text.slice(start, end)}</mark>);
        cursor = end;
      }
      if (cursor < text.length) parts.push(text.slice(cursor));
      return parts;
    };
    const inline = (items: MarkdownInline[], allowFigure = false): ReactNode[] => items.map((item, index) => {
      if (item.kind === 'text') return <span key={index}>{leaf(item.text)}</span>;
      if (item.kind === 'code') return <code key={index}>{leaf(item.text)}</code>;
      if (item.kind === 'wikilink') {
        const trigger = () => {
          if (onWikiLinkNavigate) onWikiLinkNavigate(item.target);
          else window.dispatchEvent(new CustomEvent('m2shelf:open-wikilink', {detail: {target: item.target}}));
        };
        return (
          <button
            key={index}
            type="button"
            className="wb-md-wikilink"
            title={t('note.wikiLinkOpen', {title: item.target})}
            onClick={trigger}
          >
            {leaf(item.label)}
          </button>
        );
      }
      if (item.kind === 'timestamp') {
        const trigger = () => {
          if (onTimestampJump) onTimestampJump(item.seconds, item.raw);
          else window.dispatchEvent(new CustomEvent('m2shelf:jump-timestamp', {detail: {seconds: item.seconds, raw: item.raw, nodeId: contextNodeId ?? null, body}}));
        };
        return (
          <button
            key={index}
            type="button"
            className="wb-md-timestamp"
            title={t('note.timestampJump', {time: item.raw})}
            onClick={trigger}
          >
            <span aria-hidden="true">▶</span>
            {leaf(item.raw)}
          </button>
        );
      }
      if (item.kind === 'image') {
        const altNode = item.alt ? leaf(item.alt) : null;
        if (item.external) {
          return (
            <span key={index} className="wb-md-image-note" title={copy.mdExternalImageBlocked}>
              {altNode}
              <span className="wb-md-image-blocked-tag"> ({copy.mdExternalImageBlocked})</span>
            </span>
          );
        }
        if (!resolveLocalImage) {
          return <span key={index}>{altNode}</span>;
        }
        return (
          <LocalMarkdownImage
            key={index}
            src={item.src}
            alt={item.alt}
            altNode={altNode}
            resolveLocalImage={resolveLocalImage}
            assetScopeKey={assetScopeKey}
            figure={allowFigure}
          />
        );
      }
      if ('children' in item) {
        const children = inline(item.children);
        if (item.kind === 'link') return item.href.startsWith('#')
          ? <a key={index} className="wb-md-link" href={item.href} onClick={event => {event.preventDefault(); navigate(item.href);}}>{children}</a>
          : <ExternalLink key={index} href={item.href}>{children}</ExternalLink>;
        if (item.kind === 'strong') return <strong key={index}>{children}</strong>;
        if (item.kind === 'emphasis') return <em key={index}>{children}</em>;
        if (item.kind === 'strike') return <del key={index}>{children}</del>;
        return <mark key={index} className="wb-md-mark">{children}</mark>;
      }
      return null;
    });
    const attrs = {'data-markdown-block': block.id, 'data-md-block': block.id, 'data-md-line': block.line};
    if (block.kind === 'heading') return createElement(`h${block.level}`, {...attrs, key: block.id, id: block.headingId, 'data-md-heading': block.headingId}, inline(block.inlines));
    if (block.kind === 'paragraph') {
      const standaloneFigure = Boolean(resolveLocalImage) && block.inlines.length === 1 && block.inlines[0].kind === 'image' && !block.inlines[0].external;
      if (standaloneFigure) return <div key={block.id} {...attrs} className="wb-md-figure-block">{inline(block.inlines, true)}</div>;
      return <p key={block.id} {...attrs}>{inline(block.inlines)}</p>;
    }
    if (block.kind === 'rule') return <hr key={block.id} {...attrs}/>;
    if (block.kind === 'quote') {
      const titles: Record<MarkdownCallout, string> = {NOTE: copy.mdCalloutNote, TIP: copy.mdCalloutTip, IMPORTANT: copy.mdCalloutImportant, WARNING: copy.mdCalloutWarning, CAUTION: copy.mdCalloutCaution};
      return <blockquote key={block.id} {...attrs} className={block.callout ? `wb-md-callout is-${block.callout.toLowerCase()}` : undefined}>{block.callout && <strong className="wb-md-callout-title">{titles[block.callout]}</strong>}<p>{inline(block.inlines)}</p></blockquote>;
    }
    if (block.kind === 'code') return <div key={block.id} {...attrs} className="wb-md-code-block"><div className="wb-md-code-toolbar"><span>{block.language || copy.mdCode}</span><CopyButton text={block.text} kind="code"/></div><pre className="wb-md-code"><code>{leaf(block.text)}</code></pre></div>;
    if (block.kind === 'list') {
      const items = block.items.map((item, index) => {
        if (index) offset++;
        const content = inline(item.inlines);
        return <li key={item.line} data-md-line={item.line} className={item.checked ? 'is-done' : undefined}>{item.checked === undefined ? content : <label><input type="checkbox" checked={item.checked} disabled={readOnly || !onToggleTask} onChange={() => onToggleTask?.(item.line)}/><span>{content}</span></label>}</li>;
      });
      return block.ordered ? <ol key={block.id} {...attrs} start={block.start}>{items}</ol> : <ul key={block.id} {...attrs} className={block.items.some(item => item.checked !== undefined) ? 'wb-md-checklist' : undefined}>{items}</ul>;
    }
    const row = (cells: MarkdownInline[][], header: boolean, rowIndex: number) => <tr key={rowIndex}>{cells.map((cell, index) => {
      if (index) offset++;
      const content = inline(cell);
      return header ? <th key={index} scope="col" style={{textAlign: block.align[index]}}>{content}</th> : <td key={index} style={{textAlign: block.align[index]}}>{content}</td>;
    })}</tr>;
    const head = row(block.headers, true, 0);
    const rows = block.rows.map((cells, index) => {offset++; return row(cells, false, index);});
    return <div key={block.id} {...attrs} className="wb-md-table-wrap"><table className="wb-md-table"><thead>{head}</thead><tbody>{rows}</tbody></table></div>;
  };
  return (
    <div
      className={`wb-md-preview${onDoubleClickLine ? ' is-quick-editable' : ''}`}
      ref={root}
      tabIndex={-1}
      onDoubleClick={event => {
        if (!onDoubleClickLine) return;
        const target = event.target as HTMLElement | null;
        if (!target || target.closest('button, a, input, label, .wb-md-code-toolbar')) return;
        const lineHost = target.closest<HTMLElement>('[data-md-line]');
        if (!lineHost) return;
        const parsedLine = Number(lineHost.dataset.mdLine);
        if (Number.isFinite(parsedLine) && parsedLine >= 0) {
          event.preventDefault();
          onDoubleClickLine(parsedLine);
        }
      }}
    >
      {doc.blocks.map(renderBlock)}
    </div>
  );
}
export const SafeMarkdownPreview = MarkdownDocumentView;
