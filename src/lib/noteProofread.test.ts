import {describe, expect, it} from 'vitest';
import {
  analyzeScriptMetrics,
  extractProofreadMarkers,
  findTextMatches,
  formatSpokenDuration,
  lineOffsets,
  replaceAllMatches,
  replaceSingleMatch,
} from './noteProofread';
import {
  formatHighlightForTypora,
  formatScreenshotForTypora,
  formatTimestampForTypora,
} from './typoraSnippets';

describe('noteProofread & typoraSnippets', () => {
  it('finds and replaces text matches cleanly without regex surprises', () => {
    const body = '第一行 Foo\n第二行 foo (bar)\n第三行 FOO';
    const matches = findTextMatches(body, 'foo');
    expect(matches).toHaveLength(3);
    expect(matches.map(m => m.line)).toEqual([0, 1, 2]);

    const once = replaceSingleMatch(body, matches[1], 'Baz');
    expect(once).toBe('第一行 Foo\n第二行 Baz (bar)\n第三行 FOO');

    const all = replaceAllMatches(body, 'foo', 'Baz');
    expect(all.count).toBe(3);
    expect(all.body).toBe('第一行 Baz\n第二行 Baz (bar)\n第三行 Baz');
  });

  it('strips Markdown syntax, URLs, comments, and timestamps for spoken script metrics', () => {
    const script = [
      '---',
      'title: Draft',
      '---',
      '# 标题一',
      '<!-- 待查：具体年份 -->',
      '这里有[一个链接](https://example.com/very/long/url)和 [01:23] 时间戳，以及 [[作品名|别名]] 与 ==高亮词==。',
      '```ts',
      'const ignoredCode = 12345;',
      '```',
      '![参考图](shots/a.png)',
    ].join('\n');

    const metrics = analyzeScriptMetrics(script, 300);
    // 标题一(3) + 这里有一个链接和时间戳以及别名与高亮词(19) = 22 净字
    expect(metrics.netWords).toBe(22);
    expect(metrics.estimatedSeconds).toBe(4);
    expect(formatSpokenDuration(metrics.estimatedSeconds)).toBe('4s');
    expect(formatSpokenDuration(125)).toBe('02:05');
  });

  it('extracts comments, highlights, and question markers while ignoring fenced code', () => {
    const body = [
      '第一段 ==这里要重写== 正常正文。',
      '第二段 <!-- 待查：确认首映日期 --> 接着写 ??',
      '```md',
      '<!-- 代码块内不提取 --> ?? ==不提取==',
      '```',
      'TODO: 补上配乐出处',
    ].join('\n');

    const markers = extractProofreadMarkers(body);
    expect(markers.map(m => [m.kind, m.line])).toEqual([
      ['highlight', 0],
      ['comment', 1],
      ['question', 1],
      ['question', 5],
    ]);
    expect(lineOffsets(body, 1).start).toBeGreaterThan(0);
  });

  it('computes exact marker start/end character offsets on Windows CRLF line endings', () => {
    const crlfBody = [
      '第一行正文',
      '第二行 ==需要核实== 内容',
      '```txt',
      '<!-- fenced -->',
      '```',
      '末行 <!-- 批注说明 --> 以及 TODO: 补图',
    ].join('\r\n');
    const markers = extractProofreadMarkers(crlfBody);
    expect(markers).toHaveLength(3);
    expect(crlfBody.slice(markers[0].start, markers[0].end)).toBe('==需要核实==');
    expect(crlfBody.slice(markers[1].start, markers[1].end)).toBe('<!-- 批注说明 -->');
    expect(crlfBody.slice(markers[2].start, markers[2].end)).toBe('TODO: 补图');
  });

  it('formats Typora citations cleanly', () => {
    expect(
      formatHighlightForTypora({
        bookTitle: '设定集',
        locationLabel: '第 12 页',
        selectedText: '原文第一句\n原文第二句',
        note: '可做开场引用',
      }),
    ).toContain('> —— 《设定集》 第 12 页');

    expect(
      formatScreenshotForTypora({
        fileName: 'frame 01.png',
        absolutePath: 'D:\\Shots\\frame 01.png',
        note: '表情特写',
        tags: ['名场面'],
        workTitle: '作品甲',
      }),
    ).toContain('![表情特写](D:/Shots/frame%2001.png)');

    expect(
      formatTimestampForTypora({seconds: 3723, fileName: 'EP01.mkv', workTitle: '作品甲'}),
    ).toBe('[1:02:03] [[作品甲]] `EP01.mkv`');
  });
});
