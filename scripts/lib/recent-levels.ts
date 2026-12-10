import type { LevelPoint, RecentLevels } from '../../src/lib/types.ts';
import { asArray, asRecord } from './provider-json.ts';

export type TimestampParser = (value: unknown) => number;
const parseDate: TimestampParser = value => typeof value === 'string' || value instanceof Date ? Date.parse(String(value)) : NaN;

/** Share immutable timestamp parsing within one build, never across scheduled runs. */
export function createTimestampParser(parse: TimestampParser = parseDate): TimestampParser {
  const parsed = new Map<string, number>();
  return value => {
    if (typeof value !== 'string') return parse(value);
    const cached = parsed.get(value);
    if (cached !== undefined) return cached;
    const epoch = parse(value);
    parsed.set(value, epoch);
    return epoch;
  };
}

export function gaugeSeries(response: unknown, parseTime: TimestampParser = parseDate): LevelPoint[] {
  const points: (LevelPoint & { epoch: number })[] = [];
  for (const item of asArray(asRecord(response)?.data) ?? []) {
    const point = asRecord(item);
    if (typeof point?.x !== 'string') continue;
    if (!(typeof point?.y === 'number' || typeof point?.y === 'string' && point.y.trim() !== '')) continue;
    const value = Number(point.y);
    if (!Number.isFinite(value)) continue;
    const epoch = parseTime(point.x);
    if (Number.isFinite(epoch)) points.push({ time: point.x, value, epoch });
  }
  // Parse each provider timestamp once, rather than twice per sort comparison.
  return points.sort((a, b) => a.epoch - b.epoch).map(({ time, value }) => ({ time, value }));
}

export function recentLevels(river: readonly LevelPoint[], tide: readonly LevelPoint[], generatedAt: string, parseTime: TimestampParser = parseDate): RecentLevels {
  const to = parseTime(generatedAt);
  const from = to - 12 * 3600000;
  const sample = (points: readonly LevelPoint[]) => {
    // Retain an actual reading from each ten-minute bucket; never manufacture readings.
    const buckets = new Map<number, LevelPoint & { epoch: number }>();
    for (const point of points) {
      const time = parseTime(point.time);
      if (Number.isFinite(time) && Number.isFinite(point.value) && time >= from && time <= to) {
        buckets.set(Math.floor(time / 600000), { time: point.time, value: point.value, epoch: time });
      }
    }
    return [...buckets.values()].sort((a, b) => a.epoch - b.epoch).map(({ time, value }) => ({ time, value }));
  };
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString(), river: sample(river), tide: sample(tide) };
}
