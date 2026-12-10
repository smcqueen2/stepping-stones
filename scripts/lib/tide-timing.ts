import type { TideTiming } from '../../src/lib/types.ts';
import { asArray, asRecord, finiteNumber } from './provider-json.ts';

// Coastal timing guidance only. Never use these MSL heights in the NRW AOD risk model.
export function coastalTideTiming(input: unknown, generatedAt: string): TideTiming | undefined {
  const response = asRecord(input);
  const hourly = asRecord(response?.hourly);
  const units = asRecord(response?.hourly_units);
  const times = asArray(hourly?.time);
  const levels = asArray(hourly?.sea_level_height_msl);
  const latitude = response?.latitude;
  const longitude = response?.longitude;
  if (!times || !levels || times.length !== levels.length || !finiteNumber(latitude) || !finiteNumber(longitude)
      || units?.time !== 'unixtime' || units.sea_level_height_msl !== 'm') return undefined;
  const events: TideTiming['events'] = [];
  for (let i = 1; i < times.length - 1; i++) {
    const [before, value, after] = levels.slice(i - 1, i + 2);
    const [previousTime, currentTime, followingTime] = times.slice(i - 1, i + 2);
    if (!finiteNumber(before) || !finiteNumber(value) || !finiteNumber(after)
        || !finiteNumber(previousTime) || !finiteNumber(currentTime) || !finiteNumber(followingTime)) continue;
    // Do not interpolate across missing or irregular forecast steps.
    if (currentTime - previousTime !== 3600 || followingTime - currentTime !== 3600) continue;
    const type = value > before && value >= after ? 'high' : value < before && value <= after ? 'low' : undefined;
    if (!type) continue;
    const offset = .5 * (before - after) / (before - 2 * value + after);
    const time = new Date(Math.round((currentTime + offset * 3600) / 1800) * 1800000).toISOString();
    events.push({ type, time });
  }
  const first = times[0];
  const last = times.at(-1);
  if (!finiteNumber(first) || !finiteNumber(last)) return undefined;
  const from = first * 1000;
  const to = last * 1000;
  const generated = Date.parse(generatedAt);
  if (!Number.isFinite(generated) || !Number.isFinite(from) || !Number.isFinite(to)
      || from > generated || to < generated + 24 * 3600000 || events.length < 4) return undefined;
  return {
    generatedAt, source: 'Open-Meteo Marine', location: 'Ogmore coast',
    latitude, longitude,
    validFrom: new Date(from).toISOString(), validTo: new Date(to).toISOString(), events,
  };
}
