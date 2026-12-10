import type { ConfigPayload, ForecastPayload, LevelPoint, LivePayload, SourceStation, StateLabel } from '../../src/lib/types.ts';
import { asArray, asRecord, type FetchJson, type ProviderFetch } from './provider-json.ts';
import {
  classifyState,
  clamp,
  detectExtrema,
  linearTrendPerHour,
  normalizeToRange,
  createTideProjector,
  riskScore,
} from './forecast-model.ts';
import { loadPreferredTideStation } from './station-selection.ts';
import { projectRiverReading, rainfallWindow } from './forecast-window.ts';
import { coastalTideTiming } from './tide-timing.ts';
import { createTimestampParser, gaugeSeries, recentLevels, type TimestampParser } from './recent-levels.ts';

interface ModelGaugeSpec {
  stationId: number;
  parameterId: number;
  measurement: string;
  unit: string;
}

interface ModelOptions {
  config: ConfigPayload;
  now?: Date;
  fetcher?: ProviderFetch;
}

export interface ModelData {
  live: LivePayload;
  forecast: ForecastPayload;
}

const NRW_BASE = 'https://rivers-and-seas.naturalresources.wales';
const OPEN_METEO_BASE = 'https://api.open-meteo.com/v1/forecast';

const STATIONS = {
  river: { stationId: 4083, parameterId: 110, measurement: 'River Level', unit: 'm' },
  tideCandidates: [
    { stationId: 72839, parameterId: 10254, priority: 0 },
    { stationId: 72639, parameterId: 10245, priority: 1 },
    { stationId: 72439, parameterId: 10249, priority: 2 },
  ],
};

const RAIN_LOCATION = {
  latitude: 51.4759,
  longitude: -3.6206,
};

async function requestJson(url: string, fetcher: ProviderFetch): Promise<unknown> {
  const response = await fetcher(url, {
    signal: AbortSignal.timeout(15000),
    headers: {
      'User-Agent': 'stepping-stones-data-generator/1.1',
      Accept: 'application/json',
    },
  });

  if (!response.ok) {
    throw new Error(`Request failed (${response.status}) for ${url}`);
  }

  return response.json();
}

async function readModelGauge<T extends ModelGaugeSpec>(spec: T, fetchJson: FetchJson, from: Date, now: Date, parseTime: TimestampParser) {
  const { stationId, parameterId, measurement, unit } = spec;
  const earliest = from.getTime();
  const runTime = now.getTime();
  try {
    const station = asRecord(await fetchJson(`${NRW_BASE}/Station/GetData/${stationId}?includeStationParameters=true`));
    if (station?.id !== stationId) return undefined;
    const parameter = asArray(station.parameters)?.map(asRecord).find(item => item?.id === parameterId && item.locationId === stationId
      && asRecord(item.typeText)?.english === measurement && item.unit === unit);
    const reportedAt = parseTime(parameter?.latestTime);
    if (!Number.isFinite(reportedAt) || reportedAt > runTime) return undefined;

    const query = new URLSearchParams({ parameterId: String(parameterId), from: from.toISOString(), to: now.toISOString() });
    const response = await fetchJson(`${NRW_BASE}/graph/getdata?${query}`);
    const observations = new Map<number, LevelPoint>();
    for (const point of gaugeSeries(response, parseTime)) {
      const time = parseTime(point.time);
      if (time >= earliest && time <= runTime) observations.set(time, point);
    }
    if (observations.size < 8) return undefined;
    const series = [...observations.values()];
    const title = asRecord(station.title)?.english;
    return {
      ...spec,
      stationTitle: typeof title === 'string' && title.trim() ? title : `Station ${stationId}`,
      latestTime: series[series.length - 1].time,
      series,
    };
  } catch {
    return undefined;
  }
}

function formatReason(state: StateLabel) {
  if (state === 'Likely Passable') {
    return 'Model currently indicates lower risk, but crossing can still change quickly.';
  }

  if (state === 'Caution') {
    return 'Mixed conditions suggest greater care is needed before attempting to cross.';
  }

  return 'Model indicates higher likelihood that stones may be submerged or difficult to cross.';
}

function rainInfluence(rainfallMm: number, probabilityPct: number, mmForHighRisk: number) {
  return clamp((rainfallMm / mmForHighRisk) * 0.7 + (probabilityPct / 100) * 0.3);
}

export async function buildModelData({ config, now = new Date(), fetcher = fetch }: ModelOptions): Promise<ModelData> {
  const parseTime = createTimestampParser(value => typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ? Date.parse(value) : NaN);
  const fetchJson: FetchJson = url => requestJson(url, fetcher);
  const generatedAt = now.toISOString();
  const from = new Date(now.getTime() - 48 * 3_600_000);
  const staleAfterMinutes = config.freshness.staleAfterMinutes;
  const loadGauge = <T extends ModelGaugeSpec>(spec: T) => readModelGauge(spec, fetchJson, from, now, parseTime);
  const [river, selectedTide] = await Promise.all([
    loadGauge(STATIONS.river),
    loadPreferredTideStation(STATIONS.tideCandidates, candidate => loadGauge({ ...candidate, measurement: 'Tide Level', unit: 'mAOD' }),
      staleAfterMinutes, generatedAt),
  ]);
  const tide = selectedTide?.station;
  const riverSeries = river?.series ?? [];
  const tideSeries = tide?.series ?? [];
  const riverLatest = riverSeries.at(-1);
  const tideLatest = tideSeries.at(-1);
  const riverTrend = linearTrendPerHour(riverSeries.slice(-32), parseTime);
  const tideTrend = linearTrendPerHour(tideSeries.slice(-32), parseTime);

  const observed = [riverLatest?.time, tideLatest?.time].filter(time => time !== undefined).sort((a, b) => parseTime(a) - parseTime(b));
  const oldestObservationAt = observed[0] ?? null;
  const latestObservationAt = observed.at(-1) ?? null;
  const age = oldestObservationAt ? (now.getTime() - parseTime(oldestObservationAt)) / 60_000 : null;
  const freshness = {
    generatedAt,
    latestObservationAt,
    oldestObservationAt,
    ageMinutes: age === null ? null : Math.round(age),
    stale: age !== null && age > staleAfterMinutes,
    staleReason: selectedTide?.reason,
  };

  let tideTiming;
  try {
    // Offshore Ogmore grid cell, not the inland stones. Separate from the regional NRW risk model.
    const marine = await fetchJson('https://marine-api.open-meteo.com/v1/marine?latitude=51.461&longitude=-3.631&hourly=sea_level_height_msl&past_days=1&forecast_days=3&timezone=GMT&timeformat=unixtime&cell_selection=sea');
    tideTiming = coastalTideTiming(marine, generatedAt);
    if (!tideTiming) console.warn('Coastal tide timings unavailable: incomplete marine forecast.');
  } catch (error) {
    console.warn('Coastal tide timings unavailable; retaining river/gauge forecast.', error);
  }

  const sourceStations: SourceStation[] = [];
  for (const [role, station] of [['river', river], ['tide', tide]] as const) {
    if (!station) continue;
    const { stationId, stationTitle, parameterId } = station;
    sourceStations.push({ role, stationId, stationTitle, parameterId, source: 'NRW' });
  }
  const live = { generatedAt, tideTiming, recentLevels: recentLevels(riverSeries, tideSeries, generatedAt, parseTime), sourceStations, freshness };
  const readings = {
    riverLevelM: riverLatest ? Number(riverLatest.value.toFixed(3)) : null,
    riverTrendMPerHour: riverLatest ? Number(riverTrend.toFixed(4)) : null,
    tideLevelMAOD: tideLatest ? Number(tideLatest.value.toFixed(3)) : null,
    tideTrendMPerHour: tideLatest ? Number(tideTrend.toFixed(4)) : null,
  };
  const unavailable = (unavailableReason: 'gauges' | 'rainfall', reason: string): ModelData => ({
    live: { ...live, current: { ...readings, riskScore: null, state: null, unavailableReason, reason } },
    forecast: { generatedAt, horizonHours: 0, hours: [] },
  });
  if (!riverLatest || !tideLatest) {
    console.warn('Model gauge readings unavailable. Publishing available readings and tide timings.');
    return unavailable('gauges', 'River or tide gauge data is unavailable.');
  }
  if (freshness.stale) return unavailable('gauges', 'River or tide gauge readings are out of date.');

  let hourlyWindow;
  try {
    const rainResponse = await fetchJson(
      `${OPEN_METEO_BASE}?latitude=${RAIN_LOCATION.latitude}&longitude=${RAIN_LOCATION.longitude}&hourly=precipitation_probability,precipitation,rain&forecast_days=2&timezone=UTC`,
    );

    hourlyWindow = rainfallWindow(asRecord(rainResponse)?.hourly, now);
  } catch {
    console.warn('Rainfall forecast unavailable. Publishing gauge readings without a crossing estimate.');
    return unavailable('rainfall', 'Rainfall data is unavailable.');
  }

  const tideExtrema = detectExtrema(tideSeries);
  const tideValues = tideSeries.map(point => point.value);
  const riverValues = riverSeries.map(point => point.value);
  const tideMin = Math.min(...tideValues);
  const tideMax = Math.max(...tideValues);
  const riverMin = Math.min(...riverValues);
  const riverMax = Math.max(...riverValues);
  const projectTide = createTideProjector(tideExtrema, tideLatest.value, (tideMax - tideMin) / 2 || 0.5);
  const forecastHours = hourlyWindow.map((hour, index, all) => {
    const target = hour.timestamp;

    const projectedTide = projectTide(target);

    const cumulativeRain = all
      .slice(Math.max(0, index - 5), index + 1)
      .reduce((sum, h) => sum + h.rainfallMm, 0);

    const projectedRiver = projectRiverReading(riverLatest.value, riverTrend, riverLatest.time, target, cumulativeRain);

    const components = {
      tide: normalizeToRange(projectedTide, tideMin, tideMax),
      river: normalizeToRange(projectedRiver, riverMin, riverMax),
      rain: rainInfluence(
        hour.rainfallMm,
        hour.precipitationProbabilityPct,
        config.rainScaling.millimetresForHighRisk,
      ),
    };

    const score = riskScore(components, config.weights);

    return {
      timestamp: target,
      projectedTideLevelMAOD: Number(projectedTide.toFixed(3)),
      projectedRiverLevelM: Number(projectedRiver.toFixed(3)),
      rainfallMm: Number(hour.rainfallMm.toFixed(2)),
      precipitationProbabilityPct: hour.precipitationProbabilityPct,
      riskComponents: {
        tide: Number(components.tide.toFixed(3)),
        river: Number(components.river.toFixed(3)),
        rain: Number(components.rain.toFixed(3)),
      },
      riskScore: Number(score.toFixed(3)),
      state: classifyState(score, config.stateThresholds),
    };
  });

  const currentRain = forecastHours[0];
  const currentComponents = {
    tide: normalizeToRange(tideLatest.value, tideMin, tideMax),
    river: normalizeToRange(riverLatest.value, riverMin, riverMax),
    rain: rainInfluence(
      currentRain.rainfallMm,
      currentRain.precipitationProbabilityPct,
      config.rainScaling.millimetresForHighRisk,
    ),
  };

  const score = riskScore(currentComponents, config.weights);
  const state = classifyState(score, config.stateThresholds);
  const current = {
    ...readings,
    riskScore: Number(score.toFixed(3)),
    riskComponents: {
      tide: Number(currentComponents.tide.toFixed(3)),
      river: Number(currentComponents.river.toFixed(3)),
      rain: Number(currentComponents.rain.toFixed(3)),
    },
    state,
    reason: formatReason(state),
  };

  const forecast = {
    generatedAt,
    horizonHours: forecastHours.length,
    hours: forecastHours,
  };

  return { live: { ...live, current }, forecast };
}
