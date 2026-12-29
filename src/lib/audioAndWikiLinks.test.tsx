// @vitest-environment jsdom
import {afterEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {I18nProvider} from './i18n';
import {extractWikiLinks, parseMarkdownDocument} from './markdownDoc';
import {MarkdownDocumentView} from '../components/MarkdownDocumentView';
import {MiniAudioPlayer} from '../components/MiniAudioPlayer';
import {
  audioCoverUrl,
  audioPlayer,
  audioStreamUrl,
  formatAudioSpecBadge,
  isPreviewableAudioResource,
} from './audioPlayer';
import type {ResourceFile} from '../types/media';

const mocks = vi.hoisted(() => ({
  readAudioResource: vi.fn(),
  inspectAudioTrack: vi.fn(),
  resolveAudioCue: vi.fn(),
}));
vi.mock('./api', () => ({
  api: {
    readAudioResource: mocks.readAudioResource,
    inspectAudioTrack: mocks.inspectAudioTrack,
    resolveAudioCue: mocks.resolveAudioCue,
  },
}));

afterEach(() => {
  audioPlayer.close();
  cleanup();
  vi.resetAllMocks();
});

describe('Markdown wikilinks, timestamps and CDs mini audio player', () => {
  it('parses [[work]] links and timestamps without corrupting dates or URLs and dispatches jump events', () => {
    const body = '参考 [[葬送的芙莉莲]] 第12话 [01:23:45] 和 12:34 处，发布于 2026-12-26 链接 https://example.com:8080/a';
    const doc = parseMarkdownDocument(body);
    expect(extractWikiLinks(body)).toEqual(['葬送的芙莉莲']);
    expect(doc.blocks).toHaveLength(1);

    const wikiSpy = vi.fn();
    const tsSpy = vi.fn();
    window.addEventListener('m2shelf:open-wikilink', wikiSpy);
    window.addEventListener('m2shelf:jump-timestamp', tsSpy);
    try {
      render(
        <I18nProvider>
          <MarkdownDocumentView body={body} contextNodeId={42} />
        </I18nProvider>,
      );
      fireEvent.click(screen.getByRole('button', {name: '葬送的芙莉莲'}));
      expect(wikiSpy).toHaveBeenCalledOnce();
      expect((wikiSpy.mock.calls[0][0] as CustomEvent).detail).toEqual({target: '葬送的芙莉莲'});

      fireEvent.click(screen.getByRole('button', {name: /01:23:45/}));
      expect(tsSpy).toHaveBeenCalledTimes(1);
      expect((tsSpy.mock.calls[0][0] as CustomEvent).detail).toMatchObject({seconds: 5025, nodeId: 42});

      fireEvent.click(screen.getByRole('button', {name: /12:34/}));
      expect(tsSpy).toHaveBeenCalledTimes(2);
      expect((tsSpy.mock.calls[1][0] as CustomEvent).detail).toMatchObject({seconds: 754, nodeId: 42});
    } finally {
      window.removeEventListener('m2shelf:open-wikilink', wikiSpy);
      window.removeEventListener('m2shelf:jump-timestamp', tsSpy);
    }
  });

  it('supports large Hi-Res FLAC streaming URLs, queue/lyrics drawer, and playback controls', async () => {
    mocks.readAudioResource.mockResolvedValue(new ArrayBuffer(16));
    mocks.inspectAudioTrack.mockResolvedValue({
      title: 'Main Theme (Hi-Res)',
      artist: 'Evan Call',
      album: 'Original Soundtrack',
      trackNumber: 1,
      discNumber: 1,
      durationSecs: 245,
      sampleRate: 96000,
      bitDepth: 24,
      bitrateKbps: 3120,
      channels: 2,
      codec: 'FLAC',
      fileSize: 320 * 1024 * 1024,
      hasCover: false,
      lyrics: [{time: 10, text: 'First lyric line', translation: '第一句歌词'}],
      cueTracks: [],
    });
    Object.defineProperty(URL, 'createObjectURL', {configurable: true, value: vi.fn(() => 'blob:audio-1')});
    Object.defineProperty(URL, 'revokeObjectURL', {configurable: true, value: vi.fn()});
    const listeners: Record<string, Array<() => void>> = {};
    const pauseSpy = vi.fn();
    let audioInstance: {
      currentTime: number;
      duration: number;
      paused: boolean;
      src: string;
      getAttribute: (name: string) => string | null;
    } | null = null;
    vi.stubGlobal('Audio', class {
      volume = 1;
      muted = false;
      currentTime = 0;
      duration = 245;
      paused = true;
      src = '';
      preload = 'auto';
      constructor() {
        audioInstance = this;
      }
      addEventListener(type: string, fn: () => void) {
        (listeners[type] ??= []).push(fn);
      }
      getAttribute(name: string) {
        return name === 'src' ? (this.src || null) : null;
      }
      removeAttribute(name: string) {
        if (name === 'src') this.src = '';
      }
      load() {}
      pause() {
        this.paused = true;
        pauseSpy();
      }
      play() {
        this.paused = false;
        return Promise.resolve();
      }
    });
    try {
      const largeFlac = {id: 7, extension: '.flac', fileSize: 320 * 1024 * 1024} as ResourceFile;
      const ape = {id: 8, extension: '.ape', fileSize: 1024} as ResourceFile;
      expect(isPreviewableAudioResource(largeFlac)).toBe(true);
      expect(isPreviewableAudioResource(ape)).toBe(false);
      expect(audioStreamUrl({sourceKind: 'RESOURCE', resourceFileId: 7, title: 'a', extension: '.flac'})).toBe(
        'http://m2audio.localhost/resource/7',
      );
      expect(
        audioStreamUrl({sourceKind: 'WORKSPACE', folderId: 3, relativePath: 'BGM/01 theme.flac', title: 'a', extension: 'flac'}),
      ).toBe('http://m2audio.localhost/workspace/3?p=BGM%2F01%20theme.flac');
      expect(audioCoverUrl({sourceKind: 'RESOURCE', resourceFileId: 7, title: 'a', extension: '.flac'})).toBe(
        'http://m2audio.localhost/cover/resource/7',
      );
      expect(
        formatAudioSpecBadge(
          {
            title: '', artist: '', album: '', trackNumber: null, discNumber: null,
            durationSecs: 245, sampleRate: 96000, bitDepth: 24, bitrateKbps: 3120,
            channels: 2, codec: 'FLAC', fileSize: 100, hasCover: false, lyrics: [], cueTracks: [],
          },
          'flac',
        ),
      ).toBe('FLAC · 24bit/96kHz');

      render(<I18nProvider><MiniAudioPlayer /></I18nProvider>);
      audioPlayer.playQueue(
        [
          {resourceFileId: 7, title: '01 Main Theme.flac', extension: '.flac', sourceLabel: 'OST'},
          {resourceFileId: 9, title: '02 Ending.flac', extension: '.flac', sourceLabel: 'OST'},
        ],
        0,
      );
      expect(await screen.findByText('Main Theme (Hi-Res)')).toBeTruthy();
      expect(screen.getByText('FLAC · 24bit/96kHz')).toBeTruthy();
      await waitFor(() => expect(mocks.readAudioResource).toHaveBeenCalledWith(7));

      // Open queue drawer and verify both tracks appear
      fireEvent.click(screen.getByRole('button', {name: '播放队列'}));
      expect(screen.getByText('02 Ending.flac')).toBeTruthy();

      // Switch to lyrics tab and verify synchronized lyrics line renders
      fireEvent.click(screen.getByRole('tab', {name: '歌词与详情'}));
      expect(screen.getByText('First lyric line')).toBeTruthy();
      expect(screen.getByText('第一句歌词')).toBeTruthy();

      // Toggle shuffle & repeat & mute
      fireEvent.click(screen.getByRole('button', {name: '随机播放'}));
      expect(audioPlayer.getSnapshot().shuffle).toBe(true);
      fireEvent.click(screen.getByRole('button', {name: '循环关闭'}));
      expect(audioPlayer.getSnapshot().repeatMode).toBe('all');
      fireEvent.click(screen.getByRole('button', {name: '静音'}));
      expect(audioPlayer.getSnapshot().muted).toBe(true);

      // Reset repeat/shuffle before CUE end-of-track checks
      audioPlayer.toggleShuffle();
      audioPlayer.cycleRepeatMode(); // one
      audioPlayer.cycleRepeatMode(); // off

      // Verify enqueueNext on the active track preserves queue and active index
      const t1 = {resourceFileId: 11, title: 'Track 1', extension: '.flac', cueTrackNumber: 1, cueStartSec: 0, cueEndSec: 120};
      const t2 = {resourceFileId: 12, title: 'Track 2', extension: '.flac'};
      audioPlayer.playQueue([t1, t2], 0);
      await waitFor(() => expect(audioPlayer.getSnapshot().queue[0]?.title).toBe('Track 1'));
      audioPlayer.enqueueNext(t1);
      expect(audioPlayer.getSnapshot().queue).toHaveLength(2);
      expect(audioPlayer.getSnapshot().index).toBe(0);

      // Stale playCueFile completion must not hijack a newer track selection
      let resolveOldCue!: (value: unknown) => void;
      mocks.resolveAudioCue.mockImplementationOnce(
        () => new Promise(resolve => { resolveOldCue = resolve; }),
      );
      const staleCuePromise = audioPlayer.playCueFile({sourceKind: 'RESOURCE', resourceFileId: 99}, 'Old Album');
      audioPlayer.playQueue([t2], 0);
      resolveOldCue({
        albumTitle: 'Old Album',
        albumPerformer: '',
        sourceKind: 'RESOURCE',
        resourceFileId: 99,
        folderId: null,
        relativePath: null,
        fileName: 'old.flac',
        extension: 'flac',
        fileSize: 100,
        tracks: [{trackNumber: 1, title: 'Stale Track', performer: '', startSec: 0, endSec: 60}],
      });
      await staleCuePromise;
      expect(audioPlayer.getSnapshot().queue[0].title).toBe('Track 2');

      // Finishing the final CUE track pauses the underlying HTMLAudioElement
      audioPlayer.playQueue([t1], 0);
      await waitFor(() => expect(audioPlayer.getSnapshot().queue[0].title).toBe('Track 1'));
      pauseSpy.mockClear();
      audioInstance!.paused = false;
      audioInstance!.currentTime = 119.95;
      for (const fn of listeners.timeupdate ?? []) fn();
      expect(pauseSpy).toHaveBeenCalled();
      expect(audioPlayer.getSnapshot().playing).toBe(false);

      fireEvent.click(screen.getByRole('button', {name: '关闭播放器'}));
      expect(screen.queryByText('Main Theme (Hi-Res)')).toBeNull();
      // Empty-src error after close must not surface a spurious playback error
      for (const fn of listeners.error ?? []) fn();
      expect(audioPlayer.getSnapshot().error).toBe('');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('ignores wikilinks inside fenced code blocks and inline code spans', () => {
    expect(
      extractWikiLinks('正文 [[真作品]] 与行内 `[[代码模板]]`\n```\n[[块内示例]]\n```\n[[真作品2|别名]]'),
    ).toEqual(['真作品', '真作品2']);
  });
});
