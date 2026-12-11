import type { KVNamespace } from '@cloudflare/workers-types';
import type { ConfigPayload, MonitoringPayload } from '../../../src/lib/types.ts';
import config from '../model-config.json' with { type: 'json' };
import { buildModelData, type ModelData } from '../../../scripts/lib/model-data.ts';
import { buildMonitoringData } from '../../../scripts/lib/monitoring-data.ts';
import { serveLevelHistory } from './level-history.ts';
import { advanceWarningHistory } from './warning-history.ts';

export const snapshotKey = 'latest:v1';
export const monitoringKey = 'monitoring:v1';

interface SnapshotRecord { schemaVersion: 1; refreshedAt: string }
type SnapshotRecords = {
  [snapshotKey]: SnapshotRecord & ModelData & { config: ConfigPayload };
  [monitoringKey]: SnapshotRecord & { monitoring: MonitoringPayload };
};

export interface SnapshotEnv {
  SNAPSHOTS: Pick<KVNamespace, 'put'> & {
    get<T>(key: string, options: { type: 'json'; cacheTtl: number }): Promise<T | null>;
  };
  ALLOWED_ORIGINS?: string;
  NRW_API_KEY?: string;
}

async function readRecord<K extends keyof SnapshotRecords>(env: SnapshotEnv, key: K) {
  // These records are written only by the two typed refresh functions below.
  const snapshot = await env.SNAPSHOTS.get<SnapshotRecords[K]>(key, { type: 'json', cacheTtl: 30 });
  if (snapshot === null) return null;
  const refreshedAt = Date.parse(snapshot?.refreshedAt);
  if (snapshot?.schemaVersion !== 1 || !Number.isFinite(refreshedAt) || refreshedAt > Date.now() + 10 * 60_000) {
    throw new Error('Stored snapshot could not be verified');
  }
  if (key === snapshotKey && (!('live' in snapshot) || !snapshot.live?.current
    || !Array.isArray(snapshot.forecast?.hours))) throw new Error('Stored model could not be verified');
  if (key === monitoringKey && (!('monitoring' in snapshot) || !snapshot.monitoring?.gauges
    || !snapshot.monitoring?.floodWarnings || snapshot.monitoring.schemaVersion !== 1)) throw new Error('Stored monitoring could not be verified');
  return snapshot;
}

/** One model write per run; an unsuccessful calculation never advances its saved clock. */
export async function refreshModelSnapshot(env: SnapshotEnv, { now = new Date(), model = buildModelData } = {}) {
  const result = await model({ config, now });
  const snapshot: SnapshotRecords[typeof snapshotKey] = {
    schemaVersion: 1,
    refreshedAt: now.toISOString(),
    config, live: result.live, forecast: result.forecast,
  };
  await env.SNAPSHOTS.put(snapshotKey, JSON.stringify(snapshot));
  console.log('Data refresh: model fulfilled.');
  return snapshot;
}

/** Independent monitoring job with its own last-known warning cache. */
export async function refreshMonitoringSnapshot(env: SnapshotEnv, { now = new Date(), monitoring = buildMonitoringData } = {}) {
  const previous = await readRecord(env, monitoringKey);
  const result = await monitoring({ key: env.NRW_API_KEY,
    previous: previous?.monitoring.floodWarnings, now });
  const warningPeriods = advanceWarningHistory(previous?.monitoring.warningPeriods,
    previous?.monitoring.floodWarnings, result.floodWarnings, now);
  const snapshot: SnapshotRecords[typeof monitoringKey] = { schemaVersion: 1, refreshedAt: now.toISOString(), monitoring: { ...result, warningPeriods } };
  await env.SNAPSHOTS.put(monitoringKey, JSON.stringify(snapshot));
  console.log('Data refresh: monitoring fulfilled.');
  return snapshot;
}

async function readSnapshot(env: SnapshotEnv) {
  const [modelRead, monitoringRead] = await Promise.allSettled([
    readRecord(env, snapshotKey),
    readRecord(env, monitoringKey),
  ]);
  const model = modelRead.status === 'fulfilled' ? modelRead.value : null;
  const monitoring = monitoringRead.status === 'fulfilled' ? monitoringRead.value : null;
  const newest = monitoring && (!model || Date.parse(monitoring.refreshedAt) >= Date.parse(model.refreshedAt)) ? monitoring : model;
  if (!newest) {
    if (modelRead.status === 'rejected' || monitoringRead.status === 'rejected') {
      throw new Error('Saved data is unavailable');
    }
    return null;
  }
  return { schemaVersion: 1,
    refreshedAt: newest.refreshedAt,
    config: model?.config ?? config, live: model?.live, forecast: model?.forecast,
    monitoring: monitoring?.monitoring };
}

function headersFor(request: Request, env: SnapshotEnv): Record<string, string> | undefined {
  const origin = request.headers.get('Origin');
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean);
  if (origin && !allowed.includes(origin)) return undefined;
  return {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    Vary: 'Origin',
    ...(origin ? { 'Access-Control-Allow-Origin': origin } : {}),
  };
}

/** Serve the saved crossing snapshot or a separately requested gauge history. */
export async function serveSnapshot(request: Request, env: SnapshotEnv) {
  const headers = headersFor(request, env);
  if (!headers) return new Response('Origin not allowed', { status: 403 });
  const path = new URL(request.url).pathname;
  if (path === '/data/levels.json') return serveLevelHistory(request, headers);
  const reply = (value: unknown, status = 200) => new Response(request.method === 'HEAD' ? null : JSON.stringify(value), { status, headers });
  if (path !== '/data/snapshot.json') return reply({ error: 'Not found' }, 404);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: {
    ...headers, 'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS', 'Access-Control-Allow-Headers': 'Accept',
  } });
  if (!['GET', 'HEAD'].includes(request.method)) return reply({ error: 'Method not allowed' }, 405);
  try {
    const snapshot = await readSnapshot(env);
    if (!snapshot) return reply({ error: 'Data not ready; waiting for the first scheduled refresh' }, 503);
    // Explicit public fields only. Environment secrets and internal errors are never serialised.
    const { schemaVersion, refreshedAt, live, forecast, monitoring, config: publicConfig } = snapshot;
    return reply({ schemaVersion, refreshedAt, live, forecast, monitoring, config: publicConfig });
  } catch {
    return reply({ error: 'Saved data is unavailable' }, 503);
  }
}
