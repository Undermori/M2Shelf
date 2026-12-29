import {useMemo} from 'react';
import type {MediaNode, UserTag} from '../types/media';
import {useCollection} from '../lib/collectionState';
import {useI18n, type MessageKey} from '../lib/i18n';
import {round8UiCopy} from '../lib/round8UiCopy';

interface ActiveFilterChipsProps {
  nodes: MediaNode[];
  scope: string;
  tagFilterId: number | null;
  onClearTag: () => void;
  metadata?: boolean;
}

export function ActiveFilterChips({
  nodes,
  scope,
  tagFilterId,
  onClearTag,
  metadata = false,
}: ActiveFilterChipsProps) {
  const {t, language} = useI18n();
  const collection = useCollection();
  const copy = round8UiCopy[language];

  const tagMap = useMemo(() => {
    const map = new Map<number, UserTag>();
    for (const node of nodes) {
      for (const tag of node.userTags) map.set(tag.id, tag);
    }
    return map;
  }, [nodes]);

  const singleTag = tagFilterId !== null ? tagMap.get(tagFilterId) ?? null : null;
  const multiState = collection?.multiTags[scope];
  const includeTags = (multiState?.include ?? [])
    .map(id => tagMap.get(id))
    .filter((tag): tag is UserTag => tag !== undefined && tag.id !== tagFilterId);
  const excludeTags = (multiState?.exclude ?? [])
    .map(id => tagMap.get(id))
    .filter((tag): tag is UserTag => Boolean(tag));
  const statusValue = collection?.filters[scope] ?? '';
  const unboundOnly = Boolean(metadata && collection?.unbound[scope]);

  const totalCount =
    Number(Boolean(singleTag)) +
    includeTags.length +
    excludeTags.length +
    Number(Boolean(statusValue)) +
    Number(unboundOnly);

  if (totalCount === 0) return null;

  const statusLabel = statusValue
    ? statusValue === 'UNSET'
      ? t('state.unset')
      : statusValue === 'WANT'
        ? t('state.want')
        : t(`state.${statusValue}` as MessageKey)
    : '';

  return (
    <div className="active-filter-chips" role="region" aria-label={t('layout.filters')}>
      {singleTag && (
        <button type="button" className="active-filter-chip is-include" onClick={onClearTag}>
          <span>#{singleTag.name}</span>
          <span aria-hidden="true">×</span>
        </button>
      )}
      {includeTags.map(tag => (
        <button
          key={`inc-${tag.id}`}
          type="button"
          className="active-filter-chip is-include"
          onClick={() => collection?.cycleMultiTag(scope, tag.id)}
        >
          <span>+{tag.name}</span>
          <span aria-hidden="true">×</span>
        </button>
      ))}
      {excludeTags.map(tag => (
        <button
          key={`exc-${tag.id}`}
          type="button"
          className="active-filter-chip is-exclude"
          onClick={() => collection?.cycleMultiTag(scope, tag.id)}
        >
          <span>−{tag.name}</span>
          <span aria-hidden="true">×</span>
        </button>
      ))}
      {statusValue && (
        <button
          type="button"
          className="active-filter-chip"
          onClick={() => collection?.filter(scope, '')}
        >
          <span>{statusLabel}</span>
          <span aria-hidden="true">×</span>
        </button>
      )}
      {unboundOnly && (
        <button
          type="button"
          className="active-filter-chip"
          onClick={() => collection?.filterUnbound(scope, false)}
        >
          <span>{copy.unbound}</span>
          <span aria-hidden="true">×</span>
        </button>
      )}
      {totalCount > 1 && (
        <button
          type="button"
          className="active-filter-clear"
          onClick={() => {
            onClearTag();
            collection?.clearMultiTags(scope);
            collection?.filter(scope, '');
            collection?.filterUnbound(scope, false);
          }}
        >
          {t('layout.clearFilters')}
        </button>
      )}
    </div>
  );
}
