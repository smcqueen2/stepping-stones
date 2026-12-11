import { parseFloodWarnings } from './flood-warnings';
import { LOCAL_STATIONS, localGaugeIdentity } from './local-monitoring';
import type { ConfigPayload, DataFreshness, ForecastHour, ForecastPayload, LevelPoint, LivePayload, LocalGauge,
  MonitoringPayload, RecentLevels, RiskComponents, SourceStation, TideTiming, WarningPeriod } from './types';

const record = (value: unknown) => value !== null && typeof value === 'object' && !Array.isArray(value)
  ? value as Record<string, unknown> : undefined;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const positive = (value: unknown): value is number => finite(value) && value > 0;
const unitInterval = (value: unknown): value is number => finite(value) && value >= 0 && value <= 1;
const reading = (value: unknown) => value === null || finite(value);
const positiveId = (value: unknown) => positive(value) && Number.isSafeInteger(value);
const state = (value: unknown) => value === 'Likely Passable' || value === 'Caution' || value === 'Likely Unpassable';

const clockSkewMs = 10 * 60_000;
function timestamp(value: unknown): number {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value)
    ? Date.parse(value) : NaN;
}
const timestampBefore = (value: unknown, limit: number): value is string => timestamp(value) <= limit;

export function snapshotSections(value: unknown, now: number) {
  const data = record(value);
  if (data?.schemaVersion !== 1 || !timestampBefore(data.refreshedAt, now + clockSkewMs)) {
    throw new Error('Snapshot could not be verified');
  }
  return data;
}

function validRiskComponents(value: unknown): value is RiskComponents {
  const data = record(value);
  return unitInterval(data?.river) && unitInterval(data.tide) && unitInterval(data.rain);
}

function validCurrent(value: unknown): value is LivePayload['current'] {
  const data = record(value);
  if (!data || typeof data.reason !== 'string' || !reading(data.riverTrendMPerHour) || !reading(data.tideTrendMPerHour)) return false;
  if (data.unavailableReason === 'gauges' || data.unavailableReason === 'rainfall') {
    return data.state === null && data.riskScore === null && reading(data.riverLevelM) && reading(data.tideLevelMAOD)
      && data.riskComponents === undefined;
  }
  return data.unavailableReason === undefined && state(data.state) && unitInterval(data.riskScore)
    && finite(data.riverLevelM) && finite(data.tideLevelMAOD)
    && (data.riskComponents === undefined || validRiskComponents(data.riskComponents));
}

function validFreshness(value: unknown, limit: number): value is DataFreshness {
  const data = record(value);
  return timestampBefore(data?.generatedAt, limit) && typeof data?.stale === 'boolean'
    && (data.latestObservationAt === null || timestampBefore(data.latestObservationAt, limit))
    && (data.oldestObservationAt == null || timestampBefore(data.oldestObservationAt, limit))
    && (data.ageMinutes === null || finite(data.ageMinutes) && data.ageMinutes >= 0)
    && (data.staleReason === undefined || typeof data.staleReason === 'string');
}

function validSource(value: unknown): value is SourceStation {
  const data = record(value);
  return (data?.role === 'river' || data?.role === 'tide') && data.source === 'NRW'
    && positiveId(data.stationId) && positiveId(data.parameterId) && typeof data.stationTitle === 'string';
}

function levelPoints(value: unknown, from: number, to: number): value is LevelPoint[] {
  return Array.isArray(value) && value.every((point: unknown) => {
    const data = record(point);
    const at = timestamp(data?.time);
    return at >= from && at <= to && finite(data?.value);
  });
}

function validRecentLevels(value: unknown, limit: number): value is RecentLevels {
  const data = record(value);
  const from = timestamp(data?.from);
  const to = timestamp(data?.to);
  return from < to && to <= limit && levelPoints(data?.river, from, to) && levelPoints(data?.tide, from, to);
}

function validTideTiming(value: unknown, limit: number): value is TideTiming {
  const data = record(value);
  const from = timestamp(data?.validFrom);
  const to = timestamp(data?.validTo);
  return data?.source === 'Open-Meteo Marine' && typeof data.location === 'string' && timestampBefore(data.generatedAt, limit)
    && finite(data.latitude) && Math.abs(data.latitude) <= 90 && finite(data.longitude) && Math.abs(data.longitude) <= 180
    && from < to && Array.isArray(data.events) && data.events.every((event: unknown) => {
      const entry = record(event);
      const at = timestamp(entry?.time);
      return (entry?.type === 'high' || entry?.type === 'low') && at >= from && at <= to;
    });
}

export function parseLive(value: unknown, now: number): LivePayload | undefined {
  const data = record(value);
  const limit = now + clockSkewMs;
  if (!data || !timestampBefore(data.generatedAt, limit) || !validFreshness(data.freshness, limit)
    || !validCurrent(data.current) || !Array.isArray(data.sourceStations) || !data.sourceStations.every(validSource)) return undefined;
  const { generatedAt, current, freshness, sourceStations } = data;
  // Invalid optional charts or tide timings should not hide a verified current estimate.
  return { generatedAt, current, freshness, sourceStations,
    ...(validRecentLevels(data.recentLevels, limit) ? { recentLevels: data.recentLevels } : {}),
    ...(validTideTiming(data.tideTiming, limit) ? { tideTiming: data.tideTiming } : {}) };
}

function validForecastHour(value: unknown): value is ForecastHour {
  const data = record(value);
  return data !== undefined && Number.isFinite(timestamp(data.timestamp)) && finite(data.projectedRiverLevelM)
    && finite(data.projectedTideLevelMAOD) && finite(data.rainfallMm) && data.rainfallMm >= 0
    && finite(data.precipitationProbabilityPct) && data.precipitationProbabilityPct >= 0 && data.precipitationProbabilityPct <= 100
    && validRiskComponents(data.riskComponents) && unitInterval(data.riskScore) && state(data.state);
}

export function parseForecast(value: unknown, now: number): ForecastPayload | undefined {
  const data = record(value);
  if (!data || !timestampBefore(data.generatedAt, now + clockSkewMs) || !Array.isArray(data.hours)
    || data.horizonHours !== data.hours.length || !data.hours.every(validForecastHour)) return undefined;
  return { generatedAt: data.generatedAt, horizonHours: data.horizonHours, hours: data.hours };
}

export function parseConfig(value: unknown): ConfigPayload | undefined {
  const data = record(value);
  const staleAfterMinutes = record(data?.freshness)?.staleAfterMinutes;
  const millimetresForHighRisk = record(data?.rainScaling)?.millimetresForHighRisk;
  const thresholds = record(data?.stateThresholds);
  const { likelyPassableMax, cautionMax } = thresholds ?? {};
  const weights = data?.weights;
  if (!positive(staleAfterMinutes) || !positive(millimetresForHighRisk) || !unitInterval(likelyPassableMax)
    || !unitInterval(cautionMax) || likelyPassableMax >= cautionMax || !validRiskComponents(weights)
    || weights.tide + weights.river + weights.rain === 0) return undefined;
  return { freshness: { staleAfterMinutes }, rainScaling: { millimetresForHighRisk },
    stateThresholds: { likelyPassableMax, cautionMax }, weights };
}

function parseLocalGauge(value: unknown, role: keyof typeof LOCAL_STATIONS, limit: number): LocalGauge {
  const data = record(value);
  const identity = localGaugeIdentity(LOCAL_STATIONS[role]);
  if (data?.status !== 'available' || !Object.entries(identity).every(([key, expected]) => data[key] === expected)
    || !finite(data.value) || !timestampBefore(data.observedAt, limit)) return { ...identity, status: 'unavailable' };

  const history = record(data.history);
  const from = timestamp(history?.from);
  const to = timestamp(history?.to);
  const gauge: LocalGauge = { ...identity, status: 'available', value: data.value, observedAt: data.observedAt };
  if (data.trendMPerHour === null || finite(data.trendMPerHour)) gauge.trendMPerHour = data.trendMPerHour;
  if (typeof history?.from === 'string' && typeof history.to === 'string'
    && from < to && to <= limit && levelPoints(history.points, from, to)) {
    gauge.history = { from: history.from, to: history.to, points: history.points };
  }
  return gauge;
}

function validWarningPeriod(value: unknown): value is WarningPeriod {
  const data = record(value);
  return typeof data?.areaId === 'string' && (data.severity === 1 || data.severity === 2 || data.severity === 3)
    && timestamp(data.from) < timestamp(data.to);
}

export function parseMonitoring(value: unknown, now: number): MonitoringPayload | undefined {
  const data = record(value);
  const limit = now + clockSkewMs;
  if (data?.schemaVersion !== 1 || !timestampBefore(data.generatedAt, limit)) return undefined;
  const gauges = record(data.gauges);
  const warnings = parseFloodWarnings(data.floodWarnings, now);
  if (!gauges && !warnings) return undefined;
  const { generatedAt } = data;
  return { schemaVersion: 1, generatedAt, gauges: {
    ewenny: parseLocalGauge(gauges?.ewenny, 'ewenny', limit),
    downstream: parseLocalGauge(gauges?.downstream, 'downstream', limit),
  }, floodWarnings: warnings ?? { status: 'unavailable', attemptedAt: generatedAt, reason: 'unverified-response' },
  ...(Array.isArray(data.warningPeriods) ? { warningPeriods: data.warningPeriods.filter(validWarningPeriod) } : {}) };
}
