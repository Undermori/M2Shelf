// @vitest-environment jsdom
import {afterEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {I18nProvider} from './i18n';
import {ComicBookList} from '../components/ComicBookList';
import {PdfPageView} from '../components/PdfReaderCanvas';
import {PdfRenderEngine} from './pdfRenderEngine';
import {PdfPageScheduler} from './pageThumbnails';
import type {ComicBook} from '../types/comic';
import type {PDFDocumentProxy, PDFPageProxy} from 'pdfjs-dist';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('0.5.23 regression guards: CB7 badge & PdfTextOverlay pagePool lifecycle', () => {
  it('renders CB7 format label for .cb7 archives instead of hardcoding CBZ', () => {
    const books: ComicBook[] = [
      {
        id: 1,
        nodeId: 10,
        sourcePath: 'D:/Comics/Vol01.cb7',
        sourceKind: 'ZIP_ARCHIVE',
        documentFormat: null,
        displayName: 'Vol 01',
        sourceSize: 2048,
        modifiedAt: '2026-12-26T00:00:00Z',
        pageCount: 24,
        indexError: null,
        revision: 'rev-1',
        progress: null,
      },
      {
        id: 2,
        nodeId: 10,
        sourcePath: 'D:/Comics/Vol02.cbz',
        sourceKind: 'ZIP_ARCHIVE',
        documentFormat: null,
        displayName: 'Vol 02',
        sourceSize: 4096,
        modifiedAt: '2026-12-26T00:00:00Z',
        pageCount: 28,
        indexError: null,
        revision: 'rev-2',
        progress: null,
      },
    ];
    render(
      <I18nProvider>
        <ComicBookList books={books} onRead={vi.fn()} />
      </I18nProvider>,
    );
    expect(screen.getByText('CB7')).toBeTruthy();
    expect(screen.getByText('CBZ')).toBeTruthy();
  });

  it('acquires PDFPageProxy via engine.pagePool without prematurely calling page.cleanup()', async () => {
    const cleanupSpy = vi.fn();
    const fakePage = {
      getViewport: () => ({
        width: 800,
        height: 1200,
        convertToViewportPoint: (x: number, y: number) => [x, y],
      }),
      getTextContent: async () => ({
        items: [{str: 'Hello PDF', transform: [1, 0, 0, 12, 40, 80], width: 60, height: 12}],
      }),
      cleanup: cleanupSpy,
    } as unknown as PDFPageProxy;
    const fakeDoc = {
      getPage: vi.fn(async () => fakePage),
    } as unknown as PDFDocumentProxy;
    const engine = new PdfRenderEngine(fakeDoc, new PdfPageScheduler(), {
      onDimensions: vi.fn(),
      onPageRendered: vi.fn(),
      onError: vi.fn(),
    });
    const acquireSpy = vi.spyOn(engine.pagePool, 'acquire');
    const releaseSpy = vi.spyOn(engine.pagePool, 'release');

    try {
      render(
        <PdfPageView
          engine={engine}
          pdfDoc={fakeDoc}
          paperTint={false}
          ariaLabel="Page 1"
          metrics={{
            pageIndex: 0,
            cssWidth: 400,
            cssHeight: 600,
            devWidth: 400,
            devHeight: 600,
            effectiveDpr: 1,
            scale: 0.5,
            expectedRatio: 1.5,
            layoutSig: 'sig-0',
            tiles: [{key: '0:400x600:0:0x600', index: 0, cssTop: 0, cssHeight: 600, devTop: 0, devHeight: 600}],
          }}
        />,
      );
      expect(await screen.findByText('Hello PDF')).toBeTruthy();
      await waitFor(() => expect(releaseSpy).toHaveBeenCalledWith(0));
      expect(acquireSpy).toHaveBeenCalledWith(0);
      // PdfTextOverlay must never destroy a pooled page while PdfPageProxyPool owns it.
      expect(cleanupSpy).not.toHaveBeenCalled();

      // Clicking the highlight overlay button stays interactive without throwing.
      const textLayer = document.querySelector('[data-pdf-text-page="0"]');
      expect(textLayer).toBeTruthy();
      fireEvent.click(textLayer!);
    } finally {
      engine.dispose();
    }
  });
});
