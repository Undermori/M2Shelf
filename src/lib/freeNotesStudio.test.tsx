// @vitest-environment jsdom
import {act, cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {FreeNotesStudio} from '../components/FreeNotesStudio';
import {I18nProvider} from './i18n';
import {workbenchV2Copy} from './workbenchV2Copy';
import {resetFreeNoteSessionsForTests, flushFreeNotes, findFreeNoteSession} from './freeNoteSessions';
import {loadFreeNotePreferences} from './freeNotePreferences';
import type {FreeNoteDocument} from '../types/workspace';

const mocks = vi.hoisted(() => ({list: vi.fn(), read: vi.fn(), save: vi.fn(), rename: vi.fn(), create: vi.fn(), folder: vi.fn(), setDirectory: vi.fn(), choose: vi.fn(), chooseExternal: vi.fn(), readExternal: vi.fn(), readAsset: vi.fn(), top: vi.fn(), clipboard: vi.fn(), error: vi.fn()}));
const listeners = new Set<() => void>();
vi.mock('./api', () => ({desktopAvailable: true, chooseFreeNotesDirectory: mocks.choose, chooseExternalMarkdownFile: mocks.chooseExternal, api: {
  listFreeNotes: mocks.list, readFreeNote: mocks.read, saveFreeNote: mocks.save, renameFreeNote: mocks.rename,
  createFreeNote: mocks.create, createFreeNoteFolder: mocks.folder, setFreeNotesDirectory: mocks.setDirectory,
  readExternalMarkdownFile: mocks.readExternal, readFreeNoteAsset: mocks.readAsset,
  deleteFreeNote: vi.fn(), openFreeNotesDirectory: vi.fn(), revealFreeNote: vi.fn(),
  onWorkbenchFsChanged: vi.fn(async (listener: (event: {scope: string}) => void) => { const fn = () => listener({scope: 'free-notes'}); listeners.add(fn); return () => listeners.delete(fn); }),
}}));
vi.mock('@tauri-apps/api/window', () => ({getCurrentWindow: () => ({setAlwaysOnTop: mocks.top})}));
const copy = workbenchV2Copy['zh-CN'];
const rootKey = 'synthetic-notes-root';
const doc = (path: string, body: string, revision = '1'): FreeNoteDocument => ({rootKey, relativePath: path, title: path.replace('.md', ''), subfolder: '', body, revision, modifiedAt: '2026-11-23T00:00:00Z', encoding: 'UTF-8', readOnly: false});
let files: Map<string, FreeNoteDocument>;
let width = 1100;
function mount(extra: Partial<React.ComponentProps<typeof FreeNotesStudio>> = {}) {
  return render(<I18nProvider><FreeNotesStudio active requestedPath={null} sort="recent" onSortChange={() => {}} onError={mocks.error} {...extra}/></I18nProvider>);
}
const editor = () => screen.getByRole('textbox', {name: 'Alpha'}) as HTMLTextAreaElement;
const diskChange = async () => { await act(async () => { listeners.forEach(listener => listener()); }); };
beforeEach(() => {
  const storage = new Map<string, string>();
  Object.defineProperty(window, 'localStorage', {configurable: true, value: {getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key), clear: () => storage.clear()}});
  vi.clearAllMocks(); window.localStorage.clear(); resetFreeNoteSessionsForTests(); listeners.clear(); width = 1100;
  // Lifecycle cases explicitly exercise the persisted editing preference.
  window.localStorage.setItem('m2shelf.freeNotes.mdMode.v1', 'edit');
  files = new Map([['Alpha.md', doc('Alpha.md', '# Alpha\n\nHello alpha. Hello again.\n\n## Section\n\n- [ ] task')], ['Beta.md', doc('Beta.md', '# Beta\n\nSecond note')]]);
  mocks.list.mockImplementation(async (query: string) => ({rootKey, directory: 'X:/Synthetic/Notes', subfolders: ['drafts'], total: files.size, truncated: false, items: [...files.values()].filter(item => !query || `${item.title} ${item.body}`.toLowerCase().includes(query.toLowerCase())).map(item => ({...item, excerpt: item.body, fileSize: item.body.length}))}));
  mocks.read.mockImplementation(async (path: string) => { const result = files.get(path); if (!result) throw new Error('FREE_NOTE_UNAVAILABLE'); return {...result}; });
  mocks.save.mockImplementation(async (path: string, body: string, _revision: string, expectedRoot: string) => { expect(expectedRoot).toBe(rootKey); const result = {...files.get(path)!, body, revision: String(Number(files.get(path)!.revision) + 1)}; files.set(path, result); return result; });
  mocks.rename.mockImplementation(async (path: string, title: string) => { const result = {...files.get(path)!, relativePath: `${title}.md`, title}; files.delete(path); files.set(result.relativePath, result); return result; });
  mocks.top.mockResolvedValue(undefined); mocks.clipboard.mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {writeText: mocks.clipboard}});
  vi.stubGlobal('ResizeObserver', class { constructor(private cb: ResizeObserverCallback) {} observe() { this.cb([{contentRect: {width}}] as ResizeObserverEntry[], this as unknown as ResizeObserver); } disconnect() {} });
  Object.defineProperty(window, 'matchMedia', {configurable: true, value: vi.fn(() => ({matches: false}))});
  HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(async () => { cleanup(); await act(async () => { await flushFreeNotes(); }); resetFreeNoteSessionsForTests(); vi.unstubAllGlobals(); });

describe('folder note lifecycle and side-screen reading', () => {
  it('opens a fresh folder note in rendered preview independently of the work-note mode', async () => {
    window.localStorage.removeItem('m2shelf.freeNotes.mdMode.v1');
    window.localStorage.setItem('m2shelf.notes.mdMode.v1', 'edit');
    mount(); await screen.findByRole('button', {name: copy.focusReadingShortcut});
    expect(screen.queryByRole('textbox', {name: 'Alpha'})).toBeNull();
    expect(screen.getByRole('heading', {name: 'Section'})).toBeTruthy();
    expect(screen.getByRole('button', {name: copy.previewMode}).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', {name: copy.splitMode}));
    expect(window.localStorage.getItem('m2shelf.freeNotes.mdMode.v1')).toBe('split');
    expect(window.localStorage.getItem('m2shelf.notes.mdMode.v1')).toBe('edit');
    expect(editor()).toBeTruthy();
  });
  it('keeps side-by-side collapsible sidebar at 900px and activates drawer below 680px', async () => {
    width = 900; window.localStorage.setItem('m2shelf.freeNotes.mdMode.v1', 'split');
    const view = mount(); await screen.findByRole('textbox', {name: 'Alpha'});
    expect(view.container.querySelector('.wb-freenotes-studio.is-narrow')).toBeNull();
    expect(screen.getByRole('heading', {name: 'Section'})).toBeTruthy();
    expect(screen.getByRole('button', {name: copy.splitMode}).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('listbox', {name: copy.freeNotesTab})).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name: copy.collapseSidebar}));
    expect(screen.queryByRole('listbox', {name: copy.freeNotesTab})).toBeNull();
    expect(loadFreeNotePreferences().sidebarCollapsed).toBe(true);
    fireEvent.click(screen.getByRole('button', {name: copy.expandSidebar}));
    expect(screen.getByRole('listbox', {name: copy.freeNotesTab})).toBeTruthy();

    view.unmount();
    window.localStorage.setItem('m2shelf.freeNotes.mdMode.v1', 'edit');
    width = 580;
    const narrowView = mount(); await screen.findByRole('textbox', {name: 'Alpha'});
    expect(narrowView.container.querySelector('.wb-freenotes-studio.is-narrow')).toBeTruthy();
    expect(screen.queryByRole('listbox', {name: copy.freeNotesTab})).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: copy.noteListToggle}));
    expect(screen.getByRole('listbox', {name: copy.freeNotesTab})).toBeTruthy();
  });
  it('keeps an explicitly saved editor mode when a previous reading position exists', async () => {
    window.localStorage.setItem('m2shelf.freeNotes.reading.v1', JSON.stringify({
      positions: {[JSON.stringify([rootKey, 'Alpha.md'])]: {block: '', offset: 0, scrollTop: 250, heading: ''}},
      last: {[rootKey]: 'Alpha.md'},
    }));
    mount(); await screen.findByRole('textbox', {name: 'Alpha'});
    expect(screen.getByRole('button', {name: copy.editMode}).getAttribute('aria-pressed')).toBe('true');
  });
  it.each([
    {key: '\\', ctrlKey: true},
    {key: 'Process', code: 'Backslash', ctrlKey: true},
    {key: 'F11'},
    {key: 'Unidentified', code: 'F11'},
    {key: 'Z', altKey: true, shiftKey: true},
    {key: 'Process', code: 'KeyZ', altKey: true, shiftKey: true},
    {key: 'z', altKey: true},
    {key: 'Process', code: 'KeyZ', altKey: true},
  ])('toggles focus from the text editor and preview with $key / $code', async shortcut => {
    const focus = vi.fn(); const view = mount({onFocusModeChange: focus});
    await screen.findByRole('textbox', {name: 'Alpha'});
    fireEvent.keyDown(editor(), shortcut);
    await screen.findByRole('button', {name: copy.exitFocusReading});
    expect(focus).toHaveBeenLastCalledWith(true);
    const preview = view.container.querySelector('.wb-note-reading-scroll')!;
    fireEvent.keyDown(preview, shortcut);
    await screen.findByRole('button', {name: copy.focusReadingShortcut});
    expect(focus).toHaveBeenLastCalledWith(false);
    expect(editor()).toBeTruthy();
  });
  it('ignores focus shortcuts in inputs, modal dialogs, composition, repeats, and inactive studios', async () => {
    const view = mount(); await screen.findByRole('textbox', {name: 'Alpha'});
    fireEvent.keyDown(screen.getByRole('searchbox', {name: copy.searchFreeNotes}), {key: 'F11'});
    fireEvent.keyDown(editor(), {key: 'F11', isComposing: true});
    fireEvent.keyDown(editor(), {key: 'F11', repeat: true});
    expect(screen.queryByRole('button', {name: copy.exitFocusReading})).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: copy.moreActions}));
    fireEvent.click(await screen.findByRole('menuitem', {name: copy.renameNote}));
    fireEvent.keyDown(window, {key: 'F11'});
    expect(screen.queryByRole('button', {name: copy.exitFocusReading})).toBeNull();
    fireEvent.click(within(screen.getByRole('dialog', {name: copy.renameNote})).getByRole('button', {name: '\u53d6\u6d88'}));
    view.rerender(<I18nProvider><FreeNotesStudio active={false} requestedPath={null} sort="recent" onSortChange={() => {}} onError={mocks.error}/></I18nProvider>);
    fireEvent.keyDown(window, {key: 'F11'});
    expect(screen.queryByRole('button', {name: copy.exitFocusReading})).toBeNull();
  });
  it('selects the first note when focus is requested before any document is selected', async () => {
    let finishFirst: (value: FreeNoteDocument) => void = () => {};
    mocks.read.mockImplementationOnce(() => new Promise<FreeNoteDocument>(resolve => { finishFirst = resolve; }));
    mount(); await waitFor(() => expect(mocks.read).toHaveBeenCalledWith('Alpha.md', rootKey));
    fireEvent.keyDown(window, {key: 'F11'});
    await screen.findByRole('button', {name: copy.exitFocusReading});
    expect(screen.getByRole('heading', {name: 'Section'})).toBeTruthy();
    await act(async () => finishFirst(doc('Alpha.md', '# Stale')));
    expect(screen.queryByRole('heading', {name: 'Stale'})).toBeNull();
  });
  it('does not enter focus after a later note selection supersedes a pending save', async () => {
    let finishSave: (value: FreeNoteDocument) => void = () => {};
    mocks.save.mockImplementationOnce(() => new Promise<FreeNoteDocument>(resolve => { finishSave = resolve; }));
    mount(); await screen.findByRole('textbox', {name: 'Alpha'});
    fireEvent.change(editor(), {target: {value: '# Saved draft'}});
    fireEvent.keyDown(editor(), {key: 'F11'});
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('option', {name: /Beta/}));
    await act(async () => {
      const saved = doc('Alpha.md', '# Saved draft', '2');
      files.set('Alpha.md', saved); finishSave(saved);
    });
    await screen.findByRole('textbox', {name: 'Beta'});
    expect(screen.queryByRole('button', {name: copy.exitFocusReading})).toBeNull();
  });
  it('flushes the final visible position when unmounted before the scroll debounce', async () => {
    window.localStorage.setItem('m2shelf.freeNotes.mdMode.v1', 'preview');
    const view = mount(); await screen.findByRole('heading', {name: 'Section'});
    const pane = view.container.querySelector<HTMLElement>('.wb-note-reading-scroll')!;
    pane.scrollTop = 280; fireEvent.scroll(pane);
    view.unmount();
    expect(loadFreeNotePreferences().positions[JSON.stringify([rootKey, 'Alpha.md'])].scrollTop).toBe(280);
  });
  it('flushes the last visible position before an inactive hidden pane can overwrite it', async () => {
    window.localStorage.setItem('m2shelf.freeNotes.mdMode.v1', 'preview');
    const view = mount(); await screen.findByRole('heading', {name: 'Section'});
    const pane = view.container.querySelector<HTMLElement>('.wb-note-reading-scroll')!;
    pane.scrollTop = 310; fireEvent.scroll(pane);
    view.rerender(<I18nProvider><FreeNotesStudio active={false} requestedPath={null} sort="recent" onSortChange={() => {}} onError={mocks.error}/></I18nProvider>);
    pane.scrollTop = 0; fireEvent.scroll(pane);
    expect(loadFreeNotePreferences().positions[JSON.stringify([rootKey, 'Alpha.md'])].scrollTop).toBe(310);
    view.rerender(<I18nProvider><FreeNotesStudio active requestedPath={null} sort="recent" onSortChange={() => {}} onError={mocks.error}/></I18nProvider>);
    expect(pane.scrollTop).toBe(310);
    view.unmount();
    expect(loadFreeNotePreferences().positions[JSON.stringify([rootKey, 'Alpha.md'])].scrollTop).toBe(310);
  });
  it('does not run the redundant 160ms sync scan on its first active mount', async () => {
    mount(); await screen.findByRole('textbox', {name: 'Alpha'});
    await act(async () => { await new Promise(resolve => window.setTimeout(resolve, 220)); });
    expect(mocks.list).toHaveBeenCalledTimes(1);
    expect(mocks.read).toHaveBeenCalledTimes(1);
  });

  it('saves before filtering and keeps the open document even when excluded', async () => {
    mount(); await screen.findByRole('textbox', {name: 'Alpha'});
    fireEvent.change(editor(), {target: {value: 'Keep this draft'}});
    fireEvent.change(screen.getByRole('searchbox', {name: copy.searchFreeNotes}), {target: {value: 'Beta'}});
    await waitFor(() => expect(mocks.save).toHaveBeenCalledWith('Alpha.md', 'Keep this draft', '1', rootKey));
    await waitFor(() => expect(mocks.list).toHaveBeenCalledWith('Beta', null, 'recent'));
    expect(editor().value).toBe('Keep this draft');
    expect(files.get('Alpha.md')!.body).toBe('Keep this draft');
  });
  it('retains drafts on failed save, blocks selection and rename, and survives unmount', async () => {
    mocks.save.mockRejectedValue(new Error('FREE_NOTE_IO'));
    const view = mount(); await screen.findByRole('textbox', {name: 'Alpha'});
    fireEvent.change(editor(), {target: {value: 'Unsaved draft'}});
    fireEvent.click(screen.getByRole('option', {name: /Beta/}));
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith(copy.draftUnsaved));
    expect(editor().value).toBe('Unsaved draft');
    fireEvent.click(screen.getByRole('button', {name: copy.moreActions}));
    fireEvent.click(await screen.findByRole('menuitem', {name: copy.renameNote}));
    const modal = screen.getByRole('dialog', {name: copy.renameNote});
    fireEvent.change(within(modal).getByRole('textbox'), {target: {value: 'Renamed'}});
    fireEvent.submit(within(modal).getByRole('textbox').closest('form')!);
    await waitFor(() => expect(within(modal).getByRole('button', {name: '保存'}).hasAttribute('disabled')).toBe(false));
    expect(mocks.rename).not.toHaveBeenCalled();
    view.unmount(); await waitFor(() => expect(findFreeNoteSession(rootKey, 'Alpha.md')?.value.saving).toBe(false));
    expect(findFreeNoteSession(rootKey, 'Alpha.md')?.value.body).toBe('Unsaved draft');
    mount(); await screen.findByRole('textbox', {name: 'Alpha'}); expect(editor().value).toBe('Unsaved draft');
  });
  it('flushes current text before rename and reads the renamed session', async () => {
    mount(); await screen.findByRole('textbox', {name: 'Alpha'});
    fireEvent.change(editor(), {target: {value: 'Renamed content'}});
    fireEvent.click(screen.getByRole('button', {name: copy.moreActions}));
    fireEvent.click(await screen.findByRole('menuitem', {name: copy.renameNote}));
    const modal = screen.getByRole('dialog', {name: copy.renameNote});
    fireEvent.change(within(modal).getByRole('textbox'), {target: {value: 'Gamma'}});
    fireEvent.submit(within(modal).getByRole('textbox').closest('form')!);
    await screen.findByRole('textbox', {name: 'Gamma'});
    expect(files.get('Gamma.md')?.body).toBe('Renamed content');
    expect(mocks.save.mock.invocationCallOrder[0]).toBeLessThan(mocks.rename.mock.invocationCallOrder[0]);
  });
  it('reloads clean disk edits and preserves the last body on temporary read failure', async () => {
    mount(); await screen.findByRole('textbox', {name: 'Alpha'});
    files.set('Alpha.md', doc('Alpha.md', '# Alpha\nFresh external body', '2')); await diskChange();
    await waitFor(() => expect(editor().value).toContain('Fresh external body'));
    mocks.read.mockRejectedValue(new Error('temporarily replaced')); await diskChange();
    await screen.findByText(copy.externalReadFailed);
    expect(editor().value).toContain('Fresh external body');
  });
  it('offers disk/draft conflict actions without replacing dirty text', async () => {
    mount(); await screen.findByRole('textbox', {name: 'Alpha'});
    fireEvent.change(editor(), {target: {value: 'Local scratch'}});
    files.set('Alpha.md', doc('Alpha.md', 'External revision', '2')); await diskChange();
    await screen.findByRole('button', {name: copy.useDiskVersion});
    expect(editor().value).toBe('Local scratch');
    fireEvent.click(screen.getAllByRole('button', {name: copy.copyDraft})[0]);
    await waitFor(() => expect(mocks.clipboard).toHaveBeenCalledWith('Local scratch'));
    fireEvent.click(screen.getByRole('button', {name: copy.keepDraftOverwrite}));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledWith('Alpha.md', 'Local scratch', '2', rootKey));
    expect(editor().value).toBe('Local scratch');
  });
  it('locks tasks in focus mode, supports Ctrl+F, match navigation, TOC and Alt+Z exit', async () => {
    const focus = vi.fn(); const view = mount({onFocusModeChange: focus}); await screen.findByRole('textbox', {name: 'Alpha'});
    fireEvent.click(screen.getByRole('button', {name: copy.focusReadingShortcut}));
    await screen.findByRole('button', {name: copy.exitFocusReading});
    expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByRole('textbox', {name: 'Alpha'})).toBeNull();
    fireEvent.keyDown(view.container.querySelector('[data-note-find-scope]')!, {key: 'f', ctrlKey: true});
    fireEvent.change(await screen.findByRole('searchbox', {name: copy.findPlaceholder}), {target: {value: 'hello'}});
    expect(view.container.querySelectorAll('[data-md-match]')).toHaveLength(2);
    fireEvent.keyDown(screen.getByRole('searchbox', {name: copy.findPlaceholder}), {key: 'Enter'});
    expect(screen.getByText('2 / 2')).toBeTruthy();
    expect(view.container.querySelector('[data-md-match="1"]')?.classList.contains('is-active')).toBe(true);
    fireEvent.keyDown(screen.getByRole('searchbox', {name: copy.findPlaceholder}), {key: 'Escape'});
    fireEvent.click(screen.getByRole('button', {name: copy.toc}));
    expect(screen.getByRole('button', {name: 'Section'})).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name: 'Section'}));
    expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalled();
    fireEvent.keyDown(window, {key: 'z', altKey: true});
    await screen.findByRole('button', {name: copy.focusReadingShortcut});
    expect(focus).toHaveBeenLastCalledWith(false);
  });
  it('persists typography, pins, last note, and reopens the last selected note', async () => {
    const view = mount(); await screen.findByRole('textbox', {name: 'Alpha'});
    fireEvent.click(screen.getByRole('button', {name: copy.typography}));
    fireEvent.change(screen.getByRole('slider', {name: copy.fontSize}), {target: {value: '20'}});
    fireEvent.change(screen.getByRole('slider', {name: copy.lineHeight}), {target: {value: '2.1'}});
    expect(loadFreeNotePreferences().typography).toMatchObject({fontSize: 20, lineHeight: 2.1});
    fireEvent.click(screen.getByRole('button', {name: `${copy.quickSwitch} · Alpha.md`}));
    const popup = await screen.findByRole('dialog', {name: copy.quickSwitch});
    fireEvent.click(within(popup).getByRole('button', {name: `${copy.pinNote} · Beta`}));
    expect(within(popup).getByText(copy.pinnedNotes)).toBeTruthy();
    fireEvent.click(within(popup).getByRole('button', {name: 'Beta Beta.md'}));
    await screen.findByRole('textbox', {name: 'Beta'}); view.unmount();
    mount(); await screen.findByRole('textbox', {name: 'Beta'});
    expect(loadFreeNotePreferences().pinned).toContain(JSON.stringify([rootKey, 'Beta.md']));
  });
  it('keeps non-UTF8 documents read-only in every mode', async () => {
    files.set('Alpha.md', {...files.get('Alpha.md')!, readOnly: true, encoding: 'GBK'});
    mount(); await screen.findByText(copy.readOnlyEncoding);
    expect(screen.queryByRole('textbox', {name: 'Alpha'})).toBeNull();
    expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByRole('button', {name: copy.editMode}).hasAttribute('disabled')).toBe(true);
  });
  it('rolls back the topmost toggle on native failure', async () => {
    mocks.top.mockRejectedValue(new Error('native denied'));
    mount(); await screen.findByRole('textbox', {name: 'Alpha'});
    fireEvent.click(screen.getByRole('button', {name: copy.alwaysOnTop}));
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith(copy.alwaysOnTopFailed));
    expect(screen.getByRole('button', {name: copy.alwaysOnTop}).getAttribute('aria-pressed')).toBe('false');
  });
  it('retains a reachable create/list surface for an empty narrow folder and ignores Alt+Z', async () => {
    width = 600; files.clear(); mount();
    await waitFor(() => expect(screen.getByRole('button', {name: copy.newNote}).hasAttribute('disabled')).toBe(false));
    fireEvent.keyDown(window, {key: 'z', altKey: true});
    expect(screen.queryByRole('button', {name: copy.exitFocusReading})).toBeNull();
    expect(screen.getByRole('button', {name: copy.newNote})).toBeTruthy();
  });
  it('refreshes a cached note when returning from another note', async () => {
    mount(); await screen.findByRole('textbox', {name: 'Alpha'});
    fireEvent.click(screen.getByRole('option', {name: /Beta/})); await screen.findByRole('textbox', {name: 'Beta'});
    files.set('Alpha.md', doc('Alpha.md', 'Changed while Beta was selected', '2'));
    fireEvent.click(screen.getByRole('option', {name: /Alpha/})); await screen.findByRole('textbox', {name: 'Alpha'});
    expect(editor().value).toBe('Changed while Beta was selected');
  });
  it('restores the same visible text block after a clean external edit inserts content above it', async () => {
    files.set('Alpha.md', doc('Alpha.md', '# Alpha\n\nPersistent paragraph\n\n## End', '1'));
    const view = mount(); await screen.findByRole('textbox', {name: 'Alpha'});
    fireEvent.click(screen.getByRole('button', {name: copy.previewMode}));
    const pane = view.container.querySelector<HTMLElement>('.wb-note-reading-scroll')!;
    pane.scrollTop = 200;
    let inserted = false;
    const original = HTMLElement.prototype.getBoundingClientRect;
    const layout = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function(this: HTMLElement) {
      if (this.matches('p[data-markdown-block]') && this.textContent === 'Persistent paragraph') {
        return {x: 0, y: inserted ? 80 : -20, top: inserted ? 80 : -20, bottom: inserted ? 180 : 80, left: 0, right: 400, width: 400, height: 100, toJSON: () => ({})};
      }
      return original.call(this);
    });
    mocks.read.mockImplementation(async (path: string) => { const result = {...files.get(path)!}; if (result.revision === '2') inserted = true; return result; });
    files.set('Alpha.md', doc('Alpha.md', '# Alpha\n\nNew paragraph above\n\nPersistent paragraph\n\n## End', '2'));
    await diskChange();
    await screen.findByText('New paragraph above');
    await waitFor(() => expect(pane.scrollTop).toBe(300));
    layout.mockRestore();
  });
  it('does not lose a requested path when clearing an active filter starts another listing', async () => {
    const view = mount(); await screen.findByRole('textbox', {name: 'Alpha'});
    fireEvent.change(screen.getByRole('searchbox', {name: copy.searchFreeNotes}), {target: {value: 'Beta'}});
    await waitFor(() => expect(mocks.list).toHaveBeenCalledWith('Beta', null, 'recent'));
    view.rerender(<I18nProvider><FreeNotesStudio active requestedPath={{path: 'Beta.md', sequence: 1}} sort="recent" onSortChange={() => {}} onError={mocks.error}/></I18nProvider>);
    await screen.findByRole('textbox', {name: 'Beta'});
    expect((screen.getByRole('searchbox', {name: copy.searchFreeNotes}) as HTMLInputElement).value).toBe('');
  });

  it('hides the bottom save footer in clean preview mode, shows truncated notice, and opens external read-only markdown', async () => {
    window.localStorage.setItem('m2shelf.freeNotes.mdMode.v1', 'preview');
    mocks.list.mockResolvedValueOnce({
      rootKey,
      directory: 'X:/Synthetic/Notes',
      subfolders: [],
      total: 12000,
      truncated: true,
      items: [{...doc('Alpha.md', '# Alpha\n\nPreview body'), excerpt: 'Preview body', fileSize: 20}],
    });
    const view = mount();
    await screen.findByRole('heading', {name: 'Alpha'});
    expect(view.container.querySelector('.studio-note-footer')).toBeNull();
    expect(screen.getByText(copy.notesTruncatedHint)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', {name: copy.editMode}));
    expect(view.container.querySelector('.studio-note-footer')).toBeTruthy();

    mocks.chooseExternal.mockResolvedValueOnce('D:/Outside/Readme.md');
    mocks.readExternal.mockResolvedValueOnce({
      rootKey: 'external-readonly',
      relativePath: 'D:/Outside/Readme.md',
      title: 'Readme',
      subfolder: '',
      body: '# Outside Doc\n\nExternal reference only.',
      revision: 'ext-1',
      modifiedAt: '2026-11-24T00:00:00Z',
      encoding: 'UTF-8',
      readOnly: true,
    });
    fireEvent.click(screen.getByRole('button', {name: copy.moreActions}));
    fireEvent.click(await screen.findByRole('menuitem', {name: copy.openExternalMarkdown}));
    await screen.findByText(copy.externalReadonlyBadge);
    expect(screen.getByRole('heading', {name: 'Outside Doc'})).toBeTruthy();
    expect(view.container.querySelector('.studio-note-footer')).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: copy.returnToFolderNotes}));
    await screen.findByRole('textbox', {name: 'Alpha'});
    expect(screen.queryByText(copy.externalReadonlyBadge)).toBeNull();
  });
});
