import type { ConfigPayload, ForecastPayload, LivePayload, MonitoringPayload } from './types';
import { parseConfig, parseForecast, parseLive, parseMonitoring, snapshotSections } from './snapshot-contract';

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

function part<T>(value: T | undefined): PromiseSettledResult<T> {
  return value !== undefined ? { status: 'fulfilled', value }
    : { status: 'rejected', reason: new Error('Data section unavailable') };
}

export async function loadData({ endpoint, signal, fetcher = fetch }: {
  endpoint: string; signal: AbortSignal; fetcher?: typeof fetch;
}): Promise<DataResults> {
  const response = await fetcher(endpoint, { cache: 'no-store', signal, credentials: 'omit' });
  if (!response.ok) throw new Error('Data request failed: ' + response.status);
  const body: unknown = await response.json();
  const now = Date.now();
  const snapshot = snapshotSections(body, now);
  // One request returns the latest saved sections; their data clocks expire independently.
  return { live: part(parseLive(snapshot.live, now)), forecast: part(parseForecast(snapshot.forecast, now)),
    config: part(parseConfig(snapshot.config)), monitoring: part(parseMonitoring(snapshot.monitoring, now)) };
}
