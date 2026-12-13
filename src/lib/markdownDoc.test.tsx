// @vitest-environment jsdom
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {I18nProvider} from './i18n';
import {decodeMarkdownEntities, findMarkdownMatches, parseMarkdownDocument, safeLocalMarkdownImage, safeMarkdownHref, splitMarkdownTableRow, toggleMarkdownTaskLine} from './markdownDoc';
import {MarkdownDocumentView} from '../components/MarkdownDocumentView';
import {handleMarkdownKeyDown} from '../components/MarkdownEditorTools';

afterEach(() => {cleanup(); vi.restoreAllMocks();});
const show = (body: string, extra: Partial<React.ComponentProps<typeof MarkdownDocumentView>> = {}) => render(<I18nProvider><MarkdownDocumentView body={body} {...extra}/></I18nProvider>);

describe('shared safe Markdown document', () => {
  it('models H1 through H6 with unique anchors that survive preceding paragraph insertion', () => {
    const body = '# Intro\n## 规范 v2\n### Intro\n#### Intro-2\n##### Deep\n###### Detail';
    const doc = parseMarkdownDocument(body);
    expect(doc.headings.map(heading => heading.level)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(new Set(doc.headings.map(heading => heading.id)).size).toBe(6);
    expect(doc.headings[1].id).toBe('规范-v2');
    expect(parseMarkdownDocument(`New paragraph\n\n${body}`).headings.map(heading => heading.id)).toEqual(doc.headings.map(heading => heading.id));
    show(body);
    expect(screen.getAllByRole('heading')).toHaveLength(6);
  });

  it('keeps stable paragraph identifiers when unrelated content changes', () => {
    const first = parseMarkdownDocument('First paragraph\n\nKeep this paragraph.\n\nKeep this paragraph.');
    const next = parseMarkdownDocument('Added paragraph\n\nChanged first\n\nKeep this paragraph.\n\nKeep this paragraph.');
    expect(next.blocks.slice(-2).map(block => block.id)).toEqual(first.blocks.slice(-2).map(block => block.id));
    expect(new Set(first.blocks.map(block => block.id)).size).toBe(3);
  });

  it('decodes only supported entities and renders decoded HTML as safe text', () => {
    expect(decodeMarkdownEntities('&amp; &lt; &gt; &quot; &#39; &nbsp; &unknown;')).toBe('& < > " \' \u00a0 &unknown;');
    const {container} = show('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;text&quot; &#39; &nbsp;\n\n<img src="https://example.invalid/leak">');
    expect(container.querySelector('script, img')).toBeNull();
    expect(container.textContent).toContain('<script>alert(1)</script> & "text"');
  });

  it('does not decode HTML entities inside literal code', () => {
    const {container} = show('`&amp;`\n\n```html\n&lt;b&gt;\n```');
    expect(container.querySelector('code')?.textContent).toBe('&amp;');
    expect(container.querySelector('pre code')?.textContent).toBe('&lt;b&gt;');
  });

  it('preserves relaxed Chinese bold, emphasis, highlights and strike-through', () => {
    const {container} = show('**字幕配置: ** **粗体** *斜体* ==重点== ~~删除~~');
    expect(Array.from(container.querySelectorAll('strong')).map(node => node.textContent)).toEqual(['字幕配置:', '粗体']);
    expect(container.querySelector('em')?.textContent).toBe('斜体');
    expect(container.querySelector('mark')?.textContent).toBe('重点');
    expect(container.querySelector('del')?.textContent).toBe('删除');
  });

  it('preserves ordered list starts including zero', () => {
    const {container} = show('7. Seven\n8. Eight\n\n0. Zero');
    expect(Array.from(container.querySelectorAll('ol')).map(list => list.start)).toEqual([7, 0]);
  });

  it('splits escaped pipes and inline-code pipes without making extra columns', () => {
    expect(splitMarkdownTableRow('| a\\|b | `c|d` | e |')).toEqual(['a\\|b', '`c|d`', 'e']);
    expect(splitMarkdownTableRow('a | trailing\\|')).toEqual(['a', 'trailing\\|']);
    expect(splitMarkdownTableRow('| ``a`|b`` | c |')).toEqual(['``a`|b``', 'c']);
    const {container} = show('| Left | Center | Right |\n| :--- | :---: | ---: |\n| a\\|b | `c|d` | e |');
    expect(screen.getAllByRole('columnheader')).toHaveLength(3);
    const cells = screen.getAllByRole('cell');
    expect(cells.map(cell => cell.textContent)).toEqual(['a|b', 'c|d', 'e']);
    expect(cells.map(cell => cell.style.textAlign)).toEqual(['left', 'center', 'right']);
    expect(container.querySelector('.wb-md-table-wrap')).toBeTruthy();
  });

  it.each(['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION'] as const)('recognizes %s callouts with safe inline text', kind => {
    const {container} = show(`> [!${kind}]\n> **Summary**\n> Additional text`);
    expect(container.querySelector(`.wb-md-callout.is-${kind.toLowerCase()}`)).toBeTruthy();
    expect(container.querySelector('strong:not(.wb-md-callout-title)')?.textContent).toBe('Summary');
    expect(container.textContent).not.toContain(`[!${kind}]`);
  });

  it('copies the exact fenced code and shows copied feedback', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {writeText}});
    show('```ts\nconst 中文 = "value";\n  next();\n```');
    expect(screen.getByText('ts')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name: '复制代码'}));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('const 中文 = "value";\n  next();'));
    expect(await screen.findByText('已复制')).toBeTruthy();
  });

  it('reports code clipboard failures', async () => {
    Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {writeText: vi.fn().mockRejectedValue(new Error('denied'))}});
    show('```\ncode\n```');
    fireEvent.click(screen.getByRole('button', {name: '复制代码'}));
    expect(await screen.findByRole('alert')).toBeTruthy();
  });

  it('only accepts http/https external URLs and intra-document fragments', async () => {
    expect(safeMarkdownHref('javascript:alert(1)')).toBeNull();
    expect(safeMarkdownHref('data:text/html,evil')).toBeNull();
    expect(safeMarkdownHref('file:///C:/secret')).toBeNull();
    expect(safeMarkdownHref('https://example.com\n.evil')).toBeNull();
    expect(safeMarkdownHref('HTTPS://example.com/a?a=1&amp;b=2')).toBe('HTTPS://example.com/a?a=1&b=2');
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {writeText}});
    const {container} = show('[Website](https://example.com/docs) [Bad](javascript:alert(1)) ![Remote](https://example.com/image.png)');
    expect(container.querySelector('img,script,a[href^="javascript"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: /https:\/\/example.com\/docs/}));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('https://example.com/docs'));
    expect(container.textContent).toContain('Bad');
  });

  it('smoothly navigates a safe fragment within its own document', () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    show('# 规范\n\n[Go](#%E8%A7%84%E8%8C%83)');
    fireEvent.click(screen.getByRole('link', {name: 'Go'}));
    expect(scroll).toHaveBeenCalledWith({behavior: 'smooth', block: 'start'});
    expect(window.location.hash).toBe('');
  });

  it('finds visible text case-insensitively across inline formatting with controlled marks', async () => {
    const doc = parseMarkdownDocument('# ALPHA\n\nalpha **beta** &amp; alpha\n\n```\nAlPhA\n```');
    expect(findMarkdownMatches(doc, 'alpha')).toHaveLength(4);
    expect(findMarkdownMatches(doc, 'alpha beta')).toHaveLength(1);
    const count = vi.fn();
    const {container, rerender} = show('Alpha **beta** alpha', {searchQuery: 'alpha', activeMatch: 1, onMatchCountChange: count});
    await waitFor(() => expect(count).toHaveBeenCalledWith(2));
    expect(container.querySelectorAll('[data-md-match]')).toHaveLength(2);
    expect(container.querySelector('.wb-md-find-match.is-active')?.getAttribute('data-md-match')).toBe('1');
    rerender(<I18nProvider><MarkdownDocumentView body="Alpha **beta** alpha" searchQuery="alpha beta"/></I18nProvider>);
    expect(container.querySelectorAll('[data-md-match="0"]')).toHaveLength(2);
    expect(container.querySelector('strong')?.textContent).toBe('beta');
  });

  it('treats regex metacharacters in a find query literally', () => {
    const doc = parseMarkdownDocument('literal a+b and aab and [value]');
    expect(findMarkdownMatches(doc, 'a+b')).toHaveLength(1);
    expect(findMarkdownMatches(doc, '[value]')).toHaveLength(1);
    expect(findMarkdownMatches(doc, '')).toHaveLength(0);
    const unicodeDoc = parseMarkdownDocument('\u0130 Alpha');
    expect(findMarkdownMatches(unicodeDoc, 'alpha')[0]).toMatchObject({start: 2, end: 7});
  });

  it('keeps task line identity and enforces explicit read-only mode', () => {
    const change = vi.fn();
    const body = '# Tasks\n\n- [ ] One\n- [x] Two';
    const view = show(body, {onToggleTask: change});
    fireEvent.click(screen.getAllByRole('checkbox')[0]);
    expect(change).toHaveBeenCalledWith(2);
    expect(toggleMarkdownTaskLine(body, 2)).toContain('- [x] One');
    view.rerender(<I18nProvider><MarkdownDocumentView body={body} onToggleTask={change} readOnly/></I18nProvider>);
    expect(screen.getAllByRole('checkbox').every(box => (box as HTMLInputElement).disabled)).toBe(true);
  });

  it('inserts spaces only for unmodified Tab and releases Shift+Tab', () => {
    const change = vi.fn();
    const textarea = document.createElement('textarea');
    textarea.value = 'ab'; textarea.setSelectionRange(1, 1);
    const preventDefault = vi.fn();
    const base = {key: 'Tab', currentTarget: textarea, nativeEvent: {isComposing: false}, ctrlKey: false, metaKey: false, altKey: false, shiftKey: true, preventDefault};
    handleMarkdownKeyDown(base as unknown as React.KeyboardEvent<HTMLTextAreaElement>, 'ab', change);
    expect(preventDefault).not.toHaveBeenCalled();
    expect(change).not.toHaveBeenCalled();
    handleMarkdownKeyDown({...base, shiftKey: false} as unknown as React.KeyboardEvent<HTMLTextAreaElement>, 'ab', change);
    expect(change).toHaveBeenCalledWith('a  b');
  });

  it('validates local relative Markdown images safely, renders verified Blob figures, and revokes on unmount', async () => {
    expect(safeLocalMarkdownImage('./assets/shot.png')).toBe('assets/shot.png');
    expect(safeLocalMarkdownImage('https://example.com/a.png')).toBeNull();
    expect(safeLocalMarkdownImage('javascript:alert(1)')).toBeNull();
    expect(safeLocalMarkdownImage('data:image/png;base64,AA==')).toBeNull();
    expect(safeLocalMarkdownImage('file:///C:/a.png')).toBeNull();
    expect(safeLocalMarkdownImage('C:\\a.png')).toBeNull();
    expect(safeLocalMarkdownImage('/root/a.png')).toBeNull();
    expect(safeLocalMarkdownImage('../secret.png')).toBeNull();

    const revoke = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {configurable: true, value: vi.fn(() => 'blob:local-md-img')});
    Object.defineProperty(URL, 'revokeObjectURL', {configurable: true, value: revoke});

    const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]).buffer;
    const resolver = vi.fn().mockResolvedValueOnce(pngHeader).mockRejectedValueOnce(new Error('missing'));
    const view = show('![Local shot](./assets/shot.png)\n\n![Remote](https://remote.invalid/x.png)\n\n![Escape](../secret.png)\n\n![Broken](./assets/missing.png)', {
      resolveLocalImage: resolver,
      assetScopeKey: 'root:Alpha.md:1',
    });

    await waitFor(() => expect(view.container.querySelectorAll('figure.wb-md-figure img')).toHaveLength(1));
    expect(resolver).toHaveBeenCalledTimes(2);
    expect(resolver).toHaveBeenCalledWith('assets/shot.png');
    expect(resolver).toHaveBeenCalledWith('assets/missing.png');
    expect(view.container.querySelector('figure.wb-md-figure figcaption')?.textContent).toBe('Local shot');
    expect(await screen.findByText(/无法加载图片/)).toBeTruthy();

    view.unmount();
    expect(revoke).toHaveBeenCalledWith('blob:local-md-img');
  });
});
