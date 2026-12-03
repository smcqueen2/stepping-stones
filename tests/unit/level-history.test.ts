// @vitest-environment jsdom
import { historicalChart, installLevelHistory } from '../../src/lib/level-history';
import { renderLevelChart } from '../../src/lib/level-graphs';
import { serveLevelHistory } from '../../workers/data-refresh/src/level-history.mjs';

const now = Date.parse('2026-11-22T12:00:00Z');
const hour = 3_600_000;
const iso = (hours: number) => new Date(now + hours * hour).toISOString();
const samples = (hours: number, data = [{ x: iso(-1), y: -.12 }, { x: iso(-.75), y: .61 }]) =>
  ({ from: iso(-hours), to: iso(0), data });

it('uses actual readings and leaves an outage open in the week view', () => {
  const data = samples(168, [
    { x: iso(-30), y: .4 }, { x: iso(-29.75), y: .42 },
    { x: iso(-1), y: .51 }, { x: iso(-.75), y: .49 },
  ]);
  const week = historicalChart(data, '1w', 'river', now)!;
  expect(week.chart.paths).toHaveLength(2);
  expect(week.chart.reference).toMatchObject({ low: .203, high: .538 });
  expect(week.label).toContain('Past 7 days at Ewenny at Keepers Lodge');
  expect(historicalChart(data, '1y', 'river', now)).toBeUndefined();
});

it.each([['1m', 720, 6], ['1y', 8760, 24]] as const)(
  'preserves the extremes and empty periods in the %s tide view', (range, hours, bucket) => {
    const data = samples(hours, [
      { x: iso(-hours + 1), y: 5 }, { x: iso(-hours + 2), y: -4 },
      { x: iso(-.25), y: -2 }, { x: iso(.25), y: 10 },
    ]);
    const result = historicalChart(data, range, 'tide', now)!;
    expect(result.chart).toMatchObject({ low: -4, high: 5, reference: undefined });
    expect(result.chart.paths).toHaveLength(2);
    expect(result.caption).toContain(`Newport · regional tide gauge · ${bucket}-hour highs and lows`);
    expect(result.caption).toContain('-4.00 to 5.00 mAOD');
    expect(result.label).toContain('Empty intervals are left blank');
    const host = document.createElement('div');
    renderLevelChart(host, result.chart, result);
    const inspector = host.querySelector('.level-graph-inspector')!;
    inspector.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home' }));
    const readout = host.querySelector('.level-graph-readings')!;
    expect([...readout.querySelectorAll('time')].map(time => time.dateTime)).toEqual([iso(-hours), iso(-hours + bucket)]);
    expect(readout.querySelector('strong')!.textContent).toBe('Low -4.000 · High 5.000 mAOD');
    expect(inspector.getAttribute('aria-valuetext')).toContain('Observed low -4.000 and high 5.000 metres above Ordnance Datum');
    expect(host.querySelectorAll('.level-graph-reading-point')).toHaveLength(2);
  },
);

it('keeps the snapshot chart as the default and discards late results after switching ranges', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
  document.body.innerHTML = `
    <div data-level-history="river" hidden>
      <button data-range="12h" aria-pressed="true">12h</button>
      <button data-range="1d" aria-pressed="false">1d</button>
      <button data-range="1w" aria-pressed="false">1w</button>
    </div>
    <div id="river-level-graph">Recent graph</div><div id="river-historical-graph" hidden></div>`;
  let finishWeek!: (response: Response) => void;
  const delayed = new Promise<Response>(resolve => { finishWeek = resolve; });
  const fetcher = vi.fn<typeof fetch>()
    .mockReturnValueOnce(delayed)
    .mockResolvedValueOnce(Response.json(samples(24)));
  const historyControls = installLevelHistory('/data/levels.json', fetcher);
  try {
    const click = (range: string) => document.querySelector<HTMLButtonElement>(`[data-range="${range}"]`)!.click();
    const history = document.getElementById('river-historical-graph')!;
    const recent = document.getElementById('river-level-graph')!;
    expect(fetcher).not.toHaveBeenCalled();
    click('1w');
    expect(history.textContent).toContain('Loading gauge history');
    click('1d');
    expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
    await vi.waitFor(() => expect(history.querySelector('svg')?.getAttribute('aria-label')).toContain('Past 24 hours'));
    const inspector = history.querySelector('.level-graph-inspector')!;
    inspector.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    expect(inspector.getAttribute('aria-valuetext')).toContain('-0.120 metres at the gauge');
    historyControls.setWarningPeriods([{ areaId: '102WABF21', areaName: 'Ewenny catchment', severity: 3,
      from: now - hour, to: now - .9 * hour }]);
    expect(history.querySelector('.level-graph-warning-band')).not.toBeNull();
    expect(history.querySelector('.level-graph-inspector')!.getAttribute('aria-valuetext')).toContain('Flood Alert · Ewenny catchment');
    finishWeek(Response.json(samples(168)));
    click('12h');
    expect(recent.hidden).toBe(false);
    expect(history.hidden).toBe(true);
    expect(recent.textContent).toBe('Recent graph');
  } finally {
    historyControls.dispose();
    document.body.innerHTML = '';
    vi.useRealTimers();
  }
});

it('keeps a short flood warning visible on the yearly graph and identifies overlap at the bucket level', () => {
  const chart = historicalChart(samples(8760), '1y', 'river', now)!;
  const host = document.createElement('div');
  renderLevelChart(host, chart.chart, { ...chart, warningPeriods: [{
    areaId: '102FWB108A', areaName: 'Ewenny Village', severity: 2,
    from: now - hour / 2, to: now - hour / 4,
  }] });
  expect(host.querySelector('.level-graph-warning-band')?.getAttribute('data-severity')).toBe('2');
  expect(host.querySelector('.level-graph-warning-tick')).not.toBeNull();
  expect(host.querySelector('.level-graph-inspector')?.getAttribute('aria-valuetext')).toContain('Recorded during this interval. Flood Warning · Ewenny Village.');
  expect(host.querySelector('.level-graph-selected-warnings')?.textContent).toContain('During this interval');
});

it('streams only allowlisted gauge periods and surfaces upstream failures', async () => {
  const endpoint = 'https://test.workers.dev/data/levels.json';
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(samples(8760))).mockResolvedValueOnce(new Response('missing', { status: 404 }));
  const options = { now: now + 300_000, fetcher };
  const headers = { 'Cache-Control': 'no-store' };
  expect((await serveLevelHistory(new Request(`${endpoint}?gauge=constructor&range=1y`), headers, options)).status).toBe(400);
  expect((await serveLevelHistory(new Request(`${endpoint}?gauge=tide&range=1y`, { method: 'POST' }), headers, options)).status).toBe(405);
  expect(fetcher).not.toHaveBeenCalled();
  const valid = new Request(`${endpoint}?gauge=tide&range=1y`);
  const response = await serveLevelHistory(valid, headers, options);
  expect(fetcher.mock.calls[0][0].searchParams.get('parameterId')).toBe('10254');
  expect(fetcher.mock.calls[0][0].searchParams.get('from')).toBe(iso(-8760));
  expect(fetcher.mock.calls[0][0].searchParams.get('to')).toBe(iso(0));
  expect(await response.json()).toEqual(samples(8760));
  expect((await serveLevelHistory(valid, headers, options)).status).toBe(502);
});
