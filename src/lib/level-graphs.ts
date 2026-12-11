import type { LevelPoint, LivePayload, LocalGauge, MonitoringPayload } from './types';
import { localGaugeStatus } from './local-monitoring';
import { bindChartInspector } from './chart-inspector';
import { warningPeriodLabels, type ChartWarningPeriod } from './level-warning-periods';
import riverReference from '../data/river-reference.json';

const ns = 'http://www.w3.org/2000/svg';
const minute = 60000;
const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });
const readingClock = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London',
});
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

type ReferenceLevels = { low: number; high: number };
type Gauge = 'river' | 'tide';
type PlotReading = { at: number; x: number; value: number; y: number; interval?: { end: number; high: number; highY: number } };
type LevelChart = { paths: string[]; points: PlotReading[]; reference: ReturnType<typeof levelScale>['reference'] };

export function levelScale(low: number, high: number, minimumRange: number, reference?: ReferenceLevels) {
  const range = reference && finite(reference.low) && finite(reference.high) && reference.high > reference.low ? reference : undefined;
  const displayLow = Math.min(low, range?.low ?? low);
  const displayHigh = Math.max(high, range?.high ?? high);
  // Keep a nearly steady river nearly flat rather than magnifying millimetre noise.
  const span = Math.max(displayHigh - displayLow, minimumRange);
  const base = (displayHigh + displayLow - span) / 2;
  const y = (value: number) => (range ? 64 : 49) - (value - base) / span * (range ? 52 : 42);
  return { y, reference: range ? { ...range, lowY: y(range.low), highY: y(range.high) } : undefined };
}

export function levelLine(points: unknown, from: number, to: number, minimumRange: number, reference?: ReferenceLevels,
  { maxPoints = 100, maxHours = 24 } = {}) {
  if (!Array.isArray(points) || points.length > maxPoints || !finite(from) || !finite(to) || to <= from || to - from > maxHours * 60 * minute) return undefined;
  const readings: { at: number; value: number; breakBefore: boolean }[] = [];
  let broken = false;
  for (const point of points) {
    const at = Date.parse(point?.time);
    if (!finite(at) || !finite(point?.value) || at < from || at > to) { broken = true; continue; }
    if (readings.length && at <= readings[readings.length - 1].at) return undefined;
    readings.push({ at, value: point.value, breakBefore: broken });
    broken = false;
  }
  if (readings.length < 2) return undefined;
  const low = Math.min(...readings.map(point => point.value));
  const high = Math.max(...readings.map(point => point.value));
  const scale = levelScale(low, high, minimumRange, reference);
  const paths: string[] = [];
  const plotted: PlotReading[] = [];
  let path = '';
  let length = 0;
  for (let i = 0; i < readings.length; i++) {
    const point = readings[i];
    if (point.breakBefore || i > 0 && point.at - readings[i - 1].at > 45 * minute) {
      if (length > 1) paths.push(path);
      path = ''; length = 0;
    }
    const x = 4 + (point.at - from) / (to - from) * 192;
    const y = scale.y(point.value);
    path += `${length ? 'L' : 'M'}${x.toFixed(2)},${y.toFixed(2)}`;
    plotted.push({ at: point.at, value: point.value, x, y });
    length++;
  }
  if (length > 1) paths.push(path);
  if (!paths.length) return undefined;
  return { paths, points: plotted, low, high, latest: readings[readings.length - 1], count: readings.length,
    reference: scale.reference };
}

type RecentChartSource = {
  gauge: Gauge;
  name: string;
  history?: { from: string; to: string; points: LevelPoint[] };
  status?: { available: boolean; stale: boolean };
  reference?: ReferenceLevels;
  warningPeriods?: ChartWarningPeriod[];
};

type RecentChartView = { now: number; staleAfter: number; loading: boolean };

function modelChartSource(live: LivePayload | undefined, gauge: Gauge): RecentChartSource {
  const source = live?.sourceStations.find(station => station?.role === gauge);
  const name = typeof source?.stationTitle === 'string' ? source.stationTitle.trim() : '';
  const levels = live?.recentLevels;
  return {
    gauge, name: name || (gauge === 'river' ? 'River gauge' : 'Regional tide gauge'),
    history: levels && { from: levels.from, to: levels.to, points: levels[gauge] },
  };
}

function localChartSource(gauge: LocalGauge | undefined, role: 'ewenny' | 'downstream', view: RecentChartView,
  warningPeriods?: ChartWarningPeriod[]): RecentChartSource {
  // These NRW reference levels belong solely to the matching gauge and measurement.
  const reference = gauge?.stationId === riverReference.stationId && gauge.parameterId === riverReference.parameterId
    && gauge.unit === riverReference.unit && gauge.datum === riverReference.datum && gauge.source === riverReference.source
    ? riverReference : undefined;
  return {
    gauge: 'river', name: gauge?.name || 'River gauge', history: gauge?.history,
    status: localGaugeStatus(gauge, role, view.now, view.staleAfter), reference, warningPeriods,
  };
}

function renderRecentLevel(host: HTMLElement | null, { gauge, name, history, status, reference, warningPeriods }: RecentChartSource,
  { now, staleAfter, loading }: RecentChartView) {
  if (!host) return;
  const from = Date.parse(history?.from ?? '');
  const to = Date.parse(history?.to ?? '');
  const validWindow = to - from === 12 * 60 * minute && to <= now + 10 * minute;
  const limit = staleAfter * minute;
  const chart = status?.available !== false && validWindow && now - to <= limit
    ? levelLine(history?.points, from, to, gauge === 'river' ? .1 : 2, reference) : undefined;
  const stale = status?.stale || (validWindow && now - to > limit) || (chart && now - chart.latest.at > limit);
  if (!chart || stale || chart.latest.at > now + 10 * minute) {
    host.dataset.available = 'false';
    delete host.dataset.reference;
    const message = document.createElement('p');
    message.className = 'level-graph-empty';
    message.textContent = stale ? 'History out of date' : loading ? 'Loading recent levels…' : 'History unavailable';
    host.replaceChildren(message);
    return;
  }
  const unit = gauge === 'river' ? 'metres at the gauge' : 'metres above Ordnance Datum';
  const label = `${gauge === 'river' ? 'River' : 'Regional tide'} level at ${name}, ${clock.format(from)} to ${clock.format(to)} local time. Observed range ${chart.low.toFixed(3)} to ${chart.high.toFixed(3)} ${unit}. Last reading ${clock.format(chart.latest.at)}. Gaps over 45 minutes are left open. Each graph has its own scale.`;
  const caption = gauge === 'river' ? 'Past 12h · observed' : `${name.replace(/\s+tide gauge$/i, '')} · regional`;
  renderLevelChart(host, chart, {
    from, to, label, caption, format: at => clock.format(at), gauge, warningPeriods, inspectorLabel: `${name} reading time`,
  });
}

export function renderLevelGraphs(live: LivePayload | undefined, fresh: boolean, stale: boolean, now: number, staleAfter = 120, loading = !live,
  localRiver?: LocalGauge | null, warningPeriods?: ChartWarningPeriod[]) {
  const view = { now, staleAfter, loading };
  const status = { available: fresh, stale };
  const river = localRiver === undefined
    ? { ...modelChartSource(live, 'river'), status, warningPeriods }
    : localChartSource(localRiver ?? undefined, 'ewenny', view, warningPeriods);
  renderRecentLevel(document.getElementById('river-level-graph'), river, view);
  renderRecentLevel(document.getElementById('tide-level-graph'), { ...modelChartSource(live, 'tide'), status }, view);
}

export function renderLiveReadingGraphs(dialog: HTMLDialogElement, live: LivePayload | undefined, monitoring: MonitoringPayload | undefined,
  view: RecentChartView, warningPeriods?: ChartWarningPeriod[]) {
  const { ewenny, downstream } = monitoring?.gauges ?? {};
  renderRecentLevel(dialog.querySelector('#readings-ewenny-graph'), localChartSource(ewenny, 'ewenny', view, warningPeriods), view);
  renderRecentLevel(dialog.querySelector('#readings-downstream-graph'), localChartSource(downstream, 'downstream', view), view);
  // Model source observations can still be viewed independently when another input is unavailable.
  renderRecentLevel(dialog.querySelector('#readings-river-graph'), modelChartSource(live, 'river'), view);
  renderRecentLevel(dialog.querySelector('#readings-tide-graph'), modelChartSource(live, 'tide'), view);
}

function readingLine(svg: SVGSVGElement, className: string) {
  const line = document.createElementNS(ns, 'line');
  line.classList.add(className);
  line.setAttribute('vector-effect', 'non-scaling-stroke');
  line.setAttribute('aria-hidden', 'true');
  svg.append(line);
  return line;
}

function levelReadings(inspector: HTMLElement, svg: SVGSVGElement, points: PlotReading[], gauge: Gauge,
  height: number, initial: number, periods: ChartWarningPeriod[]) {
  const readout = document.createElement('p');
  readout.className = 'level-graph-readings';
  const start = document.createElement('time');
  const end = points[0].interval ? document.createElement('time') : undefined;
  const value = document.createElement('strong');
  const warnings = document.createElement('span');
  warnings.className = 'level-graph-selected-warnings';
  warnings.hidden = true;
  readout.append(start);
  if (end) readout.append(end);
  readout.append(value, warnings);

  const crosshair = readingLine(svg, 'level-graph-reading-marker');
  crosshair.setAttribute('y1', '0');
  crosshair.setAttribute('y2', String(height));
  const dot = readingLine(svg, 'level-graph-reading-point');
  const highDot = end ? readingLine(svg, 'level-graph-reading-point') : undefined;
  const unit = gauge === 'river' ? 'm' : 'mAOD';
  const spokenUnit = gauge === 'river' ? 'metres at the gauge' : 'metres above Ordnance Datum';

  function moveDot(marker: SVGLineElement, x: number, y: number) {
    marker.setAttribute('x1', String(x));
    marker.setAttribute('x2', String(x + .001));
    marker.setAttribute('y1', String(y));
    marker.setAttribute('y2', String(y));
  }

  function read(index: number) {
    const { at, x, value: reading, y, interval } = points[index];
    crosshair.setAttribute('x1', String(x));
    crosshair.setAttribute('x2', String(x));
    moveDot(dot, x, y);
    inspector.dataset.pointAt = String(at);
    start.dateTime = new Date(at).toISOString();
    start.textContent = readingClock.format(at);
    const matches = periods.filter(period => period.to > at && (interval ? period.from < interval.end : period.from <= at));
    const names = [...new Set(matches.map(period => warningPeriodLabels[period.severity] + ' · ' + period.areaName))];
    warnings.hidden = names.length === 0;
    warnings.textContent = names.length && interval ? 'During this interval · ' + names.join(' / ') : names.join(' / ');
    const warningText = names.length ? (interval ? ' Recorded during this interval. ' : ' Recorded at this time. ') + names.join('. ') + '.' : '';
    const low = reading.toFixed(3);
    if (interval && end && highDot) {
      start.textContent = `From ${start.textContent}`;
      end.dateTime = new Date(interval.end).toISOString();
      end.textContent = `To ${readingClock.format(interval.end)}`;
      moveDot(highDot, x, interval.highY);
      const high = interval.high.toFixed(3);
      value.textContent = `Low ${low} · High ${high} ${unit}`;
      return `${start.textContent} ${end.textContent}, UK time. Observed low ${low} and high ${high} ${spokenUnit}.${warningText}`;
    }
    value.textContent = `${low} ${unit}`;
    return `${start.textContent}, UK time. ${low} ${spokenUnit}.${warningText}`;
  }

  bindChartInspector(inspector, { count: points.length, width: 200, position: index => points[index].x, initial, read });
  return readout;
}

export function renderLevelChart(host: HTMLElement, chart: LevelChart,
  { from, to, label, caption, format, gauge, warningPeriods, inspectorLabel }: {
    from: number; to: number; label: string; caption: string; format: (at: number) => string; gauge: Gauge;
    warningPeriods?: ChartWarningPeriod[];
    inspectorLabel?: string;
  }) {
  host.dataset.available = 'true';
  host.dataset.reference = chart.reference ? 'all-year' : 'none';
  const height = chart.reference ? 76 : 56;
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 200 ${height}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('role', 'img');
  const context = chart.reference ? ` NRW year-round typical low ${chart.reference.low.toFixed(3)} and high ${chart.reference.high.toFixed(3)} metres, checked ${riverReference.checkedOn}. These are not monthly averages or crossing-safety thresholds.` : '';
  const periods = gauge === 'river' ? (warningPeriods ?? []).filter(period => period.from < to && period.to > from)
    .sort((a, b) => a.severity - b.severity || a.from - b.from) : [];
  const warningContext = periods.length ? ' Shading shows recorded NRW alert and warning periods.' : '';
  svg.setAttribute('aria-label', label + context + warningContext);
  const x = (at: number) => 4 + (at - from) / (to - from) * 192;
  // Draw the strongest periods last. A small tick stays visible on long ranges.
  for (const period of [...periods].reverse()) {
    const left = x(Math.max(from, period.from));
    const right = x(Math.min(to, period.to));
    const band = document.createElementNS(ns, 'rect');
    band.classList.add('level-graph-warning-band');
    band.dataset.severity = String(period.severity);
    band.setAttribute('x', String(left));
    band.setAttribute('width', String(right - left));
    band.setAttribute('height', String(height));
    band.setAttribute('aria-hidden', 'true');
    svg.append(band);
    if (right - left < 2) {
      const tick = readingLine(svg, 'level-graph-warning-tick');
      const middle = String((left + right) / 2);
      tick.dataset.severity = String(period.severity);
      tick.setAttribute('x1', middle); tick.setAttribute('x2', middle);
      tick.setAttribute('y1', String(height - 7)); tick.setAttribute('y2', String(height));
    }
  }
  if (chart.reference) {
    for (const kind of ['high', 'low'] as const) {
      const line = document.createElementNS(ns, 'line');
      line.classList.add('level-graph-reference', `level-graph-reference-${kind}`);
      line.setAttribute('x1', '4'); line.setAttribute('x2', '196');
      const y = chart.reference[kind === 'high' ? 'highY' : 'lowY'];
      line.setAttribute('y1', y.toFixed(2)); line.setAttribute('y2', y.toFixed(2));
      line.setAttribute('vector-effect', 'non-scaling-stroke');
      svg.append(line);
    }
  }
  for (const d of chart.paths) {
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    path.setAttribute('vector-effect', 'non-scaling-stroke');
    svg.append(path);
  }
  const plot = document.createElement('div');
  plot.className = 'level-graph-plot';
  const inspector = document.createElement('div');
  inspector.className = 'level-graph-inspector';
  inspector.setAttribute('aria-label', inspectorLabel ?? (gauge === 'river' ? 'River reading time' : 'Regional tide reading time'));
  plot.append(svg, inspector);
  if (chart.reference) {
    // Keep labels aligned with the SVG when the expanded tile increases plot height.
    const highTop = Math.min(48, Math.max(0, chart.reference.highY - 14));
    const lowTop = Math.min(64, Math.max(highTop + 14, chart.reference.lowY + 2));
    for (const kind of ['high', 'low'] as const) {
      const label = document.createElement('span');
      label.className = 'level-graph-reference-label';
      label.setAttribute('aria-hidden', 'true');
      label.style.top = `${(kind === 'high' ? highTop : lowTop) / 76 * 100}%`;
      label.textContent = `Typical ${kind} ${chart.reference[kind].toFixed(3)}m`;
      plot.append(label);
    }
  }
  const times = document.createElement('div');
  times.className = 'level-graph-times';
  for (const at of [from, to]) {
    const label = document.createElement('time');
    label.dateTime = new Date(at).toISOString();
    label.textContent = format(at);
    times.append(label);
  }
  const sourceCaption = document.createElement('p');
  sourceCaption.className = 'level-graph-source';
  sourceCaption.textContent = caption;
  if (chart.reference) {
    const sourceLink = document.createElement('a');
    sourceLink.href = riverReference.sourceUrl;
    sourceLink.target = '_blank'; sourceLink.rel = 'noopener noreferrer';
    sourceLink.textContent = 'NRW typical range · all year';
    sourceLink.title = `Reference levels checked ${riverReference.checkedOn}; not monthly averages or safe-crossing levels.`;
    sourceCaption.append(document.createElement('br'), sourceLink);
  }
  if (gauge === 'river' && warningPeriods) {
    const historyNote = document.createElement('span');
    historyNote.className = 'level-graph-warning-key';
    historyNote.textContent = periods.length
      ? 'Shaded periods · NRW alert and warning records (partial)'
      : 'No periods shown · NRW warning records are partial';
    historyNote.title = 'Warning history is partial. Unshaded times do not confirm that warnings were absent.';
    sourceCaption.append(historyNote);
  }
  const previous = host.querySelector<HTMLElement>('.level-graph-inspector');
  const retainedFocus = document.activeElement === previous;
  // A chart left on the latest observation follows new readings.
  const selectedAt = previous?.getAttribute('aria-valuenow') === previous?.getAttribute('aria-valuemax')
    ? undefined : previous?.dataset.pointAt;
  const index = chart.points.findIndex(point => String(point.at) === selectedAt);
  const readout = levelReadings(inspector, svg, chart.points, gauge, height, index < 0 ? chart.points.length - 1 : index, periods);
  host.replaceChildren(plot, times, readout, sourceCaption);
  if (retainedFocus) inspector.focus({ preventScroll: true });
}
