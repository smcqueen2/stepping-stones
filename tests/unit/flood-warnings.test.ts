// @vitest-environment jsdom
import { applyWarningAdvice, floodWarningSummary, renderFloodWarnings, retainWarningState } from '../../src/lib/flood-warnings';
import { warningFixture } from '../fixtures/monitoring';
import type { FloodWarnings } from '../../src/lib/types';

const now = Date.parse('2026-11-07T12:00:00Z');
const iso = (minutes: number) => new Date(now + minutes * 60000).toISOString();
const payload = (severity?: 1 | 2 | 3 | 4): FloodWarnings => {
  const warnings = severity ? [warningFixture(now, severity)] : [];
  if (severity === 4) warnings[0].severityChangedAt = iso(-15);
  return { status: 'available', attemptedAt: iso(-5), checkedAt: iso(-5), warnings };
};

it.each([undefined, 1, 2, 3, 4] as const)('presents verified severity %s without converting absence into a safety guarantee', severity => {
  const result = floodWarningSummary(payload(severity), now);
  expect(result.verified).toBe(true);
  if (!severity) { expect(result.headline).toBe('No active NRW warnings'); expect(result.detail).toContain('does not mean the stones are safe'); }
  if (severity === 1 || severity === 2) expect(result.advice).toBe('Do not cross');
  if (severity === 3) expect(result.advice).toBe('Caution');
  if (severity === 4) { expect(result.headline).toContain('no longer in force'); expect(result.advice).toBeUndefined(); }
});

it('uses the highest active severity while keeping withdrawals out of the ranking', () => {
  const data = payload(4);
  const alert = warningFixture(now, 3); alert.areaId = '102WABF20'; alert.areaName = 'Rivers Llynfi and Ogmore'; alert.scope = 'catchment'; alert.sourceUrl = 'https://flood-warning.naturalresources.wales/Detail/102WABF20';
  if (data.status === 'available') data.warnings.push(alert);
  const result = floodWarningSummary(data, now);
  expect(result.advice).toBe('Caution'); expect(result.detail).toContain('wider area');
  expect(applyWarningAdvice({ available: true, state: 'Likely Unpassable' }, result)).toBeUndefined();
  expect(applyWarningAdvice({ available: false, state: 'Data unavailable' }, result)?.state).toBe('Caution');
});

it('shows a confirmed clearance for 24 hours from the severity change, even when check and message times move', () => {
  const data = payload(4);
  if (data.status !== 'available') throw new Error('fixture');
  const boundary = Date.parse(data.warnings[0].severityChangedAt) + 24 * 60 * 60000;
  const recent = new Date(boundary - 5 * 60000).toISOString();
  data.checkedAt = recent;
  data.warnings[0].updatedAt = recent;
  const before = floodWarningSummary(data, boundary - 1);
  expect(before).toMatchObject({ verified: true, headline: 'NRW warning no longer in force', tone: 'quiet' });
  expect(before.detail).toContain('Cleared');
  expect(before.warnings).toHaveLength(1);
  expect(before.advice).toBeUndefined();
  expect(floodWarningSummary(data, boundary)).toMatchObject({
    verified: true, headline: 'No active NRW warnings', warnings: [], showOnHome: false,
  });
});

it('keeps a confirmed API clearance visible during an outage until its own 24-hour expiry', () => {
  const previous = payload(4);
  if (previous.status !== 'available') throw new Error('fixture');
  const failed: FloodWarnings = { status: 'unavailable', attemptedAt: iso(0), reason: 'invalid-response', lastKnown: previous };
  expect(floodWarningSummary(failed, now)).toMatchObject({
    verified: false, headline: 'NRW warning no longer in force', advice: undefined, showOnHome: true,
  });
  expect(floodWarningSummary(failed, Date.parse(previous.warnings[0].severityChangedAt) + 86_400_000))
    .toMatchObject({ verified: false, headline: 'NRW warning status unavailable', warnings: [] });
});

it('uses the verified catchment clearances to retire both cached November alerts during the live feed outage', () => {
  const checkedAt = '2026-12-02T14:30:16.443Z';
  const nextDay = Date.parse('2026-12-03T13:50:00Z');
  const cutoff = Date.parse('2026-12-03T14:45:00Z');
  const cachedAlert = {
    ...warningFixture(nextDay, 3), areaId: '102WABF21', areaName: 'River Ewenny and Vale of Glamorgan west',
    scope: 'catchment', sourceUrl: 'https://flood-warning.naturalresources.wales/Detail/102WABF21',
    raisedAt: '2026-11-30T15:54:28.580Z', severityChangedAt: '2026-11-30T15:54:00Z', updatedAt: '2026-11-30T15:54:00Z',
  };
  const ogmoreAlert = {
    ...cachedAlert, areaId: '102WABF20', areaName: 'Rivers Llynfi and Ogmore',
    sourceUrl: 'https://flood-warning.naturalresources.wales/Detail/102WABF20',
    raisedAt: '2026-11-30T15:52:47.650Z', severityChangedAt: '2026-11-30T15:52:00Z', updatedAt: '2026-11-30T15:52:00Z',
  };
  const failed: FloodWarnings = { status: 'unavailable', attemptedAt: '2026-12-03T13:45:16.233Z',
    reason: 'invalid-response', lastKnown: { checkedAt, warnings: [cachedAlert, ogmoreAlert] } };
  const recent = floodWarningSummary(failed, nextDay);
  expect(recent).toMatchObject({ verified: false, headline: 'NRW Flood Alert cleared',
    advice: undefined, warnings: [], sourceUrl: ogmoreAlert.sourceUrl });
  expect(recent.detail).toContain('Cleared 2 Dec, 14:45 GMT. Live NRW status is unverified.');
  expect(floodWarningSummary(failed, cutoff - 1).headline).toBe('NRW Flood Alert cleared');
  expect(floodWarningSummary(failed, cutoff)).toMatchObject({
    headline: 'NRW warning status unavailable', advice: undefined, warnings: [],
  });

  const renewed = { ...cachedAlert, severityChangedAt: '2026-12-03T12:00:00Z',
    raisedAt: '2026-12-03T12:00:00Z', updatedAt: '2026-12-03T12:00:00Z' };
  failed.lastKnown = { checkedAt: '2026-12-03T12:15:00Z', warnings: [renewed] };
  expect(floodWarningSummary(failed, nextDay)).toMatchObject({
    verified: false, headline: 'Last known: NRW Flood Alert', advice: 'Caution', warnings: [renewed],
  });
});

it('replaces an expired last-known alert with an unverified status and retains precautionary advice', () => {
  const old = payload(3);
  if (old.status !== 'available') throw new Error('fixture');
  const boundary = Date.parse(old.checkedAt) + 24 * 60 * 60000;
  const data: FloodWarnings = { status: 'unavailable', attemptedAt: new Date(boundary).toISOString(),
    reason: 'invalid-response', lastKnown: old };
  expect(floodWarningSummary(data, boundary - 1).headline).toBe('Last known: NRW Flood Alert');
  const expired = floodWarningSummary(data, boundary);
  expect(expired).toMatchObject({ verified: false, headline: 'NRW warning status unavailable', warnings: [], tone: 'unknown', advice: 'Caution' });
  expect(expired.adviceDetail).not.toContain('last reported');
  expect(applyWarningAdvice({ available: true, state: 'Likely Passable' }, expired)?.state).toBe('Caution');
  expect(floodWarningSummary({ ...old, checkedAt: new Date(boundary).toISOString() }, boundary))
    .toMatchObject({ verified: true, headline: 'NRW Flood Alert' });
});

it('keeps a prior alert unverified if an apparent withdrawal is dated in the future', () => {
  const withdrawn = payload(4);
  if (withdrawn.status !== 'available') throw new Error('fixture');
  withdrawn.checkedAt = iso(0);
  withdrawn.warnings[0].severityChangedAt = iso(2);
  const result = floodWarningSummary(retainWarningState(withdrawn, payload(3), now), now);
  expect(result).toMatchObject({ verified: false, headline: 'Last known: NRW Flood Alert' });
});

it('shows caution for an active NRW flood alert with unknown tidal status', () => {
  const data = payload(3);
  if (data.status !== 'available') throw new Error('fixture');
  data.warnings[0].tidal = null;
  expect(floodWarningSummary(data, now)).toMatchObject({
    verified: true, headline: 'NRW Flood Alert', advice: 'Caution',
  });
});

it('ages the check, not the warning issue time, and never calls stale or failed data an all-clear', () => {
  expect(floodWarningSummary(payload(2), now).advice).toBe('Do not cross');
  expect(floodWarningSummary(payload(), now + 41 * 60000)).toMatchObject({ verified: false, headline: 'NRW warning status unavailable' });
  expect(floodWarningSummary(payload(), now, true).verified).toBe(false);
  expect(floodWarningSummary(undefined, now).verified).toBe(false);
  const oldWarning = floodWarningSummary(payload(2), now + 60 * 60000);
  expect(oldWarning).toMatchObject({ verified: false, advice: 'Do not cross' });
  expect(oldWarning.headline).toContain('Last known');
});

it('retains last-known warnings through an outage and rejects future, malformed or unrelated snapshots', () => {
  const previous = payload(2);
  if (previous.status !== 'available') throw new Error('fixture');
  expect(floodWarningSummary({ status: 'unavailable', attemptedAt: iso(0), reason: 'request-failed', lastKnown: previous }, now)).toMatchObject({ verified: false, advice: 'Do not cross' });
  previous.checkedAt = iso(30);
  expect(floodWarningSummary(previous, now).advice).toBeUndefined();
  previous.checkedAt = iso(-5); previous.warnings[0].severity = 9 as 2;
  expect(floodWarningSummary(previous, now).verified).toBe(false);
  previous.warnings[0] = warningFixture(now); previous.warnings[0].areaId = 'unrelated';
  expect(floodWarningSummary(previous, now).verified).toBe(false);
});

it('does not let an older deployment or a failed response erase a newer known warning', () => {
  const known = payload(2);
  const olderClear = payload();
  if (olderClear.status === 'available') olderClear.checkedAt = iso(-20);
  let state = retainWarningState(olderClear, known, now);
  expect(floodWarningSummary(state, now)).toMatchObject({ verified: false, advice: 'Do not cross' });
  state = retainWarningState(payload(), known, now);
  expect(floodWarningSummary(state, now)).toMatchObject({ verified: false, advice: 'Do not cross' });
  state = retainWarningState(known, payload(), now);
  expect(floodWarningSummary(state, now)).toMatchObject({ verified: false, advice: 'Do not cross' });
  state = retainWarningState(undefined, state, now);
  expect(floodWarningSummary(state, now).advice).toBe('Do not cross');
  const newClear = payload();
  if (newClear.status === 'available') newClear.checkedAt = iso(0);
  state = retainWarningState(newClear, state, now);
  expect(floodWarningSummary(state, now)).toMatchObject({ verified: true, headline: 'No active NRW warnings' });
});

it('renders commentary as text, uses official links, preserves focus and includes source timestamps', () => {
  document.body.innerHTML = '<div id="nrw-warning"><strong id="nrw-warning-title"></strong><p id="nrw-warning-detail"></p><span id="nrw-warning-checked"></span><a id="nrw-warning-link"></a></div><div id="nrw-warning-messages"></div>';
  const data = payload(2); if (data.status !== 'available') throw new Error('fixture');
  data.warnings[0].message = '<img src=x onerror=alert(1)> TEST ONLY';
  const summary = floodWarningSummary(data, now);
  renderFloodWarnings(summary);
  expect(document.querySelector('img')).toBeNull();
  expect(document.querySelector('.nrw-message')!.textContent).toContain('<img');
  expect(document.getElementById('nrw-warning-link')!.getAttribute('href')).toBe('https://flood-warning.naturalresources.wales/Detail/102FWB402A');
  expect(document.getElementById('nrw-warning-messages')!.textContent).toContain('Severity changed');
  const link = document.querySelector<HTMLAnchorElement>('#nrw-warning-messages a')!;
  link.focus(); renderFloodWarnings(summary);
  expect(document.activeElement).toBe(link);
  document.body.innerHTML = '';
});
