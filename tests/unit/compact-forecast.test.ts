import { buildModelData } from '../../scripts/lib/model-data.mjs';
import config from '../../workers/data-refresh/model-config.json';

const now = new Date('2026-11-10T12:00:00Z');
afterEach(() => vi.restoreAllMocks());

function provider(urlValue: string) {
  const url = new URL(urlValue);
  if (url.pathname.startsWith('/Station/GetData/')) {
    const river = url.pathname.endsWith('/4083');
    return { id: river ? 4083 : 72839, title: { english: river ? 'Bridgend' : 'Newport' },
      parameters: [{ id: river ? 110 : 10254, typeText: { english: river ? 'River Level' : 'Tide Level' },
        latestTime: '2026-11-10T11:45:00Z', latestValue: .4, unit: river ? 'm' : 'mAOD' }] };
  }
  if (url.pathname === '/graph/getdata') return { data: Array.from({ length: 192 }, (_, i) => ({
    x: new Date(now.getTime() - (192 - i) * 900000).toISOString(),
    y: url.searchParams.get('parameterId') === '110' ? .2 + i / 1000 : Math.cos(i * Math.PI / 25),
  })) };
  if (url.hostname === 'api.open-meteo.com') return { hourly: {
    time: Array.from({ length: 48 }, (_, i) => new Date(Date.UTC(2026, 10, 10, i)).toISOString().slice(0, 16)),
    rain: Array.from({ length: 48 }, (_, i) => i % 4 / 10), precipitation_probability: Array(48).fill(30),
  } };
  if (url.hostname === 'marine-api.open-meteo.com') return { latitude: 51.461, longitude: -3.631,
    hourly_units: { time: 'unixtime', sea_level_height_msl: 'm' }, hourly: {
      time: Array.from({ length: 96 }, (_, i) => now.getTime() / 1000 - 86400 + i * 3600),
      sea_level_height_msl: Array.from({ length: 96 }, (_, i) => Math.cos(i * Math.PI / 6)),
    } };
  throw new Error('Unexpected fixture request');
}

it('builds the public forecast without unused summary metadata or locale formatting', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(now.getTime());
  const fetcher = vi.fn(async (url: string) => new Response(JSON.stringify(provider(url))));
  const descriptor = Object.getOwnPropertyDescriptor(Intl.DateTimeFormat.prototype, 'format')!;
  const formatting = vi.fn(() => { throw new Error('Compact forecasts must not format legacy summaries'); });
  Object.defineProperty(Intl.DateTimeFormat.prototype, 'format', { configurable: true, get: formatting });
  try {
    const compact = await buildModelData({ config, now, fetcher });
    expect(compact.live).toMatchObject({
      sourceStations: expect.any(Array),
      current: { state: expect.stringMatching(/^(Likely Passable|Caution|Likely Unpassable)$/) },
    });
    expect(Number.isFinite(Date.parse(compact.live.generatedAt))).toBe(true);
    expect(compact.live).not.toHaveProperty('shortHorizonPrediction');
    expect(compact.forecast.hours).toHaveLength(24);
    for (const hour of compact.forecast.hours) {
      expect(Date.parse(hour.timestamp)).toBeGreaterThanOrEqual(now.getTime());
      expect(hour.riskScore).toBeTypeOf('number');
      expect(hour.state).toMatch(/^(Likely Passable|Caution|Likely Unpassable)$/);
    }
    expect(compact.forecast).not.toHaveProperty('summary');
    expect(formatting).not.toHaveBeenCalled();
  } finally {
    Object.defineProperty(Intl.DateTimeFormat.prototype, 'format', descriptor);
  }
});

it.each([
  ['HTTP 503', () => new Response(null, { status: 503 })],
  ['a timeout', () => { throw new DOMException('Fixture timeout', 'TimeoutError'); }],
  ['malformed JSON', () => new Response('{')],
  ['missing rainfall values', () => Response.json({ hourly: { time: [], rain: [] } })],
] as const)('keeps readings and tide timing available when rainfall returns %s', async (_failure, rainResponse) => {
  vi.spyOn(Date, 'now').mockReturnValue(now.getTime());
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const fetcher = async (url: string) => new URL(url).hostname === 'api.open-meteo.com'
    ? rainResponse() : Response.json(provider(url));
  const { live, forecast } = await buildModelData({ config, now, fetcher });
  expect(live.current).toMatchObject({
    riverLevelM: .391, tideLevelMAOD: expect.any(Number), state: null, riskScore: null, unavailableReason: 'rainfall',
  });
  expect(live.current).not.toHaveProperty('riskComponents');
  expect(live.freshness).toMatchObject({ stale: false, oldestObservationAt: '2026-11-10T11:45:00.000Z' });
  expect(live.recentLevels.river.length).toBeGreaterThan(0);
  expect(live.tideTiming.events.length).toBeGreaterThan(0);
  expect(forecast).toEqual({ generatedAt: now.toISOString(), horizonHours: 0, hours: [] });
});

it.each([[0, 0, 0], [5, 100, 1]])('scores verified %s mm of rainfall at %s percent probability', async (rain, probability, component) => {
  vi.spyOn(Date, 'now').mockReturnValue(now.getTime());
  const fetcher = async (url: string) => {
    const body = provider(url);
    if (new URL(url).hostname === 'api.open-meteo.com' && body.hourly && 'rain' in body.hourly) {
      body.hourly.rain!.fill(rain);
      body.hourly.precipitation_probability!.fill(probability);
    }
    return Response.json(body);
  };
  const { live, forecast } = await buildModelData({ config, now, fetcher });
  expect(live.current.riskComponents.rain).toBe(component);
  expect(live.current.riskScore).toBeTypeOf('number');
  expect(live.current).not.toHaveProperty('unavailableReason');
  expect(forecast.hours).toHaveLength(24);
  expect(forecast.hours[0]).toMatchObject({ rainfallMm: rain, precipitationProbabilityPct: probability });
});
