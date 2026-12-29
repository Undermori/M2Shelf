// @vitest-environment jsdom
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import {I18nProvider} from './i18n';
import {NoteReadingTools, NoteSkinControls, NoteTypographyControls} from '../components/NoteReadingToolbar';
import {DEFAULT_NOTE_TYPOGRAPHY, loadFreeNotePreferences, saveFreeNotePreferences} from './freeNotePreferences';
import {
  PRESET_READING_SKIN_ORDER,
  READING_SKIN_PRESETS,
  loadPdfPageColorAdapt,
  loadPdfReaderSkin,
  readingSkinCssVars,
  savePdfPageColorAdapt,
  savePdfReaderSkin,
} from './readingSkins';

const memoryStorage = () => {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, String(value)); },
    removeItem: (key: string) => { store.delete(key); },
    clear: () => { store.clear(); },
    key: (index: number) => [...store.keys()][index] ?? null,
    get length() { return store.size; },
  } as Storage;
};

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
});

afterEach(() => {
  cleanup();
  window.localStorage?.clear?.();
  vi.unstubAllGlobals();
});

describe('reading skin presets and preferences', () => {
  it('provides css variables for every preset skin and falls back cleanly for neutral/invalid values', () => {
    for (const id of PRESET_READING_SKIN_ORDER) {
      const vars = readingSkinCssVars(id) as Record<string, string>;
      if (id === 'APP') {
        expect(Object.keys(vars)).toHaveLength(0);
      } else {
        expect(vars['--reading-bg']).toBe(READING_SKIN_PRESETS[id].bg);
        expect(vars['--reading-text']).toBe(READING_SKIN_PRESETS[id].text);
        expect(vars.colorScheme).toBe(READING_SKIN_PRESETS[id].scheme);
      }
    }
    window.localStorage.setItem('m2shelf.pdfReader.skin.v1', 'INVALID_SKIN');
    expect(loadPdfReaderSkin()).toBe('ORIGINAL');
    savePdfReaderSkin('DUSK');
    expect(loadPdfReaderSkin()).toBe('DUSK');
    expect(loadPdfPageColorAdapt()).toBe(false);
    savePdfPageColorAdapt(true);
    expect(loadPdfPageColorAdapt()).toBe(true);
    savePdfPageColorAdapt(false);
    expect(loadPdfPageColorAdapt()).toBe(false);
  });

  it('keeps NoteTypographyControls skin-free and preserves the selected skin on typography reset', () => {
    const base = loadFreeNotePreferences();
    expect(base.typography.skin).toBe('APP');
    saveFreeNotePreferences({...base, typography: {...base.typography, skin: 'NORD'}});
    expect(loadFreeNotePreferences().typography.skin).toBe('NORD');

    const onChange = vi.fn();
    render(
      <I18nProvider>
        <NoteTypographyControls typography={{...DEFAULT_NOTE_TYPOGRAPHY, skin: 'NORD'}} onChange={onChange} />
      </I18nProvider>,
    );
    expect(screen.queryByRole('radiogroup', {name: '阅读皮肤'})).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: '重置排版'}));
    expect(onChange).toHaveBeenCalledWith({
      fontSize: DEFAULT_NOTE_TYPOGRAPHY.fontSize,
      lineHeight: DEFAULT_NOTE_TYPOGRAPHY.lineHeight,
      width: DEFAULT_NOTE_TYPOGRAPHY.width,
    });
  });

  it('exposes a first-level skin trigger in NoteReadingTools and renders named swatches in NoteSkinControls', () => {
    const onToggleSkin = vi.fn();
    const onChange = vi.fn();
    render(
      <I18nProvider>
        <NoteReadingTools
          focused={false}
          onToggleFocus={vi.fn()}
          tocOpen={false}
          onToggleToc={vi.fn()}
          findOpen={false}
          onFind={vi.fn()}
          skin="SEPIA"
          skinOpen={false}
          onToggleSkin={onToggleSkin}
          typographyOpen={false}
          onToggleTypography={vi.fn()}
          alwaysOnTop={false}
          topBusy={false}
          onToggleTop={vi.fn()}
        />
        <NoteSkinControls skin="SEPIA" onChange={onChange} />
      </I18nProvider>,
    );
    fireEvent.click(screen.getByRole('button', {name: '阅读皮肤'}));
    expect(onToggleSkin).toHaveBeenCalledOnce();
    expect(screen.getByRole('radio', {name: '羊皮暖棕'}).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('radio', {name: '柔光白纸'}));
    expect(onChange).toHaveBeenCalledWith('PAPER');
  });
});
