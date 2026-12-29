import {desktopAvailable} from '../lib/api';
import {useI18n, type MessageKey} from '../lib/i18n';
import {DEFAULT_NOTE_TYPOGRAPHY, DEFAULT_SPEECH_RATE_CPM, type NoteTypography} from '../lib/freeNotePreferences';
import {PRESET_READING_SKIN_ORDER, type PresetReadingSkinId} from '../lib/readingSkins';
import {workbenchV2Copy} from '../lib/workbenchV2Copy';
import {Icon, type IconName} from './Icon';
import {ReadingSkinPicker} from './ReadingSkinPicker';
import {Select} from './Select';

interface NoteReadingToolsProps {
  focused: boolean;
  onToggleFocus: () => void;
  tocOpen: boolean;
  onToggleToc: () => void;
  proofreadCount?: number;
  findOpen: boolean;
  onFind: () => void;
  skin?: PresetReadingSkinId;
  skinOpen?: boolean;
  onToggleSkin?: () => void;
  typographyOpen: boolean;
  onToggleTypography: () => void;
  alwaysOnTop: boolean;
  topBusy: boolean;
  onToggleTop: () => void;
  onEdit?: () => void;
  editDisabled?: boolean;
}

export function NoteReadingTools(props: NoteReadingToolsProps) {
  const {language} = useI18n(); const copy = workbenchV2Copy[language];
  const button = (label: string, title: string, icon: IconName, action: () => void, pressed?: boolean, disabled = false, focus = false) => <button type="button" className={`wb-note-reading-tool${focus ? ' is-focus-toggle' : ''}${pressed ? ' is-active' : ''}`} title={title} aria-label={title} aria-pressed={pressed} aria-keyshortcuts={focus ? 'Control+\\ F11 Alt+Shift+Z Alt+Z' : undefined} disabled={disabled} onClick={action}><Icon name={icon}/><span className="wb-note-tool-label">{label}</span></button>;
  return <div className="wb-note-reading-tools" role="toolbar" aria-label={copy.typography}>
    {button(copy.findInNoteLabel, copy.findInNote, 'search', props.onFind, props.findOpen)}
    <button type="button" className={`wb-note-reading-tool${props.tocOpen ? ' is-active' : ''}`} title={copy.toc} aria-label={copy.toc} aria-pressed={props.tocOpen} onClick={props.onToggleToc}><Icon name="list"/><span className="wb-note-tool-label">{copy.tocLabel}</span>{typeof props.proofreadCount === 'number' && props.proofreadCount > 0 && <span className="wb-note-badge">{props.proofreadCount}</span>}</button>
    {props.onToggleSkin && (
      <button data-note-popover-toggle type="button" className={`wb-note-reading-tool${props.skinOpen ? ' is-active' : ''}`} title={copy.readingSkin} aria-label={copy.readingSkin} aria-expanded={Boolean(props.skinOpen)} onClick={props.onToggleSkin}>
        <Icon name="palette" />
        <span className="wb-note-tool-label">{copy.skinShortLabel}</span>
      </button>
    )}
    <button data-note-popover-toggle type="button" className={`wb-note-reading-tool${props.typographyOpen ? ' is-active' : ''}`} title={copy.typography} aria-label={copy.typography} aria-expanded={props.typographyOpen} onClick={props.onToggleTypography}><Icon name="font"/><span className="wb-note-tool-label">{copy.typographyLabel}</span></button>
    {button(copy.alwaysOnTopLabel, copy.alwaysOnTop, 'pin', props.onToggleTop, props.alwaysOnTop, props.topBusy || !desktopAvailable)}
    {props.focused && props.onEdit && button(copy.editMode, copy.enterEditing, 'edit', props.onEdit, undefined, props.editDisabled)}
    {button(props.focused ? copy.exitFocusReadingLabel : copy.focusReading, props.focused ? copy.exitFocusReading : copy.focusReadingShortcut, props.focused ? 'close' : 'book', props.onToggleFocus, props.focused, false, true)}
  </div>;
}

export function NoteSkinControls({skin, onChange}: {skin: PresetReadingSkinId; onChange: (skin: PresetReadingSkinId) => void}) {
  const {language, t} = useI18n(); const copy = workbenchV2Copy[language];
  const skinOptions = PRESET_READING_SKIN_ORDER.map(id => ({id, label: t(`text.theme${id}` as MessageKey)}));
  return <div className="wb-note-skin-field"><span>{copy.readingSkin}</span><ReadingSkinPicker showLabels ariaLabel={copy.readingSkin} options={skinOptions} value={skin} onChange={onChange}/></div>;
}

export function NoteTypographyControls({typography, onChange}: {typography: NoteTypography; onChange: (patch: Partial<NoteTypography>) => void}) {
  const {language} = useI18n(); const copy = workbenchV2Copy[language];
  return <>
    <label>{copy.fontSize}<output>{typography.fontSize}px</output><input aria-label={copy.fontSize} type="range" min="13" max="22" step="1" value={typography.fontSize} onChange={event => onChange({fontSize: Number(event.target.value)})}/></label>
    <label>{copy.lineHeight}<output>{typography.lineHeight.toFixed(1)}</output><input aria-label={copy.lineHeight} type="range" min="1.5" max="2.2" step="0.1" value={typography.lineHeight} onChange={event => onChange({lineHeight: Number(event.target.value)})}/></label>
    <label>{copy.pageWidth}<Select aria-label={copy.pageWidth} value={typography.width} onChange={event => onChange({width: event.target.value as NoteTypography['width']})}><option value="720">{copy.widthComfortable}</option><option value="920">{copy.widthWide}</option><option value="full">{copy.widthFull}</option></Select></label>
    <label>{copy.speechRateLabel}<output>{copy.speechRateUnit.replace('{rate}', String(typography.speechRateCpm ?? DEFAULT_SPEECH_RATE_CPM))}</output><input aria-label={copy.speechRateLabel} type="range" min="150" max="450" step="10" value={typography.speechRateCpm ?? DEFAULT_SPEECH_RATE_CPM} onChange={event => onChange({speechRateCpm: Number(event.target.value)})}/></label>
    <button type="button" className="button secondary" onClick={() => onChange({fontSize: DEFAULT_NOTE_TYPOGRAPHY.fontSize, lineHeight: DEFAULT_NOTE_TYPOGRAPHY.lineHeight, width: DEFAULT_NOTE_TYPOGRAPHY.width})}>{copy.resetTypography}</button>
  </>;
}
