import type { ForecastPayload, LivePayload } from '../../src/lib/types';

export function modelFixture(now: number) {
  const iso = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
  const generatedAt = iso(0);
  const riskComponents = { river: 0, tide: 0, rain: 0 };
  const live: LivePayload = {
    generatedAt,
    sourceStations: [{ role: 'river', stationId: 4083, parameterId: 110, stationTitle: 'Ogmore at Bridgend', source: 'NRW' }],
    freshness: { generatedAt, stale: false, ageMinutes: 10, latestObservationAt: iso(-10), oldestObservationAt: iso(-10) },
    current: { state: 'Likely Passable', riskScore: 0, riskComponents, reason: 'Lower predicted risk.',
      riverLevelM: 0, riverTrendMPerHour: -.1, tideLevelMAOD: -1.2, tideTrendMPerHour: 0 },
    recentLevels: { from: iso(-720), to: generatedAt, river: [{ time: iso(-10), value: 0 }], tide: [{ time: iso(-10), value: -1.2 }] },
    tideTiming: { generatedAt, source: 'Open-Meteo Marine', location: 'Ogmore coast', latitude: 51.461, longitude: -3.631,
      validFrom: iso(-720), validTo: iso(720), events: [{ type: 'high', time: iso(180) }] },
  };
  const forecast: ForecastPayload = { generatedAt, horizonHours: 1, hours: [{
    timestamp: iso(60), projectedRiverLevelM: 0, projectedTideLevelMAOD: -1.2, rainfallMm: 0,
    precipitationProbabilityPct: 0, state: 'Likely Passable', riskScore: 0, riskComponents,
  }] };
  return { live, forecast };
}
