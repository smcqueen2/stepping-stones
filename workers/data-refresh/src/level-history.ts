import type { RequestInitCfProperties } from '@cloudflare/workers-types';

import { levelHistoryStations } from '../../../scripts/lib/level-history-stations.ts';
const daysByRange = { '1d': 1, '1w': 7, '1m': 30, '1y': 365 };
const day = 86_400_000;
const quarterHour = 900_000;

type HistoryFetch = (url: URL, init: RequestInit & { cf: RequestInitCfProperties }) => Promise<Response>;

function isKey<T extends object>(object: T, value: string | null): value is Extract<keyof T, string> {
  return value !== null && Object.hasOwn(object, value);
}

export async function serveLevelHistory(
  request: Request, headers: Record<string, string>, { now = Date.now(), fetcher = fetch }: { now?: number; fetcher?: HistoryFetch } = {},
) {
  const reply = (error: string, status: number) => Response.json({ error }, { status, headers });
  if (request.method !== 'GET') return reply('Method not allowed', 405);

  const params = new URL(request.url).searchParams;
  const role = params.get('gauge');
  const range = params.get('range');
  if (params.size !== 2 || !isKey(levelHistoryStations, role) || !isKey(daysByRange, range)) {
    return reply('Unknown gauge or range', 400);
  }

  // Align the window so requests in the same quarter-hour use one upstream cache URL.
  const to = Math.floor(now / quarterHour) * quarterHour;
  const upstream = new URL('https://rivers-and-seas.naturalresources.wales/graph/getdata');
  upstream.search = new URLSearchParams({
    parameterId: String(levelHistoryStations[role].parameterId),
    from: new Date(to - daysByRange[range] * day).toISOString(),
    to: new Date(to).toISOString(),
  }).toString();
  try {
    const response = await fetcher(upstream, {
      headers: { Accept: 'application/json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
      cf: { cacheEverything: true, cacheTtlByStatus: { '200': 600, '201-599': -1 } },
    });
    if (response.status !== 200 || !response.body || !response.headers.get('Content-Type')?.includes('application/json')) {
      await response.body?.cancel();
      return reply('Gauge history unavailable', 502);
    }
    // Stream the readings. Parsing and aggregation belong to the selected chart.
    return new Response(response.body, { headers: { ...headers, 'Cache-Control': 'private, max-age=300' } });
  } catch {
    return reply('Gauge history unavailable', 502);
  }
}
