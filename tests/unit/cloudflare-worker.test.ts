import { refreshModelSnapshot, refreshMonitoringSnapshot, serveSnapshot, snapshotKey, monitoringKey } from '../../workers/data-refresh/src/service.ts';
import { loadData } from '../../src/lib/data-source';
import { monitoringFixture, warningFixture } from '../fixtures/monitoring';
import config from '../../workers/data-refresh/model-config.json';

const now = new Date('2026-11-08T08:00:00Z');
const earlier = '2026-11-08T07:30:00Z';
function initial(refreshedAt = earlier) {
  return { schemaVersion: 1, refreshedAt, config,
    live: { generatedAt: refreshedAt, current: { state: 'Likely Passable' },
      freshness: { generatedAt: refreshedAt }, sourceStations: [] },
    forecast: { generatedAt: refreshedAt, hours: [] } };
}
function monitorRecord() { return { schemaVersion: 1, refreshedAt: earlier, monitoring: monitoringFixture(now.getTime()) }; }
function environment(model: unknown = null, monitoring: unknown = null) {
  const records = new Map([[snapshotKey, structuredClone(model)], [monitoringKey, structuredClone(monitoring)]]);
  const get = vi.fn(async (key: string) => {
    const record = records.get(key);
    if (record instanceof Error) throw record;
    return structuredClone(record ?? null);
  });
  return { get, ALLOWED_ORIGINS: 'https://smcqueen2.github.io', NRW_API_KEY: 'fixture-only-private-key', records, SNAPSHOTS: {
    get: async <T>(key: string) => await get(key) as T | null,
    put: vi.fn(async (key: string, body: string) => { records.set(key, JSON.parse(body)); }),
  } };
}
const request = () => new Request('https://test.workers.dev/data/snapshot.json', { headers: { Origin: 'https://smcqueen2.github.io' } });
beforeEach(() => { vi.spyOn(console, 'log').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('writes only the model record without reading KV or serialising credentials', async () => {
  const old = initial(); const env = environment(old);
  const model = vi.fn().mockResolvedValue({ live: { generatedAt: now.toISOString() }, forecast: { hours: ['new'] } });
  await refreshModelSnapshot(env, { now, model });
  expect(model).toHaveBeenCalledWith({ config, now });
  expect(env.get).not.toHaveBeenCalled();
  expect(env.SNAPSHOTS.put).toHaveBeenCalledTimes(1);
  expect(env.SNAPSHOTS.put.mock.calls[0][0]).toBe(snapshotKey);
  const published = JSON.parse(env.SNAPSHOTS.put.mock.calls[0][1]);
  expect(published.refreshedAt).toBe(now.toISOString());
  expect(published.forecast.hours).toEqual(['new']);
  expect(published).not.toHaveProperty('monitoring');
  expect(env.records.get(monitoringKey)).toBeNull();
  expect(JSON.stringify(published)).not.toContain(env.NRW_API_KEY);
});

it('retains separate active warnings when the model record refreshes', async () => {
  const previous = monitorRecord();
  previous.monitoring.floodWarnings = { status: 'available', attemptedAt: earlier, checkedAt: earlier,
    warnings: [warningFixture(now.getTime())] };
  const env = environment(initial(), previous);
  await refreshModelSnapshot(env, { now, model: vi.fn().mockResolvedValue(initial(now.toISOString())) });
  expect(env.get).not.toHaveBeenCalled();
  expect(env.records.get(snapshotKey)).not.toHaveProperty('monitoring');
  expect(env.records.get(monitoringKey)).toEqual(previous);
  const result = await (await serveSnapshot(request(), env)).json();
  expect(result.live.generatedAt).toBe(now.toISOString());
  expect(result.monitoring.floodWarnings).toEqual(previous.monitoring.floodWarnings);
});

it('refreshes the model independently even if the monitoring record is malformed', async () => {
  const old = initial(); const env = environment(old, { schemaVersion: 1, refreshedAt: earlier, monitoring: {} });
  const model = vi.fn().mockResolvedValue(initial(now.toISOString()));
  await refreshModelSnapshot(env, { now, model });
  expect(env.get).not.toHaveBeenCalled();
  expect(env.records.get(snapshotKey)).toMatchObject({ refreshedAt: now.toISOString() });
  expect(env.records.get(monitoringKey)).toEqual({ schemaVersion: 1, refreshedAt: earlier, monitoring: {} });
  const response = await serveSnapshot(request(), env);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(initial(now.toISOString()));
});

it('writes only the monitoring record and restores the last warning from its own prior snapshot', async () => {
  const previous = monitorRecord(); const old = initial(); const env = environment(old, previous);
  const monitoring = vi.fn().mockResolvedValue(monitoringFixture(now.getTime()));
  await refreshMonitoringSnapshot(env, { now, monitoring });
  expect(monitoring).toHaveBeenCalledWith({ key: env.NRW_API_KEY, previous: previous.monitoring.floodWarnings, now });
  expect(env.SNAPSHOTS.put.mock.calls[0][0]).toBe(monitoringKey);
  expect(env.records.get(snapshotKey)).toEqual(old);
  expect(env.get).toHaveBeenCalledTimes(1);
});

it('starts a fresh monitoring record when there is no previous monitoring data', async () => {
  const old = initial(); const env = environment(old);
  const payload = monitoringFixture(now.getTime());
  const monitoring = vi.fn().mockResolvedValue(payload);
  await refreshMonitoringSnapshot(env, { now, monitoring });
  expect(monitoring).toHaveBeenCalledWith({ key: env.NRW_API_KEY, previous: undefined, now });
  expect(env.get.mock.calls.map(call => call[0])).toEqual([monitoringKey]);
  expect(env.records.get(monitoringKey)).toMatchObject({ monitoring: payload });
  expect(env.records.get(snapshotKey)).toEqual(old);
});

it('publishes a new warning even when the independent model job fails, without refreshing old model clocks/config', async () => {
  const old = initial(); old.config = { ...config, weights: { tide: .5, river: .3, rain: .2 } };
  const env = environment(old, monitorRecord()); const monitoring = monitoringFixture(now.getTime());
  monitoring.floodWarnings = { status: 'available', attemptedAt: now.toISOString(), checkedAt: now.toISOString(), warnings: [warningFixture(now.getTime())] };
  await expect(refreshModelSnapshot(env, { now, model: vi.fn().mockRejectedValue(new Error('gauge down')) })).rejects.toThrow('gauge down');
  await refreshMonitoringSnapshot(env, { now, monitoring: vi.fn().mockResolvedValue(monitoring) });
  const result = await (await serveSnapshot(request(), env)).json();
  expect(result.live).toEqual(old.live); expect(result.forecast).toEqual(old.forecast); expect(result.config).toEqual(old.config);
  expect(result.monitoring.floodWarnings.warnings[0].severity).toBe(2);
  expect(result.monitoring.warningPeriods).toEqual([{ areaId: '102FWB402A', severity: 2,
    from: '2026-11-07T08:00:00.000Z', to: now.toISOString() }]);
  expect(env.SNAPSHOTS.put).toHaveBeenCalledTimes(1);
  expect(result.refreshedAt).toBe(now.toISOString());
});

it('keeps the previous monitoring and warning clocks when monitoring fails while the model updates', async () => {
  const previous = monitorRecord(); const env = environment(initial(), previous);
  await expect(refreshMonitoringSnapshot(env, { now, monitoring: vi.fn().mockRejectedValue(new Error('monitoring down')) })).rejects.toThrow('monitoring down');
  await refreshModelSnapshot(env, { now, model: vi.fn().mockResolvedValue(initial(now.toISOString())) });
  const result = await (await serveSnapshot(request(), env)).json();
  expect(result.monitoring).toEqual(previous.monitoring);
  expect(result.refreshedAt).toBe(now.toISOString());
});

it('does not overwrite data or advance clocks if both independent jobs fail', async () => {
  const old = initial(); const previous = monitorRecord(); const env = environment(old, previous);
  await expect(refreshModelSnapshot(env, { now, model: vi.fn().mockRejectedValue(new Error('down')) })).rejects.toThrow('down');
  await expect(refreshMonitoringSnapshot(env, { now, monitoring: vi.fn().mockRejectedValue(new Error('down')) })).rejects.toThrow('down');
  expect(env.SNAPSHOTS.put).not.toHaveBeenCalled();
  expect(env.records.get(snapshotKey)).toEqual(old); expect(env.records.get(monitoringKey)).toEqual(previous);
});

it('aborts monitoring before fetching providers if its prior storage cannot be read', async () => {
  const env = environment(initial(), monitorRecord());
  env.get.mockRejectedValue(new Error('KV unavailable'));
  const monitoring = vi.fn();
  await expect(refreshMonitoringSnapshot(env, { now, monitoring })).rejects.toThrow('KV unavailable');
  expect(monitoring).not.toHaveBeenCalled(); expect(env.SNAPSHOTS.put).not.toHaveBeenCalled();
});

it('serves only explicit public fields with exact-origin CORS and no provider fetches on visits', async () => {
  const env = environment({ ...initial(), secret: 'not-a-public-field' }, { ...monitorRecord(), secret: 'not-a-public-field' });
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
  const response = await serveSnapshot(request(), env);
  expect(response.status).toBe(200); expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://smcqueen2.github.io');
  expect(response.headers.get('Cache-Control')).toBe('no-store'); expect(await response.text()).not.toContain('not-a-public-field');
  expect(fetcher).not.toHaveBeenCalled(); expect(env.get).toHaveBeenCalledTimes(2);
});

it('can publish model data while leaving warnings unknown until the monitoring job starts', async () => {
  const currentModel = initial();
  const old = { ...currentModel, monitoring: monitoringFixture(now.getTime()) };
  expect(await (await serveSnapshot(request(), environment(old))).json()).toEqual(currentModel);
});

it('can publish monitoring without a model, but returns unavailable when neither job has saved data', async () => {
  expect((await serveSnapshot(request(), environment())).status).toBe(503);
  const env = environment(null, monitorRecord()); const response = await serveSnapshot(request(), env);
  expect(response.status).toBe(200);
  const result = await response.json(); expect(result.monitoring).toEqual(monitorRecord().monitoring);
  expect(result.live).toBeUndefined(); expect(result.config).toEqual(config);
});

it('keeps the model available and leaves warnings unverified when monitoring storage cannot be read', async () => {
  const savedModel = initial();
  const env = environment(savedModel, new SyntaxError('private internal detail'));
  const response = await serveSnapshot(request(), env);
  expect(response.status).toBe(200);
  expect(await response.clone().json()).toEqual(savedModel);
  const { live, forecast, monitoring } = await loadData({
    endpoint: request().url, signal: new AbortController().signal, fetcher: async () => response,
  });
  expect(live).toEqual({ status: 'fulfilled', value: savedModel.live });
  expect(forecast).toEqual({ status: 'fulfilled', value: savedModel.forecast });
  expect(monitoring.status).toBe('rejected');
});

it.each([
  ['unreadable', new SyntaxError('private internal detail')],
  ['malformed', { schemaVersion: 1, refreshedAt: now.toISOString(), live: {}, forecast: {} }],
  ['future-dated', initial('2099-01-01T00:00:00Z')],
])('keeps local readings and official warnings available with a %s model record', async (_name, savedModel) => {
  const savedMonitoring = monitorRecord();
  savedMonitoring.monitoring.floodWarnings = {
    status: 'available', attemptedAt: earlier, checkedAt: earlier, warnings: [warningFixture(now.getTime())],
  };
  const response = await serveSnapshot(request(), environment(savedModel, savedMonitoring));
  expect(response.status).toBe(200);
  expect(await response.clone().json()).toEqual({ ...savedMonitoring, config });
  const { live, forecast, monitoring } = await loadData({
    endpoint: request().url, signal: new AbortController().signal, fetcher: async () => response,
  });
  expect(live.status).toBe('rejected');
  expect(forecast.status).toBe('rejected');
  expect(monitoring).toEqual({ status: 'fulfilled', value: savedMonitoring.monitoring });
});

it('returns a generic 503 when no readable record remains', async () => {
  const corruptModel = { schemaVersion: 1, refreshedAt: earlier };
  const failed = await serveSnapshot(request(), environment(corruptModel, new Error('private internal detail')));
  expect(failed.status).toBe(503);
  expect(await failed.json()).toEqual({ error: 'Saved data is unavailable' });
  expect((await serveSnapshot(request(), environment(null, new Error('KV unavailable')))).status).toBe(503);
});

it('rejects unapproved origins and public refresh/write paths, and supports HEAD/preflight', async () => {
  const env = environment(initial(), monitorRecord()); const url = 'https://test.workers.dev/data/snapshot.json';
  expect((await serveSnapshot(new Request(url, { headers: { Origin: 'https://unrelated.example' } }), env)).status).toBe(403);
  expect((await serveSnapshot(new Request(url, { method: 'POST' }), env)).status).toBe(405);
  expect((await serveSnapshot(new Request('https://test.workers.dev/__scheduled'), env)).status).toBe(404);
  expect(env.get).not.toHaveBeenCalled();
  const head = await serveSnapshot(new Request(url, { method: 'HEAD' }), env);
  expect(head.status).toBe(200); expect(await head.text()).toBe('');
  const options = await serveSnapshot(new Request(url, { method: 'OPTIONS', headers: { Origin: 'https://smcqueen2.github.io' } }), env);
  expect(options.status).toBe(204); expect(options.headers.get('Access-Control-Allow-Methods')).toBe('GET, HEAD, OPTIONS');
  expect(env.SNAPSHOTS.put).not.toHaveBeenCalled();
});
