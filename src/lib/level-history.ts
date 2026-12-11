import { levelLine, levelScale, renderLevelChart } from './level-graphs';
import type { ChartWarningPeriod } from './level-warning-periods';
import type { LevelPoint, SourceStation } from './types';
import { levelHistoryStations, type HistoryStation } from '../../scripts/lib/level-history-stations.ts';
import riverReference from '../data/river-reference.json';

const hour = 3_600_000;
const ranges = {
  '1d': { hours: 24, label: 'Past 24 hours', bucketHours: 0 },
  '1w': { hours: 168, label: 'Past 7 days', bucketHours: 0 },
  '1m': { hours: 720, label: 'Past 30 days', bucketHours: 6 },
  '1y': { hours: 8760, label: 'Past 365 days', bucketHours: 24 },
};
type Range = keyof typeof ranges;
type Selection = '12h' | Range;
const rangeOptions = [
  { range: '12h', text: '12h', label: '12 hours' },
  { range: '1d', text: '1d', label: '1 day' },
  { range: '1w', text: '1w', label: '1 week' },
  { range: '1m', text: '1mo', label: '1 month' },
  { range: '1y', text: '1y', label: '1 year' },
] as const satisfies readonly { range: Selection; text: string; label: string }[];

function isHistoryStation(value: string | undefined): value is HistoryStation {
  return value !== undefined && Object.hasOwn(levelHistoryStations, value);
}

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

function levelRanges(readings: Reading[], from: number, to: number, bucketHours: number, minimumRange: number,
  reference: typeof riverReference | undefined) {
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
  const scale = levelScale(low, high, minimumRange, reference);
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

export function historicalChart(payload: HistoryPayload | null, range: Range, stationKey: HistoryStation, now = Date.now()) {
  const { hours, label, bucketHours } = ranges[range];
  const from = Date.parse(payload?.from ?? '');
  const to = Date.parse(payload?.to ?? '');
  if (to - from !== hours * hour || to > now + 10 * 60_000 || now - to > hour
    || !Array.isArray(payload?.data) || payload.data.length > 50_000) return undefined;
  const readings = historyReadings(payload, from, to);
  if (readings.length < 2) return undefined;
  const station = levelHistoryStations[stationKey];
  const { gauge } = station;
  const minimumRange = gauge === 'river' ? .1 : 2;
  const reference = stationKey === 'river' ? riverReference : undefined;
  const chart = bucketHours
    ? levelRanges(readings, from, to, bucketHours, minimumRange, reference)
    : levelLine(readings, from, to, minimumRange, reference, { maxPoints: 2_100, maxHours: hours });
  if (!chart) return undefined;
  const format = (at: number) => (range === '1d' ? dayTime : date).format(at);
  const observations = bucketHours ? `${bucketHours}-hour highs and lows` : 'observed readings';
  const extrema = `${chart.low.toFixed(2)} to ${chart.high.toFixed(2)} ${gauge === 'river' ? 'm at gauge' : 'mAOD'}`;
  const last = readings[readings.length - 1];
  const lastSeen = `${date.format(last.at)}, ${clock.format(last.at)}`;
  const gapDescription = bucketHours ? 'Empty intervals are left blank.' : 'Gaps over 45 minutes are left open.';
  return { chart, from, to, format, gauge, inspectorLabel: `${station.title} reading time`,
    label: `${label} at ${station.title}. ${format(from)} to ${format(to)} UK time. ${observations}, ${extrema}. Last reading ${lastSeen}. ${gapDescription}`,
    caption: `${station.title} · ${observations} · ${extrema}. Last reading ${lastSeen}.` };
}

function message(host: HTMLElement, text: string, station?: HistoryStation) {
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
    link.href = `https://rivers-and-seas.naturalresources.wales/Station/${levelHistoryStations[station].stationId}`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'Open NRW gauge history';
    host.append(link);
  }
}

export function installLevelHistory(endpoint: string, fetcher = fetch) {
  let warningPeriods: ChartWarningPeriod[] | undefined;
  const baseUrl = new URL(endpoint, window.location.href);
  const charts = [...document.querySelectorAll<HTMLElement>('[data-level-history]')].map(controls => {
    const station = controls.dataset.levelHistory;
    const recent = document.getElementById(controls.dataset.recentGraph ?? '');
    const history = document.getElementById(controls.dataset.historicalGraph ?? '');
    if (!isHistoryStation(station) || !recent || !history) return;
    let activeStation = station;
    let selectedRange: Selection = '12h';
    let pending: AbortController | undefined;
    let redrawWarnings: (() => void) | undefined;
    const buttons = rangeOptions.map(({ range, text, label }) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.range = range;
      button.textContent = text;
      button.setAttribute('aria-label', label);
      button.setAttribute('aria-pressed', String(range === selectedRange));
      button.setAttribute('aria-controls', `${recent.id} ${history.id}`);
      return { range, button };
    });
    controls.replaceChildren(...buttons.map(({ button }) => button));
    controls.hidden = false;

    const select = async (range: Selection) => {
      pending?.abort();
      pending = undefined;
      redrawWarnings = undefined;
      selectedRange = range;
      buttons.forEach(choice => choice.button.setAttribute('aria-pressed', String(choice.range === range)));
      recent.hidden = range !== '12h';
      history.hidden = range === '12h';
      if (range === '12h') return;

      const gauge = activeStation;
      const controller = new AbortController();
      pending = controller;
      const timeout = window.setTimeout(() => controller.abort(), 18_000);
      message(history, 'Loading gauge history…');
      try {
        const url = new URL(baseUrl);
        url.search = new URLSearchParams({ gauge, range }).toString();
        const result = await fetcher(url, { credentials: 'omit', signal: controller.signal });
        if (!result.ok) throw new Error('History request failed');
        const payload = await result.json();
        if (pending !== controller) return;
        if (controller.signal.aborted) throw new Error('History request timed out');
        const chart = historicalChart(payload, range, gauge);
        if (!chart) {
          message(history, 'No usable readings for this period.', gauge);
          return;
        }
        const draw = () => renderLevelChart(history, chart.chart, { ...chart, warningPeriods: gauge === 'river' ? warningPeriods : undefined });
        draw();
        if (gauge === 'river') redrawWarnings = draw;
      } catch {
        if (pending === controller) message(history, 'Couldn’t load this period. Select it again to retry.', gauge);
      } finally {
        window.clearTimeout(timeout);
        if (pending === controller) pending = undefined;
      }
    };

    function click(event: MouseEvent) {
      const choice = buttons.find(({ button }) => event.target === button);
      if (choice && (!pending || choice.range !== selectedRange)) void select(choice.range);
    }
    controls.addEventListener('click', click);
    return {
      setTideSource(next: HistoryStation) {
        if (station !== 'tide' || next === activeStation) return;
        activeStation = next;
        if (selectedRange !== '12h') void select(selectedRange);
      },
      redrawWarnings() { redrawWarnings?.(); },
      dispose() {
        controls.removeEventListener('click', click);
        pending?.abort();
        pending = undefined;
        redrawWarnings = undefined;
      },
    };
  });
  return {
    setTideSource(source: SourceStation | undefined) {
      const tide = (['tide', 'avonmouth', 'ilfracombe'] as const).find(key => {
        const station = levelHistoryStations[key];
        return source?.source === 'NRW' && source.role === 'tide'
          && source.stationId === station.stationId && source.parameterId === station.parameterId;
      }) ?? 'tide';
      charts.forEach(chart => chart?.setTideSource(tide));
    },
    setWarningPeriods(periods: ChartWarningPeriod[]) {
      warningPeriods = periods;
      charts.forEach(chart => chart?.redrawWarnings());
    },
    dispose() { charts.forEach(chart => chart?.dispose()); },
  };
}
