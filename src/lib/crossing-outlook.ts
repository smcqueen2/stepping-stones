import type { ConfigPayload, ForecastPayload, LivePayload, MonitoringPayload, RiskComponents, StateLabel } from './types';
import { tideSummary } from './tide-timing';
import { renderLevelGraphs, renderLiveReadingGraphs } from './level-graphs';
import type { ChartWarningPeriod } from './level-warning-periods';
import { localGaugeStatus } from './local-monitoring';
import { applyWarningAdvice, floodWarningSummary, renderFloodWarnings, retainWarningState } from './flood-warnings';
import { forecastWindow, renderForecastChart } from './forecast-chart';

export type OutlookData = { live?: LivePayload; forecast?: ForecastPayload; config?: ConfigPayload; monitoring?: MonitoringPayload;
  warningPeriods?: ChartWarningPeriod[]; loaded?: boolean; updateFailed?: boolean; monitoringUpdateFailed?: boolean };
export type OutlookSelection = number | string;
type Outlook = {
  available: true; score: number; state: StateLabel; at: number; river: number; tide: number; ageMinutes: number; components?: RiskComponents;
} | { available: false; state: string; detail: string; stale: boolean };
const minute = 60_000;
const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' });
const fullClock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const stateClass: Record<StateLabel, string> = { 'Likely Passable': 'state-good', Caution: 'state-caution', 'Likely Unpassable': 'state-bad' };
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const rainfallUnavailable = 'Rainfall data is unavailable.';
const gaugesUnavailable = 'River or tide gauge data is unavailable.';

/** Count elapsed time in an open tab, rather than trusting a frozen age flag. */
export function readingAge(live: LivePayload, now = Date.now()): number {
  const observed = Date.parse(live.freshness.oldestObservationAt ?? live.freshness.latestObservationAt ?? '');
  const generated = Date.parse(live.generatedAt);
  if (!Number.isFinite(observed) || !Number.isFinite(generated) || observed > now + 10 * minute || generated > now + 10 * minute) return Infinity;
  const stored = finite(live.freshness.ageMinutes) ? live.freshness.ageMinutes : Infinity;
  return Math.ceil(Math.max(0, (now - observed) / minute, stored + Math.max(0, (now - generated) / minute)));
}

function freshForecast(forecast: ForecastPayload | undefined, now: number, staleAfter: number): forecast is ForecastPayload {
  if (!forecast) return false;
  const generated = Date.parse(forecast.generatedAt);
  return Number.isFinite(generated) && now - generated <= staleAfter * minute && generated <= now + 10 * minute;
}

/** A future button must select a nearby future prediction, never a past row. */
export function selectOutlook(data: OutlookData, selection: OutlookSelection = 0, now = Date.now()): Outlook {
  const live = data.live;
  const unavailable = (state: string, detail: string, stale = false): Outlook => ({ available: false, state, detail, stale });
  if (!live) return unavailable(data.loaded ? 'Data unavailable' : 'Loading conditions…', 'Fresh readings are needed to show the crossing outlook.');
  const current = live.current;
  const age = readingAge(live, now);
  const staleAfter = data.config?.freshness.staleAfterMinutes ?? 120;
  if (Number.isFinite(age) && (live.freshness.stale || age > staleAfter)) {
    return unavailable('Data out of date', `The oldest gauge reading is ${age} minutes old. Check conditions on site.`, true);
  }
  if (current.unavailableReason) {
    return unavailable('Outlook unavailable', current.unavailableReason === 'gauges' ? gaugesUnavailable : rainfallUnavailable);
  }
  if (!Number.isFinite(age)) return unavailable('Data unavailable', 'The reading timestamp could not be verified.');
  let score: number, state: StateLabel, river: number | null, tide: number | null, at: number;
  let components: RiskComponents | undefined;
  if (selection === 0) {
    ({ riskScore: score, state, riverLevelM: river, tideLevelMAOD: tide } = current);
    components = current.riskComponents;
    at = now;
  } else {
    const forecast = data.forecast;
    if (!freshForecast(forecast, now, staleAfter)) {
      return unavailable('Forecast unavailable', 'The current readings remain available under Now.');
    }
    const target = typeof selection === 'number' ? now + selection * minute : Date.parse(selection);
    if (!Number.isFinite(target) || target < now) return unavailable('Forecast time passed', 'Choose Now or another future time.');
    const hours = forecast.hours.filter(hour => Date.parse(hour.timestamp) >= now);
    const nearest = hours.reduce<(typeof hours)[number] | undefined>((best, hour) => !best
      || Math.abs(Date.parse(hour.timestamp) - target) < Math.abs(Date.parse(best.timestamp) - target) ? hour : best, undefined);
    if (!nearest || Math.abs(Date.parse(nearest.timestamp) - target) > 45 * minute) return unavailable('Forecast unavailable', 'There is no prediction close to this time.');
    ({ riskScore: score, state, projectedRiverLevelM: river, projectedTideLevelMAOD: tide } = nearest);
    components = nearest.riskComponents;
    at = Date.parse(nearest.timestamp);
  }
  if (!finite(score) || score < 0 || score > 1 || !Object.hasOwn(stateClass, state) || !finite(river) || !finite(tide)) {
    return unavailable('Data unavailable', 'The selected prediction could not be verified.');
  }
  return { available: true, score, state, at, river, tide, ageMinutes: age, components };
}

/** Copy bands describe the existing normalized inputs, not flood or crossing-depth thresholds. */
export function crossingReason(components?: RiskComponents, weights?: ConfigPayload['weights']): string {
  const fallback = 'Based on the latest water readings.';
  const keys = ['river', 'tide', 'rain'] as const;
  if (!components || !weights || keys.some(key => !finite(components[key]) || components[key] < 0 || components[key] > 1
    || !finite(weights[key]) || weights[key] < 0 || weights[key] > 1)) return fallback;
  const high = keys.filter(key => components[key] >= .7 && weights[key] > 0);
  if (high.includes('river') && high.includes('tide')) return 'River and tide levels are high.';
  const dominant = high.sort((a, b) => components[b] * weights[b] - components[a] * weights[a])[0];
  if (dominant === 'river') return components.tide <= .3 && weights.tide > 0 ? 'River is high, but tide is low.' : 'River level is high.';
  if (dominant === 'tide') return components.river <= .3 && weights.river > 0 ? 'Tide is high, but river level is low.' : 'Tide level is high.';
  if (dominant === 'rain') return 'Rain could raise river levels.';
  if (weights.river <= 0 || weights.tide <= 0) return fallback;
  if (components.river <= .3 && components.tide <= .3) return 'River and tide levels are low.';
  if (components.river <= .3) return 'River level is low.';
  if (components.tide <= .3) return 'Tide level is low.';
  return 'River and tide levels are moderate.';
}

/** A bounded illustration of combined risk, not a conversion from gauge metres. */
export function waterAppearance(score?: number, state?: StateLabel) {
  if (!finite(score)) return { coverage: .5, currentSpeed: 1, title: 'A changing crossing.', description: 'The water illustration is awaiting fresh readings.' };
  const t = Math.max(0, Math.min(1, (score - .35) / .43));
  const coverage = t * t * (3 - 2 * t);
  const label = state ?? (score < .45 ? 'Likely Passable' : score < .7 ? 'Caution' : 'Likely Unpassable');
  const copy = label === 'Likely Passable'
    ? { title: 'Room above the river.', description: 'Lower predicted water around the stones.' }
    : label === 'Caution'
      ? { title: 'The water is gaining.', description: 'Some stone tops may be covered.' }
      : { title: 'A river in full flow.', description: 'Most stone tops may be submerged.' };
  return { coverage, currentSpeed: .75 + coverage * .95, ...copy };
}

let activeVisual = waterAppearance();
export function getSceneCrossingVisual() { return activeVisual; }

export function installCrossingOutlook() {
  let data: OutlookData = {};
  let warningData: MonitoringPayload['floodWarnings'] | undefined;
  let selection = 0;
  let disposed = false;
  let timer: number | undefined;
  const hero = document.querySelector<HTMLElement>('.hero-art');
  const river = document.querySelector<HTMLImageElement>('#river-high');
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-outlook-minutes]'));
  const chart = document.getElementById('forecast-chart');
  const readings = document.querySelector<HTMLDialogElement>('dialog#live');
  const text = (id: string, value: string) => { const node = document.getElementById(id); if (node) node.textContent = value; };
  function label(id: string, value: string, state?: StateLabel): void {
    const node = document.getElementById(id);
    if (!node) return;
    node.textContent = value;
    node.classList.remove('state-good', 'state-caution', 'state-bad', 'state-pending');
    node.classList.add(state ? stateClass[state] : 'state-pending');
  }
  function renderWaterLevels(now: number): void {
    const live = data.live;
    const age = live ? readingAge(live, now) : Infinity;
    const stale = Boolean(live && (live.freshness.stale || Number.isFinite(age) && age > (data.config?.freshness.staleAfterMinutes ?? 120)));
    const fresh = Boolean(live && Number.isFinite(age) && !stale);
    const localRiver = data.monitoring?.gauges?.ewenny;
    const riverStatus = localGaugeStatus(localRiver, 'ewenny', now, data.config?.freshness.staleAfterMinutes ?? 120);
    const card = document.querySelector<HTMLElement>('.water-level-card');
    if (card) card.dataset.freshness = riverStatus.available ? 'fresh' : riverStatus.stale ? 'stale' : data.loaded ? 'unavailable' : 'loading';
    text('water-level-age', riverStatus.available ? `Ewenny · ${riverStatus.ageMinutes} min old` : riverStatus.stale ? 'Ewenny reading out of date' : data.loaded ? 'Ewenny reading unavailable' : 'Checking…');
    {
      const role = 'river';
      const value = localRiver?.value;
      const trend = localRiver?.trendMPerHour;
      const available = riverStatus.available && finite(value);
      const metric = document.getElementById(`water-level-${role}`);
      if (metric) metric.dataset.available = String(available);
      text(`${role}-glance-value`, available ? value.toFixed(2) : '—');
      text(`${role}-glance-trend`, !available ? riverStatus.stale ? 'Out of date' : data.loaded ? 'Unavailable' : 'Awaiting readings'
        : !finite(trend) ? 'Trend unavailable' : Math.abs(trend) < .005 ? '→ Little change' : trend > 0 ? '↑ Recent rise' : '↓ Recent fall');
      text(`${role}-glance-source`, 'Keepers Lodge · River Ewenny');
    }
    const tide = tideSummary(live?.tideTiming, now);
    const tideMetric = document.getElementById('water-level-tide');
    if (tideMetric) tideMetric.dataset.available = String(tide.available);
    text('tide-glance-status', !live && !data.loaded ? 'Checking tides…' : tide.status);
    text('tide-glance-high', tide.high);
    text('tide-glance-countdown', tide.countdown);
    text('tide-glance-low', tide.low);
    renderLevelGraphs(live, fresh, stale, now, data.config?.freshness.staleAfterMinutes ?? 120, !data.loaded,
      localRiver ?? null, data.warningPeriods);
    for (const role of ['ewenny', 'downstream'] as const) {
      const gauge = data.monitoring?.gauges?.[role];
      const status = localGaugeStatus(gauge, role, now, data.config?.freshness.staleAfterMinutes ?? 120);
      text(`${role}-value`, status.available && finite(gauge?.value) ? `${gauge.value.toFixed(3)} m` : '—');
      text(`${role}-observed`, status.available ? `Observed ${fullClock.format(Date.parse(gauge!.observedAt!))}` : status.stale ? 'Reading out of date' : 'Reading unavailable');
      const trend = gauge?.trendMPerHour;
      text(`${role}-trend`, !status.available || !finite(trend) ? 'Trend unavailable' : Math.abs(trend) < .005 ? 'Little change' : `Recent ${trend > 0 ? 'rise' : 'fall'} (${trend >= 0 ? '+' : ''}${trend.toFixed(3)} m/h)`);
    }
  }
  function renderReadings(now: number): void {
    if (disposed || !readings?.open) return;
    renderLiveReadingGraphs(readings, data.live, data.monitoring, {
      now, staleAfter: data.config?.freshness.staleAfterMinutes ?? 120, loading: !data.loaded,
    }, data.warningPeriods);
  }
  function render(): void {
    const now = Date.now();
    renderWaterLevels(now);
    renderReadings(now);
    const outlook = selectOutlook(data, selection, now);
    const current = selectOutlook(data, 0, now);
    const unavailableDetail = data.live?.current.unavailableReason && !current.available ? current.detail : '';
    warningData = retainWarningState(data.monitoring?.floodWarnings, warningData, now);
    const warning = floodWarningSummary(warningData, now, data.monitoringUpdateFailed);
    if (chart) {
      const thresholds = data.config?.stateThresholds;
      const staleAfter = data.config?.freshness.staleAfterMinutes ?? 120;
      const window = current.available && freshForecast(data.forecast, now, staleAfter)
        ? forecastWindow(data.forecast.hours, now, {
          score: current.score, state: current.state,
          river: current.components?.river, tide: current.components?.tide,
          riverLevel: current.river, tideLevel: current.tide,
        })
        : undefined;
      if (window && thresholds && finite(thresholds.likelyPassableMax) && finite(thresholds.cautionMax)
        && 0 < thresholds.likelyPassableMax && thresholds.likelyPassableMax < thresholds.cautionMax && thresholds.cautionMax < 1) {
        renderForecastChart(chart, now, window, thresholds, data.live?.sourceStations ?? [], warning);
      } else {
        chart.textContent = !data.loaded ? 'Loading forecast…' : !current.available && current.stale
          ? 'Forecast readings are out of date.' : unavailableDetail
            ? `Forecast unavailable. ${unavailableDetail}` : 'Forecast unavailable.';
      }
    }
    const advice = applyWarningAdvice(outlook, warning);
    const currentAdvice = applyWarningAdvice(current, warning);
    renderFloodWarnings(warning);
    activeVisual = waterAppearance(outlook.available ? outlook.score : undefined, outlook.available ? outlook.state : undefined);
    label('outlook-state', advice?.state ?? outlook.state, advice?.style ?? (outlook.available ? outlook.state : undefined));
    text('outlook-description', advice?.detail ?? (outlook.available ? crossingReason(outlook.components, data.config?.weights) : outlook.detail));
    const modelResult = advice ? `Model estimate: ${outlook.state}. NRW advice takes priority.` : 'Estimate uses Bridgend and regional tide readings.';
    text('outlook-model-result', unavailableDetail ? (advice ? unavailableDetail : '') : modelResult);
    text('outlook-horizon', selection === 0 ? 'Now' : outlook.available ? clock.format(outlook.at) : `+${selection / 60} hours`);
    const generated = Date.parse(data.live?.generatedAt ?? '');
    text('outlook-as-of', data.updateFailed ? 'Data update delayed.' : '');
    if (hero) {
      hero.dataset.conditions = outlook.available ? 'known' : !data.loaded ? 'loading' : outlook.stale ? 'stale' : 'unavailable';
      hero.dataset.riverCoverage = activeVisual.coverage.toFixed(4);
      hero.style.setProperty('--river-coverage', activeVisual.coverage.toFixed(4));
      hero.setAttribute('aria-label', `Watercolour Ogmore Castle and stepping stones. ${outlook.available ? `${outlook.state}: ${activeVisual.description}` : 'Water outlook unavailable; illustration only.'}`);
    }
    buttons.forEach(button => {
      const minutes = Number(button.dataset.outlookMinutes);
      button.setAttribute('aria-pressed', String(selection === minutes));
      button.disabled = minutes !== 0 && !selectOutlook(data, minutes, now).available;
    });
    label('live-state', currentAdvice?.state ?? current.state, currentAdvice?.style ?? (current.available ? current.state : undefined));
    text('live-reason', currentAdvice?.detail ?? (current.available ? crossingReason(current.components, data.config?.weights) : current.detail));
    text('live-model-result', `Environmental model: ${current.state}. Local Ewenny and Penybont readings are shown separately while their relationship to the stones is established.`);
    text('data-freshness', current.available ? `Oldest gauge reading ${current.ageMinutes} minutes ago. Model sources: ${data.live!.sourceStations.map(station => station.stationTitle).join(', ')}.` : current.detail);
    text('outlook-freshness', current.available ? `Oldest gauge reading ${current.ageMinutes} min ago.` : current.state);
    if (data.live) {
      const value = data.live.current;
      const trend = (n: number | null) => !finite(n) ? 'Unavailable' : Math.abs(n) < .005 ? 'Steady' : `${n > 0 ? 'Rising' : 'Falling'} (${n >= 0 ? '+' : ''}${n.toFixed(3)} m/h)`;
      text('river-value', finite(value.riverLevelM) ? `${value.riverLevelM.toFixed(3)} m` : '--');
      text('tide-value', finite(value.tideLevelMAOD) ? `${value.tideLevelMAOD.toFixed(3)} mAOD` : '--');
      text('river-trend', trend(value.riverTrendMPerHour));
      text('tide-trend', trend(value.tideTrendMPerHour));
      text('footer-updated', Number.isFinite(generated) ? fullClock.format(generated) : 'unavailable');
    }
    if (data.loaded && activeVisual.coverage > .01 && river?.dataset.src && !river.hasAttribute('src')) {
      river.src = river.dataset.src;
      void river.decode().then(() => {
        if (disposed) return;
        river.classList.add('is-ready');
        text('outlook-art-status', '');
      }).catch(() => {
        if (disposed) return;
        river.removeAttribute('src');
        text('outlook-art-status', 'Water illustration unavailable. Refer to the outlook above.');
      });
    }
  }
  function sync(): void {
    window.clearTimeout(timer);
    if (disposed || document.hidden) return;
    render();
    timer = window.setTimeout(sync, minute - Date.now() % minute);
  }
  function click(event: Event): void {
    const button = (event.target as Element).closest<HTMLButtonElement>('[data-outlook-minutes]');
    if (!button || button.disabled) return;
    selection = Number(button.dataset.outlookMinutes);
    render();
  }
  const readingsObserver = readings && new MutationObserver(() => renderReadings(Date.now()));
  if (readings && readingsObserver) readingsObserver.observe(readings, { attributeFilter: ['open'] });
  document.addEventListener('click', click);
  document.addEventListener('visibilitychange', sync);
  render();
  sync();
  return {
    setData(next: OutlookData) { data = { ...next, loaded: true }; render(); },
    dispose() {
      disposed = true;
      window.clearTimeout(timer);
      readingsObserver?.disconnect();
      document.removeEventListener('click', click);
      document.removeEventListener('visibilitychange', sync);
      activeVisual = waterAppearance();
    },
  };
}
