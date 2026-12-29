import {useMemo} from 'react';
import {useI18n} from '../lib/i18n';
import {analyzeScriptMetrics, formatSpokenDuration} from '../lib/noteProofread';
import {DEFAULT_SPEECH_RATE_CPM} from '../lib/freeNotePreferences';
import {workbenchV2Copy} from '../lib/workbenchV2Copy';

interface NoteScriptMetricsBarProps {
  body: string;
  selectedText?: string;
  speechRateCpm?: number;
  onChangeSpeechRate?: (rate: number) => void;
}

export function NoteScriptMetricsBar({
  body,
  selectedText = '',
  speechRateCpm = DEFAULT_SPEECH_RATE_CPM,
  onChangeSpeechRate,
}: NoteScriptMetricsBarProps) {
  const {language} = useI18n();
  const v2 = workbenchV2Copy[language];
  const full = useMemo(() => analyzeScriptMetrics(body, speechRateCpm), [body, speechRateCpm]);
  const selected = useMemo(
    () => (selectedText.trim() ? analyzeScriptMetrics(selectedText, speechRateCpm) : null),
    [selectedText, speechRateCpm],
  );

  const cycleRate = () => {
    if (!onChangeSpeechRate) return;
    const presets = [240, 280, 320, 360];
    const next = presets.find(value => value > full.speechRateCpm) ?? presets[0];
    onChangeSpeechRate(next);
  };

  return (
    <span className="wb-script-metrics">
      <span title={`${v2.speechRateLabel}: ${v2.speechRateUnit.replace('{rate}', String(full.speechRateCpm))}`}>
        {v2.netWordsLabel
          .replace('{words}', full.netWords.toLocaleString())
          .replace('{time}', formatSpokenDuration(full.estimatedSeconds))}
      </span>
      {selected && selected.netWords > 0 && (
        <span className="wb-script-metrics-selected">
          {v2.selectedWordsLabel
            .replace('{words}', selected.netWords.toLocaleString())
            .replace('{time}', formatSpokenDuration(selected.estimatedSeconds))}
        </span>
      )}
      {onChangeSpeechRate && (
        <button
          type="button"
          className="wb-script-rate-chip"
          title={v2.speechRateLabel}
          onClick={cycleRate}
        >
          {v2.speechRateUnit.replace('{rate}', String(full.speechRateCpm))}
        </button>
      )}
    </span>
  );
}
