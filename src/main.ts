import './style.css';
import { installSceneLighting } from './lib/scene-lighting';
import { installSceneWeather } from './lib/scene-weather';
import { installCrossingOutlook, type OutlookData } from './lib/crossing-outlook';
import { installNavigation } from './lib/navigation';
import { installHistoryLoader } from './lib/history-loader';
import { installCommunityReports } from './lib/community-reports';
import type { ForecastPayload } from './lib/types';
import { dataEndpoint, loadData } from './lib/data-source';
import { installSceneTiles } from './lib/scene-tiles';
import { installLevelHistory } from './lib/level-history';

const disposeTiles = installSceneTiles();
const snapshotEndpoint = dataEndpoint(import.meta.env.VITE_DATA_ENDPOINT);
const historyEndpoint = import.meta.env.DEV ? '/data/levels.json'
  : snapshotEndpoint && new URL('/data/levels.json', snapshotEndpoint).href;
const disposeLevelHistory = installLevelHistory(historyEndpoint);

const forecastClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', weekday: 'short', hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
});

function renderForecast(payload?: ForecastPayload): void {
  const timeline = document.getElementById('forecast-timeline');
  const summary = document.getElementById('forecast-summary');
  if (!timeline || !summary) return;
  const hours = (payload?.hours ?? []).filter(hour => Date.parse(hour.timestamp) >= Date.now());
  timeline.replaceChildren(...hours.map(hour => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'timeline-item';
    button.dataset.forecastTime = hour.timestamp;
    button.setAttribute('aria-pressed', 'false');
    const time = document.createElement('span');
    time.className = 'forecast-time';
    time.textContent = forecastClock.format(new Date(hour.timestamp));
    const state = document.createElement('p');
    state.textContent = hour.state;
    const values = document.createElement('p');
    values.className = 'muted';
    values.textContent = 'River ' + hour.projectedRiverLevelM.toFixed(2) + ' m · Tide ' + hour.projectedTideLevelMAOD.toFixed(2) + ' mAOD';
    const rain = document.createElement('p');
    rain.className = 'muted';
    rain.textContent = 'Rain ' + hour.rainfallMm.toFixed(1) + ' mm (' + hour.precipitationProbabilityPct + '%)';
    button.append(time, state, values, rain);
    return button;
  }));
  const highest = hours.reduce<(typeof hours)[number] | undefined>((best, hour) => !best || hour.riskScore > best.riskScore ? hour : best, undefined);
  const cards = [
    ['Highest predicted risk', highest ? forecastClock.format(new Date(highest.timestamp)) + ' · ' + highest.state : 'Unavailable'],
    ['Likely Unpassable hours', String(hours.filter(hour => hour.state === 'Likely Unpassable').length)],
    ['Caution hours', String(hours.filter(hour => hour.state === 'Caution').length)],
    ['Likely Passable hours', String(hours.filter(hour => hour.state === 'Likely Passable').length)],
  ];
  summary.replaceChildren(...cards.map(([name, value]) => {
    const card = document.createElement('article');
    card.className = 'card';
    const title = document.createElement('h3');
    title.textContent = name;
    const content = document.createElement('p');
    content.textContent = value;
    card.append(title, content);
    return card;
  }));
}

const disposeNavigation = installNavigation();
const disposeHistory = installHistoryLoader();
const disposeReports = installCommunityReports();
const disposeLighting = installSceneLighting();
const disposeWeather = installSceneWeather();
const outlook = installCrossingOutlook();
const refreshInterval = 15 * 60_000;
let data: OutlookData = {};
let lastAttempt = 0;
let dataTimer: number | undefined;
let requestTimeout: number | undefined;
let dataRequest: AbortController | undefined;
let disposed = false;

function scheduleData(): void {
  window.clearTimeout(dataTimer);
  if (!disposed && !document.hidden) dataTimer = window.setTimeout(syncData, Math.max(1000, lastAttempt + refreshInterval - Date.now()));
}

async function refreshData(): Promise<void> {
  lastAttempt = Date.now();
  dataRequest = new AbortController();
  requestTimeout = window.setTimeout(() => dataRequest?.abort(), 10_000);
  const base = import.meta.env.BASE_URL + 'data/';
  try {
    const results = await loadData({ base, endpoint: import.meta.env.VITE_DATA_ENDPOINT, signal: dataRequest.signal });
    if (disposed) return;
    const { live, forecast, config, monitoring } = results;
    if (live.status === 'fulfilled' && live.value?.freshness && live.value?.current && Array.isArray(live.value?.sourceStations)) data.live = live.value;
    if (forecast.status === 'fulfilled' && Array.isArray(forecast.value?.hours)) data.forecast = forecast.value;
    if (config.status === 'fulfilled' && typeof config.value?.freshness?.staleAfterMinutes === 'number') data.config = config.value;
    const monitoringValid = monitoring.status === 'fulfilled' && monitoring.value?.schemaVersion === 1
      && monitoring.value?.gauges && monitoring.value?.floodWarnings;
    if (monitoringValid && monitoring.status === 'fulfilled') data.monitoring = monitoring.value;
    data.monitoringUpdateFailed = !monitoringValid;
    data.updateFailed = Object.values(results).some(result => result.status === 'rejected') || !monitoringValid;
    renderForecast(data.forecast);
    outlook.setData(data);
  } catch {
    if (!disposed) outlook.setData({ ...data, updateFailed: true, monitoringUpdateFailed: true });
  } finally {
    window.clearTimeout(requestTimeout);
    dataRequest = undefined;
    if (!disposed) scheduleData();
  }
}

function syncData(): void {
  window.clearTimeout(dataTimer);
  if (disposed || document.hidden) return;
  if (!dataRequest && Date.now() - lastAttempt >= refreshInterval) void refreshData();
  else if (!dataRequest) scheduleData();
}
document.addEventListener('visibilitychange', syncData);
syncData();

// The 2D river can run even when WebGL for the trees and weather is unavailable.
const sceneCanvas = document.querySelector<HTMLCanvasElement>('#scene-motion');
const sceneMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let disposeSceneMotion: (() => void) | undefined;
let disposeRiverPreview: (() => void) | undefined;
let sceneLoading = false;
let animationsDisposed = false;

async function startSceneMotion(): Promise<void> {
  if (!sceneCanvas || sceneMotion.matches || sceneLoading || disposeSceneMotion || animationsDisposed) return;
  sceneLoading = true;
  try {
    const { mountSceneMotion } = await import('./lib/scene-motion');
    if (animationsDisposed || sceneMotion.matches) return;
    const dispose = await mountSceneMotion(sceneCanvas);
    if (animationsDisposed) dispose();
    else disposeSceneMotion = dispose;
  } catch (error) {
    sceneCanvas.style.visibility = 'hidden';
    sceneCanvas.dataset.sceneMotion = 'unavailable';
    console.warn('Tree and weather animation is unavailable.', error);
  } finally {
    sceneLoading = false;
  }
}

async function startRiverPreview(): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>('#river-preview');
  const controls = document.getElementById('scene-water');
  const status = document.getElementById('scene-water-status');
  if (!canvas) return;
  try {
    const { mountRiverPreview } = await import('./lib/river-preview');
    if (animationsDisposed) return;
    const dispose = await mountRiverPreview(canvas, controls, status);
    if (animationsDisposed) dispose();
    else disposeRiverPreview = dispose;
  } catch (error) {
    canvas.style.visibility = 'hidden';
    canvas.dataset.waterState = 'unavailable';
    if (status) {
      status.hidden = false;
      status.textContent = 'River animation is unavailable.';
    }
    console.warn('Using the still river illustration.', error);
  }
}

sceneMotion.addEventListener('change', startSceneMotion);
void startSceneMotion();
void startRiverPreview();

import.meta.hot?.dispose(() => {
  disposed = true;
  dataRequest?.abort();
  window.clearTimeout(dataTimer);
  window.clearTimeout(requestTimeout);
  document.removeEventListener('visibilitychange', syncData);
  disposeNavigation();
  disposeTiles();
  disposeLevelHistory();
  disposeHistory();
  disposeReports();
  outlook.dispose();
  disposeLighting();
  disposeWeather();
  animationsDisposed = true;
  sceneMotion.removeEventListener('change', startSceneMotion);
  disposeSceneMotion?.();
  disposeRiverPreview?.();
});
