import { dataEndpoint, loadData } from '../../src/lib/data-source';
import { monitoringFixture } from '../fixtures/monitoring';
import config from '../../workers/data-refresh/model-config.json';

const endpoint = 'https://stepping-stones-data.example.workers.dev/data/snapshot.json';
const signal = new AbortController().signal;
const parts = () => ({ live: { freshness: {}, current: {}, sourceStations: [] }, forecast: { hours: [] }, config, monitoring: monitoringFixture(Date.now()) });
const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });

it('loads all four parts from one Worker request and preserves their individual timestamps', async () => {
  const data = parts(); const snapshot = { schemaVersion: 1, refreshedAt: new Date().toISOString(), ...data };
  const fetcher = vi.fn().mockResolvedValue(response(snapshot));
  const result = await loadData({ endpoint, signal, fetcher });
  expect(fetcher).toHaveBeenCalledOnce();
  expect(fetcher).toHaveBeenCalledWith(endpoint, { cache: 'no-store', signal, credentials: 'omit' });
  expect(Object.values(result).every(part => part.status === 'fulfilled')).toBe(true);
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
