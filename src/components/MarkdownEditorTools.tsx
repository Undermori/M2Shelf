export {stripMarkdownPreviewText, toggleMarkdownTaskLine} from '../lib/markdownDoc';
import {type KeyboardEvent} from 'react';
import {useI18n} from '../lib/i18n';
import {workbenchV2Copy} from '../lib/workbenchV2Copy';

const MD_MODE_KEY = 'm2shelf.notes.mdMode.v1';

export function loadSavedMarkdownMode(): 'edit' | 'split' | 'preview' {
  try {
    const raw = window.localStorage?.getItem(MD_MODE_KEY);
    if (raw === 'edit' || raw === 'split' || raw === 'preview') return raw;
  } catch {
    // Ignore restricted storage.
  }
  return 'edit';
}

export function saveMarkdownMode(mode: 'edit' | 'split' | 'preview') {
  try {
    window.localStorage?.setItem(MD_MODE_KEY, mode);
  } catch {
    // Ignore restricted storage.
  }
}

export type MarkdownFormatAction = 'heading' | 'bold' | 'italic' | 'strike' | 'highlight' | 'comment' | 'list' | 'task' | 'quote' | 'code';

export function applyMarkdownFormat(
  textarea: HTMLTextAreaElement | null,
  body: string,
  action: MarkdownFormatAction,
  onChange: (next: string) => void,
) {
  if (!textarea) return;
  const start = textarea.selectionStart ?? body.length;
  const end = textarea.selectionEnd ?? body.length;
  const selected = body.slice(start, end);
  let replacement = selected;
  let cursorStart = start;
  let cursorEnd = end;

  const wrap = (prefix: string, suffix = prefix, fallback = '') => {
    const inner = selected || fallback;
    replacement = `${prefix}${inner}${suffix}`;
    cursorStart = start + prefix.length;
    cursorEnd = cursorStart + inner.length;
  };
  const linePrefix = (prefix: string) => {
    const lineStart = body.lastIndexOf('\n', start - 1) + 1;
    const before = body.slice(0, lineStart);
    const chunk = body.slice(lineStart, end);
    const updated = chunk
      .split('\n')
      .map(l => (l.startsWith(prefix) ? l.slice(prefix.length) : `${prefix}${l}`))
      .join('\n');
    const next = before + updated + body.slice(end);
    onChange(next);
    window.requestAnimationFrame(() => {
      textarea.focus({preventScroll: true});
      const pos = lineStart + updated.length;
      textarea.setSelectionRange(pos, pos);
    });
  };

  if (action === 'bold') wrap('**', '**', '');
  else if (action === 'italic') wrap('*', '*', '');
  else if (action === 'strike') wrap('~~', '~~', '');
  else if (action === 'highlight') wrap('==', '==', '');
  else if (action === 'comment') wrap('<!-- 待查：', ' -->', '');
  else if (action === 'code') {
    if (selected.includes('\n')) wrap('\n```\n', '\n```\n');
    else wrap('`', '`', '');
  } else if (action === 'heading') {
    linePrefix('## ');
    return;
  } else if (action === 'list') {
    linePrefix('- ');
    return;
  } else if (action === 'task') {
    linePrefix('- [ ] ');
    return;
  } else if (action === 'quote') {
    linePrefix('> ');
    return;
  }

  const next = body.slice(0, start) + replacement + body.slice(end);
  onChange(next);
  window.requestAnimationFrame(() => {
    textarea.focus({preventScroll: true});
    textarea.setSelectionRange(cursorStart, cursorEnd);
  });
}

export function handleMarkdownKeyDown(
  event: KeyboardEvent<HTMLTextAreaElement>,
  body: string,
  onChange: (next: string) => void,
) {
  if (event.nativeEvent.isComposing) return;
  const textarea = event.currentTarget;
  if ((event.ctrlKey || event.metaKey) && !event.altKey) {
    const key = event.key.toLowerCase();
    if (key === 'b') {
      event.preventDefault();
      applyMarkdownFormat(textarea, body, 'bold', onChange);
      return;
    }
    if (key === 'i') {
      event.preventDefault();
      applyMarkdownFormat(textarea, body, 'italic', onChange);
      return;
    }
    if (event.shiftKey && key === 'm') {
      event.preventDefault();
      applyMarkdownFormat(textarea, body, 'comment', onChange);
      return;
    }
  }
  if (event.key === 'Tab' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault();
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const next = `${body.slice(0, start)}  ${body.slice(end)}`;
    onChange(next);
    window.requestAnimationFrame(() => {
      textarea.setSelectionRange(start + 2, start + 2);
    });
    return;
  }
  if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    if (start !== end) return;
    const lineStart = body.lastIndexOf('\n', start - 1) + 1;
    const currentLine = body.slice(lineStart, start);
    const taskMatch = /^(\s*[-*+]\s+)\[[ xX]\]\s+(.*)$/.exec(currentLine);
    const bulletMatch = /^(\s*[-*+]\s+)(.*)$/.exec(currentLine);
    const numMatch = /^(\s*)(\d+)(\.\s+)(.*)$/.exec(currentLine);
    let insertPrefix: string | null = null;
    let isEmptyItem = false;
    if (taskMatch) {
      isEmptyItem = taskMatch[2].trim().length === 0;
      insertPrefix = `${taskMatch[1]}[ ] `;
    } else if (bulletMatch) {
      isEmptyItem = bulletMatch[2].trim().length === 0;
      insertPrefix = bulletMatch[1];
    } else if (numMatch) {
      isEmptyItem = numMatch[4].trim().length === 0;
      insertPrefix = `${numMatch[1]}${Number(numMatch[2]) + 1}${numMatch[3]}`;
    }
    if (insertPrefix !== null) {
      event.preventDefault();
      if (isEmptyItem) {
        const next = `${body.slice(0, lineStart)}\n${body.slice(end)}`;
        onChange(next);
        window.requestAnimationFrame(() => {
          textarea.setSelectionRange(lineStart + 1, lineStart + 1);
        });
      } else {
        const next = `${body.slice(0, start)}\n${insertPrefix}${body.slice(end)}`;
        onChange(next);
        const pos = start + 1 + insertPrefix.length;
        window.requestAnimationFrame(() => {
          textarea.setSelectionRange(pos, pos);
        });
      }
    }
  }
}

export function MarkdownFormatBar({
  textareaRef,
  body,
  disabled,
  onChange,
}: {
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  body: string;
  disabled?: boolean;
  onChange: (next: string) => void;
}) {
  const {language} = useI18n();
  const v2 = workbenchV2Copy[language];
  const buttons: Array<{action: MarkdownFormatAction; label: string; title: string; styleClass?: string}> = [
    {action: 'heading', label: 'H2', title: v2.mdHeading},
    {action: 'bold', label: 'B', title: v2.mdBold, styleClass: 'is-bold'},
    {action: 'italic', label: 'I', title: v2.mdItalic, styleClass: 'is-italic'},
    {action: 'strike', label: 'S', title: v2.mdStrike, styleClass: 'is-strike'},
    {action: 'highlight', label: '==', title: v2.mdHighlight},
    {action: 'comment', label: '<!--', title: v2.mdComment},
    {action: 'list', label: '•', title: v2.mdList},
    {action: 'task', label: '☑', title: v2.mdTask},
    {action: 'quote', label: '“', title: v2.mdQuote},
    {action: 'code', label: '</>', title: v2.mdCode},
  ];
  return (
    <div className="wb-md-format-bar" role="toolbar" aria-label={v2.editMode}>
      {buttons.map(btn => (
        <button
          key={btn.action}
          type="button"
          className={`wb-md-fmt-btn${btn.styleClass ? ` ${btn.styleClass}` : ''}`}
          title={btn.title}
          aria-label={btn.title}
          disabled={disabled}
          onMouseDown={e => e.preventDefault()}
          onClick={() => applyMarkdownFormat(textareaRef.current, body, btn.action, onChange)}
        >
          {btn.label}
        </button>
      ))}
    </div>
  );
}

