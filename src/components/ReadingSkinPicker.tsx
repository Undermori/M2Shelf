import type {CSSProperties} from 'react';
import {
  READING_SKIN_PRESETS,
  type PdfReaderSkinId,
  type PresetReadingSkinId,
  type TextReaderTheme,
} from '../lib/readingSkins';

export interface ReadingSkinOption<T extends string> {
  id: T;
  label: string;
}

export function ReadingSkinPicker<T extends TextReaderTheme | PdfReaderSkinId>({
  ariaLabel,
  options,
  value,
  onChange,
  customColors,
  showLabels = false,
}: {
  ariaLabel: string;
  options: readonly ReadingSkinOption<T>[];
  value: T;
  onChange: (next: T) => void;
  customColors?: {backgroundColor: string; textColor: string};
  showLabels?: boolean;
}) {
  return (
    <div className={`reading-skin-swatches${showLabels ? ' has-labels' : ''}`} role="radiogroup" aria-label={ariaLabel}>
      {options.map(option => {
        const preset =
          option.id !== 'APP' && option.id !== 'ORIGINAL' && option.id !== 'CUSTOM'
            ? READING_SKIN_PRESETS[option.id as Exclude<PresetReadingSkinId, 'APP'>]
            : null;
        const swatchStyle: CSSProperties | undefined = preset
          ? ({'--swatch-bg': preset.bg, '--swatch-text': preset.text, '--swatch-border': preset.border} as CSSProperties)
          : option.id === 'CUSTOM' && customColors
            ? ({
                '--swatch-bg': customColors.backgroundColor,
                '--swatch-text': customColors.textColor,
              } as CSSProperties)
            : undefined;
        const active = value === option.id;
        return (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={option.label}
            title={option.label}
            data-skin-id={option.id}
            className={`reading-skin-swatch${active ? ' is-active' : ''}${option.id === 'APP' || option.id === 'ORIGINAL' ? ' is-neutral' : ''}`}
            style={swatchStyle}
            onClick={() => onChange(option.id)}
          >
            <span className="reading-skin-sample" aria-hidden="true">Aa</span>
            {showLabels && <small className="reading-skin-name" aria-hidden="true">{option.label}</small>}
          </button>
        );
      })}
    </div>
  );
}
