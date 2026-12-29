import type {RefObject} from 'react';
import {useI18n} from '../lib/i18n';
import {workbenchV2Copy} from '../lib/workbenchV2Copy';

interface NoteFindReplaceBarProps {
  inputRef: RefObject<HTMLInputElement | null>;
  inputType?: 'text' | 'search';
  inputAriaLabel?: string;
  query: string;
  onQueryChange: (value: string) => void;
  replaceOpen: boolean;
  onToggleReplace: () => void;
  replaceText: string;
  onReplaceTextChange: (value: string) => void;
  matchCount: number;
  activeMatch: number;
  canReplace: boolean;
  onMove: (direction: number) => void;
  onReplaceCurrent: () => void;
  onReplaceAll: () => void;
  onClose: () => void;
}

export function NoteFindReplaceBar({
  inputRef,
  inputType = 'text',
  inputAriaLabel,
  query,
  onQueryChange,
  replaceOpen,
  onToggleReplace,
  replaceText,
  onReplaceTextChange,
  matchCount,
  activeMatch,
  canReplace,
  onMove,
  onReplaceCurrent,
  onReplaceAll,
  onClose,
}: NoteFindReplaceBarProps) {
  const {language} = useI18n();
  const v2 = workbenchV2Copy[language];
  const currentLabel = v2.findResults
    .replace('{current}', String(matchCount ? activeMatch + 1 : 0))
    .replace('{total}', String(matchCount));

  return (
    <div className={`wb-note-find-bar${replaceOpen && canReplace ? ' has-replace' : ''}`} role="search" aria-label={v2.findInNote}>
      <div className="wb-note-find-row">
        {canReplace && (
          <button
            type="button"
            className={`wb-note-find-toggle${replaceOpen ? ' is-open' : ''}`}
            aria-label={v2.replaceToggle}
            title={v2.replaceToggle}
            aria-expanded={replaceOpen}
            onClick={onToggleReplace}
          >
            {replaceOpen ? '▾' : '▸'}
          </button>
        )}
        <input
          ref={inputRef}
          type={inputType}
          value={query}
          aria-label={inputAriaLabel ?? v2.findInNote}
          placeholder={v2.findPlaceholder}
          onChange={event => onQueryChange(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter') {
              event.preventDefault();
              event.stopPropagation();
              onMove(event.shiftKey ? -1 : 1);
            } else if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              onClose();
            }
          }}
        />
        <span role="status">{currentLabel}</span>
        <button type="button" aria-label={v2.findPrevious} title={v2.findPrevious} disabled={!matchCount} onClick={() => onMove(-1)}>&#8593;</button>
        <button type="button" aria-label={v2.findNext} title={v2.findNext} disabled={!matchCount} onClick={() => onMove(1)}>&#8595;</button>
        <button type="button" aria-label={v2.findClose} title={v2.findClose} onClick={onClose}>&#215;</button>
      </div>
      {canReplace && replaceOpen && (
        <div className="wb-note-replace-row">
          <input
            value={replaceText}
            aria-label={v2.replacePlaceholder}
            placeholder={v2.replacePlaceholder}
            onChange={event => onReplaceTextChange(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter') {
                event.preventDefault();
                event.stopPropagation();
                if (event.shiftKey) onReplaceAll();
                else onReplaceCurrent();
              } else if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                onClose();
              }
            }}
          />
          <button type="button" className="wb-note-replace-btn" disabled={!matchCount} onClick={onReplaceCurrent}>
            {v2.replaceOne}
          </button>
          <button type="button" className="wb-note-replace-btn" disabled={!matchCount} onClick={onReplaceAll}>
            {v2.replaceAll}
          </button>
        </div>
      )}
    </div>
  );
}
