import {useEffect, useRef, useState, type RefObject} from 'react';
import {api, desktopAvailable} from '../lib/api';
import {nodeDisplayTitle} from '../lib/format';
import {useI18n} from '../lib/i18n';

interface SuggestCandidate {
  id: number;
  title: string;
}

export function detectWikiLinkTrigger(body: string, cursor: number): {start: number; query: string} | null {
  const before = body.slice(0, cursor);
  const openIdx = before.lastIndexOf('[[');
  if (openIdx < 0) return null;
  const fragment = before.slice(openIdx + 2);
  if (fragment.includes(']]') || fragment.includes('\n') || fragment.length > 60) return null;
  return {start: openIdx, query: fragment.trim()};
}

export function WikiLinkSuggest({
  textareaRef,
  body,
  onChange,
}: {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  body: string;
  onChange: (next: string) => void;
}) {
  const {language} = useI18n();
  const [trigger, setTrigger] = useState<{start: number; cursor: number; query: string} | null>(null);
  const [items, setItems] = useState<SuggestCandidate[]>([]);
  const reqGen = useRef(0);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) {
      setTrigger(null);
      return;
    }
    const cursor = el.selectionStart ?? body.length;
    const found = detectWikiLinkTrigger(body, cursor);
    if (!found || !found.query) {
      setTrigger(null);
      setItems([]);
      return;
    }
    setTrigger({start: found.start, cursor, query: found.query});
  }, [body, textareaRef]);

  useEffect(() => {
    if (!trigger || !trigger.query || !desktopAvailable || typeof api.search !== 'function') {
      setItems([]);
      return;
    }
    const token = ++reqGen.current;
    const timer = window.setTimeout(() => {
      void api.search(trigger.query).then(hits => {
        if (token !== reqGen.current || !Array.isArray(hits)) return;
        const seen = new Set<number>();
        const list: SuggestCandidate[] = [];
        for (const hit of hits) {
          if (hit.kind !== 'NODE' || !hit.node || seen.has(hit.node.id)) continue;
          seen.add(hit.node.id);
          list.push({id: hit.node.id, title: nodeDisplayTitle(hit.node, language)});
          if (list.length >= 6) break;
        }
        setItems(list);
      }).catch(() => undefined);
    }, 140);
    return () => window.clearTimeout(timer);
  }, [trigger, language]);

  if (!trigger || items.length === 0) return null;

  const insert = (title: string) => {
    const next = `${body.slice(0, trigger.start)}[[${title}]]${body.slice(trigger.cursor)}`;
    onChange(next);
    setTrigger(null);
    setItems([]);
    const targetPos = trigger.start + title.length + 4;
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(targetPos, targetPos);
      }
    });
  };

  return (
    <div className="wb-wikilink-suggest" role="listbox" aria-label="[[">
      {items.map(item => (
        <button
          key={item.id}
          type="button"
          role="option"
          aria-selected={false}
          onMouseDown={event => {
            event.preventDefault();
            insert(item.title);
          }}
        >
          [[{item.title}]]
        </button>
      ))}
    </div>
  );
}
