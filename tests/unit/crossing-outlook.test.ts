// @vitest-environment jsdom
import { crossingReason, installCrossingOutlook, selectOutlook, waterAppearance, type OutlookData } from '../../src/lib/crossing-outlook';
import { forecastWindow } from '../../src/lib/forecast-chart';
import type { ForecastHour, LivePayload } from '../../src/lib/types';
import { monitoringFixture, warningFixture } from '../fixtures/monitoring';

const now = Date.parse('2026-10-24T16:40:00Z');
const iso = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
const weights = { tide: .45, river: .35, rain: .2 };
function fixture(): OutlookData {
  const live: LivePayload = {
    generatedAt: iso(-5), sourceStations: [],
    tideTiming: { generatedAt: iso(-5), source: 'Open-Meteo Marine', location: 'Ogmore coast', latitude: 51.458, longitude: -3.708,
      validFrom: iso(-1440), validTo: iso(2880), events: [{ type: 'low', time: iso(-160) }, { type: 'high', time: iso(200) },
        { type: 'low', time: iso(590) }, { type: 'high', time: iso(950) }] },
    freshness: { generatedAt: iso(-5), latestObservationAt: iso(-10), ageMinutes: 5, stale: false },
    current: { riverLevelM: .8, tideLevelMAOD: -1.2, riverTrendMPerHour: .1, tideTrendMPerHour: .2,
      riskScore: .3, riskComponents: { river: .3, tide: .3, rain: .3 }, state: 'Likely Passable', reason: 'Lower predicted risk.' },
  };
  const hour = (at: number, risk: number): ForecastHour => ({
    timestamp: iso(at), projectedRiverLevelM: 1.1, projectedTideLevelMAOD: 2.2, rainfallMm: .5, precipitationProbabilityPct: 60,
    riskComponents: { tide: risk, river: risk, rain: risk }, riskScore: risk,
    state: risk < .45 ? 'Likely Passable' : risk < .7 ? 'Caution' : 'Likely Unpassable',
  });
  return { live, monitoring: monitoringFixture(now), config: { freshness: { staleAfterMinutes: 120 },
    stateThresholds: { likelyPassableMax: .45, cautionMax: .7 }, weights,
    rainScaling: { millimetresForHighRisk: 5 } },
    forecast: { generatedAt: iso(-5), horizonHours: 24,
    hours: [hour(-40, .99), hour(20, .3), hour(80, .55), hour(200, .85)] } };
}

describe('plain-language crossing reasons', () => {
  it.each([
    [{ river: .9, tide: .9, rain: 0 }, 'River and tide levels are high.'],
    [{ river: .9, tide: .5, rain: 0 }, 'River level is high.'],
    [{ river: .5, tide: .9, rain: 0 }, 'Tide level is high.'],
    [{ river: .9, tide: .1, rain: 0 }, 'River is high, but tide is low.'],
    [{ river: .1, tide: .9, rain: 0 }, 'Tide is high, but river level is low.'],
    [{ river: .1, tide: .1, rain: 0 }, 'River and tide levels are low.'],
    [{ river: .1, tide: .5, rain: 0 }, 'River level is low.'],
    [{ river: .5, tide: .1, rain: 0 }, 'Tide level is low.'],
    [{ river: .5, tide: .5, rain: 0 }, 'River and tide levels are moderate.'],
    [{ river: .5, tide: .5, rain: .9 }, 'Rain could raise river levels.'],
    [{ river: .8, tide: .5, rain: .95 }, 'River level is high.'],
  ] as const)('describes the existing model inputs %j', (components, expected) => {
    expect(crossingReason(components, weights)).toBe(expected);
  });

  it('keeps a neutral explanation when cause data is absent, invalid or disabled', () => {
    const fallback = 'Based on the latest water readings.';
    expect(crossingReason(undefined, weights)).toBe(fallback);
    expect(crossingReason({ river: .9, tide: .5, rain: 0 })).toBe(fallback);
    expect(crossingReason({ river: NaN, tide: .9, rain: 0 }, weights)).toBe(fallback);
    expect(crossingReason({ river: 1.1, tide: .9, rain: 0 }, weights)).toBe(fallback);
    expect(crossingReason({ river: .9, tide: .5, rain: 0 }, { ...weights, river: 0 })).toBe(fallback);
    const data = fixture();
    delete data.live!.current.riskComponents;
    expect(selectOutlook(data, 0, now)).toMatchObject({ available: true, state: 'Likely Passable' });
  });
});

describe('selected prediction and illustrated water', () => {
  it('keeps hourly points in the next 12 hours and clips the last segment to the window', () => {
    const data = fixture();
    const hour = data.forecast!.hours[1];
    const window = forecastWindow([
      ...data.forecast!.hours,
      { ...hour, timestamp: iso(680), riskScore: .4, projectedRiverLevelM: .8, projectedTideLevelMAOD: -2,
        riskComponents: { river: .3, tide: .2, rain: .4 } },
      { ...hour, timestamp: iso(740), riskScore: .7, projectedRiverLevelM: 1.1, projectedTideLevelMAOD: 1,
        riskComponents: { river: .6, tide: .8, rain: .4 } },
    ], now, { score: .3, state: 'Likely Passable' })!;
    expect(window.points.map(point => point.at)).toEqual([0, 20, 80, 200, 680].map(minutes => Date.parse(iso(minutes))));
    expect(window.end).toBe(Date.parse(iso(720)));
    expect(window.endValues?.score).toBeCloseTo(.6);
    expect(window.endValues?.river).toBeCloseTo(.5);
    expect(window.endValues?.tide).toBeCloseTo(.6);
    expect(window.points.at(-1)).toMatchObject({ riverLevel: .8, tideLevel: -2 });
    expect(forecastWindow([{ ...hour, timestamp: iso(780) }], now, { score: .3, state: 'Likely Passable' })).toBeUndefined();
  });

  it('uses the actual future hour for each preset and keeps gauge units separate', () => {
    const data = fixture();
    const next = selectOutlook(data, 60, now);
    const later = selectOutlook(data, 180, now);
    expect(next).toMatchObject({ available: true, state: 'Caution', at: Date.parse(iso(80)), river: 1.1, tide: 2.2 });
    expect(later).toMatchObject({ available: true, state: 'Likely Unpassable', at: Date.parse(iso(200)) });
    expect(selectOutlook(data, 0, now)).toMatchObject({ state: 'Likely Passable', river: .8, tide: -1.2 });
  });
  it('does not substitute a past prediction, a distant hour or an expired forecast', () => {
    const data = fixture();
    expect(selectOutlook(data, iso(-40), now).available).toBe(false);
    expect(selectOutlook(data, 600, now).available).toBe(false);
    data.forecast!.generatedAt = iso(-180);
    expect(selectOutlook(data, 60, now).available).toBe(false);
    expect(selectOutlook(data, 0, now).available).toBe(true);
    delete data.forecast;
    expect(selectOutlook(data, 0, now).available).toBe(true);
  });
  it('recomputes age in an open tab and rejects invalid or future-dated data', () => {
    const data = fixture();
    expect(selectOutlook(data, 0, now + 121 * 60_000)).toMatchObject({ available: false, stale: true });
    data.live!.freshness.oldestObservationAt = iso(-180);
    expect(selectOutlook(data, 0, now).available).toBe(false);
    delete data.live!.freshness.oldestObservationAt;
    data.live!.generatedAt = iso(11);
    expect(selectOutlook(data, 0, now).available).toBe(false);
    data.live!.generatedAt = iso(-5);
    data.live!.current.riskScore = NaN;
    expect(selectOutlook(data, 0, now).available).toBe(false);
  });
  it('increases bounded stone coverage and current with risk; missing data is neutral', () => {
    const views = [.2, .4, .6, .8, 1].map(score => waterAppearance(score));
    expect(views[0].coverage).toBe(0);
    expect(views.at(-1)!.coverage).toBe(1);
    for (let i = 1; i < views.length; i++) {
      expect(views[i].coverage).toBeGreaterThanOrEqual(views[i - 1].coverage);
      expect(views[i].currentSpeed).toBeGreaterThanOrEqual(views[i - 1].currentSpeed);
    }
    expect(waterAppearance().coverage).toBe(.5);
  });
});

describe('forecast overlay controls', () => {
  let controller: ReturnType<typeof installCrossingOutlook>;
  beforeEach(() => {
    vi.useFakeTimers(); vi.setSystemTime(now);
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    document.body.innerHTML = `<div class="hero-art"><img id="river-high" data-src="/river-high.webp"></div>
      <h1 id="outlook-title"><span id="outlook-state"></span></h1><p id="outlook-description"></p><span id="outlook-horizon"></span><p id="outlook-model-result"></p>
      <div id="nrw-warning"><strong id="nrw-warning-title"></strong><p id="nrw-warning-detail"></p></div>
      <section class="water-level-card"><p id="water-level-age"></p>
        <div id="water-level-river"><span id="river-glance-value"></span><span id="river-glance-trend"></span><span id="river-glance-source"></span></div>
        <div id="water-level-tide"><span id="tide-glance-status"></span><span id="tide-glance-high"></span><span id="tide-glance-countdown"></span><span id="tide-glance-low"></span></div></section>
      <span id="tide-value"></span><span id="river-value"></span><span id="outlook-freshness"></span><span id="data-freshness"></span><span id="footer-updated"></span>
      <button data-outlook-minutes="0"></button><button data-outlook-minutes="60"></button><button data-outlook-minutes="180"></button>
      <dialog id="live"><div id="readings-ewenny-graph"></div><div id="readings-downstream-graph"></div>
        <div id="readings-river-graph"></div><div id="readings-tide-graph"></div></dialog>
      <dialog><div id="forecast-warning"><strong id="forecast-warning-title"></strong><p id="forecast-warning-detail"></p>
        <span id="forecast-warning-checked"></span><a id="forecast-warning-link"></a></div><div id="forecast-chart"></div></dialog>`;
    document.querySelector<HTMLImageElement>('img')!.decode = vi.fn().mockResolvedValue(undefined);
    controller = installCrossingOutlook();
    controller.setData(fixture());
  });
  afterEach(() => { controller.dispose(); vi.restoreAllMocks(); vi.useRealTimers(); document.body.innerHTML = ''; });
  const click = (n: number) => document.querySelector<HTMLButtonElement>(`[data-outlook-minutes="${n}"]`)!.click();
  const state = () => document.getElementById('outlook-state')!;
  it('shows four gauge charts when Live readings opens and handles a stale tide series independently', async () => {
    const data = fixture();
    const live = data.live!;
    live.sourceStations = [
      { role: 'river', source: 'NRW', stationId: 4083, stationTitle: 'Ogmore at Bridgend', parameterId: 110 },
      { role: 'tide', source: 'NRW', stationId: 72839, stationTitle: 'Newport tide gauge', parameterId: 10254 },
    ];
    live.recentLevels = {
      from: iso(-720), to: iso(0),
      river: [{ time: iso(-30), value: .4 }, { time: iso(-15), value: .42 }],
      tide: [{ time: iso(-30), value: -2 }, { time: iso(-15), value: -1 }],
    };
    controller.setData(data);
    const readings = document.querySelector<HTMLDialogElement>('#live')!;
    expect(readings.querySelectorAll('svg')).toHaveLength(0);
    readings.open = true;
    await Promise.resolve();
    expect([...readings.querySelectorAll('[role="slider"]')].map(chart => chart.getAttribute('aria-label'))).toEqual([
      'Ewenny at Keepers Lodge reading time', 'Ogmore at Penybont reading time',
      'Ogmore at Bridgend reading time', 'Newport tide gauge reading time',
    ]);
    expect(readings.querySelector('#readings-tide-graph .level-graph-readings strong')!.textContent).toBe('-1.000 mAOD');
    expect(readings.querySelectorAll('.level-graph-reference')).toHaveLength(2);

    live.freshness.stale = true;
    live.recentLevels.tide = [{ time: iso(-165), value: -2 }, { time: iso(-150), value: -1 }];
    controller.setData(data);
    expect(readings.querySelectorAll('svg')).toHaveLength(3);
    expect(readings.querySelector('#readings-tide-graph')!.textContent).toBe('History out of date');
    expect(readings.querySelector('#readings-river-graph svg')).not.toBeNull();
  });
  it.each([
    ['rainfall', 'Rainfall data is unavailable.'],
    ['gauges', 'River or tide gauge data is unavailable.'],
  ] as const)('withdraws estimates on missing %s and keeps independent readings and official warnings visible', (unavailableReason, reason) => {
    const chart = document.getElementById('forecast-chart')!;
    expect(chart.querySelector('svg')).not.toBeNull();
    click(60);
    const interrupted = fixture();
    interrupted.live!.current = {
      ...interrupted.live!.current, riskComponents: undefined, riskScore: null, state: null,
      unavailableReason, reason,
    };
    if (unavailableReason === 'gauges') {
      Object.assign(interrupted.live!.current, { riverLevelM: null, tideLevelMAOD: null });
      Object.assign(interrupted.live!.freshness, { oldestObservationAt: null, latestObservationAt: null, ageMinutes: null });
    }
    // An older forecast may still be held by the client.
    controller.setData(interrupted);
    expect(state().textContent).toBe('Outlook unavailable');
    expect(document.getElementById('outlook-description')!.textContent).toBe(reason);
    expect(chart.querySelector('svg')).toBeNull();
    expect(chart.textContent).toBe(`Forecast unavailable. ${reason}`);
    expect(document.querySelector<HTMLButtonElement>('[data-outlook-minutes="60"]')!.disabled).toBe(true);
    expect(document.getElementById('river-glance-value')!.textContent).toBe('0.27');
    expect(document.getElementById('tide-value')!.textContent).toBe(unavailableReason === 'rainfall' ? '-1.200 mAOD' : '--');
    expect(document.getElementById('tide-glance-high')!.textContent).toContain('High');

    interrupted.monitoring!.floodWarnings = { status: 'available', attemptedAt: iso(0), checkedAt: iso(0), warnings: [warningFixture(now)] };
    controller.setData(interrupted);
    expect(state().textContent).toBe('Do not cross');
    expect(document.getElementById('nrw-warning-title')!.textContent).toBe('NRW Flood Warning');
    expect(document.getElementById('outlook-model-result')!.textContent).toBe(reason);

    const recovered = fixture();
    recovered.monitoring!.floodWarnings = { status: 'available', attemptedAt: iso(1), checkedAt: iso(1), warnings: [] };
    controller.setData(recovered);
    expect(state().textContent).toBe('Caution');
    expect(chart.querySelector('svg')).not.toBeNull();
  });
  it('distinguishes the oldest gauge observation from a recently refreshed snapshot', () => {
    const data = fixture();
    data.live!.generatedAt = iso(-1);
    data.live!.freshness.oldestObservationAt = iso(-95);
    data.live!.freshness.latestObservationAt = iso(-10);
    data.live!.freshness.ageMinutes = 94;
    controller.setData(data);
    expect(document.getElementById('outlook-freshness')!.textContent).toBe('Oldest gauge reading 95 min ago.');
    expect(selectOutlook(data, 0, now).available).toBe(true);
    data.live!.freshness.oldestObservationAt = iso(-125);
    controller.setData(data);
    expect(document.getElementById('outlook-freshness')!.textContent).toBe('Data out of date');
    expect(selectOutlook(data, 0, now)).toMatchObject({ available: false, stale: true });
  });
  it('keeps the measured river and current coastal tide timings independent of future crossing selection', () => {
    const data = fixture();
    data.live!.sourceStations = [
      { role: 'river', stationId: 4083, stationTitle: 'Ogmore at Bridgend', parameterId: 110, source: 'NRW' },
      { role: 'tide', stationId: 72839, stationTitle: 'Newport tide gauge', parameterId: 10254, source: 'NRW' },
    ];
    controller.setData(data);
    expect(document.getElementById('river-glance-value')!.textContent).toBe('0.27');
    expect(document.getElementById('tide-glance-status')!.textContent).toBe('Coming in');
    expect(document.getElementById('tide-glance-high')!.textContent).toBe('High tide ~21:00');
    expect(document.getElementById('tide-glance-countdown')!.textContent).toBe('About 3h 30m until high tide');
    expect(document.getElementById('river-glance-trend')!.textContent).toBe('↑ Recent rise');
    expect(document.getElementById('river-glance-source')!.textContent).toBe('Keepers Lodge · River Ewenny');
    expect(document.getElementById('tide-value')!.textContent).toBe('-1.200 mAOD');
    expect(document.getElementById('water-level-age')!.textContent).toBe('Ewenny · 10 min old');
    click(180);
    expect(state().textContent).toBe('Likely Unpassable');
    expect(document.getElementById('river-glance-value')!.textContent).toBe('0.27');
    expect(document.getElementById('tide-glance-high')!.textContent).toBe('High tide ~21:00');
    data.live!.sourceStations[1].stationTitle = 'Fallback coastal gauge';
    controller.setData(data);
    expect(document.getElementById('tide-glance-high')!.textContent).toBe('High tide ~21:00');
  });
  it('accepts zero and negative gauge values and validates each reading and trend independently', () => {
    const data = fixture();
    Object.assign(data.live!.current, { riverLevelM: 0, tideLevelMAOD: -4.2, riverTrendMPerHour: -.1, tideTrendMPerHour: .001 });
    Object.assign(data.monitoring!.gauges.ewenny, { value: 0, trendMPerHour: -.1 });
    controller.setData(data);
    expect(document.getElementById('river-glance-value')!.textContent).toBe('0.00');
    expect(document.getElementById('tide-value')!.textContent).toBe('-4.200 mAOD');
    expect(document.getElementById('river-glance-trend')!.textContent).toBe('↓ Recent fall');
    Object.assign(data.live!.current, { tideLevelMAOD: NaN, riverTrendMPerHour: NaN });
    data.monitoring!.gauges.ewenny.trendMPerHour = NaN;
    controller.setData(data);
    expect(document.getElementById('river-glance-value')!.textContent).toBe('0.00');
    expect(document.getElementById('river-glance-trend')!.textContent).toBe('Trend unavailable');
    expect(document.getElementById('water-level-river')!.dataset.available).toBe('true');
    expect(document.getElementById('tide-value')!.textContent).toBe('--');
    expect(document.getElementById('water-level-tide')!.dataset.available).toBe('true');
    delete data.live!.tideTiming;
    controller.setData(data);
    expect(document.getElementById('tide-glance-status')!.textContent).toBe('Times unavailable');
    expect(document.getElementById('tide-glance-countdown')!.textContent).toBe('');
    expect(document.getElementById('water-level-tide')!.dataset.available).toBe('false');
  });
  it('clears local values on invalid, stale or missing local readings without coupling them to model freshness', () => {
    const data = fixture();
    data.live!.generatedAt = iso(11);
    controller.setData(data);
    expect(document.getElementById('river-glance-value')!.textContent).toBe('0.27');
    data.monitoring!.gauges.ewenny.observedAt = iso(11);
    controller.setData(data);
    expect(document.getElementById('river-glance-value')!.textContent).toBe('—');
    expect(document.getElementById('water-level-age')!.textContent).toBe('Ewenny reading unavailable');
    data.live!.generatedAt = iso(-5);
    data.live!.freshness.stale = true;
    data.monitoring!.gauges.ewenny.observedAt = iso(-180);
    controller.setData(data);
    expect(document.getElementById('water-level-age')!.textContent).toBe('Ewenny reading out of date');
    expect(document.getElementById('tide-glance-status')!.textContent).toBe('Coming in');
    expect(document.querySelector<HTMLElement>('.water-level-card')!.dataset.freshness).toBe('stale');
    controller.setData({});
    expect(document.getElementById('tide-glance-status')!.textContent).toBe('Times unavailable');
    expect(document.getElementById('tide-glance-countdown')!.textContent).toBe('');
    expect(document.getElementById('water-level-age')!.textContent).toBe('Ewenny reading unavailable');
  });
  it('updates the countdown on the existing minute timer and expires timing data independently', async () => {
    await vi.advanceTimersByTimeAsync(25 * 60000);
    expect(document.getElementById('tide-glance-countdown')!.textContent).toBe('About 3h until high tide');
    const data = fixture();
    data.live!.tideTiming!.generatedAt = iso(-400);
    controller.setData(data);
    expect(document.getElementById('river-glance-value')!.textContent).toBe('0.27');
    expect(document.getElementById('tide-glance-status')!.textContent).toBe('Times unavailable');
    expect(document.getElementById('tide-glance-high')!.textContent).toBe('High tide time unavailable');
    expect(document.getElementById('tide-glance-low')!.textContent).toBe('');
  });
  it('changes the caption and water together, preserves selection on refresh and reuses artwork', async () => {
    expect(document.querySelector('img')!.hasAttribute('src')).toBe(false);
    click(180);
    await vi.advanceTimersByTimeAsync(0);
    expect(state().textContent).toBe('Likely Unpassable');
    expect(document.getElementById('outlook-title')!.textContent).toBe('Likely Unpassable');
    expect(document.getElementById('outlook-description')!.textContent).toBe('River and tide levels are high.');
    expect(document.querySelector<HTMLElement>('.hero-art')!.dataset.riverCoverage).toBe('1.0000');
    expect(document.querySelector('img')!.classList.contains('is-ready')).toBe(true);
    controller.setData(fixture());
    expect(state().textContent).toBe('Likely Unpassable');
    click(0);
    expect(state().textContent).toBe('Likely Passable');
    expect(document.querySelector('img')!.decode).toHaveBeenCalledTimes(1);
  });
  it('shows the labelled risk guides and advances the chart window with the clock', () => {
    const chart = document.getElementById('forecast-chart')!;
    expect(chart.querySelectorAll('.forecast-guide')).toHaveLength(3);
    expect(chart.querySelector('svg')?.getAttribute('aria-label')).toContain('Now, Likely Passable.');
    expect(chart.querySelectorAll('svg')).toHaveLength(1);
    const path = (series: string) => chart.querySelector(`svg path.forecast-series-${series}`)!.getAttribute('d');
    expect(path('score')).toContain('M27.778,15.000');
    expect(path('river')).toContain('M0.000,70.000');
    expect(path('tide')).toContain('M0.000,70.000');
    const readings = () => chart.querySelector('.forecast-reading-values')?.textContent;
    expect(readings()).toBe('River 0.80 m · Tide -1.20 mAOD');
    expect(chart.querySelector('select')).toBeNull();
    const plot = chart.querySelector<HTMLElement>('.forecast-inspector')!;
    vi.spyOn(plot, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 0, 720, 200));
    plot.dispatchEvent(new MouseEvent('pointermove', { clientX: 123 }));
    expect(readings()).toBe('River 1.10 m · Tide 2.20 mAOD');
    expect(chart.querySelector<HTMLTimeElement>('.forecast-reading-time')?.dateTime).toBe(iso(20));
    expect(plot.getAttribute('aria-valuetext')).toContain('Tide 2.20 mAOD');
    expect(chart.querySelectorAll('.forecast-reading-point')).toHaveLength(3);
    const end = () => chart.querySelector<HTMLTimeElement>('.forecast-times time:last-child')?.dateTime;
    expect(end()).toBe(iso(720));
    vi.advanceTimersByTime(60_000);
    expect(end()).toBe(iso(721));
    expect(chart.querySelector<HTMLElement>('.forecast-inspector')?.dataset.pointAt).toBe(String(Date.parse(iso(20))));
    vi.advanceTimersByTime(120 * 60_000);
    expect(chart.textContent).toBe('Forecast readings are out of date.');
  });
  it('keeps the model plotted but applies current flood alert advice at future hours', () => {
    const chart = document.getElementById('forecast-chart')!;
    const path = chart.querySelector('.forecast-series-score.forecast-line')?.getAttribute('d');
    const data = fixture();
    const warning = {
      ...warningFixture(now, 3), areaId: '102WABF21', areaName: 'River Ewenny and Vale of Glamorgan west',
      scope: 'catchment', sourceUrl: 'https://flood-warning.naturalresources.wales/Detail/102WABF21',
    };
    data.monitoring!.floodWarnings = { status: 'available', attemptedAt: iso(0), checkedAt: iso(0), warnings: [warning] };
    controller.setData(data);
    expect(document.getElementById('forecast-warning-title')?.textContent).toBe('NRW Flood Alert');
    expect(document.getElementById('forecast-warning-link')?.getAttribute('href')).toBe(warning.sourceUrl);
    expect(chart.querySelector('.forecast-series-score.forecast-line')?.getAttribute('d')).toBe(path);
    expect(chart.querySelector('.forecast-advice-guide')).toBeNull();
    expect([...chart.querySelectorAll('.forecast-legend li')].map(item => item.textContent))
      .toEqual(['Model crossing risk', 'River level', 'Regional tide']);
    expect(chart.querySelectorAll('.forecast-guide')).toHaveLength(3);
    expect(chart.textContent).toContain('Lower model risk');
    expect(chart.textContent).not.toContain('Likely passable');
    const plot = chart.querySelector('.forecast-inspector')!;
    plot.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    expect(chart.querySelector('.forecast-reading-advice')?.textContent).toBe('Caution while alert in force');
    plot.dispatchEvent(new KeyboardEvent('keydown', { key: 'End' }));
    expect(chart.querySelector('.forecast-reading-advice')?.textContent).toBe('Likely Unpassable');
    data.monitoring!.floodWarnings = { status: 'available', attemptedAt: iso(1), checkedAt: iso(1), warnings: [] };
    controller.setData(data);
    expect(chart.textContent).toContain('Likely passable');
  });

  it.each([1, 2] as const)('keeps Do not cross advice for severity %i during a monitoring outage', severity => {
    const data = fixture();
    data.monitoring!.floodWarnings = {
      status: 'unavailable', attemptedAt: iso(0), reason: 'timeout',
      lastKnown: { checkedAt: iso(-2), warnings: [warningFixture(now, severity)] },
    };
    controller.setData(data);
    expect(document.getElementById('forecast-warning-title')?.textContent).toMatch(/^Last known:/);
    expect(document.getElementById('forecast-warning-detail')?.textContent).toContain('Do not attempt the crossing.');
    expect(document.querySelector('.forecast-reading-advice')?.textContent).toBe('Do not cross');
    expect(document.querySelector('.forecast-advice-guide')).toBeNull();
    delete data.forecast;
    controller.setData(data);
    expect(document.getElementById('forecast-chart')?.textContent).toBe('Forecast unavailable.');
    expect(document.getElementById('forecast-warning-detail')?.textContent).toContain('Do not attempt the crossing.');
  });

  it('shows uncertainty without favourable guidance when NRW status cannot be verified', () => {
    const data = fixture();
    data.monitoringUpdateFailed = true;
    controller.setData(data);
    expect(document.getElementById('forecast-warning-title')?.textContent).toBe('NRW warning status unavailable');
    expect(document.querySelector('.forecast-chart')?.getAttribute('data-model-only')).toBe('true');
    expect(document.querySelector('.forecast-reading-advice')?.textContent).toBe('Warning status unverified');
  });
  it('explains the selected future hour rather than repeating the current cause', () => {
    const data = fixture();
    Object.assign(data.live!.current, { riskComponents: { river: .9, tide: .5, rain: 0 }, riskScore: .54, state: 'Caution' });
    Object.assign(data.forecast!.hours[3], { riskComponents: { river: .5, tide: .95, rain: 0 }, riskScore: .603, state: 'Caution' });
    controller.setData(data);
    expect(document.getElementById('outlook-description')!.textContent).toBe('River level is high.');
    click(180);
    expect(document.getElementById('outlook-description')!.textContent).toBe('Tide level is high.');
    click(0);
    expect(document.getElementById('outlook-description')!.textContent).toBe('River level is high.');
  });
  it('removes a reassuring classification when data expires and cleans up its clock', async () => {
    await vi.advanceTimersByTimeAsync(122 * 60_000);
    expect(state().textContent).toBe('Data out of date');
    expect(document.getElementById('outlook-description')!.textContent).toContain('oldest gauge reading');
    expect(state().classList.contains('state-good')).toBe(false);
    expect(document.getElementById('river-glance-value')!.textContent).toBe('—');
    expect(document.getElementById('tide-glance-status')!.textContent).toBe('Coming in');
    expect(document.getElementById('water-level-age')!.textContent).toBe('Ewenny reading out of date');
    expect(document.querySelector<HTMLButtonElement>('[data-outlook-minutes="180"]')!.disabled).toBe(true);
    controller.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
  it.each([1, 2] as const)('prioritises NRW severity %i for Now and future views without changing model water coverage', severity => {
    const data = fixture();
    const warning = warningFixture(now, severity);
    data.monitoring!.floodWarnings = { status: 'available', attemptedAt: iso(-1), checkedAt: iso(-1), warnings: [warning] };
    controller.setData(data);
    expect(state().textContent).toBe('Do not cross');
    expect(state().classList.contains('state-bad')).toBe(true);
    expect(document.querySelector<HTMLElement>('.hero-art')!.dataset.riverCoverage).toBe('0.0000');
    expect(document.getElementById('outlook-model-result')!.textContent).toContain('Model estimate: Likely Passable');
    expect(data.live!.current.riskScore).toBe(.3);
    click(60);
    expect(state().textContent).toBe('Do not cross');
    expect(document.getElementById('outlook-model-result')!.textContent).toContain('Model estimate: Caution');
    const water = waterAppearance(.55, 'Caution');
    expect(document.querySelector<HTMLElement>('.hero-art')!.dataset.riverCoverage).toBe(water.coverage.toFixed(4));
  });
  it('can display a warning and fresh local readings even when the environmental model is absent', () => {
    const monitoring = monitoringFixture(now);
    monitoring.floodWarnings = { status: 'available', attemptedAt: iso(-1), checkedAt: iso(-1), warnings: [warningFixture(now)] };
    controller.setData({ monitoring });
    expect(state().textContent).toBe('Do not cross');
    expect(document.getElementById('river-glance-value')!.textContent).toBe('0.27');
    expect(document.querySelector<HTMLElement>('.hero-art')!.dataset.riverCoverage).toBe('0.5000');
  });
  it('holds the last known warning during a failed refresh and clears it only after a verified clean response', () => {
    const data = fixture();
    data.monitoring!.floodWarnings = { status: 'available', attemptedAt: iso(-1), checkedAt: iso(-1), warnings: [warningFixture(now)] };
    controller.setData(data);
    controller.setData({ ...data, monitoringUpdateFailed: true });
    expect(state().textContent).toBe('Do not cross');
    expect(document.getElementById('nrw-warning-title')!.textContent).toContain('Last known');
    expect(document.getElementById('outlook-description')!.textContent).toContain('unverified');
    data.monitoring = monitoringFixture(now);
    if (data.monitoring.floodWarnings.status === 'available') data.monitoring.floodWarnings.checkedAt = iso(0);
    controller.setData(data);
    expect(state().textContent).toBe('Likely Passable');
    expect(document.getElementById('nrw-warning-title')!.textContent).toBe('No active NRW warnings');
    expect(document.getElementById('nrw-warning')!.hidden).toBe(true);
    expect(document.getElementById('forecast-warning')!.hidden).toBe(false);
  });
});
