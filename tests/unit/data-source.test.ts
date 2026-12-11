import { dataEndpoint, loadData } from '../../src/lib/data-source';
import { modelFixture } from '../fixtures/model';
import { monitoringFixture, warningFixture } from '../fixtures/monitoring';
import config from '../../workers/data-refresh/model-config.json';

const endpoint = 'https://stepping-stones-data.example.workers.dev/data/snapshot.json';
const signal = new AbortController().signal;
const parts = (now = Date.now()) => ({ ...modelFixture(now), config, monitoring: monitoringFixture(now) });
const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const snapshotResults = (data: object) => loadData({ endpoint, signal, fetcher: vi.fn().mockResolvedValue(response({
  schemaVersion: 1, refreshedAt: new Date().toISOString(), ...data,
})) });

it('loads all four parts from one Worker request and preserves their individual timestamps', async () => {
  const data = parts(); const snapshot = { schemaVersion: 1, refreshedAt: new Date().toISOString(), ...data };
  const fetcher = vi.fn().mockResolvedValue(response(snapshot));
  const result = await loadData({ endpoint, signal, fetcher });
  expect(fetcher).toHaveBeenCalledOnce();
  expect(fetcher).toHaveBeenCalledWith(endpoint, { cache: 'no-store', signal, credentials: 'omit' });
  expect(Object.values(result).every(part => part.status === 'fulfilled')).toBe(true);
  expect(result.live).toEqual({ status: 'fulfilled', value: data.live });
  expect(result.forecast).toEqual({ status: 'fulfilled', value: data.forecast });
  expect(result.monitoring).toEqual({ status: 'fulfilled', value: data.monitoring });
});

it('accepts older saved snapshots during the transition away from retired fields', async () => {
  const data = parts();
  const snapshot = {
    schemaVersion: 1,
    refreshedAt: new Date().toISOString(),
    ...data,
    live: { ...data.live, shortHorizonPrediction: { horizonMinutes: 90 } },
    config: { ...config, freshness: { ...config.freshness, severeStaleAfterMinutes: 360 },
      messaging: { disclaimer: 'Legacy fixture' } },
  };
  const fetcher = vi.fn().mockResolvedValue(response(snapshot));
  const result = await loadData({ endpoint, signal, fetcher });
  expect(Object.values(result).every(part => part.status === 'fulfilled')).toBe(true);
});

it('keeps independent monitoring usable when the Worker has no model yet', async () => {
  const data = parts();
  const fetcher = vi.fn().mockResolvedValue(response({ schemaVersion: 1, refreshedAt: new Date().toISOString(), config, monitoring: data.monitoring }));
  const result = await loadData({ endpoint, signal, fetcher });
  expect(result.live.status).toBe('rejected'); expect(result.forecast.status).toBe('rejected');
  expect(result.monitoring.status).toBe('fulfilled');
});

it('reports a failed snapshot request with no second data request', async () => {
  const fetcher = vi.fn().mockResolvedValue(response({ error: 'not ready' }, 503));
  await expect(loadData({ endpoint, signal, fetcher })).rejects.toThrow('Data request failed: 503');
  expect(fetcher).toHaveBeenCalledOnce();
});

it('rejects invalid/future snapshots and malformed parts instead of manufacturing valid status', async () => {
  for (const body of [{}, { schemaVersion: 2, refreshedAt: new Date().toISOString() },
    { schemaVersion: 1, refreshedAt: new Date(Date.now() + 3600000).toISOString(), ...parts() }]) {
    await expect(loadData({ endpoint, signal, fetcher: vi.fn().mockResolvedValue(response(body)) })).rejects.toThrow();
  }
  const result = await loadData({ endpoint, signal,
    fetcher: vi.fn().mockResolvedValue(response({ schemaVersion: 1, refreshedAt: new Date().toISOString(), ...parts(), monitoring: {} })) });
  expect(result.monitoring.status).toBe('rejected'); expect(result.live.status).toBe('fulfilled');
});

it('loads a snapshot through the same-origin development proxy', async () => {
  const fetcher = vi.fn().mockResolvedValue(response({ schemaVersion: 1, refreshedAt: new Date().toISOString(), ...parts() }));
  const result = await loadData({ endpoint: '/data/snapshot.json', signal, fetcher });
  expect(fetcher).toHaveBeenCalledWith('/data/snapshot.json', { cache: 'no-store', signal, credentials: 'omit' });
  expect(result.monitoring.status).toBe('fulfilled');
});

it('rejects malformed model stations without losing forecast or monitoring data', async () => {
  const data = parts();
  const result = await snapshotResults({ ...data, live: { ...data.live, sourceStations: [null] } });
  expect(result.live.status).toBe('rejected');
  expect(result.forecast.status).toBe('fulfilled');
  expect(result.monitoring.status).toBe('fulfilled');
});

it.each([
  null,
  { timestamp: '2026-12-11T12:00:00' },
  { projectedTideLevelMAOD: '0' },
  { state: 'Safe' },
  { precipitationProbabilityPct: 101 },
])('rejects invalid forecast rows independently (%j)', async invalid => {
  const data = parts();
  const hours = [invalid === null ? null : { ...data.forecast.hours[0], ...invalid }];
  const result = await snapshotResults({ ...data, forecast: { ...data.forecast, hours } });
  expect(result.forecast.status).toBe('rejected');
  expect(result.live.status).toBe('fulfilled');
  expect(result.monitoring.status).toBe('fulfilled');
});

it('keeps an explicitly unavailable estimate and a structurally valid empty forecast', async () => {
  const data = parts();
  const current = { ...data.live.current, state: null, riskScore: null, riskComponents: undefined, unavailableReason: 'gauges' };
  const result = await snapshotResults({ ...data, live: { ...data.live, current },
    forecast: { ...data.forecast, hours: [], horizonHours: 0 } });
  expect(result.live).toMatchObject({ status: 'fulfilled', value: { current: { state: null, unavailableReason: 'gauges' } } });
  expect(result.forecast).toMatchObject({ status: 'fulfilled', value: { hours: [] } });
});

it('discards an invalid optional chart or tide timing while keeping valid zero and negative readings', async () => {
  const data = parts();
  const live = { ...data.live, recentLevels: { ...data.live.recentLevels, tide: [{ time: 'today', value: -1.2 }] },
    tideTiming: { ...data.live.tideTiming, events: [{ time: 'noon', type: 'high' }] } };
  const result = await snapshotResults({ ...data, live });
  expect(result.live).toMatchObject({ status: 'fulfilled', value: { current: { riverLevelM: 0, tideLevelMAOD: -1.2 } } });
  if (result.live.status === 'fulfilled') {
    expect(result.live.value.recentLevels).toBeUndefined();
    expect(result.live.value.tideTiming).toBeUndefined();
  }
});

it.each([0, -1, '120', Infinity])('rejects an invalid freshness threshold (%s)', async staleAfterMinutes => {
  const data = parts();
  const body = JSON.stringify({ ...data, schemaVersion: 1, refreshedAt: new Date().toISOString(),
    config: { ...data.config, freshness: { staleAfterMinutes } } });
  const http = new Response(staleAfterMinutes === Infinity ? body.replace('"staleAfterMinutes":null', '"staleAfterMinutes":1e400') : body);
  const result = await loadData({ endpoint, signal, fetcher: vi.fn().mockResolvedValue(http) });
  expect(result.config.status).toBe('rejected');
  expect(result.live.status).toBe('fulfilled');
});

it('rejects reversed risk thresholds', async () => {
  const data = parts();
  const result = await snapshotResults({ ...data, config: { ...data.config,
    stateThresholds: { likelyPassableMax: .7, cautionMax: .45 } } });
  expect(result.config.status).toBe('rejected');
});

it('fails each part of local monitoring independently', async () => {
  const now = Date.now();
  const data = parts(now);
  const warnings = { ...data.monitoring.floodWarnings, warnings: [warningFixture(now)] };
  const { ewenny, downstream } = data.monitoring.gauges;
  const malformedGauge = await snapshotResults({ ...data, monitoring: { ...data.monitoring,
    gauges: { ewenny: { ...ewenny, unit: 'mAOD' }, downstream }, floodWarnings: warnings } });
  expect(malformedGauge.monitoring).toMatchObject({ status: 'fulfilled', value: {
    gauges: { ewenny: { status: 'unavailable' }, downstream }, floodWarnings: warnings,
  } });
  const malformedWarnings = await snapshotResults({ ...data, monitoring: { ...data.monitoring,
    floodWarnings: { ...warnings, warnings: [null] } } });
  expect(malformedWarnings.monitoring).toMatchObject({ status: 'fulfilled', value: {
    gauges: { ewenny, downstream }, floodWarnings: { status: 'unavailable', reason: 'unverified-response' },
  } });
});

it('defaults to the public Cloudflare Worker and validates configured overrides', () => {
  expect(dataEndpoint()).toBe('https://stepping-stones-data.mcqueen-4.workers.dev/data/snapshot.json');
  expect(dataEndpoint(' ')).toBe(dataEndpoint());
  expect(dataEndpoint(endpoint)).toBe(endpoint);
  expect(dataEndpoint('http://127.0.0.1:8787/data/snapshot.json')).toContain('127.0.0.1');
  for (const value of ['http://remote.example/data/snapshot.json', 'https://user:secret@example.com/data/snapshot.json',
    endpoint + '?key=secret', endpoint + '#secret', 'https://example.com/data/live.json', 'not-a-url']) {
    expect(() => dataEndpoint(value)).toThrow();
  }
});
