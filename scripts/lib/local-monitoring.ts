import type { LevelPoint, LocalGauge } from '../../src/lib/types.ts';
import { asArray, asRecord, type FetchJson } from './provider-json.ts';
import { createTimestampParser, gaugeSeries, recentLevels } from './recent-levels.ts';
import { linearTrendPerHour } from './forecast-model.ts';

export const LOCAL_STATIONS = {
  ewenny: { stationId: 4099, parameterId: 64, name: 'Ewenny at Keepers Lodge' },
  downstream: { stationId: 4115, parameterId: 112, name: 'Ogmore at Penybont' },
};
const base = 'https://rivers-and-seas.naturalresources.wales';

/** Reuse the existing NRW JSON transport and series parser; never substitute another station's zero. */
export async function fetchLocalGauge(spec: Pick<LocalGauge, 'stationId' | 'parameterId' | 'name'>, fetchJson: FetchJson,
  now = new Date(), parseTime = createTimestampParser()): Promise<LocalGauge> {
  const identity = { ...spec, unit: 'm', datum: 'unspecified', source: 'NRW',
    sourceUrl: `${base}/Station/${spec.stationId}` } as const;
  try {
    const station = asRecord(await fetchJson(`${base}/Station/GetData/${spec.stationId}?includeStationParameters=true`));
    const parameter = asArray(station?.parameters)?.map(asRecord).find(item => item?.id === spec.parameterId
      && item.locationId === spec.stationId && asRecord(item.typeText)?.english === 'River Level' && item.unit === 'm');
    if (station?.id !== spec.stationId || station.status !== 1 || !parameter) throw new Error('Gauge metadata unavailable');
    const loadReadings = async (hours: number) => {
      const from = new Date(now.getTime() - hours * 3600000).toISOString();
      const response = await fetchJson(`${base}/graph/getdata?parameterId=${spec.parameterId}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(now.toISOString())}`);
      const series = gaugeSeries(response, parseTime).filter(point => parseTime(point.time) <= now.getTime());
      // Duplicate timestamps are ambiguous; keep one actual reading at each instant.
      return [...new Map(series.map(point => [parseTime(point.time), point])).values()];
    };
    // The graph needs 12 hours; the unchanged trend needs the latest 32 unique readings.
    // Sparse, failed or missing short responses still use the original 48-hour range.
    let unique: LevelPoint[];
    try { unique = await loadReadings(12); } catch { unique = []; }
    if (unique.length < 32) unique = await loadReadings(48);
    const latest = unique.at(-1);
    if (!latest) throw new Error('No usable gauge readings');
    const history = recentLevels(unique, [], now.toISOString(), parseTime);
    return { ...identity, status: 'available', observedAt: latest.time, value: latest.value,
      trendMPerHour: unique.length >= 8 ? Number(linearTrendPerHour(unique.slice(-32), parseTime).toFixed(4)) : null,
      history: { from: history.from, to: history.to, points: history.river } };
  } catch {
    return { ...identity, status: 'unavailable' };
  }
}
