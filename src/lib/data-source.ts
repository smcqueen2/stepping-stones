import type { ConfigPayload, ForecastPayload, LivePayload, MonitoringPayload } from './types';

type DataResults = {
  live: PromiseSettledResult<LivePayload>;
  forecast: PromiseSettledResult<ForecastPayload>;
  config: PromiseSettledResult<ConfigPayload>;
  monitoring: PromiseSettledResult<MonitoringPayload>;
};

const publicSnapshot = 'https://stepping-stones-data.mcqueen-4.workers.dev/data/snapshot.json';

/** An optional public URL can override the default Cloudflare snapshot. */
export function dataEndpoint(value?: string): string {
  if (!value?.trim()) return publicSnapshot;
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new Error('The data endpoint is not a valid URL.'); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)
    || url.username || url.password || url.search || url.hash || url.pathname !== '/data/snapshot.json') {
    throw new Error('The data endpoint must be an HTTPS snapshot URL without credentials, query or fragment.');
  }
  return url.href;
}

const valid = {
  live: (value: any) => Boolean(value?.freshness && value?.current && Array.isArray(value?.sourceStations)),
  forecast: (value: any) => Array.isArray(value?.hours),
  config: (value: any) => typeof value?.freshness?.staleAfterMinutes === 'number',
  monitoring: (value: any) => Boolean(value?.schemaVersion === 1 && value?.gauges && value?.floodWarnings),
};
function part<T>(value: unknown, check: (value: any) => boolean): PromiseSettledResult<T> {
  return check(value) ? { status: 'fulfilled', value: value as T }
    : { status: 'rejected', reason: new Error('Data section unavailable') };
}

export async function loadData({ endpoint, signal, fetcher = fetch }: {
  endpoint: string; signal: AbortSignal; fetcher?: typeof fetch;
}): Promise<DataResults> {
  const response = await fetcher(endpoint, { cache: 'no-store', signal, credentials: 'omit' });
  if (!response.ok) throw new Error('Data request failed: ' + response.status);
  const snapshot = await response.json();
  const refreshed = Date.parse(snapshot?.refreshedAt);
  if (snapshot?.schemaVersion !== 1 || !Number.isFinite(refreshed) || refreshed > Date.now() + 10 * 60000) {
    throw new Error('Snapshot could not be verified');
  }
  // One request returns the latest saved sections; their data clocks expire independently.
  return { live: part(snapshot.live, valid.live), forecast: part(snapshot.forecast, valid.forecast),
    config: part(snapshot.config, valid.config), monitoring: part(snapshot.monitoring, valid.monitoring) };
}
