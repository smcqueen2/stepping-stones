import areas from '../../data/nrw-warning-areas.json';
import warningHistory from '../../data/nrw-warning-history.json';
import type { FloodWarnings, StateLabel, WarningSnapshot } from './types';

// Operational expiry: 15-min source publication + 15-min build + 15-min client refresh.
// This is an information-age limit, not a hydrological risk threshold or delivery guarantee.
export const warningMaxAgeMinutes = 45;
const recentWarningMs = 24 * 60 * 60_000;
export const officialWarningUrl = (id = '102FWB402A') => `https://flood-warning.naturalresources.wales/Detail/${id}`;
const names = ['Severe Flood Warning', 'Flood Warning', 'Flood Alert', 'Warning no longer in force'];
// These reviewed records have explicit NRW clearance times. The rolling chart
// history can also end at a last successful check, so it cannot clear a warning.
const recordedClearances = warningHistory.map(period => ({
  areaId: period.areaId, severity: period.severity, from: Date.parse(period.from), at: Date.parse(period.to),
  areaName: areas.find(area => area.id === period.areaId)!.name,
  headline: `NRW ${names[period.severity - 1]} cleared`,
}));
const time = (value: unknown, now: number): value is string => typeof value === 'string' && /(Z|[+-]\d{2}:\d{2})$/i.test(value)
  && Number.isFinite(Date.parse(value)) && Date.parse(value) <= now + 10 * 60000;
function validSnapshot(value: unknown, now: number): value is WarningSnapshot {
  if (!value || typeof value !== 'object') return false;
  const snapshot = value as Partial<WarningSnapshot>;
  if (!time(snapshot.checkedAt, now) || !Array.isArray(snapshot.warnings) || snapshot.warnings.length > areas.length) return false;
  const checkedAt = Date.parse(snapshot.checkedAt);
  const ids = new Set<string>();
  return snapshot.warnings.every(warning => {
    const area = areas.find(item => item.id === warning?.areaId);
    if (!area || ids.has(area.id) || warning.scope !== area.scope || warning.areaName !== area.name
      || !Number.isInteger(warning.severity) || warning.severity < 1 || warning.severity > 4
      || warning.severityName !== names[warning.severity - 1]
      || typeof warning.description !== 'string' || !warning.description.trim() || warning.description.length > 1000
      || typeof warning.message !== 'string' || !warning.message.trim() || warning.message.length > 12000
      || (warning.tidal !== null && typeof warning.tidal !== 'boolean') || !time(warning.raisedAt, now)
      || !time(warning.updatedAt, now) || !time(warning.severityChangedAt, now)
      || (warning.severity === 4 && Date.parse(warning.severityChangedAt) > now)
      || Date.parse(warning.updatedAt) > checkedAt + 10 * 60000
      || warning.sourceUrl !== officialWarningUrl(area.id)) return false;
    ids.add(area.id);
    return true;
  });
}

export function parseFloodWarnings(value: unknown, now: number): FloodWarnings | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const data = value as Partial<FloodWarnings>;
  const attemptedAt = data.attemptedAt;
  if (!time(attemptedAt, now)) return undefined;
  if (data.status === 'available' && validSnapshot(value, now)) {
    return { status: 'available', attemptedAt, checkedAt: value.checkedAt, warnings: value.warnings };
  }
  if (data.status === 'unavailable' && typeof data.reason === 'string' && data.reason) {
    const lastKnown = validSnapshot(data.lastKnown, now) ? data.lastKnown : undefined;
    return { status: 'unavailable', attemptedAt, reason: data.reason, ...(lastKnown ? { lastKnown } : {}) };
  }
  return undefined;
}

/** An older deployment/cache must not erase a newer warning already seen by this tab. */
export function retainWarningState(current: FloodWarnings | undefined, previous: FloodWarnings | undefined, now = Date.now()): FloodWarnings | undefined {
  const snapshot = (data?: FloodWarnings) => data?.status === 'available' ? data : data?.status === 'unavailable' ? data.lastKnown : undefined;
  const incoming = snapshot(current);
  const old = snapshot(previous);
  const incomingValid = validSnapshot(incoming, now);
  const oldValid = validSnapshot(old, now);
  const conflict = oldValid && incomingValid && old.checkedAt === incoming.checkedAt
    && JSON.stringify(old.warnings) !== JSON.stringify(incoming.warnings);
  const priority = (snapshot: WarningSnapshot) => Math.min(4, ...snapshot.warnings.map(warning => warning.severity));
  const useOld = oldValid && (!incomingValid || Date.parse(old.checkedAt) > Date.parse(incoming.checkedAt)
    || conflict && priority(old) <= priority(incoming));
  const latest = useOld ? old : incomingValid ? incoming : undefined;
  if (current?.status === 'available' && latest === incoming && !conflict) return current;
  if (!current && !latest) return undefined;
  return { status: 'unavailable', attemptedAt: current?.attemptedAt ?? new Date(now).toISOString(),
    reason: current?.status === 'unavailable' ? current.reason : 'unverified-response', ...(latest ? { lastKnown: latest } : {}) };
}

/** A stale/failed check may retain a warning, but can never establish an all-clear. */
export function floodWarningSummary(payload?: FloodWarnings, now = Date.now(), updateFailed = false) {
  const snapshot = payload?.status === 'available' ? payload : payload?.status === 'unavailable' ? payload.lastKnown : undefined;
  const valid = validSnapshot(snapshot, now);
  const checkedAt = valid ? Date.parse(snapshot.checkedAt) : NaN;
  const checkAge = now - checkedAt;
  const verified = valid && payload?.status === 'available' && !updateFailed
    && checkAge <= warningMaxAgeMinutes * 60000;
  const completed = recordedClearances.filter(clearance => clearance.at <= now);
  const active = valid ? snapshot.warnings.filter(warning => {
    if (warning.severity === 4) return false;
    const changed = Date.parse(warning.severityChangedAt);
    // The published area history records status changes to the minute.
    return !completed.some(clearance => clearance.areaId === warning.areaId && clearance.severity === warning.severity
      && clearance.from === Math.floor(changed / 60_000) * 60_000
      && changed <= checkedAt && checkedAt < clearance.at
      && Date.parse(warning.raisedAt) < clearance.at && Date.parse(warning.updatedAt) < clearance.at);
  }).sort((a, b) => a.severity - b.severity) : [];
  const lastReported = active[0];
  const showActive = checkAge < recentWarningMs;
  const highest = showActive ? lastReported : undefined;
  const severity = lastReported?.severity;
  const danger = severity === 1 || severity === 2;
  const withdrawals = valid ? snapshot.warnings.filter(warning => warning.severity === 4
    && now - Date.parse(warning.severityChangedAt) < recentWarningMs) : [];
  const removed = highest ? undefined : [
    ...withdrawals.map(warning => ({ areaId: warning.areaId, areaName: warning.areaName,
      at: Date.parse(warning.severityChangedAt), headline: 'NRW warning no longer in force' })),
    ...completed.filter(clearance => now - clearance.at < recentWarningMs),
  ].sort((a, b) => b.at - a.at)[0];
  const headline = highest ? `${verified ? '' : 'Last known: '}NRW ${highest.severityName}`
    : removed?.headline ?? (verified ? 'No active NRW warnings' : 'NRW warning status unavailable');
  const areaDescription = highest ? `${highest.areaName}${highest.scope === 'local' ? '' : ' · wider area'}. ` : '';
  const detail = removed ? `${removed.areaName}. Cleared ${clock.format(removed.at)}. `
    + (verified ? 'Assess conditions from the bank.' : 'Live NRW status is unverified.')
    : !verified ? `${areaDescription}Current warning status cannot be verified. Check NRW.`
    : danger ? `${areaDescription}${severity === 1 ? 'Severe flooding. Danger to life.' : 'Flooding is expected.'}`
      : highest ? `${areaDescription}Flooding is possible. Be prepared.`
        : 'For the monitored areas. This does not mean the stones are safe.';
  const advice = danger ? 'Do not cross' : lastReported ? 'Caution' : undefined;
  let adviceDetail: string | undefined;
  if (advice && !highest) adviceDetail = danger
    ? 'Current NRW warning status cannot be verified. Do not attempt the crossing until warnings can be checked.'
    : 'Current NRW warning status cannot be verified. Check NRW before visiting.';
  else if (highest) adviceDetail = danger
    ? verified ? `An NRW ${highest.severityName} affects the area. Do not attempt the crossing.`
      : 'An NRW warning was last reported here. Current status is unverified; do not attempt the crossing.'
    : verified ? 'NRW reports possible flooding in the area. Use extra caution.'
      : 'An NRW alert was last reported. Current status is unverified.';
  return { verified, headline, detail, highest, warnings: [...(showActive ? active : []), ...withdrawals],
    showOnHome: Boolean(highest || removed || !verified),
    checkedAt: valid ? snapshot.checkedAt : undefined,
    tone: highest ? danger ? severity === 1 ? 'severe' : 'danger' : 'caution' : verified || removed ? 'quiet' : 'unknown',
    sourceUrl: officialWarningUrl((highest ?? removed)?.areaId),
    advice, adviceDetail,
  };
}

export function applyWarningAdvice(model: { available: boolean; state: string }, warning: ReturnType<typeof floodWarningSummary>) {
  if (warning.advice === 'Do not cross') return { state: 'Do not cross', style: 'Likely Unpassable' as StateLabel, detail: warning.adviceDetail };
  if (warning.advice === 'Caution' && (!model.available || model.state === 'Likely Passable')) {
    return { state: 'Caution', style: 'Caution' as StateLabel, detail: warning.adviceDetail };
  }
  return undefined;
}

const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' });
const setText = (id: string, value: string) => { const node = document.getElementById(id); if (node && node.textContent !== value) node.textContent = value; };
export function renderFloodWarnings(summary: ReturnType<typeof floodWarningSummary>) {
  const checked = summary.checkedAt ? `${summary.verified ? 'Checked' : 'Last verified'} ${clock.format(Date.parse(summary.checkedAt))}` : '';
  for (const id of ['nrw-warning', 'forecast-warning']) {
    const host = document.getElementById(id);
    if (host) {
      host.dataset.tone = summary.tone;
      if (id === 'nrw-warning') host.hidden = !summary.showOnHome;
    }
    setText(`${id}-title`, summary.headline);
    setText(`${id}-checked`, checked);
    document.getElementById(`${id}-link`)?.setAttribute('href', summary.sourceUrl);
  }
  setText('nrw-warning-detail', summary.detail);
  const precaution = summary.advice === 'Do not cross' ? ' Do not attempt the crossing.'
    : summary.advice === 'Caution' ? summary.verified ? ' Treat the crossing with caution while the alert is in force.'
      : ' Treat the crossing with caution until you can check the current warnings.' : '';
  setText('forecast-warning-detail', summary.detail + precaution);
  const details = document.getElementById('nrw-warning-messages');
  if (!details) return;
  const signature = JSON.stringify([summary.headline, summary.checkedAt, summary.warnings]);
  if (details.dataset.content === signature) return;
  details.dataset.content = signature;
  details.replaceChildren();
  const status = document.createElement('p');
  status.textContent = `${summary.headline}. ${summary.detail}${summary.checkedAt ? ` Last successful check: ${clock.format(Date.parse(summary.checkedAt))}.` : ''}`;
  details.append(status);
  for (const warning of summary.warnings) {
    const article = document.createElement('article');
    const heading = document.createElement('h4');
    const link = document.createElement('a');
    link.href = officialWarningUrl(warning.areaId); link.target = '_blank'; link.rel = 'noopener noreferrer';
    link.textContent = `${warning.areaName} · ${warning.severityName}`;
    heading.append(link);
    const dates = document.createElement('p');
    dates.className = 'muted small';
    const changed = clock.format(Date.parse(warning.severityChangedAt));
    dates.textContent = warning.severity === 4 ? `Cleared ${changed}`
      : `Issued ${clock.format(Date.parse(warning.raisedAt))} · Message updated ${clock.format(Date.parse(warning.updatedAt))} · Severity changed ${changed}`;
    const description = document.createElement('p'); description.textContent = warning.description;
    const message = document.createElement('p'); message.className = 'nrw-message'; message.textContent = warning.message;
    article.append(heading, dates, description, message); details.append(article);
  }
}
