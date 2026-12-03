import { levelLine, levelScale, renderLevelChart } from './level-graphs';
import type { ChartWarningPeriod } from './level-warning-periods';
import type { LevelPoint } from './types';
import riverReference from '../data/river-reference.json';

const hour = 3_600_000;
const ranges = {
  '1d': { hours: 24, label: 'Past 24 hours', bucketHours: 0 },
  '1w': { hours: 168, label: 'Past 7 days', bucketHours: 0 },
  '1m': { hours: 720, label: 'Past 30 days', bucketHours: 6 },
  '1y': { hours: 8760, label: 'Past 365 days', bucketHours: 24 },
};
type Range = keyof typeof ranges;
type Gauge = 'river' | 'tide';
const stations = {
  river: { title: 'Ewenny at Keepers Lodge', unit: 'm at gauge', url: 'https://rivers-and-seas.naturalresources.wales/Station/4099' },
  tide: { title: 'Newport · regional tide gauge', unit: 'mAOD', url: 'https://rivers-and-seas.naturalresources.wales/Station/72839' },
};
const london = { timeZone: 'Europe/London' } as const;
const dayTime = new Intl.DateTimeFormat('en-GB', { ...london, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const date = new Intl.DateTimeFormat('en-GB', { ...london, day: 'numeric', month: 'short', year: 'numeric' });
const clock = new Intl.DateTimeFormat('en-GB', { ...london, hour: '2-digit', minute: '2-digit' });

type HistoryPayload = { from?: string; to?: string; data?: { x?: string; y?: unknown }[] };
type Reading = LevelPoint & { at: number };

function historyReadings(payload: HistoryPayload | null, from: number, to: number) {
  const readings = new Map<number, Reading>();
  for (const row of payload?.data ?? []) {
    if (typeof row?.x !== 'string') continue;
    const at = Date.parse(row.x);
    if (!Number.isFinite(at) || at < from || at > to) continue;
    if (typeof row.y !== 'number' && (typeof row.y !== 'string' || !row.y.trim())) continue;
    const value = Number(row.y);
    if (Number.isFinite(value)) readings.set(at, { at, time: row.x, value });
  }
  return [...readings.values()].sort((a, b) => a.at - b.at);
}

function levelRanges(readings: Reading[], from: number, to: number, bucketHours: number, gauge: Gauge) {
  const bucket = bucketHours * hour;
  const buckets = new Map<number, { low: number; high: number }>();
  let low = Infinity;
  let high = -Infinity;
  for (const reading of readings) {
    const index = Math.min(Math.floor((reading.at - from) / bucket), Math.ceil((to - from) / bucket) - 1);
    const range = buckets.get(index) ?? { low: reading.value, high: reading.value };
    range.low = Math.min(range.low, reading.value);
    range.high = Math.max(range.high, reading.value);
    low = Math.min(low, reading.value);
    high = Math.max(high, reading.value);
    buckets.set(index, range);
  }
  const scale = levelScale(low, high, gauge === 'river' ? .1 : 2, gauge === 'river' ? riverReference : undefined);
  // Bars show observed extrema in each bucket. Leave missing buckets empty.
  const points = [...buckets].map(([index, range]) => ({
    at: from + index * bucket,
    x: 4 + (index + .5) * bucket / (to - from) * 192,
    value: range.low,
    y: scale.y(range.low),
    interval: { end: from + (index + 1) * bucket, high: range.high, highY: scale.y(range.high) },
  }));
  const paths = points.map(({ x, y, interval }) => {
    const position = x.toFixed(2);
    return `M${position},${y.toFixed(2)}L${position},${interval.highY.toFixed(2)}`;
  });
  return { paths, points, low, high, reference: scale.reference };
}

export function historicalChart(payload: HistoryPayload | null, range: Range, gauge: Gauge, now = Date.now()) {
  const { hours, label, bucketHours } = ranges[range];
  const from = Date.parse(payload?.from ?? '');
  const to = Date.parse(payload?.to ?? '');
  if (to - from !== hours * hour || to > now + 10 * 60_000 || now - to > hour
    || !Array.isArray(payload?.data) || payload.data.length > 50_000) return undefined;
  const readings = historyReadings(payload, from, to);
  if (readings.length < 2) return undefined;
  const chart = bucketHours
    ? levelRanges(readings, from, to, bucketHours, gauge)
    : levelLine(readings, from, to, gauge === 'river' ? .1 : 2, gauge === 'river' ? riverReference : undefined,
      { maxPoints: 2_100, maxHours: hours });
  if (!chart) return undefined;
  const station = stations[gauge];
  const format = (at: number) => (range === '1d' ? dayTime : date).format(at);
  const observations = bucketHours ? `${bucketHours}-hour highs and lows` : 'observed readings';
  const extrema = `${chart.low.toFixed(2)} to ${chart.high.toFixed(2)} ${station.unit}`;
  const last = readings[readings.length - 1];
  const lastSeen = `${date.format(last.at)}, ${clock.format(last.at)}`;
  const gapDescription = bucketHours ? 'Empty intervals are left blank.' : 'Gaps over 45 minutes are left open.';
  return { chart, from, to, format, gauge,
    label: `${label} at ${station.title}. ${format(from)} to ${format(to)} UK time. ${observations}, ${extrema}. Last reading ${lastSeen}. ${gapDescription}`,
    caption: `${station.title} · ${observations} · ${extrema}. Last reading ${lastSeen}.` };
}

function message(host: HTMLElement, text: string, station?: Gauge) {
  host.dataset.available = 'false';
  delete host.dataset.reference;
  const status = document.createElement('p');
  status.className = 'level-graph-empty';
  status.setAttribute('role', 'status');
  status.textContent = text;
  host.replaceChildren(status);
  if (station) {
    const link = document.createElement('a');
    link.className = 'level-graph-source';
    link.href = stations[station].url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'Open NRW gauge history';
    host.append(link);
  }
}

export function installLevelHistory(endpoint: string, fetcher = fetch) {
  let warningPeriods: ChartWarningPeriod[] | undefined;
  let redrawRiver: (() => void) | undefined;
  const baseUrl = new URL(endpoint, window.location.href);
  const disposers = (['river', 'tide'] as const).map(gauge => {
    const controls = document.querySelector<HTMLElement>(`[data-level-history="${gauge}"]`);
    const recent = document.getElementById(`${gauge}-level-graph`);
    const history = document.getElementById(`${gauge}-historical-graph`);
    if (!controls || !recent || !history) return;
    const buttons = [...controls.querySelectorAll<HTMLButtonElement>('button[data-range]')];
    let pending: AbortController | undefined;
    controls.hidden = false;

    const select = async (button: HTMLButtonElement) => {
      const range = button.dataset.range ?? '';
      if (range !== '12h' && !Object.hasOwn(ranges, range)) return;
      if (pending && button.getAttribute('aria-pressed') === 'true') return;
      pending?.abort();
      pending = undefined;
      if (gauge === 'river') redrawRiver = undefined;
      buttons.forEach(choice => choice.setAttribute('aria-pressed', String(choice === button)));
      recent.hidden = range !== '12h';
      history.hidden = range === '12h';
      if (range === '12h') return;

      const controller = new AbortController();
      pending = controller;
      const timeout = window.setTimeout(() => controller.abort(), 18_000);
      message(history, 'Loading gauge history…');
      try {
        const url = new URL(baseUrl);
        url.search = new URLSearchParams({ gauge, range }).toString();
        const result = await fetcher(url, { credentials: 'omit', signal: controller.signal });
        if (!result.ok) throw new Error('History request failed');
        const chart = historicalChart(await result.json(), range as Range, gauge);
        if (pending !== controller) return;
        if (controller.signal.aborted) throw new Error('History request timed out');
        if (!chart) {
          message(history, 'No usable readings for this period.', gauge);
          return;
        }
        const draw = () => renderLevelChart(history, chart.chart, { ...chart, warningPeriods });
        draw();
        if (gauge === 'river') redrawRiver = draw;
      } catch {
        if (pending === controller) message(history, 'Couldn’t load this period. Select it again to retry.', gauge);
      } finally {
        window.clearTimeout(timeout);
        if (pending === controller) pending = undefined;
      }
    };

    function click(event: MouseEvent) {
      if (event.target instanceof HTMLButtonElement && buttons.includes(event.target)) void select(event.target);
    }
    controls.addEventListener('click', click);
    return () => {
      controls.removeEventListener('click', click);
      pending?.abort();
      pending = undefined;
    };
  });
  return {
    setWarningPeriods(periods: ChartWarningPeriod[]) {
      warningPeriods = periods;
      redrawRiver?.();
    },
    dispose() {
      disposers.forEach(dispose => dispose?.());
      redrawRiver = undefined;
    },
  };
}
