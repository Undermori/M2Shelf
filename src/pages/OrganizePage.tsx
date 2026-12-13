import {useEffect, useLayoutEffect, useId, useRef, useState, type KeyboardEvent} from 'react';
import {useI18n} from '../lib/i18n';
import type {LibraryRoot} from '../types/media';
import type {CollectionTarget} from '../types/collection';
import {type WorkNoteEntry, type WorkbenchSortPreferences, type WorkbenchSortUpdate} from '../types/workbench';
import {Icon} from '../components/Icon';
import {flushFreeNotes, hasUnsavedFreeNotes} from '../lib/freeNoteSessions';
import {UnifiedNotesStudio, type StudioTargetRequest} from '../components/UnifiedNotesStudio';
import {takeStudioLink} from '../lib/openStudio';
import {ScreenshotStudio} from '../components/ScreenshotStudio';
import {WorkspaceFiles} from '../components/WorkspaceFiles';
import {workspaceCopy} from '../lib/workspaceCopy';
import {workbenchV2Copy} from '../lib/workbenchV2Copy';
import type {WorkspaceRequest, WorkbenchLocation} from '../types/workspace';
import '../styles/workbenchStudio.css';
import '../styles/workbench-v2.css';

export type {StudioTargetRequest};

export interface WorkbenchProps {
  onFocusModeChange?: (focused: boolean) => void;
  onNoteFocusAvailableChange?: (available: boolean) => void;
  active?: boolean;
  onContentReady?: () => void;
  location?: WorkbenchLocation;
  onLocationChange?: (next: WorkbenchLocation, mode?: 'push' | 'replace' | 'parent') => void;
  roots: LibraryRoot[];
  revision: number;
  refreshKey?: number;
  busy: boolean;
  sortPreferences?: WorkbenchSortPreferences;
  onSortPreferenceChange?: (update: WorkbenchSortUpdate) => void;
  onOpenTarget: (target: CollectionTarget, nodeId?: number) => Promise<void>;
  onError: (message: string) => void;
}

export function OrganizePage(props: WorkbenchProps) {
  const {t, language} = useI18n();
  const id = useId();
  const [focused, setFocused] = useState(false);
  const focusChange = (value: boolean) => {
    setFocused(value);
    props.onFocusModeChange?.(value);
  };
  const viewChangeGeneration = useRef(0);
  const tabs = ['notes', 'gallery', 'files'] as const;
  type View = (typeof tabs)[number];
  const [view, setView] = useState<View>(props.location?.view ?? 'notes');
  const active = props.active ?? true;
  const activeRef = useRef(active);
  activeRef.current = active;
  const locationRef = useRef(props.location);
  locationRef.current = props.location;
  const [visitedFiles, setVisitedFiles] = useState(props.location?.view === 'files');
  const [filesRequest, setFilesRequest] = useState<WorkspaceRequest | null>(null);
  const pageRef = useRef<HTMLElement>(null);
  const viewRef = useRef<View>(props.location?.view ?? 'notes');
  const scrollPositions = useRef<Record<View, number>>({notes: 0, gallery: 0, files: 0});
  const [visitedGallery, setVisitedGallery] = useState(props.location?.view === 'gallery');
  const [galleryRequest, setGalleryRequest] = useState<StudioTargetRequest | null>(null);
  const [noteRequest, setNoteRequest] = useState<StudioTargetRequest | null>(null);
  const [freeNoteRequest, setFreeNoteRequest] = useState<{path: string; rootKey?: string; sequence: number} | null>(null);
  const [noteActionRequest, setNoteActionRequest] = useState<{
    action: 'open-external' | 'add-folder' | 'new-note' | 'toggle-focus';
    sequence: number;
  } | null>(null);
  const [noteFocusAvailable, setNoteFocusAvailable] = useState(false);
  const requestSequence = useRef(0);
  const noteFocusAvailCbRef = useRef(props.onNoteFocusAvailableChange);
  noteFocusAvailCbRef.current = props.onNoteFocusAvailableChange;
  useLayoutEffect(() => {
    noteFocusAvailCbRef.current?.(active && view === 'notes' && noteFocusAvailable);
  }, [active, view, noteFocusAvailable]);

  const switchView = (next: View, notify = true): void => {
    const generation = ++viewChangeGeneration.current;
    if (hasUnsavedFreeNotes()) {
      void flushFreeNotes().then(ok => {
        if (generation !== viewChangeGeneration.current) return;
        if (ok) switchView(next, notify);
        else props.onError(workbenchV2Copy[language].draftUnsaved);
      });
      return;
    }
    if (next === viewRef.current) return;
    const scroller = pageRef.current?.closest<HTMLElement>('.content-scroll');
    if (activeRef.current && scroller) scrollPositions.current[viewRef.current] = scroller.scrollTop;
    if (next === 'gallery') setVisitedGallery(true);
    if (next === 'files') setVisitedFiles(true);
    viewRef.current = next;
    setView(next);
    if (notify) {
      props.onLocationChange?.(
        {
          ...locationRef.current,
          view: next,
          workspace: locationRef.current?.workspace ?? {folderId: null, relativeDir: ''},
        },
        'replace',
      );
    }
  };

  useLayoutEffect(() => {
    if (props.location) switchView(props.location.view, false);
  }, [props.location?.view]);

  useLayoutEffect(() => {
    if (!active) return;
    const scroller = pageRef.current?.closest<HTMLElement>('.content-scroll');
    if (scroller) scroller.scrollTop = scrollPositions.current[view];
  }, [view]);

  const openGallery = (row: WorkNoteEntry) => {
    setGalleryRequest({target: row.target, nodeId: row.nodeId, title: row.title, sequence: ++requestSequence.current});
    switchView('gallery');
  };
  const openTargetGallery = (target: CollectionTarget, nodeId?: number) => {
    setGalleryRequest({target, nodeId, sequence: ++requestSequence.current});
    switchView('gallery');
  };
  const openScreenshot = (screenshotId: number) => {
    setGalleryRequest({target: null, screenshotId, sequence: ++requestSequence.current});
    switchView('gallery');
  };
  const openProjectFolder = (folderId: number, relativeDir?: string) => {
    setFilesRequest({folderId, relativeDir, sequence: ++requestSequence.current});
    switchView('files');
  };
  const openNote = (target: CollectionTarget, nodeId?: number) => {
    setNoteRequest({target, nodeId, sequence: ++requestSequence.current});
    switchView('notes');
  };

  useEffect(() => {
    const apply = () => {
      if (!activeRef.current) return;
      const link = takeStudioLink();
      if (!link) return;
      if (link.view === 'notes') {
        if ('freeNotePath' in link) {
          setFreeNoteRequest({
            path: link.freeNotePath,
            ...(link.freeNoteRootKey ? {rootKey: link.freeNoteRootKey} : {}),
            sequence: ++requestSequence.current,
          });
          switchView('notes');
        } else if ('target' in link) {
          openNote(link.target, link.nodeId);
        } else {
          switchView('notes');
          if (link.action) {
            setNoteActionRequest({action: link.action, sequence: ++requestSequence.current});
          }
        }
      } else if (link.view === 'files') {
        if (typeof link.folderId === 'number') openProjectFolder(link.folderId, link.relativeDir);
        else switchView('files');
      } else {
        setGalleryRequest({
          target: link.target ?? null,
          nodeId: link.nodeId,
          screenshotId: link.screenshotId,
          sequence: ++requestSequence.current,
        });
        switchView('gallery');
      }
    };
    apply();
    window.addEventListener('m2shelf-open-studio', apply);
    return () => window.removeEventListener('m2shelf-open-studio', apply);
  }, [active]);

  useEffect(() => {
    const shortcut = (event: globalThis.KeyboardEvent) => {
      if (
        !activeRef.current ||
        event.defaultPrevented ||
        event.isComposing ||
        !event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        !['1', '2', '3'].includes(event.key)
      ) {
        return;
      }
      // Modal edits own their keyboard scope, including unsaved screenshot drafts.
      if (document.querySelector('[aria-modal="true"], dialog[open]')) return;
      event.preventDefault();
      const next = tabs[Number(event.key) - 1];
      switchView(next);
      document.getElementById(`${id}-${next}`)?.focus();
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [id]);

  const switchKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (
      event.defaultPrevented ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey ||
      event.nativeEvent.isComposing ||
      !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)
    ) {
      return;
    }
    const next =
      event.key === 'Home'
        ? 'notes'
        : event.key === 'End'
          ? 'files'
          : tabs[(tabs.indexOf(view) + (event.key === 'ArrowRight' ? 1 : 2)) % 3];
    if (next === view) return;
    const button = document.getElementById(`${id}-${next}`);
    if (!button) return;
    event.preventDefault();
    switchView(next);
    button.focus();
    button.scrollIntoView?.({block: 'nearest', inline: 'nearest'});
  };

  return (
    <section ref={pageRef} data-active-view={active ? view : undefined} className={`studio-page${focused ? ' is-note-focused' : ''}`}>
      <header className="studio-heading">
        <h1 className="sr-only">{t('studio.title')}</h1>
        <div className="studio-switch" data-view={view} role="tablist" aria-label={t('studio.views')}>
          {tabs.map((tab, index) => (
            <button
              key={tab}
              id={`${id}-${tab}`}
              type="button"
              role="tab"
              aria-selected={view === tab}
              aria-keyshortcuts={`Control+${index + 1}`}
              title={`${tab === 'files' ? workspaceCopy[language].title : t(`studio.${tab}`)} · Ctrl+${index + 1}`}
              tabIndex={view === tab ? 0 : -1}
              onKeyDown={switchKey}
              onClick={() => switchView(tab)}
            >
              <Icon name={tab === 'notes' ? 'edit' : tab === 'gallery' ? 'image' : 'folder'} />
              {tab === 'files' ? workspaceCopy[language].title : t(`studio.${tab}`)}
            </button>
          ))}
        </div>
      </header>
      <div className="studio-panel" role="tabpanel" id={`${id}-notes-panel`} aria-labelledby={`${id}-notes`} hidden={view !== 'notes'}>
        <UnifiedNotesStudio
          {...props}
          onFocusModeChange={focusChange}
          onNoteFocusAvailableChange={setNoteFocusAvailable}
          active={active && view === 'notes'}
          request={noteRequest}
          freeNoteRequest={freeNoteRequest}
          noteActionRequest={noteActionRequest}
          onOpenGallery={openGallery}
          onOpenScreenshot={openScreenshot}
          onOpenProjectFolder={openProjectFolder}
        />
      </div>
      <div className="studio-panel" role="tabpanel" id={`${id}-gallery-panel`} aria-labelledby={`${id}-gallery`} hidden={view !== 'gallery'}>
        {visitedGallery && (
          <ScreenshotStudio
            session={props.location?.gallery}
            onSessionChange={gallery =>
              props.onLocationChange?.(
                {
                  ...locationRef.current,
                  view: viewRef.current,
                  workspace: locationRef.current?.workspace ?? {folderId: null, relativeDir: ''},
                  gallery,
                },
                'replace',
              )
            }
            sortPreference={
              props.sortPreferences
                ? {sort: props.sortPreferences.gallerySort, descending: props.sortPreferences.galleryDescending}
                : undefined
            }
            onSortChange={(sort, descending) =>
              props.onSortPreferenceChange?.({scope: 'gallery', sort, descending})
            }
            busy={props.busy}
            active={active && view === 'gallery'}
            request={galleryRequest}
            onOpenNote={openNote}
            onError={props.onError}
            onOpenTarget={props.onOpenTarget}
          />
        )}
      </div>
      <div className="studio-panel" role="tabpanel" id={`${id}-files-panel`} aria-labelledby={`${id}-files`} hidden={view !== 'files'}>
        {visitedFiles && (
          <WorkspaceFiles
            onContentReady={props.onContentReady}
            busy={props.busy}
            active={active && view === 'files'}
            request={filesRequest}
            location={props.location?.workspace}
            onLocationChange={(workspace, mode) =>
              props.onLocationChange?.({...locationRef.current, view: viewRef.current, workspace}, mode)
            }
            sortPreference={
              props.sortPreferences
                ? {sort: props.sortPreferences.filesSort, descending: props.sortPreferences.filesDescending}
                : undefined
            }
            onSortChange={(sort, descending) =>
              props.onSortPreferenceChange?.({scope: 'files', sort, descending})
            }
            onError={props.onError}
            onOpenTarget={props.onOpenTarget}
            onOpenNote={openNote}
            onOpenGallery={openTargetGallery}
          />
        )}
      </div>
    </section>
  );
}
