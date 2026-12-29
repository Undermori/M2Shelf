export function formatClockTimestamp(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatHighlightForTypora(params: {
  bookTitle: string;
  locationLabel: string;
  selectedText: string;
  note?: string;
}): string {
  const quoted = params.selectedText
    .trim()
    .split(/\r?\n/)
    .map(line => `> ${line}`)
    .join('\n');
  const noteLine = params.note?.trim() ? `\n> 批注：${params.note.trim()}` : '';
  return `${quoted}${noteLine}\n> —— 《${params.bookTitle}》 ${params.locationLabel}\n`;
}

export function formatScreenshotForTypora(params: {
  fileName: string;
  absolutePath?: string;
  note?: string;
  tags?: string[];
  workTitle?: string;
}): string {
  const alt = params.note?.trim() || params.fileName;
  const normalizedPath = params.absolutePath ? params.absolutePath.replace(/\\/g, '/') : '';
  const imageLine = normalizedPath ? `![${alt}](${encodeURI(normalizedPath)})` : `> 截图：\`${params.fileName}\``;
  const metaParts = [
    params.workTitle ? `[[${params.workTitle}]]` : '',
    params.note?.trim() ?? '',
    ...(params.tags ?? []).map(tag => `#${tag}`),
  ].filter(Boolean);
  return metaParts.length > 0 ? `${imageLine}\n> ${metaParts.join(' · ')}\n` : `${imageLine}\n`;
}

export function formatTimestampForTypora(params: {
  seconds: number;
  fileName?: string;
  workTitle?: string;
}): string {
  const clock = `[${formatClockTimestamp(params.seconds)}]`;
  const parts = [clock];
  if (params.workTitle) parts.push(`[[${params.workTitle}]]`);
  if (params.fileName) parts.push(`\`${params.fileName}\``);
  return parts.join(' ');
}
