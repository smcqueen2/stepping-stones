import type { FloodWarning, FloodWarnings } from '../../src/lib/types.ts';
import { asArray, asRecord, type ProviderFetch } from './provider-json.ts';
import areas from '../../data/nrw-warning-areas.json' with { type: 'json' };

export const NRW_WARNING_ENDPOINT = 'https://api.naturalresources.wales/floodwarnings/v3/all';
export const warningUrl = (id: string) => `https://flood-warning.naturalresources.wales/Detail/${id}`;
const severityNames = ['Severe Flood Warning', 'Flood Warning', 'Flood Alert', 'Warning no longer in force'];
const cleanText = (value: unknown, limit: number) => typeof value === 'string' && value.trim() && value.length <= limit ? value.trim() : undefined;

function time(value: unknown, now: Date) {
  // NRW also sends Unix milliseconds. Reject seconds and unqualified date strings.
  let at = NaN;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 1_000_000_000_000) at = value;
  else if (typeof value === 'string' && /(Z|[+-]\d{2}:\d{2})$/i.test(value)) at = Date.parse(value);
  if (!Number.isFinite(at) || at > now.getTime() + 10 * 60000) throw new Error('Invalid warning timestamp');
  return new Date(at).toISOString();
}

/** The supported v3 contract is one complete GeoJSON FeatureCollection, not the public website's HTML. */
export function parseWarningFeed(input: unknown, now = new Date()): FloodWarning[] {
  const feed = asRecord(input);
  const features = asArray(feed?.features);
  if (feed?.type !== 'FeatureCollection' || !features || features.length > 5000
    || feed.nextLink || asRecord(feed.links)?.next || feed.exceededTransferLimit || feed.hasMore
    || asArray(feed.links)?.some(link => asRecord(link)?.rel === 'next')
    || typeof feed.numberMatched === 'number' && feed.numberMatched > features.length) throw new Error('Incomplete warning feed');
  const warnings: FloodWarning[] = [];
  const seen = new Set<string>();
  for (const item of features) {
    const feature = asRecord(item);
    const p = asRecord(feature?.properties);
    const id = cleanText(p?.FWACODE, 30);
    // A broken feature could conceal a relevant area; it cannot confirm a clean local result.
    if (feature?.type !== 'Feature' || !p || !id) throw new Error('Invalid warning feature');
    const area = areas.find(item => item.id === id);
    if (!area) continue;
    if (seen.has(id)) throw new Error('Duplicate warning area');
    seen.add(id);
    const severity = typeof p.SEVERITYVALUE === 'number' ? p.SEVERITYVALUE
      : typeof p.SEVERITYVALUE === 'string' && /^[1-4]$/.test(p.SEVERITYVALUE) ? Number(p.SEVERITYVALUE) : NaN;
    if (severity !== 1 && severity !== 2 && severity !== 3 && severity !== 4) throw new Error('Unknown warning severity');
    const name = severityNames[severity - 1];
    if (typeof p.SEVERITY !== 'string' || p.SEVERITY.toLowerCase() !== name.toLowerCase()) throw new Error('Unknown warning severity');
    const description = cleanText(p.DESCRIPTION, 1000);
    const message = cleanText(p.RIM_ENGLISH, 12000);
    if (!description || !message) throw new Error('Incomplete warning message');
    if (![true, false, null, 'True', 'False', 'true', 'false'].some(value => value === p.TIDAL)) throw new Error('Unknown warning type');
    const tidal = p.TIDAL === null ? null : [true, 'True', 'true'].some(value => value === p.TIDAL);
    warnings.push({ areaId: id, areaName: area.name, scope: area.scope, severity, severityName: name,
      description, message, tidal, raisedAt: time(p.TIMERAISED, now),
      severityChangedAt: time(p.SEVERITY_CHANGED, now), updatedAt: time(p.RIM_CHANGED, now), sourceUrl: warningUrl(id) });
  }
  return warnings;
}

/** Do not log response bodies, request headers, keys or provider errors. */
export async function fetchWarnings({ key, previous, fetcher = fetch, now = new Date() }: {
  key?: string;
  previous?: FloodWarnings;
  fetcher?: ProviderFetch;
  now?: Date;
}): Promise<FloodWarnings> {
  const attemptedAt = now.toISOString();
  const unavailable = (reason: string): FloodWarnings => ({ status: 'unavailable', attemptedAt, reason,
    ...(previous?.status === 'available' ? { lastKnown: { checkedAt: previous.checkedAt, warnings: previous.warnings } }
      : previous?.lastKnown ? { lastKnown: previous.lastKnown } : {}) });
  if (!key?.trim()) return unavailable('not-configured');
  try {
    const response = await fetcher(NRW_WARNING_ENDPOINT, { signal: AbortSignal.timeout(15000),
      headers: { Accept: 'application/geo+json, application/json', 'Ocp-Apim-Subscription-Key': key.trim(),
        'User-Agent': 'stepping-stones-data-generator/1.2', 'Cache-Control': 'no-cache' } });
    if (response.status !== 200 || response.headers.has('content-range')) return unavailable(response.status === 401 || response.status === 403 ? 'authentication' : 'request-failed');
    // Reject a demonstrably old intermediary cache even when the HTTP request succeeds.
    const age = response.headers.get('age');
    if (age !== null && (!/^\d+$/.test(age) || Number(age) > 15 * 60)) return unavailable('stale-response');
    try {
      const warnings = parseWarningFeed(await response.json(), now);
      return { status: 'available', attemptedAt, checkedAt: attemptedAt, warnings };
    } catch {
      return unavailable('invalid-response');
    }
  } catch {
    return unavailable('request-failed');
  }
}
