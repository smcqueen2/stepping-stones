import { buildModelData } from '../../scripts/lib/model-data.ts';
import config from '../../workers/data-refresh/model-config.json';
import type { SourceStation } from '../../src/lib/types';

const now = new Date('2026-11-10T12:00:00Z');
afterEach(() => vi.restoreAllMocks());

const gauges = new Map<number, [number, string]>([
  [4083, [110, 'Bridgend']],
  [72839, [10254, 'Newport']],
  [72639, [10245, 'Avonmouth Portbury']],
  [72439, [10249, 'Ilfracombe']],
]);

function provider(urlValue: string) {
  const url = new URL(urlValue);
  if (url.pathname.startsWith('/Station/GetData/')) {
    const id = Number(url.pathname.split('/').at(-1));
    const [parameterId, name] = gauges.get(id)!;
    const river = id === 4083;
    return { id, status: river ? 1 : 4, title: { english: name },
      parameters: [{ id: parameterId, locationId: id, typeText: { english: river ? 'River Level' : 'Tide Level' },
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
  expect(live.recentLevels?.river.length).toBeGreaterThan(0);
  expect(live.tideTiming?.events.length).toBeGreaterThan(0);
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
  expect(live.current.riskComponents?.rain).toBe(component);
  expect(live.current.riskScore).toBeTypeOf('number');
  expect(live.current).not.toHaveProperty('unavailableReason');
  expect(forecast.hours).toHaveLength(24);
  expect(forecast.hours[0]).toMatchObject({ rainfallMm: rain, precipitationProbabilityPct: probability });
});

it.each([
  ['station ID', { id: 4099 }, {}],
  ['parameter ID', {}, { id: 64 }],
  ['parameter location', {}, { locationId: 4099 }],
  ['measurement type', {}, { typeText: { english: 'Tide Level' } }],
  ['unit', {}, { unit: 'mAOD' }],
  ['unqualified timestamp', {}, { latestTime: '2026-11-10T11:45:00' }],
  ['invalid timestamp', {}, { latestTime: 'unknown' }],
  ['future timestamp', {}, { latestTime: '2026-11-10T12:15:00Z' }],
] as const)('withholds the model when the Bridgend gauge has an invalid %s', async (_field, station, parameter) => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const fetcher = vi.fn(async (url: string) => {
    const body = provider(url);
    return Response.json(body.id === 4083
      ? { ...body, ...station, parameters: [{ ...body.parameters![0], ...parameter }] }
      : body);
  });
  const { live, forecast } = await buildModelData({ config, now, fetcher });
  expect(live.current).toMatchObject({
    riverLevelM: null, tideLevelMAOD: expect.any(Number), riskScore: null, state: null, unavailableReason: 'gauges',
  });
  expect(live.sourceStations.map((station: SourceStation) => station.stationId)).toEqual([72839]);
  expect(live.tideTiming?.events.length).toBeGreaterThan(0);
  expect(forecast.hours).toEqual([]);
  expect(fetcher).not.toHaveBeenCalledWith(expect.stringContaining('parameterId=110'), expect.anything());
  expect(fetcher).not.toHaveBeenCalledWith(expect.stringContaining('api.open-meteo.com/v1/forecast'), expect.anything());
});

it('uses the configured parameter and reproduces the same result with a different wall clock', async () => {
  const fetcher = vi.fn(async (url: string) => {
    const body = provider(url);
    if (body.id === 4083) body.parameters!.unshift({ ...body.parameters![0], id: 112 });
    return Response.json(body);
  });
  const wallClock = vi.spyOn(Date, 'now').mockReturnValue(now.getTime());
  const first = await buildModelData({ config, now, fetcher });
  wallClock.mockReturnValue(now.getTime() + 86_400_000);
  expect(await buildModelData({ config, now, fetcher })).toEqual(first);
  expect(first.live.sourceStations.map((station: SourceStation) => station.parameterId)).toEqual([110, 10254]);
  expect(first.live.freshness).toMatchObject({ ageMinutes: 15, stale: false });
  expect(first.forecast.hours).toHaveLength(24);
  expect(fetcher.mock.calls.map(([url]) => url).filter(url => url.includes('/Station/GetData/')))
    .toEqual(expect.arrayContaining([expect.stringContaining('/4083?'), expect.stringContaining('/72839?')]));
  expect(fetcher.mock.calls.filter(([url]) => url.includes('/Station/GetData/'))).toHaveLength(4);
});

it('falls back in order when the primary series is stale and the second gauge has too few distinct readings', async () => {
  const fetcher = vi.fn(async (url: string) => {
    const body = provider(url);
    const parameterId = new URL(url).searchParams.get('parameterId');
    if (parameterId === '10254') body.data!.splice(-12);
    if (parameterId === '10245') body.data = Array(12).fill(body.data!.at(-1));
    return Response.json(body);
  });
  const { live, forecast } = await buildModelData({ config, now, fetcher });
  expect(live.sourceStations.map((station: SourceStation) => station.parameterId)).toEqual([110, 10249]);
  expect(live.freshness).toMatchObject({ ageMinutes: 15, stale: false });
  expect(forecast.hours).toHaveLength(24);
  expect(fetcher.mock.calls.map(([url]) => new URL(url).searchParams.get('parameterId')).filter(id => id?.startsWith('102')))
    .toEqual(['10254', '10245', '10249']);
});

it('excludes future, unqualified and out-of-window observations while retaining zero and negative levels', async () => {
  const fetcher = async (url: string) => {
    const body = provider(url);
    if (body.data) {
      body.data.at(-1)!.y = new URL(url).searchParams.get('parameterId') === '110' ? 0 : -0.2;
      body.data.push(
        { x: '2026-11-10T12:15:00Z', y: 99 },
        { x: '2026-11-10T11:59:00', y: 99 },
        { x: '2026-11-08T11:59:00Z', y: 99 },
      );
    }
    return Response.json(body);
  };
  const { live, forecast } = await buildModelData({ config, now, fetcher });
  expect(live.current).toMatchObject({ riverLevelM: 0, tideLevelMAOD: -.2, riskScore: expect.any(Number) });
  expect(live.current.riskComponents?.river).toBe(0);
  expect(live.freshness.ageMinutes).toBe(15);
  expect(forecast.hours).toHaveLength(24);
});

it('keeps the freshest stale tide reading for reference without publishing an estimate', async () => {
  const fetcher = async (url: string) => {
    const body = provider(url);
    const parameterId = new URL(url).searchParams.get('parameterId');
    // Bridgend remains current. All regional tide series are stale even with recent metadata.
    if (parameterId?.startsWith('102')) body.data!.splice(parameterId === '10245' ? -8 : -12);
    return Response.json(body);
  };
  const { live, forecast } = await buildModelData({ config, now, fetcher });
  expect(live.sourceStations.map((station: SourceStation) => station.stationId)).toEqual([4083, 72639]);
  expect(live.freshness).toMatchObject({ ageMinutes: 135, stale: true });
  expect(live.current).toMatchObject({ riskScore: null, state: null, unavailableReason: 'gauges', tideLevelMAOD: expect.any(Number) });
  expect(forecast.hours).toEqual([]);
});

it('publishes explicit unavailability when no model gauge can be reached', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const fetcher = async (url: string) => new URL(url).hostname === 'rivers-and-seas.naturalresources.wales'
    ? new Response(null, { status: 503 }) : Response.json(provider(url));
  const { live, forecast } = await buildModelData({ config, now, fetcher });
  expect(live.freshness).toMatchObject({ ageMinutes: null, oldestObservationAt: null, latestObservationAt: null });
  expect(live.current).toMatchObject({ riskScore: null, state: null, riverLevelM: null, tideLevelMAOD: null, unavailableReason: 'gauges' });
  expect(live.sourceStations).toEqual([]);
  expect(live.tideTiming?.events.length).toBeGreaterThan(0);
  expect(forecast.hours).toEqual([]);
});
