// @vitest-environment jsdom
import {act, cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {I18nProvider} from './i18n';
import {OrganizePage} from '../pages/OrganizePage';
import {SearchPage} from '../pages/SearchPage';
import {StudioNoteEditor} from '../components/PrivateNote';
import {WorkspaceFiles} from '../components/WorkspaceFiles';
import {WorkspaceQuickLook, resetQuickLookDraftsForTests} from '../components/WorkspaceQuickLook';
import {ScreenshotStudio} from '../components/ScreenshotStudio';
import {ScreenshotCompareModal} from '../components/ScreenshotCompareModal';
import {workbenchThumbCache} from './workbenchThumbCache';
import {openStudio, takeStudioLink} from './openStudio';
import {searchKnowledge} from './knowledgeSearch';
import type {FreeNoteDocument, FreeNotesListing, WorkspaceEntry, WorkspaceListing, WorkspaceStarTarget} from '../types/workspace';
import type {ScreenshotImage} from '../types/workbench';

const fsListeners: Array<(event: {scope: 'files' | 'gallery' | 'free-notes'}) => void> = [];

const mocks = vi.hoisted(() => ({
  setAlwaysOnTop: vi.fn(),
  listFreeNotes: vi.fn(),
  readFreeNote: vi.fn(),
  createFreeNote: vi.fn(),
  saveFreeNote: vi.fn(),
  setFreeNotesDirectory: vi.fn(),
  chooseFreeNotesDir: vi.fn(),
  chooseExternalMarkdownFile: vi.fn(),
  readExternalMarkdownFile: vi.fn(),
  readFreeNoteAsset: vi.fn(),
  listWorkNotes: vi.fn(),
  getNote: vi.fn(),
  saveNote: vi.fn(),
  targetWorkbenchLinks: vi.fn(),
  workspaceFolders: vi.fn(),
  workspaceEntries: vi.fn(),
  workspaceVirtual: vi.fn(),
  updateWorkspaceFileMeta: vi.fn(),
  batchUpdateWorkspaceStarred: vi.fn(),
  readWorkspaceThumbnail: vi.fn(),
  readWorkspacePreview: vi.fn(),
  inspectWorkspaceFile: vi.fn(),
  readWorkspaceTextPreview: vi.fn(),
  workspaceFilePath: vi.fn(),
  screenshotFolders: vi.fn(),
  screenshots: vi.fn(),
  readScreenshot: vi.fn(),
  updateScreenshot: vi.fn(),
  setScreenshotStarred: vi.fn(),
  copyScreenshotToClipboard: vi.fn(),
  refreshScreenshotFolder: vi.fn(),
  clipboardWriteText: vi.fn(),
  search: vi.fn(),
  searchExtensions: vi.fn(),
}));

vi.mock('@tauri-apps/api/window',()=>({getCurrentWindow:()=>({setAlwaysOnTop:mocks.setAlwaysOnTop})}));

vi.mock('./api', () => ({
  desktopAvailable: true,
  chooseFreeNotesDirectory: mocks.chooseFreeNotesDir,
  chooseExternalMarkdownFile: mocks.chooseExternalMarkdownFile,
  chooseWorkspaceDirectory: vi.fn(),
  chooseScreenshotDirectories: vi.fn(),
  api: {
    search: mocks.search,
    searchExtensions: mocks.searchExtensions,
    listFreeNotes: mocks.listFreeNotes,
    readFreeNote: mocks.readFreeNote,
    createFreeNote: mocks.createFreeNote,
    saveFreeNote: mocks.saveFreeNote,
    renameFreeNote: vi.fn(),
    deleteFreeNote: vi.fn(),
    createFreeNoteFolder: vi.fn().mockResolvedValue(undefined),
    openFreeNotesDirectory: vi.fn(),
    setFreeNotesDirectory: mocks.setFreeNotesDirectory,
    getFreeNotesDirectory: vi.fn().mockResolvedValue(null),
    readExternalMarkdownFile: mocks.readExternalMarkdownFile,
    readFreeNoteAsset: mocks.readFreeNoteAsset,
    listWorkNotes: mocks.listWorkNotes,
    getNote: mocks.getNote,
    saveNote: mocks.saveNote,
    targetWorkbenchLinks: mocks.targetWorkbenchLinks,
    workspaceFolders: mocks.workspaceFolders,
    workspaceEntries: mocks.workspaceEntries,
    workspaceVirtual: mocks.workspaceVirtual,
    updateWorkspaceFileMeta: mocks.updateWorkspaceFileMeta,
    batchUpdateWorkspaceStarred: mocks.batchUpdateWorkspaceStarred,
    readWorkspaceThumbnail: mocks.readWorkspaceThumbnail,
    readWorkspacePreview: mocks.readWorkspacePreview,
    readWorkspacePreviewImage: vi.fn().mockResolvedValue(new Uint8Array([137, 80, 78, 71]).buffer),
    inspectWorkspaceFile: mocks.inspectWorkspaceFile,
    readWorkspaceTextPreview: mocks.readWorkspaceTextPreview,
    workspaceFilePath: mocks.workspaceFilePath,
    openWorkspaceFile: vi.fn(),
    revealWorkspaceFile: vi.fn(),
    copyWorkspaceImageToClipboard: vi.fn(),
    dragWorkspaceFile: vi.fn(),
    dragWorkspaceFiles: vi.fn(),
    screenshotFolders: mocks.screenshotFolders,
    screenshots: mocks.screenshots,
    readScreenshot: mocks.readScreenshot,
    updateScreenshot: mocks.updateScreenshot,
    setScreenshotStarred: mocks.setScreenshotStarred,
    copyScreenshotToClipboard: mocks.copyScreenshotToClipboard,
    refreshScreenshotFolder: mocks.refreshScreenshotFolder,
    revealScreenshot: vi.fn(),
    applyCoverFromScreenshot: vi.fn(),
    applyCoverFromWorkspaceFile: vi.fn(),
    onWorkbenchFsChanged: vi.fn(async (cb: (event: {scope: 'files' | 'gallery' | 'free-notes'}) => void) => {
      fsListeners.push(cb);
      return () => {
        const idx = fsListeners.indexOf(cb);
        if (idx >= 0) fsListeners.splice(idx, 1);
      };
    }),
  },
}));

const sampleFolder = {
  id: 1,
  path: 'X:/Synthetic/Design',
  alias: 'Design Studio',
  note: 'Key visual assets',
  target: {kind: 'NODE' as const, id: 10},
  nodeId: 10,
  createdAt: '2026-11-20T00:00:00Z',
};

const makeEntry = (overrides: Partial<WorkspaceEntry>): WorkspaceEntry => ({
  folderId: 1,
  folderAlias: 'Design Studio',
  relativePath: 'script.ass',
  parentDir: '',
  fileName: 'script.ass',
  extension: 'ass',
  fileSize: 512,
  modifiedAt: '2026-11-20T10:00:00Z',
  kind: 'SUBTITLE',
  canOpenDefault: true,
  revision: 'rev-1',
  starred: false,
  note: '',
  tags: [],
  ...overrides,
});

const makeShot = (id: number, name: string): ScreenshotImage => ({
  id,
  folderId: 1,
  fileName: name,
  relativePath: name,
  revision: `srev-${id}`,
  mime: 'image/png',
  width: 1920,
  height: 1080,
  note: '',
  tags: [],
  starred: false,
  target: null,
  ownTarget: null,
  targetTitle: null,
  nodeId: null,
});

beforeEach(() => {
  fsListeners.length = 0;
  const storage = new Map<string, string>();
  const mockStorage = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, String(value)); },
    removeItem: (key: string) => { storage.delete(key); },
    clear: () => { storage.clear(); },
  };
  Object.defineProperty(window, 'localStorage', {configurable: true, value: mockStorage});
  Object.defineProperty(globalThis, 'localStorage', {configurable: true, value: mockStorage});
  workbenchThumbCache.clear();
  vi.clearAllMocks();
  mocks.setAlwaysOnTop.mockResolvedValue(undefined);
  vi.stubGlobal('IntersectionObserver', undefined);
  URL.createObjectURL = vi.fn(() => `blob:wbv2-${Math.random()}`);
  URL.revokeObjectURL = vi.fn();
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {writeText: mocks.clipboardWriteText.mockResolvedValue(undefined)},
  });

  mocks.listWorkNotes.mockResolvedValue({
    items: [
      {
        target: {kind: 'NODE', id: 10},
        nodeId: 10,
        title: 'Synthetic Film',
        libraryId: 1,
        libraryName: 'Anime',
        mediaKind: 'ANIMATION',
        body: 'Initial work note',
        revision: 1,
        updatedAt: '2026-11-20T09:00:00Z',
      },
    ],
    total: 1,
  });
  mocks.getNote.mockResolvedValue({body: 'Initial work note', revision: 1});
  mocks.saveNote.mockImplementation(async (_t, body: string, rev: number) => ({body, revision: rev + 1}));
  mocks.targetWorkbenchLinks.mockResolvedValue({
    screenshotCount: 1,
    screenshots: [makeShot(77, 'keyframe-01.png')],
    workspaceFolders: [sampleFolder],
    noteLength: 17,
  });
  mocks.workspaceFolders.mockResolvedValue([sampleFolder]);
  mocks.workspaceEntries.mockResolvedValue({
    folderId: 1,
    relativeDir: '',
    entries: [
      makeEntry({relativePath: 'script.ass', fileName: 'script.ass', extension: 'ass', kind: 'SUBTITLE'}),
      makeEntry({relativePath: 'poster.psd', fileName: 'poster.psd', extension: 'psd', kind: 'PSD'}),
    ],
    breadcrumbs: [{name: 'Design Studio', relativePath: ''}],
    total: 2,
    truncated: false,
  } satisfies WorkspaceListing);
  mocks.workspaceVirtual.mockResolvedValue([
    makeEntry({
      folderId: 1,
      folderAlias: 'Design Studio',
      relativePath: 'nested/final.psd',
      parentDir: 'nested',
      fileName: 'final.psd',
      extension: 'psd',
      kind: 'PSD',
      starred: true,
    }),
  ]);
  mocks.updateWorkspaceFileMeta.mockImplementation(
    async (folderId: number, relativePath: string, starred: boolean, note: string, tags: string[]) => ({
      folderId,
      relativePath,
      starred,
      note,
      tags,
      metaUpdatedAt: '2026-11-24T00:00:01Z',
    }),
  );
  mocks.batchUpdateWorkspaceStarred.mockImplementation(
    async (items: WorkspaceStarTarget[], starred: boolean) =>
      items.map(item => ({
        folderId: item.folderId,
        relativePath: item.relativePath,
        starred,
        note: '',
        tags: [],
        metaUpdatedAt: '2026-11-24T00:00:02Z',
      })),
  );
  mocks.readWorkspaceThumbnail.mockResolvedValue(new Uint8Array([137, 80, 78, 71]).buffer);
  mocks.readWorkspacePreview.mockResolvedValue(new Uint8Array([137, 80, 78, 71]).buffer);
  mocks.inspectWorkspaceFile.mockResolvedValue({
    width: null,
    height: null,
    psd: null,
    starred: false,
    note: '',
    tags: [],
    metaUpdatedAt: null,
  });
  mocks.readWorkspaceTextPreview.mockResolvedValue({
    text: '[Script Info]\nTitle: Synthetic Subtitle Preview',
    encoding: 'UTF-8',
    totalBytes: 48,
    truncated: false,
  });
  mocks.workspaceFilePath.mockImplementation(async (_fid: number, rel: string) => `X:/Synthetic/Design/${rel}`);

  mocks.screenshotFolders.mockResolvedValue([
    {
      id: 1,
      path: 'X:/Synthetic/Shots',
      alias: 'Shots',
      note: '',
      target: null,
      nodeId: null,
      createdAt: '2026-11-20T00:00:00Z',
      imageCount: 2,
    },
  ]);
  mocks.screenshots.mockResolvedValue({
    items: [makeShot(1, 'frame-a.png'), makeShot(2, 'frame-b.png')],
    total: 2,
  });
  mocks.readScreenshot.mockResolvedValue(new Uint8Array([137, 80, 78, 71]).buffer);
  mocks.updateScreenshot.mockImplementation(async (img: ScreenshotImage) => ({...img, revision: `${img.revision}-next`}));
  mocks.setScreenshotStarred.mockImplementation(async (id: number, revision: string, starred: boolean) => ({
    ...makeShot(id, id === 1 ? 'frame-a.png' : 'frame-b.png'),
    starred,
    revision: `${revision}-next`,
  }));
  mocks.copyScreenshotToClipboard.mockResolvedValue(undefined);
  mocks.search.mockResolvedValue([]);
  mocks.searchExtensions.mockResolvedValue([]);
  mocks.listFreeNotes.mockResolvedValue({
    rootKey: 'synthetic-notes',
    directory: 'X:/Synthetic/Notes',
    subfolders: [],
    total: 0,
    truncated: false,
    items: [],
  });
  mocks.refreshScreenshotFolder.mockResolvedValue({
    id: 1,
    path: 'X:/Synthetic/Shots',
    alias: 'Shots',
    note: '',
    target: null,
    nodeId: null,
    createdAt: '2026-11-20T00:00:00Z',
    imageCount: 2,
  });
});

afterEach(() => {
  cleanup();
  resetQuickLookDraftsForTests();
  workbenchThumbCache.clear();
  vi.unstubAllGlobals();
});

describe('Workbench Studio V2', () => {
  it('supports standalone folder notes setup, safe markdown preview, interactive tasks, and external fs sync', async () => {
    const emptyListing: FreeNotesListing = {directory: null, rootKey: '', subfolders: [], items: [], total: 0, truncated: false};
    const populatedListing: FreeNotesListing = {
      directory: 'X:/Synthetic/FreeNotes',
      rootKey: 'synthetic-root',
      subfolders: ['ideas'],
      items: [
        {
          relativePath: 'script-draft.md',
          title: 'script-draft',
          subfolder: '',
          excerpt: '**字幕配置: ** 原片配置',
          modifiedAt: '2026-11-20T10:00:00Z',
          fileSize: 64,
          revision: 'frev-1',
        },
      ],
      total: 1,
      truncated: false,
    };
    const docV1: FreeNoteDocument = {
      rootKey: 'synthetic-root',
      readOnly: false,
      encoding: 'UTF-8',
      relativePath: 'script-draft.md',
      title: 'script-draft',
      subfolder: '',
      body: '# Opening\n\n**字幕配置: ** <script>alert(1)</script> **Bold**\n\n- [ ] Check audio',
      modifiedAt: '2026-11-20T10:00:00Z',
      revision: 'frev-1',
    };
    const docV2: FreeNoteDocument = {
      ...docV1,
      body: '# Opening\n\nUpdated from external editor',
      revision: 'frev-2',
    };

    let dirConfigured = false;
    let diskUpdated = false;
    mocks.listFreeNotes.mockImplementation(async () => (dirConfigured ? populatedListing : emptyListing));
    mocks.chooseFreeNotesDir.mockResolvedValue('X:/Synthetic/FreeNotes');
    mocks.setFreeNotesDirectory.mockImplementation(async (dir: string) => {
      dirConfigured = true;
      return dir;
    });
    mocks.readFreeNote.mockImplementation(async () => (diskUpdated ? docV2 : docV1));

    render(
      <I18nProvider>
        <OrganizePage roots={[]} revision={0} busy={false} onOpenTarget={vi.fn()} onError={vi.fn()} />
      </I18nProvider>,
    );

    const setupBtn = await screen.findByRole('button', {name: '选择笔记文件夹'});
    fireEvent.click(setupBtn);

    await waitFor(() => expect(mocks.setFreeNotesDirectory).toHaveBeenCalledWith('X:/Synthetic/FreeNotes'));
    await screen.findByRole('heading', {name: 'Opening'});
    fireEvent.click(screen.getByRole('button', {name: '\u7f16\u8f91'}));
    const editor = await screen.findByRole('textbox', {name: 'script-draft'});
    expect((editor as HTMLTextAreaElement).value).toContain('# Opening');

    // Left list excerpt strips raw Markdown symbols cleanly
    const option = screen.getByRole('option', {name: /script-draft/});
    expect(option.textContent).not.toContain('**');

    // Preview mode: no raw script tags, relaxed bold renders, interactive checklist toggles source markdown
    fireEvent.click(screen.getByRole('button', {name: '预览'}));
    expect(document.querySelector('.wb-md-preview script')).toBeNull();
    const strongTexts = Array.from(document.querySelectorAll('.wb-md-preview strong')).map(el => el.textContent);
    expect(strongTexts).toContain('字幕配置:');
    expect(strongTexts).toContain('Bold');

    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', {name: '编辑'}));
    expect((screen.getByRole('textbox', {name: 'script-draft'}) as HTMLTextAreaElement).value).toContain(
      '- [x] Check audio',
    );

    // Restore clean baseline then simulate external disk update via watcher event
    fireEvent.change(screen.getByRole('textbox', {name: 'script-draft'}), {target: {value: docV1.body}});
    diskUpdated = true;
    await act(async () => {
      fsListeners.forEach(cb => cb({scope: 'free-notes'}));
      await new Promise(r => setTimeout(r, 320));
    });
    await waitFor(() => {
      const updatedBox = screen.getByRole('textbox', {name: 'script-draft'}) as HTMLTextAreaElement;
      expect(updatedBox.value).toContain('Updated from external editor');
    });
  });

  it('restores the last active note across mounts in the unified sidebar and lets explicit work-note links override it', async () => {
    mocks.listFreeNotes.mockResolvedValue({
      directory: 'X:/Synthetic/Shared',
      rootKey: 'shared-reading',
      subfolders: [],
      items: [{relativePath: 'alpha.md', title: 'Alpha Draft', subfolder: '', excerpt: 'Folder excerpt', modifiedAt: '2026-11-20T00:00:00Z', fileSize: 28, revision: '1'}],
      total: 1,
      truncated: false,
    });
    mocks.readFreeNote.mockResolvedValue({
      rootKey: 'shared-reading',
      relativePath: 'alpha.md',
      title: 'Alpha Draft',
      subfolder: '',
      body: '# Alpha Heading',
      revision: '1',
      modifiedAt: '2026-11-20T00:00:00Z',
      readOnly: false,
      encoding: 'UTF-8',
    });

    const view = render(<I18nProvider><OrganizePage roots={[]} revision={0} busy={false} onOpenTarget={vi.fn()} onError={vi.fn()}/></I18nProvider>);
    await screen.findByRole('heading', {name: 'Alpha Heading'});
    expect(screen.queryByRole('button', {name: '已有笔记'})).toBeNull();
    expect(screen.queryByRole('button', {name: '全部作品'})).toBeNull();
    expect(screen.queryByRole('button', {name: '文件夹笔记'})).toBeNull();

    fireEvent.click(await screen.findByRole('option', {name: /Synthetic Film/}));
    await screen.findByRole('textbox', {name: '笔记'});
    expect(localStorage.getItem('m2shelf.notes.active.v2')).toContain('"kind":"work"');

    fireEvent.click(screen.getByRole('option', {name: /Alpha Draft/}));
    await screen.findByRole('heading', {name: 'Alpha Heading'});
    expect(localStorage.getItem('m2shelf.notes.active.v2')).toContain('"kind":"free"');
    view.unmount();

    render(<I18nProvider><OrganizePage roots={[]} revision={0} busy={false} onOpenTarget={vi.fn()} onError={vi.fn()}/></I18nProvider>);
    await screen.findByRole('heading', {name: 'Alpha Heading'});

    act(() => openStudio({view: 'notes', target: {kind: 'NODE', id: 10}, nodeId: 10}));
    const editor = await screen.findByRole('textbox', {name: '笔记'});
    await waitFor(() => expect((editor as HTMLTextAreaElement).disabled).toBe(false));
    expect(localStorage.getItem('m2shelf.notes.active.v2')).toContain('"kind":"work"');
    await waitFor(() => expect(document.activeElement).toBe(editor));
  });

  it('toggles work-note reading from the textarea and preview with every supported shortcut', async () => {
    mocks.getNote.mockResolvedValueOnce({body:'# Focus heading\n\n- [ ] Read only during focus',revision:1});
    const focusChanged=vi.fn();
    render(<I18nProvider><StudioNoteEditor target={{kind:'NODE',id:810}} onFocusModeChange={focusChanged}/></I18nProvider>);
    await waitFor(()=>expect((screen.getByRole('textbox',{name:'\u7b14\u8bb0'}) as HTMLTextAreaElement).value).toContain('Focus heading'));
    for(const shortcut of [
      {key:'Unidentified',code:'Backslash',ctrlKey:true},
      {key:'\\',ctrlKey:true},
      {key:'Unidentified',code:'F11'},
      {key:'F11'},
      {key:'Unidentified',code:'KeyZ',altKey:true,shiftKey:true},
      {key:'Z',altKey:true,shiftKey:true},
      {key:'z',altKey:true},
    ]){
      fireEvent.keyDown(screen.getByRole('textbox',{name:'\u7b14\u8bb0'}),shortcut);
      await waitFor(()=>expect(document.querySelector('.studio-note-editor.is-note-focused')).not.toBeNull());
      expect(focusChanged).toHaveBeenLastCalledWith(true);
      expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(true);
      fireEvent.keyDown(document.querySelector('.wb-md-preview')!,shortcut);
      await waitFor(()=>expect(document.querySelector('.studio-note-editor.is-note-focused')).toBeNull());
      expect(focusChanged).toHaveBeenLastCalledWith(false);
    }
    fireEvent.click(screen.getByRole('button',{name:'\u5206\u680f'}));
    fireEvent.keyDown(screen.getByRole('textbox',{name:'\u7b14\u8bb0'}),{key:'F11'});
    await waitFor(()=>expect(document.querySelector('.studio-note-editor.is-note-focused')).not.toBeNull());
    fireEvent.keyDown(window,{key:'F11'});
    await waitFor(()=>expect(document.querySelector('.wb-note-surface.is-split')).not.toBeNull());
  });

  it('blocks work-note focus commands in inputs, modals and inactive views while exposing outline and shared typography', async () => {
    const focusChanged=vi.fn();
    mocks.getNote.mockResolvedValueOnce({body:'# Outline chapter\n\nParagraph',revision:1});
    const view=render(<I18nProvider><StudioNoteEditor target={{kind:'NODE',id:811}} onFocusModeChange={focusChanged}/></I18nProvider>);
    await waitFor(()=>expect((screen.getByRole('textbox',{name:'\u7b14\u8bb0'}) as HTMLTextAreaElement).value).toContain('Outline chapter'));
    fireEvent.click(screen.getByRole('button',{name:'\u6587\u5185\u67e5\u627e (Ctrl+F)'}));
    const input=screen.getByRole('textbox',{name:'\u6587\u5185\u67e5\u627e (Ctrl+F)'});
    fireEvent.keyDown(input,{key:'F11'});
    expect(document.querySelector('.studio-note-editor.is-note-focused')).toBeNull();
    const modal=document.createElement('dialog');modal.open=true;document.body.append(modal);
    fireEvent.keyDown(window,{key:'\\',code:'Backslash',ctrlKey:true});
    expect(document.querySelector('.studio-note-editor.is-note-focused')).toBeNull();modal.remove();
    fireEvent.click(screen.getByRole('button',{name:'\u76ee\u5f55\u5927\u7eb2'}));
    expect(screen.getByRole('button',{name:'Outline chapter'})).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'\u9605\u8bfb\u6392\u7248'}));
    fireEvent.change(screen.getByRole('slider',{name:'\u5b57\u53f7'}),{target:{value:'20'}});
    expect((document.querySelector('.wb-note-reading-scroll') as HTMLElement).style.getPropertyValue('--note-font-size')).toBe('20px');
    expect(JSON.parse(localStorage.getItem('m2shelf.freeNotes.reading.v1')!).typography.fontSize).toBe(20);
    view.rerender(<I18nProvider><StudioNoteEditor target={{kind:'NODE',id:811}} active={false} onFocusModeChange={focusChanged}/></I18nProvider>);
    fireEvent.keyDown(window,{key:'F11'});
    expect(document.querySelector('.studio-note-editor.is-note-focused')).toBeNull();
  });

  it('applies focus layout to work notes in the main notes tab and returns cleanly when leaving it', async () => {
    const focusChanged=vi.fn();
    render(<I18nProvider><OrganizePage roots={[]} revision={0} busy={false} onOpenTarget={vi.fn()} onError={vi.fn()} onFocusModeChange={focusChanged}/></I18nProvider>);
    await screen.findByRole('textbox',{name:'\u7b14\u8bb0'});
    fireEvent.keyDown(window,{key:'F11'});
    await waitFor(()=>expect(document.querySelector('.notes-studio.is-note-focused')).not.toBeNull());
    expect(focusChanged).toHaveBeenLastCalledWith(true);
    fireEvent.keyDown(window,{key:'2',ctrlKey:true});
    await waitFor(()=>expect(focusChanged).toHaveBeenLastCalledWith(false));
    fireEvent.keyDown(window,{key:'F11'});
    expect(document.querySelector('.notes-studio.is-note-focused')).toBeNull();
  });

  it('shares typography and native pin state when switching from work notes to folder notes', async () => {
    mocks.listFreeNotes.mockResolvedValue({directory:'X:/Synthetic/Shared',rootKey:'shared-reading',subfolders:[],items:[{relativePath:'shared.md',title:'Shared note',subfolder:'',excerpt:'Shared reading',modifiedAt:'2026-11-20T00:00:00Z',fileSize:32,revision:'1'}],total:1,truncated:false});
    mocks.readFreeNote.mockResolvedValue({rootKey:'shared-reading',relativePath:'shared.md',title:'Shared note',subfolder:'',body:'# Shared reading',revision:'1',modifiedAt:'2026-11-20T00:00:00Z',readOnly:false,encoding:'UTF-8'});
    render(<I18nProvider><OrganizePage roots={[]} revision={0} busy={false} onOpenTarget={vi.fn()} onError={vi.fn()}/></I18nProvider>);
    fireEvent.click(await screen.findByRole('option', {name: /Synthetic Film/}));
    await screen.findByRole('textbox',{name:'\u7b14\u8bb0'});
    fireEvent.click(screen.getByRole('button',{name:'\u7a97\u53e3\u7f6e\u9876'}));
    await waitFor(()=>expect(mocks.setAlwaysOnTop).toHaveBeenCalledWith(true));
    fireEvent.click(screen.getByRole('button',{name:'\u9605\u8bfb\u6392\u7248'}));
    fireEvent.change(screen.getByRole('slider',{name:'\u5b57\u53f7'}),{target:{value:'19'}});
    fireEvent.click(screen.getByRole('option', {name: /Shared note/}));
    await screen.findByRole('heading',{name:'Shared reading'});
    expect(screen.getByRole('button',{name:'\u7a97\u53e3\u7f6e\u9876'}).getAttribute('aria-pressed')).toBe('true');
    expect((document.querySelector('.wb-note-reading-scroll') as HTMLElement).style.getPropertyValue('--note-font-size')).toBe('19px');
    fireEvent.click(screen.getByRole('button',{name:'\u7a97\u53e3\u7f6e\u9876'}));
    await waitFor(()=>expect(mocks.setAlwaysOnTop).toHaveBeenLastCalledWith(false));
  });

  it('gives lightweight feedback for focus shortcuts when no work note is available', async () => {
    mocks.listWorkNotes.mockResolvedValue({items:[],total:0});
    const notice=vi.fn();window.addEventListener('m2shelf-toast',notice);
    try {
      render(<I18nProvider><OrganizePage roots={[]} revision={0} busy={false} onOpenTarget={vi.fn()} onError={vi.fn()}/></I18nProvider>);
      fireEvent.keyDown(window,{key:'F11'});
      expect(notice).toHaveBeenCalledOnce();
      expect((notice.mock.calls[0][0] as CustomEvent).detail.kind).toBe('info');
      expect(document.querySelector('.notes-studio.is-note-focused')).toBeNull();
    } finally {window.removeEventListener('m2shelf-toast',notice);}
  });

  it('avoids duplicate sidebar create buttons, redundant modal labels, and duplicate doujin book entries in picker', async () => {
    mocks.listFreeNotes.mockResolvedValue({
      directory: 'X:/Synthetic/Norms',
      rootKey: 'norms-root',
      subfolders: [],
      items: [{relativePath: 'format.md', title: 'Format Guide', subfolder: '', excerpt: 'Details', modifiedAt: '2026-11-24T00:00:00Z', fileSize: 24, revision: '1'}],
      total: 1,
      truncated: false,
    });
    mocks.readFreeNote.mockResolvedValue({
      rootKey: 'norms-root',
      relativePath: 'format.md',
      title: 'Format Guide',
      subfolder: '',
      body: '# Format Guide',
      revision: '1',
      modifiedAt: '2026-11-24T00:00:00Z',
      readOnly: false,
      encoding: 'UTF-8',
    });
    mocks.listWorkNotes.mockImplementation(async (params: {notesOnly?: boolean}) =>
      params?.notesOnly
        ? {items: [], total: 0}
        : {
            items: [
              {target: {kind: 'NODE', id: 701}, nodeId: 701, title: 'Doujin Collection A', libraryId: 2, libraryName: '本子', mediaKind: 'DOUJIN', body: '', revision: 0, updatedAt: null},
              {target: {kind: 'BOOK', id: 9001}, nodeId: 701, title: 'Doujin Collection A', libraryId: 2, libraryName: '本子', mediaKind: 'DOUJIN', body: '', revision: 0, updatedAt: null},
              {target: {kind: 'BOOK', id: 9002}, nodeId: 701, title: 'Doujin Collection A Vol.2', libraryId: 2, libraryName: '本子', mediaKind: 'DOUJIN', body: '', revision: 0, updatedAt: null},
              {target: {kind: 'BOOK', id: 9003}, nodeId: 701, title: 'Doujin Collection A', libraryId: 2, libraryName: '本子', mediaKind: 'DOUJIN', body: 'Book own note', revision: 1, updatedAt: '2026-11-24T00:00:00Z'},
            ],
            total: 4,
          },
    );

    render(<I18nProvider><OrganizePage roots={[]} revision={0} busy={false} onOpenTarget={vi.fn()} onError={vi.fn()} /></I18nProvider>);
    await screen.findByRole('heading', {name: 'Format Guide'});

    // Only one primary create button exists in the unified sidebar.
    expect(screen.getAllByRole('button', {name: '新建笔记'})).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', {name: '新建笔记'}));
    const createDialog = await screen.findByRole('dialog', {name: '新建笔记'});
    expect(within(createDialog).getByRole('textbox', {name: '新建笔记'})).toBeTruthy();
    expect(within(createDialog).getAllByText('新建笔记')).toHaveLength(1);
    expect(within(createDialog).queryByRole('button', {name: '选择作品，开始记录'})).toBeNull();
    fireEvent.click(within(createDialog).getByRole('button', {name: '取消'}));

    // Open work picker via quiet sidebar bottom CTA, check clean search field & BOOK deduplication.
    fireEvent.click(screen.getByRole('button', {name: '选择作品，开始记录'}));
    const pickerDialog = await screen.findByRole('dialog', {name: '选择作品写笔记'});
    expect(pickerDialog.querySelector('.wb-picker-search')).not.toBeNull();
    expect(pickerDialog.querySelector('.search-field.studio-search')).toBeNull();
    await within(pickerDialog).findByRole('option', {name: /Doujin Collection A Vol\.2/});
    const options = within(pickerDialog).getAllByRole('option');
    expect(options).toHaveLength(3);
  });

  it('keeps work-note Ctrl+F inside its safe Markdown preview and returns focus on Escape', async () => {
    mocks.getNote.mockResolvedValueOnce({body: '# Chapter\n\nAlpha **beta** alpha', revision: 1});
    render(<I18nProvider><StudioNoteEditor target={{kind: 'NODE', id: 808}}/></I18nProvider>);
    const textarea = await screen.findByRole('textbox', {name: '\u7b14\u8bb0'});
    await waitFor(() => expect((textarea as HTMLTextAreaElement).value).toContain('Alpha'));
    fireEvent.keyDown(textarea, {key: 'f', ctrlKey: true});
    const find = await screen.findByRole('textbox', {name: '\u6587\u5185\u67e5\u627e (Ctrl+F)'});
    fireEvent.change(find, {target: {value: 'alpha'}});
    await screen.findByText('1 / 2');
    expect(document.querySelectorAll('[data-md-match]')).toHaveLength(2);
    fireEvent.keyDown(find, {key: 'Enter'});
    expect(await screen.findByText('2 / 2')).toBeTruthy();
    fireEvent.keyDown(find, {key: 'Enter', shiftKey: true});
    expect(await screen.findByText('1 / 2')).toBeTruthy();
    fireEvent.keyDown(find, {key: 'Escape'});
    await waitFor(() => expect(screen.queryByRole('search')).toBeNull());
    expect(document.querySelectorAll('[data-md-match]')).toHaveLength(0);
  });

  it('opens NoteReferenceDrawer and inserts linked screenshot reference into work note', async () => {
    render(
      <I18nProvider>
        <OrganizePage roots={[]} revision={0} busy={false} onOpenTarget={vi.fn()} onError={vi.fn()} />
      </I18nProvider>,
    );

    const textarea = (await screen.findByRole('textbox', {name: '笔记'})) as HTMLTextAreaElement;
    await waitFor(() => expect(textarea.value).toBe('Initial work note'));

    fireEvent.click(screen.getByRole('button', {name: '关联参考'}));
    expect(await screen.findByText('Design Studio')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', {name: '插入引用'}));

    await waitFor(() => {
      expect(textarea.value).toContain('keyframe-01.png');
    });
  });

  it('supports WorkspaceFiles Flat View, Smart Views, per-file star, Space QuickLook, multi-select, and quiet fs sync', async () => {
    render(
      <I18nProvider>
        <WorkspaceFiles busy={false} active request={null} onError={vi.fn()} onOpenTarget={vi.fn()} />
      </I18nProvider>,
    );

    const scriptBtn = await screen.findByRole('button', {name: 'script.ass'});
    const psdBtn = screen.getByRole('button', {name: 'poster.psd'});

    fireEvent.click(screen.getByRole('button', {name: '标星: script.ass'}));
    await waitFor(() =>
      expect(mocks.updateWorkspaceFileMeta).toHaveBeenCalledWith(1, 'script.ass', true, '', []),
    );

    fireEvent.click(scriptBtn);
    fireEvent.keyDown(window, {key: ' '});
    expect(await screen.findByText(/Synthetic Subtitle Preview/)).toBeTruthy();
    fireEvent.keyDown(window, {key: 'Escape'});
    await waitFor(() => expect(screen.queryByText(/Synthetic Subtitle Preview/)).toBeNull());

    fireEvent.click(scriptBtn);
    fireEvent.click(psdBtn, {ctrlKey: true});
    expect(await screen.findByText('已选 2 项')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', {name: '含子文件夹'}));
    await waitFor(() => expect(mocks.workspaceEntries).toHaveBeenLastCalledWith(1, '', 'NAME', false, true));

    fireEvent.click(screen.getByRole('button', {name: '已星标文件'}));
    await waitFor(() => expect(mocks.workspaceVirtual).toHaveBeenCalledWith('STARRED', '', 'NAME', false));
    expect(await screen.findByRole('button', {name: 'final.psd'})).toBeTruthy();

    fireEvent.click(screen.getByRole('button', {name: 'Design Studio'}));
    await screen.findByRole('button', {name: 'script.ass'});
    mocks.workspaceEntries.mockResolvedValueOnce({
      folderId: 1,
      relativeDir: '',
      entries: [
        makeEntry({relativePath: 'script.ass', fileName: 'script.ass', revision: 'rev-2'}),
        makeEntry({
          relativePath: 'new-export.png',
          fileName: 'new-export.png',
          extension: 'png',
          kind: 'IMAGE',
          revision: 'rev-3',
        }),
      ],
      breadcrumbs: [{name: 'Design Studio', relativePath: ''}],
      total: 2,
      truncated: false,
    });
    await act(async () => {
      fsListeners.forEach(cb => cb({scope: 'files'}));
      await new Promise(r => setTimeout(r, 320));
    });
    expect(await screen.findByRole('button', {name: 'new-export.png'})).toBeTruthy();
  });

  it('supports ScreenshotStudio V2 filters, side-by-side comparison, context menu, and lightbox hotkeys', async () => {
    render(
      <I18nProvider>
        <ScreenshotStudio busy={false} active onError={vi.fn()} onOpenTarget={vi.fn()} />
      </I18nProvider>,
    );

    await screen.findByRole('button', {name: 'frame-a.png'});

    fireEvent.click(screen.getByRole('button', {name: '未关联'}));
    await waitFor(() =>
      expect(mocks.screenshots).toHaveBeenLastCalledWith(expect.objectContaining({unlinkedOnly: true})),
    );
    fireEvent.click(screen.getByRole('button', {name: '无标签'}));
    await waitFor(() =>
      expect(mocks.screenshots).toHaveBeenLastCalledWith(expect.objectContaining({untaggedOnly: true})),
    );

    fireEvent.click(screen.getByRole('button', {name: '多选整理'}));
    fireEvent.click(screen.getByRole('button', {name: 'frame-a.png'}));
    fireEvent.click(screen.getByRole('button', {name: 'frame-b.png'}));
    fireEvent.click(screen.getByRole('button', {name: '并排对比'}));
    expect(await screen.findByRole('dialog', {name: '双图并排对比'})).toBeTruthy();
    fireEvent.keyDown(window, {key: 'Escape'});
    await waitFor(() => expect(screen.queryByRole('dialog', {name: '双图并排对比'})).toBeNull());

    fireEvent.click(screen.getByRole('button', {name: '完成'}));
    fireEvent.click(screen.getByRole('button', {name: 'frame-a.png'}));
    await screen.findByRole('dialog', {name: 'frame-a.png'});
    fireEvent.keyDown(window, {key: 'c'});
    await waitFor(() => expect(mocks.copyScreenshotToClipboard).toHaveBeenCalledWith(1, 'srev-1'));
    fireEvent.keyDown(window, {key: 's'});
    await waitFor(() =>
      expect(mocks.updateScreenshot).toHaveBeenCalledWith(expect.objectContaining({id: 1, starred: true})),
    );
  });

  it('renders native-aligned context menu buttons directly under .context-menu and requests video thumbnails', async () => {
    mocks.workspaceEntries.mockResolvedValueOnce({
      folderId: 1,
      relativeDir: '',
      entries: [
        makeEntry({
          relativePath: 'clip.mp4',
          fileName: 'clip.mp4',
          extension: 'mp4',
          kind: 'VIDEO',
          revision: 'vrev-1',
        }),
      ],
      breadcrumbs: [{name: 'Design Studio', relativePath: ''}],
      total: 1,
      truncated: false,
    });

    render(
      <I18nProvider>
        <WorkspaceFiles busy={false} active request={null} onError={vi.fn()} onOpenTarget={vi.fn()} />
      </I18nProvider>,
    );

    const videoBtn = await screen.findByRole('button', {name: 'clip.mp4'});
    await waitFor(() => expect(mocks.readWorkspaceThumbnail).toHaveBeenCalledWith(1, 'clip.mp4', 'vrev-1'));

    fireEvent.contextMenu(videoBtn.closest('article')!);
    const menu = await screen.findByRole('menu', {name: 'clip.mp4'});
    const directButtons = Array.from(menu.children).filter(el => el.tagName === 'BUTTON');
    expect(directButtons.length).toBeGreaterThanOrEqual(5);
    expect(menu.querySelector('p')?.textContent).toBe('clip.mp4');
    expect(screen.getByRole('menuitem', {name: /用默认播放器播放/})).toBeTruthy();
  });

  it('guards WorkspaceQuickLook saves against late inspect overwrites, file switches, and failed closes', async () => {
    let finishInspect!: (v: unknown) => void;
    mocks.inspectWorkspaceFile.mockImplementationOnce(() => new Promise(resolve => { finishInspect = resolve; }));
    mocks.updateWorkspaceFileMeta.mockRejectedValueOnce(new Error('WORKSPACE_META_CONFLICT'));

    const onClose = vi.fn();
    const onMetaUpdated = vi.fn();
    const entry = makeEntry({relativePath: 'sub/shot.png', fileName: 'shot.png', extension: 'png', kind: 'IMAGE', metaUpdatedAt: 't1'});
    render(
      <I18nProvider>
        <WorkspaceQuickLook
          entry={entry}
          folderId={1}
          position={1}
          total={1}
          hasPrevious={false}
          hasNext={false}
          onPrevious={vi.fn()}
          onNext={vi.fn()}
          onClose={onClose}
          onOpenDefault={vi.fn()}
          onReveal={vi.fn()}
          onCopyPath={vi.fn()}
          onCopyImage={vi.fn()}
          onMetaUpdated={onMetaUpdated}
          onError={vi.fn()}
        />
      </I18nProvider>,
    );

    const noteArea = screen.getByPlaceholderText(/记录此文件的版本说明/) as HTMLTextAreaElement;
    fireEvent.change(noteArea, {target: {value: 'Local edit'}});

    await act(async () => {
      finishInspect({width: 800, height: 600, psd: null, starred: false, note: 'Stale server', tags: [], metaUpdatedAt: 't1'});
    });
    expect(noteArea.value).toBe('Local edit');

    fireEvent.click(screen.getByRole('button', {name: '关闭'}));
    await screen.findByText(/备注或标签尚未保存/);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', {name: '重试保存'}));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(onMetaUpdated).toHaveBeenCalledWith(expect.objectContaining({note: 'Local edit'}));
  });

  it('uses atomic screenshot star, handles compare panel retry cleanly, and prevents unmount Blob leaks', async () => {
    render(
      <I18nProvider>
        <ScreenshotStudio busy={false} active onError={vi.fn()} onOpenTarget={vi.fn()} />
      </I18nProvider>,
    );
    const frameBtn = await screen.findByRole('button', {name: 'frame-a.png'});
    const starBtn = frameBtn.closest('article')!.querySelector('.studio-card-star')!;
    fireEvent.click(starBtn);
    await waitFor(() => expect(mocks.setScreenshotStarred).toHaveBeenCalledWith(1, 'srev-1', true));
    cleanup();

    let resolveLate!: (b: ArrayBuffer) => void;
    mocks.readScreenshot
      .mockReturnValueOnce(new Promise<ArrayBuffer>(resolve => { resolveLate = resolve; }))
      .mockRejectedValueOnce(new Error('READ_FAIL'));
    const pair: [ScreenshotImage, ScreenshotImage] = [makeShot(1, 'left.png'), makeShot(2, 'right.png')];
    const view = render(
      <I18nProvider>
        <ScreenshotCompareModal pair={pair} onClose={vi.fn()} onToggleStar={vi.fn()} onError={vi.fn()} />
      </I18nProvider>,
    );
    await screen.findByText('加载图片失败');
    mocks.readScreenshot.mockResolvedValueOnce(new Uint8Array([137, 80, 78, 71]).buffer);
    fireEvent.click(screen.getByRole('button', {name: '重试'}));
    await waitFor(() => expect(screen.getByAltText('right.png')).toBeTruthy());

    view.unmount();
    const createCount = (URL.createObjectURL as ReturnType<typeof vi.fn>).mock.calls.length;
    await act(async () => {
      resolveLate(new Uint8Array([137, 80, 78, 71]).buffer);
    });
    expect((URL.createObjectURL as ReturnType<typeof vi.fn>).mock.calls.length).toBe(createCount);
  });

  it('syncs arrow-key focus and executes transactional batch star in WorkspaceFiles', async () => {
    render(
      <I18nProvider>
        <WorkspaceFiles busy={false} active request={null} onError={vi.fn()} onOpenTarget={vi.fn()} />
      </I18nProvider>,
    );
    const scriptBtn = await screen.findByRole('button', {name: 'script.ass'});
    const psdBtn = screen.getByRole('button', {name: 'poster.psd'});

    fireEvent.click(scriptBtn);
    fireEvent.keyDown(window, {key: 'ArrowDown'});
    expect(document.activeElement).toBe(psdBtn);

    fireEvent.click(scriptBtn);
    fireEvent.click(psdBtn, {ctrlKey: true});
    fireEvent.click(await screen.findByRole('button', {name: '批量标星'}));
    await waitFor(() =>
      expect(mocks.batchUpdateWorkspaceStarred).toHaveBeenCalledWith(
        [
          {folderId: 1, relativePath: 'script.ass', expectedMetaUpdatedAt: null},
          {folderId: 1, relativePath: 'poster.psd', expectedMetaUpdatedAt: null},
        ],
        true,
      ),
    );
  });

  it('filters knowledge search by source and renders free notes and starred workspace files', async () => {
    mocks.listFreeNotes.mockResolvedValueOnce({
      rootKey: 'rk',
      directory: 'X:/Synthetic/Notes',
      subfolders: [],
      total: 1,
      truncated: false,
      items: [
        {
          relativePath: 'cuts/cut-01.md',
          title: 'Cut 01 Spec',
          subfolder: 'cuts',
          excerpt: 'Target keyframe note',
          modifiedAt: '2026-11-24T00:00:00Z',
          fileSize: 24,
        },
      ],
    });
    mocks.workspaceVirtual.mockResolvedValueOnce([
      makeEntry({
        folderId: 7,
        folderAlias: 'Assets',
        relativePath: 'shots/hero.psd',
        parentDir: 'shots',
        fileName: 'hero.psd',
        extension: 'psd',
        kind: 'PSD',
        starred: true,
        note: 'Target poster',
      }),
    ]);

    const onlyWorks = await searchKnowledge('Target', true, undefined, 'works');
    expect(onlyWorks.freeNotes).toHaveLength(0);
    expect(mocks.listFreeNotes).not.toHaveBeenCalled();

    render(
      <I18nProvider>
        <SearchPage initialQuery="Target" onOpen={vi.fn()} onError={vi.fn()} coverRevision={0} />
      </I18nProvider>,
    );

    const freeNoteBtn = await screen.findByRole('button', {name: /Cut 01 Spec/});
    const starredFileBtn = await screen.findByRole('button', {name: /hero\.psd/});

    fireEvent.click(freeNoteBtn);
    expect(takeStudioLink()).toEqual({view: 'notes', freeNotePath: 'cuts/cut-01.md'});

    fireEvent.click(starredFileBtn);
    expect(takeStudioLink()).toEqual({view: 'files', folderId: 7, relativeDir: 'shots'});
  });
});
