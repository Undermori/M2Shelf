// @vitest-environment jsdom
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {I18nProvider} from './i18n';
import {OrganizePage} from '../pages/OrganizePage';
import {resetFreeNoteSessionsForTests} from './freeNoteSessions';
import {
  buildFolderTree,
  previewNewNotePath,
  previewNewSubfolderPath,
  previewRenameNotePath,
  sanitizeNoteSegmentPreview,
} from './freeNotesTree';
import type {FreeNoteDocument, FreeNotesListing} from '../types/workspace';

const mocks = vi.hoisted(() => ({
  setAlwaysOnTop: vi.fn(),
  chooseFreeNotesDir: vi.fn(),
  listFreeNoteFolders: vi.fn(),
  addFreeNoteFolder: vi.fn(),
  removeFreeNoteFolder: vi.fn(),
  openFreeNoteFolder: vi.fn(),
  deleteFreeNoteFolder: vi.fn(),
  listFreeNotes: vi.fn(),
  readFreeNote: vi.fn(),
  createFreeNote: vi.fn(),
  createFreeNoteFolder: vi.fn(),
  saveFreeNote: vi.fn(),
  renameFreeNote: vi.fn(),
  deleteFreeNote: vi.fn(),
  revealFreeNote: vi.fn(),
  listWorkNotes: vi.fn(),
  getNote: vi.fn(),
  saveNote: vi.fn(),
  clipboardWriteText: vi.fn(),
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({setAlwaysOnTop: mocks.setAlwaysOnTop}),
}));

vi.mock('./api', () => ({
  desktopAvailable: true,
  chooseFreeNotesDirectory: mocks.chooseFreeNotesDir,
  chooseExternalMarkdownFile: vi.fn(),
  chooseWorkspaceDirectory: vi.fn(),
  chooseScreenshotDirectories: vi.fn(),
  api: {
    listFreeNoteFolders: mocks.listFreeNoteFolders,
    addFreeNoteFolder: mocks.addFreeNoteFolder,
    removeFreeNoteFolder: mocks.removeFreeNoteFolder,
    openFreeNoteFolder: mocks.openFreeNoteFolder,
    deleteFreeNoteFolder: mocks.deleteFreeNoteFolder,
    listFreeNotes: mocks.listFreeNotes,
    readFreeNote: mocks.readFreeNote,
    createFreeNote: mocks.createFreeNote,
    createFreeNoteFolder: mocks.createFreeNoteFolder,
    saveFreeNote: mocks.saveFreeNote,
    renameFreeNote: mocks.renameFreeNote,
    deleteFreeNote: mocks.deleteFreeNote,
    revealFreeNote: mocks.revealFreeNote,
    openFreeNotesDirectory: vi.fn(),
    setFreeNotesDirectory: vi.fn(),
    getFreeNotesDirectory: vi.fn().mockResolvedValue(null),
    readExternalMarkdownFile: vi.fn(),
    readFreeNoteAsset: vi.fn(),
    listWorkNotes: mocks.listWorkNotes,
    getNote: mocks.getNote,
    saveNote: mocks.saveNote,
    targetWorkbenchLinks: vi.fn().mockResolvedValue({
      screenshotCount: 0,
      screenshots: [],
      workspaceFolders: [],
      noteLength: 0,
    }),
    onWorkbenchFsChanged: vi.fn(async () => () => {}),
    setWorkbenchWatchActive: vi.fn().mockResolvedValue(undefined),
    screenshotFolders: vi.fn().mockResolvedValue([]),
    screenshots: vi.fn().mockResolvedValue({items: [], total: 0}),
  },
}));

describe('freeNotesTree path helpers', () => {
  it('builds nested trees and generates accurate cross-separator path previews', () => {
    const listing: FreeNotesListing = {
      rootKey: 'r1',
      directory: 'D:\\Notes\\Studio',
      name: 'Studio',
      subfolders: ['drafts', 'drafts/2026', 'empty-dir'],
      items: [
        {
          relativePath: 'root-note.md',
          title: 'root-note',
          subfolder: '',
          excerpt: 'Root',
          modifiedAt: '2026-11-24T00:00:00Z',
          fileSize: 12,
          revision: '1',
        },
        {
          relativePath: 'drafts/2026/script.md',
          title: 'script',
          subfolder: 'drafts/2026',
          excerpt: 'Script',
          modifiedAt: '2026-11-24T00:00:00Z',
          fileSize: 24,
          revision: '2',
        },
      ],
      total: 2,
      truncated: false,
      unavailable: false,
    };

    const tree = buildFolderTree(listing);
    expect(tree.totalNotes).toBe(2);
    expect(tree.rootNotes).toHaveLength(1);
    expect(tree.children.map(c => c.name)).toEqual(['drafts', 'empty-dir']);
    expect(tree.children[0].totalNotes).toBe(1);
    expect(tree.children[0].totalSubfolders).toBe(1);
    expect(tree.children[0].children[0].path).toBe('drafts/2026');

    expect(previewNewNotePath('D:\\Notes\\Studio', 'drafts/2026', '角色分析.md')).toBe(
      'D:\\Notes\\Studio\\drafts\\2026\\角色分析.md',
    );
    expect(previewNewSubfolderPath('D:\\Notes\\Studio', 'drafts', '分镜')).toBe(
      'D:\\Notes\\Studio\\drafts\\分镜',
    );
    expect(previewRenameNotePath('X:/Synthetic/Studio', 'drafts/old.md', 'new-name')).toBe(
      'X:/Synthetic/Studio/drafts/new-name.md',
    );
    expect(sanitizeNoteSegmentPreview('CON').valid).toBe(false);
    expect(sanitizeNoteSegmentPreview('bad:name').valid).toBe(false);
    expect(sanitizeNoteSegmentPreview('正常标题').valid).toBe(true);
  });
});

describe('UnifiedNotesStudio multi-folder management, path guidance, and deletion', () => {
  let foldersState: FreeNotesListing[];
  let docsMap: Map<string, FreeNoteDocument>;

  beforeEach(() => {
    const storage = new Map<string, string>();
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => {
          storage.set(key, String(value));
        },
        removeItem: (key: string) => {
          storage.delete(key);
        },
        clear: () => {
          storage.clear();
        },
      },
    });
    vi.clearAllMocks();
    resetFreeNoteSessionsForTests();
    mocks.setAlwaysOnTop.mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {writeText: mocks.clipboardWriteText.mockResolvedValue(undefined)},
    });

    foldersState = [
      {
        rootKey: 'root-studio',
        directory: 'X:/Synthetic/Studio',
        name: 'Studio',
        subfolders: ['drafts'],
        items: [
          {
            relativePath: 'drafts/alpha.md',
            title: 'alpha',
            subfolder: 'drafts',
            excerpt: 'Alpha excerpt',
            modifiedAt: '2026-11-24T10:00:00Z',
            fileSize: 40,
            revision: 'rev-a',
          },
        ],
        total: 1,
        truncated: false,
        unavailable: false,
      },
    ];

    docsMap = new Map([
      [
        'root-studio::drafts/alpha.md',
        {
          rootKey: 'root-studio',
          readOnly: false,
          encoding: 'UTF-8',
          relativePath: 'drafts/alpha.md',
          title: 'alpha',
          subfolder: 'drafts',
          body: '# Alpha\n\nContent',
          modifiedAt: '2026-11-24T10:00:00Z',
          revision: 'rev-a',
        },
      ],
    ]);

    mocks.listFreeNoteFolders.mockImplementation(async () => foldersState.map(f => ({...f, items: [...f.items], subfolders: [...f.subfolders]})));
    mocks.readFreeNote.mockImplementation(async (rel: string, rootKey: string) => {
      const found = docsMap.get(`${rootKey}::${rel}`);
      if (!found) throw new Error('FREE_NOTE_NOT_FOUND');
      return {...found};
    });
    mocks.addFreeNoteFolder.mockImplementation(async (dir: string) => {
      const name = dir.split(/[/\\]/).filter(Boolean).pop() ?? dir;
      const rootKey = `root-${name.toLowerCase()}`;
      foldersState.push({
        rootKey,
        directory: dir,
        name,
        subfolders: [],
        items: [],
        total: 0,
        truncated: false,
        unavailable: false,
      });
      return {rootKey, directory: dir, name};
    });
    mocks.removeFreeNoteFolder.mockImplementation(async (rootKey: string) => {
      foldersState = foldersState.filter(f => f.rootKey !== rootKey);
    });
    mocks.createFreeNote.mockImplementation(async (sub: string, title: string, body: string, rootKey: string) => {
      const rel = sub ? `${sub}/${title}.md` : `${title}.md`;
      const created: FreeNoteDocument = {
        rootKey,
        readOnly: false,
        encoding: 'UTF-8',
        relativePath: rel,
        title,
        subfolder: sub,
        body,
        modifiedAt: '2026-11-24T12:00:00Z',
        revision: 'rev-new',
      };
      docsMap.set(`${rootKey}::${rel}`, created);
      const folder = foldersState.find(f => f.rootKey === rootKey);
      if (folder) {
        folder.items.unshift({
          relativePath: rel,
          title,
          subfolder: sub,
          excerpt: body,
          modifiedAt: created.modifiedAt,
          fileSize: body.length,
          revision: created.revision,
        });
        folder.total = folder.items.length;
      }
      return created;
    });
    mocks.deleteFreeNote.mockImplementation(async (rel: string, _rev: string, rootKey: string) => {
      docsMap.delete(`${rootKey}::${rel}`);
      const folder = foldersState.find(f => f.rootKey === rootKey);
      if (folder) {
        folder.items = folder.items.filter(i => i.relativePath !== rel);
        folder.total = folder.items.length;
      }
    });
    mocks.deleteFreeNoteFolder.mockImplementation(async (sub: string, rootKey: string) => {
      const folder = foldersState.find(f => f.rootKey === rootKey);
      if (folder) {
        folder.subfolders = folder.subfolders.filter(s => s !== sub && !s.startsWith(`${sub}/`));
        folder.items = folder.items.filter(i => i.subfolder !== sub && !i.subfolder.startsWith(`${sub}/`));
        folder.total = folder.items.length;
      }
    });
    mocks.listWorkNotes.mockResolvedValue({
      items: [
        {
          target: {kind: 'NODE', id: 20},
          nodeId: 20,
          title: 'Work Sample',
          libraryId: 1,
          libraryName: 'Anime',
          mediaKind: 'ANIMATION',
          body: 'Sample work note body',
          revision: 1,
          updatedAt: '2026-11-24T09:00:00Z',
        },
      ],
      total: 1,
    });
    mocks.getNote.mockResolvedValue({body: 'Sample work note body', revision: 1});
    mocks.saveNote.mockImplementation(async (_t, body: string, rev: number) => ({body, revision: rev + 1}));
  });

  afterEach(() => {
    cleanup();
    resetFreeNoteSessionsForTests();
  });

  it('adds and removes local folders without deleting disk files, previews target creation paths, and supports sidebar deletions', async () => {
    render(
      <I18nProvider>
        <OrganizePage roots={[]} revision={0} busy={false} onOpenTarget={vi.fn()} onError={vi.fn()} />
      </I18nProvider>,
    );

    // Wait for initial folder tree and editor breadcrumb
    await screen.findByRole('heading', {name: 'Alpha'});
    const breadcrumbNav = screen.getByRole('navigation', {name: '笔记路径'});
    expect(breadcrumbNav.textContent).toContain('Studio');
    expect(breadcrumbNav.textContent).toContain('drafts');
    expect(breadcrumbNav.textContent).toContain('alpha.md');

    // Add a second local folder
    mocks.chooseFreeNotesDir.mockResolvedValueOnce('X:/Synthetic/Ideas');
    fireEvent.click(screen.getByRole('button', {name: '添加本地文件夹'}));
    await waitFor(() => expect(mocks.addFreeNoteFolder).toHaveBeenCalledWith('X:/Synthetic/Ideas'));
    await screen.findByRole('button', {name: '更多操作: Ideas'});

    // Verify noisy counts, redundant folder/remove/trash row buttons are hidden, and active view marker is set
    expect(document.querySelector('.studio-page[data-active-view="notes"]')).toBeTruthy();
    expect(document.querySelectorAll('.wb-tree-count').length).toBe(0);
    expect(screen.queryByRole('button', {name: '移除文件夹: Ideas'})).toBeNull();
    expect(screen.queryByRole('button', {name: '在此新建子文件夹: Studio'})).toBeNull();
    expect(screen.queryByRole('button', {name: '在此新建子文件夹: drafts'})).toBeNull();
    expect(screen.queryByRole('button', {name: '删除子文件夹: drafts'})).toBeNull();
    expect(screen.queryByRole('button', {name: '删除笔记: alpha'})).toBeNull();
    expect(screen.queryByRole('button', {name: '清空作品笔记: Work Sample'})).toBeNull();

    // Open New Note directly from subfolder quick button and verify live target path preview + duplicate guard
    fireEvent.click(screen.getByRole('button', {name: '在此新建笔记: drafts'}));
    const createDialog = await screen.findByRole('dialog', {name: '新建笔记'});
    const titleInput = within(createDialog).getByRole('textbox', {name: '新建笔记'});
    fireEvent.change(titleInput, {target: {value: 'alpha'}});
    expect(within(createDialog).getByText('该目录下已存在同名笔记')).toBeTruthy();
    expect(within(createDialog).getByRole('button', {name: '创建'}).hasAttribute('disabled')).toBe(true);

    fireEvent.change(titleInput, {target: {value: 'outline'}});
    expect(within(createDialog).getByText('X:/Synthetic/Studio/drafts/outline.md')).toBeTruthy();
    fireEvent.click(within(createDialog).getByRole('button', {name: '创建'}));
    await waitFor(() =>
      expect(mocks.createFreeNote).toHaveBeenCalledWith('drafts', 'outline', '# outline\n\n', 'root-studio'),
    );

    // Delete a note from sidebar more-actions menu and verify full disk path is shown in confirmation dialog
    fireEvent.click(screen.getByRole('button', {name: '更多操作: alpha'}));
    fireEvent.click(await screen.findByRole('menuitem', {name: '删除笔记'}));
    const deleteNoteDialog = await screen.findByRole('dialog', {name: '删除笔记'});
    expect(deleteNoteDialog.textContent).toContain('X:/Synthetic/Studio/drafts/alpha.md');
    fireEvent.click(within(deleteNoteDialog).getByRole('button', {name: '删除笔记'}));
    await waitFor(() =>
      expect(mocks.deleteFreeNote).toHaveBeenCalledWith('drafts/alpha.md', 'rev-a', 'root-studio'),
    );

    // Delete a subfolder from sidebar more-actions menu and confirm non-empty deletion
    fireEvent.click(screen.getByRole('button', {name: '更多操作: drafts'}));
    fireEvent.click(await screen.findByRole('menuitem', {name: '删除子文件夹'}));
    const deleteSubDialog = await screen.findByRole('dialog', {name: '删除子文件夹'});
    expect(deleteSubDialog.textContent).toContain('X:/Synthetic/Studio/drafts');
    fireEvent.click(within(deleteSubDialog).getByRole('button', {name: '删除子文件夹'}));
    await waitFor(() =>
      expect(mocks.deleteFreeNoteFolder).toHaveBeenCalledWith('drafts', 'root-studio', true),
    );

    // Remove second local folder (unlink only) from sidebar more-actions menu
    fireEvent.click(screen.getByRole('button', {name: '更多操作: Ideas'}));
    fireEvent.click(await screen.findByRole('menuitem', {name: '移除文件夹'}));
    const removeFolderDialog = await screen.findByRole('dialog', {name: '移除本地笔记文件夹'});
    expect(removeFolderDialog.textContent).toContain('不会删除您电脑磁盘中的任何文件或文件夹');
    expect(removeFolderDialog.textContent).toContain('X:/Synthetic/Ideas');
    fireEvent.click(within(removeFolderDialog).getByRole('button', {name: '移除文件夹'}));
    await waitFor(() => expect(mocks.removeFreeNoteFolder).toHaveBeenCalledWith('root-ideas'));

    // Clear work note from sidebar more-actions menu
    fireEvent.click(screen.getByRole('button', {name: '更多操作: Work Sample'}));
    fireEvent.click(await screen.findByRole('menuitem', {name: '清空作品笔记'}));
    const clearWorkDialog = await screen.findByRole('dialog', {name: '清空作品笔记'});
    fireEvent.click(within(clearWorkDialog).getByRole('button', {name: '清空作品笔记'}));
    await waitFor(() => expect(mocks.saveNote).toHaveBeenCalledWith({kind: 'NODE', id: 20}, '', 1));
  });

  it('keeps data-active-view scoped to the active workbench view and clears it when inactive', async () => {
    const view = render(
      <I18nProvider>
        <OrganizePage active roots={[]} revision={0} busy={false} onOpenTarget={vi.fn()} onError={vi.fn()} />
      </I18nProvider>,
    );

    const section = await waitFor(() => document.querySelector('.studio-page'));
    expect(section?.getAttribute('data-active-view')).toBe('notes');

    fireEvent.click(screen.getByRole('tab', {name: '截图画廊'}));
    await waitFor(() => expect(section?.getAttribute('data-active-view')).toBe('gallery'));

    view.rerender(
      <I18nProvider>
        <OrganizePage active={false} roots={[]} revision={0} busy={false} onOpenTarget={vi.fn()} onError={vi.fn()} />
      </I18nProvider>,
    );
    expect(section?.hasAttribute('data-active-view')).toBe(false);

    view.rerender(
      <I18nProvider>
        <OrganizePage active roots={[]} revision={0} busy={false} onOpenTarget={vi.fn()} onError={vi.fn()} />
      </I18nProvider>,
    );
    expect(section?.getAttribute('data-active-view')).toBe('gallery');
  });
});
