import type {CSSProperties} from 'react';

export type PresetReadingSkinId =
  | 'APP'
  | 'PAPER'
  | 'SEPIA'
  | 'SOLARIZED'
  | 'GREEN'
  | 'DUSK'
  | 'NORD'
  | 'NIGHT';

export type TextReaderTheme = PresetReadingSkinId | 'CUSTOM';

export type PdfReaderSkinId = 'ORIGINAL' | Exclude<PresetReadingSkinId, 'APP'>;

export interface ReadingSkinPalette {
  id: Exclude<PresetReadingSkinId, 'APP'>;
  scheme: 'light' | 'dark';
  bg: string;
  text: string;
  strong: string;
  muted: string;
  chromeBg: string;
  subtleBg: string;
  border: string;
  inputBg: string;
  pdfCanvasFilter?: string;
}

export const READING_SKIN_PRESETS: Record<Exclude<PresetReadingSkinId, 'APP'>, ReadingSkinPalette> = {
  PAPER: {
    id: 'PAPER',
    scheme: 'light',
    bg: '#faf8f5',
    text: '#262523',
    strong: '#181715',
    muted: '#605d57',
    chromeBg: '#f2efe9',
    subtleBg: '#eae6de',
    border: '#ded8cc',
    inputBg: '#fffdfa',
  },
  SEPIA: {
    id: 'SEPIA',
    scheme: 'light',
    bg: '#f4ecd8',
    text: '#3b2f25',
    strong: '#261d15',
    muted: '#6b5a4b',
    chromeBg: '#ebe1c9',
    subtleBg: '#e2d6ba',
    border: '#d5c6a3',
    inputBg: '#f8f2e4',
  },
  SOLARIZED: {
    id: 'SOLARIZED',
    scheme: 'light',
    bg: '#fdf6e3',
    text: '#3f4d54',
    strong: '#263339',
    muted: '#65767d',
    chromeBg: '#eee8d5',
    subtleBg: '#e6dfc9',
    border: '#d9d0b8',
    inputBg: '#fffbef',
  },
  GREEN: {
    id: 'GREEN',
    scheme: 'light',
    bg: '#dce8de',
    text: '#233127',
    strong: '#152018',
    muted: '#4d6052',
    chromeBg: '#d1dfd3',
    subtleBg: '#c5d6c8',
    border: '#b4c7b7',
    inputBg: '#e7f0e9',
  },
  DUSK: {
    id: 'DUSK',
    scheme: 'dark',
    bg: '#2b2c30',
    text: '#d4d2cc',
    strong: '#eae8e2',
    muted: '#9b9992',
    chromeBg: '#232428',
    subtleBg: '#33353b',
    border: '#41434b',
    inputBg: '#242529',
    pdfCanvasFilter: 'invert(0.84) hue-rotate(180deg) contrast(0.92)',
  },
  NORD: {
    id: 'NORD',
    scheme: 'dark',
    bg: '#2e3440',
    text: '#d8dee9',
    strong: '#eceff4',
    muted: '#9da9bc',
    chromeBg: '#272c36',
    subtleBg: '#363d4c',
    border: '#444d60',
    inputBg: '#262b35',
    pdfCanvasFilter: 'invert(0.83) hue-rotate(180deg) saturate(1.08) contrast(0.92)',
  },
  NIGHT: {
    id: 'NIGHT',
    scheme: 'dark',
    bg: '#17181a',
    text: '#bebbb4',
    strong: '#e0ddd6',
    muted: '#8d8a83',
    chromeBg: '#121315',
    subtleBg: '#202226',
    border: '#303238',
    inputBg: '#141518',
    pdfCanvasFilter: 'invert(0.91) hue-rotate(180deg) contrast(0.9)',
  },
};

export const PRESET_READING_SKIN_ORDER: readonly PresetReadingSkinId[] = [
  'APP',
  'PAPER',
  'SEPIA',
  'SOLARIZED',
  'GREEN',
  'DUSK',
  'NORD',
  'NIGHT',
];

export const TEXT_READER_THEME_ORDER: readonly TextReaderTheme[] = [
  ...PRESET_READING_SKIN_ORDER,
  'CUSTOM',
];

export const PDF_READER_SKIN_ORDER: readonly PdfReaderSkinId[] = [
  'ORIGINAL',
  'PAPER',
  'SEPIA',
  'SOLARIZED',
  'GREEN',
  'DUSK',
  'NORD',
  'NIGHT',
];

export function isPresetReadingSkinId(value: unknown): value is PresetReadingSkinId {
  return typeof value === 'string' && (PRESET_READING_SKIN_ORDER as readonly string[]).includes(value);
}

export function isPdfReaderSkinId(value: unknown): value is PdfReaderSkinId {
  return typeof value === 'string' && (PDF_READER_SKIN_ORDER as readonly string[]).includes(value);
}

function hexLuminance(hex: string): number {
  const clean = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex.slice(1) : 'f5eedf';
  const [r, g, b] = [0, 2, 4].map(offset => {
    const channel = parseInt(clean.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function readingSkinCssVars(
  skin: TextReaderTheme | PdfReaderSkinId,
  custom?: {backgroundColor: string; textColor: string},
): CSSProperties {
  if (skin === 'APP' || skin === 'ORIGINAL') return {};
  if (skin === 'CUSTOM') {
    const bg = custom?.backgroundColor ?? '#f5eedf';
    const text = custom?.textColor ?? '#302b25';
    const dark = hexLuminance(bg) < 0.25;
    return {
      colorScheme: dark ? 'dark' : 'light',
      '--reading-bg': bg,
      '--reading-text': text,
      '--reading-strong': text,
      '--reading-muted': `color-mix(in srgb, ${text} 68%, ${bg})`,
      '--reading-chrome-bg': `color-mix(in srgb, ${bg} 92%, ${dark ? '#000000' : '#ffffff'})`,
      '--reading-subtle-bg': `color-mix(in srgb, ${text} 8%, ${bg})`,
      '--reading-border': `color-mix(in srgb, ${text} 18%, ${bg})`,
      '--reading-input-bg': bg,
    } as CSSProperties;
  }
  const palette = READING_SKIN_PRESETS[skin];
  return {
    colorScheme: palette.scheme,
    '--reading-bg': palette.bg,
    '--reading-text': palette.text,
    '--reading-strong': palette.strong,
    '--reading-muted': palette.muted,
    '--reading-chrome-bg': palette.chromeBg,
    '--reading-subtle-bg': palette.subtleBg,
    '--reading-border': palette.border,
    '--reading-input-bg': palette.inputBg,
    ...(palette.pdfCanvasFilter ? {'--pdf-canvas-filter': palette.pdfCanvasFilter} : {}),
  } as CSSProperties;
}

const PDF_SKIN_KEY = 'm2shelf.pdfReader.skin.v1';
const PDF_PAGE_ADAPT_KEY = 'm2shelf.pdfReader.pageColorAdapt.v1';
export const READING_SKIN_CHANGE_EVENT = 'm2shelf:reading-skin-change';

let fallbackPdfSkin: PdfReaderSkinId = 'ORIGINAL';
let fallbackPdfPageAdapt = false;

export function loadPdfReaderSkin(): PdfReaderSkinId {
  try {
    const value = window.localStorage.getItem(PDF_SKIN_KEY);
    if (isPdfReaderSkinId(value)) {
      fallbackPdfSkin = value;
      return value;
    }
    if (value !== null) return 'ORIGINAL';
  } catch { /* Restricted storage uses in-memory session preference. */ }
  return fallbackPdfSkin;
}

export function savePdfReaderSkin(skin: PdfReaderSkinId) {
  fallbackPdfSkin = skin;
  try {
    window.localStorage.setItem(PDF_SKIN_KEY, skin);
  } catch { /* Skin preference never blocks reading. */ }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(READING_SKIN_CHANGE_EVENT));
  }
}

/** By default PDF skins only recolor surrounding chrome/backdrop so comic/art PDFs keep true colors. */
export function loadPdfPageColorAdapt(): boolean {
  try {
    const value = window.localStorage.getItem(PDF_PAGE_ADAPT_KEY);
    if (value !== null) {
      fallbackPdfPageAdapt = value === '1';
      return fallbackPdfPageAdapt;
    }
  } catch { /* Restricted storage uses in-memory session preference. */ }
  return fallbackPdfPageAdapt;
}

export function savePdfPageColorAdapt(enabled: boolean) {
  fallbackPdfPageAdapt = enabled;
  try {
    window.localStorage.setItem(PDF_PAGE_ADAPT_KEY, enabled ? '1' : '0');
  } catch { /* Never block reading. */ }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(READING_SKIN_CHANGE_EVENT));
  }
}
