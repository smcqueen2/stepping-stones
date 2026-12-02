import type { ConfigPayload, ForecastHour, SourceStation, StateLabel } from './types';
import { applyWarningAdvice, type floodWarningSummary } from './flood-warnings';

const svgNamespace = 'http://www.w3.org/2000/svg';
const hourMs = 60 * 60_000;
const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' });
const spokenClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', weekday: 'short', hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
});

type Values = { score: number; river?: number; tide?: number };
type Point = Values & { at: number; state: StateLabel; riverLevel?: number; tideLevel?: number };
type Thresholds = ConfigPayload['stateThresholds'];
type WarningSummary = ReturnType<typeof floodWarningSummary>;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const levelIndex = (value: unknown) => finite(value) && value >= 0 && value <= 1 ? value : undefined;

export function forecastWindow(hours: ForecastHour[], now: number, current: Omit<Point, 'at'>) {
  const end = now + 12 * hourMs;
  const readings = new Map<number, Point>();
  for (const hour of hours) {
    const at = Date.parse(hour?.timestamp);
    if (!Number.isFinite(at) || at < now || at > end + hourMs
      || !Number.isFinite(hour.riskScore) || hour.riskScore < 0 || hour.riskScore > 1
      || !['Likely Passable', 'Caution', 'Likely Unpassable'].includes(hour.state)) continue;
    readings.set(at, {
      at, score: hour.riskScore, state: hour.state,
      river: levelIndex(hour.riskComponents?.river), tide: levelIndex(hour.riskComponents?.tide),
      riverLevel: hour.projectedRiverLevelM, tideLevel: hour.projectedTideLevelMAOD,
    });
  }
  const hourly = [...readings.values()].sort((a, b) => a.at - b.at);
  const points = hourly.filter(point => point.at <= end);
  if (!points.length) return undefined;
  if (points[0].at > now) points.unshift({
    ...current, at: now, river: levelIndex(current.river), tide: levelIndex(current.tide),
  });

  // Use the next hourly value only to draw the part of its segment inside the window.
  const last = points[points.length - 1];
  const next = hourly.find(point => point.at > end);
  let endValues: Values | undefined;
  if (next && last.at < end && next.at - last.at <= hourMs) {
    const t = (end - last.at) / (next.at - last.at);
    const interpolate = (a?: number, b?: number) => finite(a) && finite(b) ? a + (b - a) * t : undefined;
    endValues = { score: last.score + (next.score - last.score) * t,
      river: interpolate(last.river, next.river), tide: interpolate(last.tide, next.tide) };
  }
  return { points, end, endValues };
}

type ForecastWindow = NonNullable<ReturnType<typeof forecastWindow>>;

function svgElement<K extends keyof SVGElementTagNameMap>(tag: K, attributes: Record<string, string | number>) {
  const node = document.createElementNS(svgNamespace, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
}

function drawTimeGuides(svg: SVGSVGElement, height: number) {
  for (const x of [25, 50, 75]) svg.append(svgElement('line', {
    class: 'forecast-time-guide', x1: x, x2: x, y1: 0, y2: height, 'vector-effect': 'non-scaling-stroke',
  }));
}

function drawSeries(svg: SVGSVGElement, window: ForecastWindow, key: keyof Values, x: (at: number) => number, y: (value: number) => number) {
  const points = window.points.flatMap(point => {
    const value = point[key];
    return finite(value) ? [{ at: point.at, value }] : [];
  });
  const tail = window.endValues?.[key];
  if (finite(tail)) points.push({ at: window.end, value: tail });
  const path = points.map((point, i) => {
    const move = i === 0 || point.at - points[i - 1].at > hourMs;
    return `${move ? 'M' : 'L'}${x(point.at).toFixed(3)},${y(point.value).toFixed(3)}`;
  }).join(' ');
  const className = `forecast-line forecast-series-${key}`;
  svg.append(svgElement('path', { class: className, d: path, 'vector-effect': 'non-scaling-stroke' }));
  for (const [i, point] of points.entries()) {
    const joinsPrevious = i > 0 && point.at - points[i - 1].at <= hourMs;
    const joinsNext = i + 1 < points.length && points[i + 1].at - point.at <= hourMs;
    // Keep a visible mark for an isolated hourly point.
    if (joinsPrevious || joinsNext) continue;
    const at = x(point.at);
    const value = y(point.value);
    svg.append(svgElement('line', {
      class: className, x1: at, x2: at + .01, y1: value, y2: value, 'vector-effect': 'non-scaling-stroke',
    }));
  }
}

function forecastLegend(stations: SourceStation[], warning: WarningSummary) {
  const legend = document.createElement('ul');
  legend.className = 'forecast-legend';
  for (const [key, name] of [['score', 'Model crossing risk'], ['river', 'River level'], ['tide', 'Regional tide']] as const) {
    const item = document.createElement('li');
    item.className = `forecast-series-${key}`;
    const swatch = document.createElement('span');
    swatch.className = 'forecast-swatch';
    swatch.setAttribute('aria-hidden', 'true');
    const source = stations.find(station => station?.role === key)?.stationTitle;
    item.append(swatch, name);
    if (typeof source === 'string') item.title = source;
    legend.append(item);
  }
  if (warning.advice) {
    const item = document.createElement('li');
    item.className = `forecast-advice-key ${warning.advice === 'Caution' ? 'state-caution' : 'state-bad'}`;
    const swatch = document.createElement('span');
    swatch.className = 'forecast-swatch';
    swatch.setAttribute('aria-hidden', 'true');
    item.append(swatch, warning.verified ? 'NRW advice while in force' : 'Last known NRW advice');
    legend.append(item);
  }
  return legend;
}

function forecastAdvice(state: StateLabel, warning: WarningSummary) {
  const advised = applyWarningAdvice({ available: true, state }, warning)?.state ?? state;
  if (warning.advice === 'Caution' && advised === 'Caution') {
    return warning.verified ? 'Caution while alert in force' : 'Caution · last known alert';
  }
  return !warning.verified && advised === 'Likely Passable' ? 'Warning status unverified' : advised;
}

function forecastReadings(svg: SVGSVGElement, points: Point[], now: number, x: (at: number) => number, warning: WarningSummary, previous?: string) {
  const readings = document.createElement('div');
  readings.className = 'forecast-readings';
  const time = document.createElement('select');
  time.className = 'forecast-reading-time';
  time.setAttribute('aria-label', 'Time for gauge readings');
  const result = document.createElement('output');
  result.className = 'forecast-reading-values';
  const advice = document.createElement('output');
  advice.className = `forecast-reading-advice state-${warning.advice === 'Do not cross' ? 'bad' : warning.advice === 'Caution' ? 'caution' : 'pending'}`;
  const marker = svgElement('line', {
    class: 'forecast-reading-marker', x1: 0, x2: 0, y1: 0, y2: 100, 'vector-effect': 'non-scaling-stroke',
  });
  svg.append(marker);

  for (const point of points) {
    const option = document.createElement('option');
    option.value = point.at === now ? 'now' : String(point.at);
    option.textContent = point.at === now ? 'Now' : clock.format(point.at);
    time.append(option);
  }
  if (previous && Array.from(time.options).some(option => option.value === previous)) time.value = previous;

  function render() {
    const point = points[time.selectedIndex];
    const position = x(point.at);
    marker.setAttribute('x1', String(position));
    marker.setAttribute('x2', String(position));
    const reading = (level: number | undefined, unit: string) => finite(level) ? `${level.toFixed(2)} ${unit}` : 'unavailable';
    result.textContent = `River ${reading(point.riverLevel, 'm')} · Tide ${reading(point.tideLevel, 'mAOD')}`;
    advice.textContent = forecastAdvice(point.state, warning);
  }
  time.addEventListener('change', render);
  svg.addEventListener('click', event => {
    const bounds = svg.getBoundingClientRect();
    if (!bounds.width) return;
    const target = (event.clientX - bounds.left) / bounds.width * 100;
    time.selectedIndex = points.reduce((nearest, point, i) =>
      Math.abs(x(point.at) - target) < Math.abs(x(points[nearest].at) - target) ? i : nearest, 0);
    render();
  });
  render();
  readings.append(time, result);
  if (warning.advice || !warning.verified) readings.append(advice);
  return readings;
}

export function renderForecastChart(host: HTMLElement, now: number, window: ForecastWindow, thresholds: Thresholds, stations: SourceStation[], warning: WarningSummary) {
  const { likelyPassableMax: passable, cautionMax: caution } = thresholds;
  const modelOnly = Boolean(warning.advice) || !warning.verified;
  const bands = [
    { label: 'Likely unpassable', tone: 'bad', high: 1, low: caution },
    { label: 'Caution', tone: 'caution', high: caution, low: passable },
    { label: modelOnly ? 'Lower model risk' : 'Likely passable', tone: 'good', high: passable, low: 0 },
  ];
  const y = (score: number) => (1 - score) * 100;
  const x = (at: number) => (at - now) / (window.end - now) * 100;
  const labels = document.createElement('div');
  labels.className = 'forecast-bands';
  labels.setAttribute('aria-hidden', 'true');
  const svg = svgElement('svg', {
    class: 'forecast-risk-plot', viewBox: '0 0 100 100', preserveAspectRatio: 'none', role: 'img',
    'aria-label': `Crossing forecast for the next 12 hours. ${warning.headline}. ` + window.points
      .map(point => `${point.at === now ? 'Now' : spokenClock.format(point.at)}, ${forecastAdvice(point.state, warning)}.`).join(' '),
  });
  const gradient = svgElement('linearGradient', { id: 'forecast-risk-colour', x1: '0%', x2: '0%', y1: '0%', y2: '100%', gradientUnits: 'userSpaceOnUse' });
  const definitions = svgElement('defs', {});
  definitions.append(gradient);
  svg.append(definitions);
  for (const band of bands) {
    const middle = y((band.high + band.low) / 2);
    const label = document.createElement('span');
    label.className = `forecast-band-label state-${band.tone}`;
    label.style.top = `${middle}%`;
    label.textContent = band.label;
    labels.append(label);
    gradient.append(svgElement('stop', { offset: `${middle}%`, 'stop-color': `var(--${band.tone === 'caution' ? 'warn' : band.tone})` }));
    const group = svgElement('g', { class: `state-${band.tone}` });
    group.append(
      svgElement('rect', { class: 'forecast-band', x: 0, y: y(band.high), width: 100, height: (band.high - band.low) * 100 }),
      svgElement('line', { class: 'forecast-guide', x1: 0, x2: 100, y1: y(band.high), y2: y(band.high), 'vector-effect': 'non-scaling-stroke' }),
    );
    svg.append(group);
  }

  drawTimeGuides(svg, 100);
  drawSeries(svg, window, 'river', x, y);
  drawSeries(svg, window, 'tide', x, y);
  drawSeries(svg, window, 'score', x, y);
  if (warning.advice) {
    const minimum = warning.advice === 'Caution' ? y(passable) : y(caution);
    svg.append(svgElement('line', {
      class: `forecast-advice-guide ${warning.advice === 'Caution' ? 'state-caution' : 'state-bad'}`,
      x1: 0, x2: 100, y1: minimum, y2: minimum, 'vector-effect': 'non-scaling-stroke',
    }));
  }

  const times = document.createElement('div');
  times.className = 'forecast-times';
  times.setAttribute('aria-hidden', 'true');
  for (const offset of [0, 3, 6, 9, 12]) {
    const at = now + offset * hourMs;
    const label = document.createElement('time');
    label.dateTime = new Date(at).toISOString();
    label.textContent = offset === 0 ? 'Now' : clock.format(at);
    times.append(label);
  }
  const chart = document.createElement('div');
  chart.className = 'forecast-chart';
  chart.dataset.modelOnly = String(modelOnly);
  const previous = host.querySelector<HTMLSelectElement>('.forecast-reading-time');
  const retainedFocus = previous && document.activeElement === previous;
  chart.append(forecastLegend(stations, warning), labels, svg, times, forecastReadings(svg, window.points, now, x, warning, previous?.value));
  host.replaceChildren(chart);
  if (retainedFocus) chart.querySelector<HTMLSelectElement>('.forecast-reading-time')?.focus({ preventScroll: true });
}
