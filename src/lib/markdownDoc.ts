/** A deliberately small, network-free Markdown model. Raw HTML always remains text. */
export type MarkdownInline =
  | {kind: 'text' | 'code'; text: string}
  | {kind: 'strong' | 'emphasis' | 'strike' | 'highlight'; children: MarkdownInline[]}
  | {kind: 'link'; href: string; children: MarkdownInline[]}
  | {kind: 'wikilink'; target: string; label: string}
  | {kind: 'timestamp'; raw: string; seconds: number}
  | {kind: 'image'; alt: string; src: string; external: boolean};
export type MarkdownCallout = 'NOTE' | 'TIP' | 'IMPORTANT' | 'WARNING' | 'CAUTION';
export type MarkdownAlignment = 'left' | 'center' | 'right';
type BlockBase = {id: string; line: number; text: string};
export type MarkdownBlock = BlockBase & (
  | {kind: 'heading'; level: number; headingId: string; inlines: MarkdownInline[]}
  | {kind: 'paragraph'; inlines: MarkdownInline[]}
  | {kind: 'quote'; inlines: MarkdownInline[]; callout?: MarkdownCallout}
  | {kind: 'code'; language: string}
  | {kind: 'rule'}
  | {kind: 'list'; ordered: boolean; start: number; items: Array<{line: number; checked?: boolean; inlines: MarkdownInline[]}>}
  | {kind: 'table'; headers: MarkdownInline[][]; rows: MarkdownInline[][][]; align: MarkdownAlignment[]}
);
export type MarkdownHeading = {id: string; level: number; text: string; line: number};
export type MarkdownDocument = {blocks: MarkdownBlock[]; headings: MarkdownHeading[]};
export type MarkdownMatch = {blockId: string; start: number; end: number; index: number};

export function decodeMarkdownEntities(text: string): string {
  const entities: Record<string, string> = {'&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': '\u00a0'};
  return text.replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, entity => entities[entity]);
}

export function safeMarkdownHref(raw: string): string | null {
  const href = decodeMarkdownEntities(raw).trim();
  if (/^#[^\s\u0000-\u001f]+$/.test(href)) return href;
  if (!/^https?:\/\//i.test(href) || /[\u0000-\u0020\u007f]/.test(href)) return null;
  try {
    const url = new URL(href);
    return (url.protocol === 'https:' || url.protocol === 'http:') && !!url.hostname ? href : null;
  } catch {
    return null;
  }
}

export function safeLocalMarkdownImage(raw: string): string | null {
  let cleaned = decodeMarkdownEntities(raw).trim();
  if (cleaned.startsWith('<') && cleaned.endsWith('>')) cleaned = cleaned.slice(1, -1).trim();
  if (!cleaned || /[\u0000-\u001f\u007f]/.test(cleaned)) return null;
  if (/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(cleaned) || /^\/\//.test(cleaned) || /^[\\/]/.test(cleaned) || /^[a-zA-Z]:/.test(cleaned)) {
    return null;
  }
  const stack: string[] = [];
  for (const seg of cleaned.replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (stack.length === 0) return null;
      stack.pop();
      continue;
    }
    stack.push(seg);
  }
  return stack.length > 0 ? stack.join('/') : null;
}

export function parseMarkdownInline(source: string, depth = 0): MarkdownInline[] {
  if (depth >= 12) return [{kind: 'text', text: decodeMarkdownEntities(source)}];
  const nodes: MarkdownInline[] = [];
  let buffer = '';
  const flush = () => {if (buffer) {nodes.push({kind: 'text', text: decodeMarkdownEntities(buffer)}); buffer = '';}};
  for (let i = 0; i < source.length;) {
    if (source[i] === '\\' && i + 1 < source.length && /[\\`*_{}[\]()#+\-.!|>=~]/.test(source[i + 1])) {
      buffer += source[i + 1]; i += 2; continue;
    }
    if (source[i] === '`') {
      const fence = /^`+/.exec(source.slice(i))![0];
      const end = source.indexOf(fence, i + fence.length);
      if (end >= 0) {
        flush(); nodes.push({kind: 'code', text: source.slice(i + fence.length, end).replace(/\n/g, ' ')});
        i = end + fence.length; continue;
      }
    }
    if (source[i] === '[' && source[i + 1] === '[') {
      const wiki = /^\[\[([^\]\n|]{1,120})(?:\|([^\]\n]{1,120}))?\]\]/.exec(source.slice(i));
      if (wiki) {
        const target = decodeMarkdownEntities(wiki[1]).trim();
        const label = decodeMarkdownEntities(wiki[2] ?? wiki[1]).trim();
        if (target) {
          flush();
          nodes.push({kind: 'wikilink', target, label: label || target});
          i += wiki[0].length; continue;
        }
      }
    }
    if (source[i] === '[' || (source[i] >= '0' && source[i] <= '9')) {
      const prevChar = i > 0 ? source[i - 1] : '';
      const validBoundary = !prevChar || !/[0-9A-Za-z:/.-]/.test(prevChar);
      if (validBoundary) {
        const ts = /^(\[)?(\d{1,2}):([0-5]\d)(?::([0-5]\d))?(\])?(?![0-9A-Za-z:/.-])/.exec(source.slice(i));
        if (ts && Boolean(ts[1]) === Boolean(ts[5])) {
          const a = Number(ts[2]);
          const b = Number(ts[3]);
          const c = ts[4] !== undefined ? Number(ts[4]) : null;
          const valid = c !== null ? a <= 23 : a <= 59;
          if (valid) {
            const seconds = c !== null ? a * 3600 + b * 60 + c : a * 60 + b;
            flush();
            nodes.push({kind: 'timestamp', raw: ts[0], seconds});
            i += ts[0].length; continue;
          }
        }
      }
    }
    if (source[i] === '[' || (source[i] === '!' && source[i + 1] === '[')) {
      const image = source[i] === '!';
      const link = image
        ? /^\[([^\]\n]*)\]\(([^\s)]+)(?:\s+"[^"\n]*")?\)/.exec(source.slice(i + 1))
        : /^\[([^\]\n]+)\]\(([^\s)]+)\)/.exec(source.slice(i));
      if (link) {
        if (image) {
          const alt = decodeMarkdownEntities(link[1]);
          const localSrc = safeLocalMarkdownImage(link[2]);
          const href = safeMarkdownHref(link[2]);
          flush();
          if (localSrc) {
            nodes.push({kind: 'image', alt, src: localSrc, external: false});
          } else if (href && /^https?:\/\//i.test(href)) {
            nodes.push({kind: 'image', alt, src: href, external: true});
          } else if (alt) {
            nodes.push({kind: 'text', text: alt});
          }
          i += link[0].length + 1; continue;
        }
        const href = safeMarkdownHref(link[2]);
        if (href) {
          flush();
          nodes.push({kind: 'link', href, children: parseMarkdownInline(link[1], depth + 1)});
          i += link[0].length; continue;
        }
      }
    }
    const markers = [['**', 'strong'], ['__', 'strong'], ['==', 'highlight'], ['~~', 'strike'], ['*', 'emphasis']] as const;
    let consumed = false;
    for (const [marker, kind] of markers) {
      if (!source.startsWith(marker, i)) continue;
      const end = source.indexOf(marker, i + marker.length);
      if (end <= i + marker.length || source.slice(i + marker.length, end).includes('\n')) continue;
      flush();
      // Keep the existing relaxed Chinese bold behavior, including a space before **.
      nodes.push({kind, children: parseMarkdownInline(source.slice(i + marker.length, end).trim(), depth + 1)});
      i = end + marker.length; consumed = true; break;
    }
    if (!consumed) {buffer += source[i]; i++;}
  }
  flush();
  return nodes;
}

export function markdownInlineText(inlines: MarkdownInline[]): string {
  return inlines.map(item =>
    'text' in item ? item.text
      : item.kind === 'image' ? item.alt
        : item.kind === 'wikilink' ? item.label
          : item.kind === 'timestamp' ? item.raw
            : markdownInlineText(item.children),
  ).join('');
}

export function extractWikiLinks(body: string): string[] {
  const out: string[] = [];
  const stripped = body
    .replace(/^```[\s\S]*?^```[ \t]*$/gm, '')
    .replace(/`[^`\n]+`/g, '');
  const re = /\[\[([^\]\n|]{1,120})(?:\|[^\]\n]{1,120})?\]\]/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(stripped)) !== null) {
    const target = decodeMarkdownEntities(match[1]).trim();
    if (target && !out.includes(target)) out.push(target);
  }
  return out;
}

/** Split only actual cell separators: escaped pipes and pipes in code spans stay in the cell. */
export function splitMarkdownTableRow(source: string): string[] {
  const row = source.trim();
  const cells: string[] = [];
  let cell = '', fence = 0;
  for (let i = 0; i < row.length; i++) {
    const char = row[i];
    if (char === '\\' && i + 1 < row.length) {cell += char + row[++i]; continue;}
    if (char === '`') {
      let count = 1;
      while (row[i + count] === '`') count++;
      if (fence === 0) fence = count;
      else if (fence === count) fence = 0;
      cell += '`'.repeat(count); i += count - 1; continue;
    }
    if (char === '|' && fence === 0) {cells.push(cell.trim()); cell = '';}
    else cell += char;
  }
  cells.push(cell.trim());
  if (row.startsWith('|')) cells.shift();
  if (row.endsWith('|') && !/(?:^|[^\\])(?:\\\\)*\\\|$/.test(row)) cells.pop();
  return cells;
}

function hashText(text: string): string {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(36);
}
function headingSlug(text: string): string {
  return text.normalize('NFC').toLowerCase().trim().replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '').replace(/\s+/g, '-') || 'section';
}
function tableAlignment(line: string): MarkdownAlignment[] | null {
  const cells = splitMarkdownTableRow(line);
  if (!cells.length || !cells.every(cell => /^:?-{3,}:?$/.test(cell))) return null;
  return cells.map(cell => cell.startsWith(':') && cell.endsWith(':') ? 'center' : cell.endsWith(':') ? 'right' : 'left');
}
function startsBlock(lines: string[], i: number): boolean {
  return /^(?:\s*`{3,}|\s*~{3,}|#{1,6}\s|\s*>|\s*[-*+]\s|\s*\d+[.)]\s)/.test(lines[i])
    || /^(?:-{3,}|\*{3,}|_{3,})$/.test(lines[i].trim())
    || (i + 1 < lines.length && lines[i].includes('|') && tableAlignment(lines[i + 1]) !== null);
}

export function parseMarkdownDocument(body: string): MarkdownDocument {
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  const headings: MarkdownHeading[] = [];
  const ids = new Set<string>(), blockCounts = new Map<string, number>();
  const add = (block: Omit<MarkdownBlock, 'id'>) => {
    const base = `block-${hashText(`${block.kind}:${block.text}`)}`;
    const count = (blockCounts.get(base) ?? 0) + 1;
    blockCounts.set(base, count);
    blocks.push({...block, id: count === 1 ? base : `${base}-${count}`} as MarkdownBlock);
  };
  for (let i = 0; i < lines.length;) {
    const line = i, raw = lines[i];
    if (!raw.trim()) {i++; continue;}
    const code = /^\s*(`{3,}|~{3,})\s*([^\s]*)/.exec(raw);
    if (code) {
      const contents: string[] = []; i++;
      const closer = new RegExp(`^\\s*${code[1][0]}{${code[1].length},}\\s*$`);
      while (i < lines.length && !closer.test(lines[i])) contents.push(lines[i++]);
      if (i < lines.length) i++;
      add({kind: 'code', line, text: contents.join('\n'), language: code[2].replace(/[^\p{L}\p{N}_+.#-]/gu, '').slice(0, 40)} as MarkdownBlock); continue;
    }
    const heading = /^(#{1,6})\s+(.+?)\s*$/.exec(raw);
    if (heading) {
      const inlines = parseMarkdownInline(heading[2].replace(/\s+#+\s*$/, '')), text = markdownInlineText(inlines), level = heading[1].length;
      const base = headingSlug(text); let headingId = base, suffix = 2;
      while (ids.has(headingId)) headingId = `${base}-${suffix++}`;
      ids.add(headingId); headings.push({id: headingId, text, level, line});
      add({kind: 'heading', line, text, level, headingId, inlines} as MarkdownBlock); i++; continue;
    }
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(raw.trim())) {add({kind: 'rule', line, text: ''}); i++; continue;}
    if (/^\s*>/.test(raw)) {
      const parts: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) parts.push(lines[i++].replace(/^\s*>\s?/, ''));
      const marker = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i.exec(parts[0]);
      const callout = marker ? marker[1].toUpperCase() as MarkdownCallout : undefined;
      if (callout) parts.shift();
      const inlines = parseMarkdownInline(parts.join('\n'));
      add({kind: 'quote', line, text: markdownInlineText(inlines), inlines, callout} as MarkdownBlock); continue;
    }
    const alignment = i + 1 < lines.length && raw.includes('|') ? tableAlignment(lines[i + 1]) : null;
    if (alignment) {
      const headerCells = splitMarkdownTableRow(raw);
      if (headerCells.length === alignment.length) {
        const headers = headerCells.map(cell => parseMarkdownInline(cell));
        const rows: MarkdownInline[][][] = []; i += 2;
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
          const cells = splitMarkdownTableRow(lines[i++]);
          rows.push(headers.map((_, index) => parseMarkdownInline(cells[index] ?? '')));
        }
        const text = [headers, ...rows].map(row => row.map(markdownInlineText).join('\t')).join('\n');
        add({kind: 'table', line, text, headers, rows, align: alignment} as MarkdownBlock); continue;
      }
    }
    const firstItem = /^\s*(?:([-*+])|(\d+)[.)])\s+(.*)$/.exec(raw);
    if (firstItem) {
      const ordered = !!firstItem[2], items: Array<{line: number; checked?: boolean; inlines: MarkdownInline[]}> = [];
      while (i < lines.length) {
        const item = /^\s*(?:([-*+])|(\d+)[.)])\s+(.*)$/.exec(lines[i]);
        if (!item || !!item[2] !== ordered) break;
        const task = !ordered ? /^\[([ xX])\]\s+(.*)$/.exec(item[3]) : null;
        items.push({line: i++, ...(task ? {checked: task[1] !== ' '} : {}), inlines: parseMarkdownInline(task ? task[2] : item[3])});
      }
      add({kind: 'list', line, text: items.map(item => markdownInlineText(item.inlines)).join('\n'), ordered, start: Math.min(Number(firstItem[2] ?? 1), 2147483647), items} as MarkdownBlock); continue;
    }
    const parts = [raw]; i++;
    while (i < lines.length && lines[i].trim() && !startsBlock(lines, i)) parts.push(lines[i++]);
    const inlines = parseMarkdownInline(parts.join('\n'));
    add({kind: 'paragraph', line, text: markdownInlineText(inlines), inlines} as MarkdownBlock);
  }
  return {blocks, headings};
}

export function findMarkdownMatches(document: MarkdownDocument, query: string): MarkdownMatch[] {
  if (!query) return [];
  const result: MarkdownMatch[] = [];
  const needle = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
  for (const block of document.blocks) {
    needle.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = needle.exec(block.text)) !== null) {
      result.push({blockId: block.id, start: match.index, end: match.index + match[0].length, index: result.length});
    }
  }
  return result;
}

export function stripMarkdownPreviewText(text: string): string {
  return text
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/(\*\*|__|~~|==)/g, '')
    .replace(/`/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function toggleMarkdownTaskLine(body: string, lineIndex: number): string {
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  const line = lines[lineIndex];
  if (line === undefined) return body;
  if (/^(\s*[-*+]\s+)\[ \](\s+.*)$/.test(line)) {
    lines[lineIndex] = line.replace(/^(\s*[-*+]\s+)\[ \](\s+.*)$/, '$1[x]$2');
  } else if (/^(\s*[-*+]\s+)\[[xX]\](\s+.*)$/.test(line)) {
    lines[lineIndex] = line.replace(/^(\s*[-*+]\s+)\[[xX]\](\s+.*)$/, '$1[ ]$2');
  }
  return lines.join('\n');
}

