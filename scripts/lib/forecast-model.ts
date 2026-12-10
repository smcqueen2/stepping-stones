import type { ConfigPayload, LevelPoint, RiskComponents, StateLabel } from '../../src/lib/types.ts';

type TideExtremum = LevelPoint & { type: 'high' | 'low' };
type TideSample = Omit<TideExtremum, 'value'> & { value?: unknown };

export const DEFAULT_SEMIDIURNAL_HOURS = 12.42;

export function clamp(value: number, min = 0, max = 1) {
  return Math.min(max, Math.max(min, value));
}

export function classifyState(score: number, thresholds: ConfigPayload['stateThresholds']): StateLabel {
  if (score < thresholds.likelyPassableMax) {
    return 'Likely Passable';
  }
  if (score < thresholds.cautionMax) {
    return 'Caution';
  }
  return 'Likely Unpassable';
}

export function normalizeToRange(value: number, min: number, max: number) {
  if (Number.isNaN(value) || max <= min) {
    return 0.5;
  }
  return clamp((value - min) / (max - min));
}

export function linearTrendPerHour(points: readonly LevelPoint[], parseTime: (time: string) => number = Date.parse) {
  if (!Array.isArray(points) || points.length < 2) {
    return 0;
  }

  const samples = points
    .map((p) => ({ t: parseTime(p.time) / 3600000, y: p.value }))
    .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.y));

  if (samples.length < 2) {
    return 0;
  }

  const meanX = samples.reduce((sum, p) => sum + p.t, 0) / samples.length;
  const meanY = samples.reduce((sum, p) => sum + p.y, 0) / samples.length;

  let numerator = 0;
  let denominator = 0;

  for (const sample of samples) {
    numerator += (sample.t - meanX) * (sample.y - meanY);
    denominator += (sample.t - meanX) ** 2;
  }

  return denominator === 0 ? 0 : numerator / denominator;
}

export function detectExtrema(points: readonly LevelPoint[]): TideExtremum[] {
  const extrema: TideExtremum[] = [];

  for (let i = 1; i < points.length - 1; i += 1) {
    const prev = points[i - 1].value;
    const current = points[i].value;
    const next = points[i + 1].value;

    if (current > prev && current >= next) {
      extrema.push({ type: 'high', time: points[i].time, value: current });
    }

    if (current < prev && current <= next) {
      extrema.push({ type: 'low', time: points[i].time, value: current });
    }
  }

  return extrema;
}

export function median(numbers: readonly number[]) {
  if (!numbers.length) {
    return 0;
  }

  const sorted = [...numbers].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);

  if (sorted.length % 2 === 0) {
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }

  return sorted[mid];
}

export function semidiurnalIntervalHours(extrema: readonly TideExtremum[]) {
  const highTimes = extrema.filter((e) => e.type === 'high').map((e) => Date.parse(e.time));
  const lowTimes = extrema.filter((e) => e.type === 'low').map((e) => Date.parse(e.time));

  const intervals = [highTimes, lowTimes]
    .flatMap((series) => series.slice(1).map((time, index) => (time - series[index]) / 3600000))
    .filter((hours) => hours > 8 && hours < 16);

  return intervals.length ? median(intervals) : DEFAULT_SEMIDIURNAL_HOURS;
}

/** Prepare tidal parameters once for a batch of forecast hours. */
export function createTideProjector(extrema: readonly TideSample[], fallbackMean: number, fallbackAmplitude: number) {
  const sortedExtrema = extrema.filter((point): point is TideExtremum => typeof point?.value === 'number' && Number.isFinite(point.value))
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
  if (!sortedExtrema.length) {
    return () => fallbackMean;
  }

  const reference = sortedExtrema[sortedExtrema.length - 1];
  const intervalHours = semidiurnalIntervalHours(sortedExtrema);
  const extremaValues = sortedExtrema.map((e) => e.value);
  const medianLevel = median(extremaValues);
  const mean = Number.isFinite(medianLevel) ? medianLevel : fallbackMean;
  const ampFromExtrema = (Math.max(...extremaValues) - Math.min(...extremaValues)) / 2;
  const amplitude = Number.isFinite(ampFromExtrema) && ampFromExtrema > 0 ? ampFromExtrema : fallbackAmplitude;

  const referenceTime = Date.parse(reference.time);
  return (targetTimeIso: string) => {
    const dtHours = (Date.parse(targetTimeIso) - referenceTime) / 3600000;
    const cosine = Math.cos((2 * Math.PI * dtHours) / intervalHours);
    const phase = reference.type === 'high' ? cosine : -cosine;

    return mean + amplitude * phase;
  };
}

export function riskScore(components: RiskComponents, weights: ConfigPayload['weights']) {
  return clamp(
    components.tide * weights.tide + components.river * weights.river + components.rain * weights.rain,
  );
}
