export interface TextMatch {
  start: number;
  end: number;
  line: number;
}

export interface ScriptMetrics {
  netWords: number;
  estimatedSeconds: number;
  speechRateCpm: number;
}

export type ProofreadMarkerKind = 'comment' | 'highlight' | 'question';

export interface ProofreadMarker {
  id: string;
  kind: ProofreadMarkerKind;
  line: number;
  start: number;
  end: number;
  text: string;
  snippet: string;
}

/** Case-insensitive literal substring search across raw markdown source. */
export function findTextMatches(body: string, query: string): TextMatch[] {
  const needle = query.trim();
  if (!needle) return [];
  const lowerBody = body.toLowerCase();
  const lowerNeedle = needle.toLowerCase();
  const matches: TextMatch[] = [];
  let line = 0;
  let lastOffset = 0;
  let pos = 0;
  while (pos <= lowerBody.length - lowerNeedle.length) {
    const found = lowerBody.indexOf(lowerNeedle, pos);
    if (found < 0) break;
    for (let i = lastOffset; i < found; i++) {
      if (body.charCodeAt(i) === 10) line++;
    }
    lastOffset = found;
    matches.push({start: found, end: found + lowerNeedle.length, line});
    pos = found + Math.max(1, lowerNeedle.length);
    if (matches.length >= 2000) break;
  }
  return matches;
}

export function replaceSingleMatch(body: string, match: TextMatch, replacement: string): string {
  if (match.start < 0 || match.end > body.length || match.start > match.end) return body;
  return body.slice(0, match.start) + replacement + body.slice(match.end);
}

export function replaceAllMatches(
  body: string,
  query: string,
  replacement: string,
): {body: string; count: number} {
  const matches = findTextMatches(body, query);
  if (!matches.length) return {body, count: 0};
  let out = '';
  let cursor = 0;
  for (const m of matches) {
    out += body.slice(cursor, m.start) + replacement;
    cursor = m.end;
  }
  out += body.slice(cursor);
  return {body: out, count: matches.length};
}

/**
 * Compute clean spoken-script word count by stripping Markdown syntax, URLs,
 * HTML comments, timestamps, and images while keeping visible prose.
 * CJK ideographs count 1 each; contiguous Latin/numeric words count 1 each.
 */
export function stripForScriptMetrics(raw: string): string {
  let text = raw;
  // Remove YAML frontmatter at top of document
  text = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
  // Remove HTML comments (proofreading annotations)
  text = text.replace(/<!--[\s\S]*?-->/g, ' ');
  // Remove fenced code blocks completely (usually technical snippets, not spoken prose)
  text = text.replace(/^```[\s\S]*?^```[ \t]*$/gm, ' ');
  // Remove images ![alt](src)
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');
  // Replace Markdown links [label](url) with label only
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  // Replace wikilinks [[target|label]] or [[target]] with display label
  text = text.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2');
  text = text.replace(/\[\[([^\]]+)\]\]/g, '$1');
  // Remove bracketed/standalone timestamps like [01:23], 01:23:45
  text = text.replace(/(^|[\s(（【\[])\[?\d{1,2}:[0-5]\d(?::[0-5]\d)?\]?(?=$|[\s)）】\].,;:!?，。！？、])/gm, '$1 ');
  // Remove inline code backticks while keeping spoken term
  text = text.replace(/`([^`]+)`/g, '$1');
  // Remove block prefixes (# headings, > quotes, list bullets, checkboxes, horizontal rules, table pipes)
  text = text.replace(/^[ \t]*(?:#{1,6}[ \t]+|>+[ \t]*|[-*+][ \t]+(?:\[[ xX]\][ \t]+)?|\d+\.[ \t]+|[-*_]{3,}[ \t]*$)/gm, '');
  text = text.replace(/\|/g, ' ');
  // Remove emphasis/highlight/strikethrough syntax
  text = text.replace(/==|\*\*|__|~~|\*|_/g, '');
  return text;
}

export function analyzeScriptMetrics(raw: string, speechRateCpm = 280): ScriptMetrics {
  const rate = Math.max(150, Math.min(450, Math.round(speechRateCpm)));
  const cleaned = stripForScriptMetrics(raw);
  let cjkCount = 0;
  for (const ch of cleaned) {
    const cp = ch.codePointAt(0) ?? 0;
    if (
      (cp >= 0x4e00 && cp <= 0x9fff) ||
      (cp >= 0x3400 && cp <= 0x4dbf) ||
      (cp >= 0x3040 && cp <= 0x30ff) ||
      (cp >= 0xac00 && cp <= 0xd7af)
    ) {
      cjkCount++;
    }
  }
  const latinWords = cleaned
    .replace(/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/g, ' ')
    .match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g);
  const netWords = cjkCount + (latinWords ? latinWords.length : 0);
  const estimatedSeconds = netWords > 0 ? Math.max(1, Math.round((netWords / rate) * 60)) : 0;
  return {netWords, estimatedSeconds, speechRateCpm: rate};
}

export function formatSpokenDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  if (total < 60) return `${total}s`;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * Extract Typora-compatible proofreading markers from Markdown source:
 * 1) HTML comments `<!-- ... -->`
 * 2) Highlighted spans `==...==`
 * 3) Double question marks (`??` / `？？`) or `TODO:` / `FIXME:` tokens
 */
export function extractProofreadMarkers(body: string): ProofreadMarker[] {
  const markers: ProofreadMarker[] = [];
  let lineIdx = 0;
  let offset = 0;
  let inFence = false;
  while (offset <= body.length) {
    const nl = body.indexOf('\n', offset);
    const rawEnd = nl < 0 ? body.length : nl;
    const hasCr = rawEnd > offset && body.charCodeAt(rawEnd - 1) === 13;
    const lineEnd = hasCr ? rawEnd - 1 : rawEnd;
    const lineText = body.slice(offset, lineEnd);
    const nextOffset = nl < 0 ? body.length + 1 : nl + 1;

    const trimmed = lineText.trim();
    if (/^```/.test(trimmed)) {
      inFence = !inFence;
      offset = nextOffset;
      lineIdx++;
      continue;
    }
    if (inFence) {
      offset = nextOffset;
      lineIdx++;
      continue;
    }
    const pushMarker = (kind: ProofreadMarkerKind, localStart: number, localEnd: number, label: string) => {
      if (markers.length >= 500) return;
      const cleanLabel = label.trim().replace(/\s+/g, ' ');
      const snippet = lineText.trim().slice(0, 96);
      markers.push({
        id: `${kind}:${lineIdx}:${localStart}`,
        kind,
        line: lineIdx,
        start: offset + localStart,
        end: offset + localEnd,
        text: cleanLabel || snippet,
        snippet,
      });
    };

    // 1. HTML comments <!-- ... -->
    const commentRe = /<!--([\s\S]*?)-->/g;
    let m: RegExpExecArray | null;
    while ((m = commentRe.exec(lineText)) !== null) {
      pushMarker('comment', m.index, m.index + m[0].length, m[1].trim() || m[0]);
    }
    // 2. Highlight ==...==
    const highlightRe = /==([^=\n]{1,240})==/g;
    while ((m = highlightRe.exec(lineText)) !== null) {
      pushMarker('highlight', m.index, m.index + m[0].length, m[1]);
    }
    // 3. Unresolved markers ?? / ？？ / TODO: / FIXME: (skip inside HTML comments)
    const strippedComments = lineText.replace(/<!--[\s\S]*?-->/g, match => ' '.repeat(match.length));
    const questionRe = /(\?\?|？？|\b(?:TODO|FIXME)\b\s*[:：]?[^\n]{0,60})/g;
    while ((m = questionRe.exec(strippedComments)) !== null) {
      pushMarker('question', m.index, m.index + m[0].length, m[1]);
    }
    offset = nextOffset;
    lineIdx++;
  }
  return markers;
}

/** Compute start/end character offsets of a 0-based line in a string. */
export function lineOffsets(body: string, zeroBasedLine: number): {start: number; end: number} {
  const target = Math.max(0, zeroBasedLine);
  let line = 0;
  let start = 0;
  while (line < target && start < body.length) {
    const nl = body.indexOf('\n', start);
    if (nl < 0) {
      start = body.length;
      break;
    }
    start = nl + 1;
    line++;
  }
  const nextNl = body.indexOf('\n', start);
  const end = nextNl < 0 ? body.length : nextNl;
  return {start, end};
}

/** Focus a textarea and jump cursor + scroll viewport to a specific character offset or line. */
export function focusTextareaAtRange(
  textarea: HTMLTextAreaElement | null,
  body: string,
  start: number,
  end: number,
) {
  if (!textarea) return;
  const clampedStart = Math.max(0, Math.min(body.length, start));
  const clampedEnd = Math.max(clampedStart, Math.min(body.length, end));
  textarea.focus({preventScroll: true});
  textarea.setSelectionRange(clampedStart, clampedEnd);
  const linesBefore = body.slice(0, clampedStart).split('\n').length - 1;
  const totalLines = Math.max(1, body.split('\n').length);
  const approxRatio = linesBefore / totalLines;
  const maxScroll = Math.max(0, textarea.scrollHeight - textarea.clientHeight);
  textarea.scrollTop = Math.max(0, Math.round(approxRatio * maxScroll - textarea.clientHeight * 0.25));
}

export function focusTextareaAtLine(
  textarea: HTMLTextAreaElement | null,
  body: string,
  zeroBasedLine: number,
) {
  const {start, end} = lineOffsets(body, zeroBasedLine);
  focusTextareaAtRange(textarea, body, start, end);
}
