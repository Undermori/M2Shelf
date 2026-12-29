import {
  POSTER_WIDTH_DEFAULT,
  POSTER_WIDTH_MAX,
  POSTER_WIDTH_MIN,
  POSTER_WIDTH_STEP,
  usePosterGridWidth,
} from '../lib/posterDensity';
import {useI18n} from '../lib/i18n';

export function PosterDensityControl() {
  const {t} = useI18n();
  const [width, setWidth] = usePosterGridWidth();
  return (
    <div className="poster-density-control" role="group" aria-label={t('poster.density')}>
      <button
        type="button"
        className="poster-density-step"
        disabled={width <= POSTER_WIDTH_MIN}
        aria-label={t('poster.zoomOut')}
        title={t('poster.zoomOut')}
        onClick={() => setWidth(width - POSTER_WIDTH_STEP)}
      >
        −
      </button>
      <input
        type="range"
        className="poster-density-range"
        aria-label={t('poster.density')}
        min={POSTER_WIDTH_MIN}
        max={POSTER_WIDTH_MAX}
        step={4}
        value={width}
        onChange={event => setWidth(Number(event.target.value))}
        onDoubleClick={() => setWidth(POSTER_WIDTH_DEFAULT)}
      />
      <button
        type="button"
        className="poster-density-step"
        disabled={width >= POSTER_WIDTH_MAX}
        aria-label={t('poster.zoomIn')}
        title={t('poster.zoomIn')}
        onClick={() => setWidth(width + POSTER_WIDTH_STEP)}
      >
        +
      </button>
    </div>
  );
}
