import { advanceWarningHistory } from '../../workers/data-refresh/src/warning-history.ts';
import { chartWarningPeriods } from '../../src/lib/level-warning-periods';
import type { FloodWarning, FloodWarnings, WarningPeriod } from '../../src/lib/types';
import { warningFixture } from '../fixtures/monitoring';

const now = new Date('2026-12-03T12:00:00Z');
const iso = (minutes: number) => new Date(now.getTime() + minutes * 60_000).toISOString();
const checked = (minutes: number, warnings: FloodWarning[]): FloodWarnings =>
  ({ status: 'available', attemptedAt: iso(minutes), checkedAt: iso(minutes), warnings });
const alert = { ...warningFixture(now.getTime(), 3), raisedAt: iso(-120), severityChangedAt: iso(-120) };
const unavailable: FloodWarnings = { status: 'unavailable', attemptedAt: iso(0), reason: 'invalid-response',
  lastKnown: { checkedAt: iso(-45), warnings: [alert] } };

it('keeps recorded periods through failed checks without extending confirmation or inventing an end time', () => {
  const first = advanceWarningHistory(undefined, undefined, checked(-60, [alert]), now);
  const recorded = advanceWarningHistory(first, checked(-60, [alert]), checked(-45, [alert]), now);
  expect(recorded).toEqual([{ areaId: alert.areaId, severity: 3, from: iso(-120), to: iso(-45) }]);
  expect(advanceWarningHistory(recorded, checked(-45, [alert]), unavailable, now)).toEqual(recorded);
  expect(advanceWarningHistory(recorded, unavailable, checked(0, []), now)).toEqual(recorded);
  expect(advanceWarningHistory(undefined, unavailable, unavailable, now)).toEqual(recorded);
});

it('keeps separate phases and ends a prior phase when NRW supplies the corresponding change time', () => {
  const warning = { ...warningFixture(now.getTime(), 2), raisedAt: alert.raisedAt, severityChangedAt: iso(-38) };
  const withdrawn = { ...warningFixture(now.getTime(), 4), raisedAt: alert.raisedAt, severityChangedAt: iso(-3) };
  const escalation = advanceWarningHistory(undefined, unavailable, checked(-30, [warning]), now);
  expect(escalation).toEqual([
    { areaId: alert.areaId, severity: 3, from: iso(-120), to: iso(-38) },
    { areaId: alert.areaId, severity: 2, from: iso(-38), to: iso(-30) },
  ]);
  const result = advanceWarningHistory(escalation, checked(-30, [warning]), checked(0, [withdrawn]), now);
  expect(result.at(-1)).toEqual({ areaId: alert.areaId, severity: 2, from: iso(-38), to: iso(-3) });
  expect(result).toHaveLength(2);
});

it('does not infer the severity of a withdrawal first seen after the alert or merge separate incidents', () => {
  const withdrawn = { ...warningFixture(now.getTime(), 4), raisedAt: iso(-30), severityChangedAt: iso(-3) };
  expect(advanceWarningHistory(undefined, undefined, checked(0, [withdrawn]), now)).toEqual([]);
  expect(advanceWarningHistory(undefined, unavailable, checked(0, [withdrawn]), now)[0].to).toBe(iso(-45));
});

it('prunes older periods and leaves wider coastal alerts out of river history', () => {
  const expired: WarningPeriod = { areaId: alert.areaId, severity: 3,
    from: '2025-11-29T10:00:00Z', to: '2025-11-30T10:00:00Z' };
  const coast = { ...alert, areaId: '102WABT04' };
  expect(advanceWarningHistory([expired], undefined, checked(0, [coast]), now)).toEqual([]);
});

it('merges verified backfill with overlapping feed records and ignores unknown or future intervals', () => {
  const recent: WarningPeriod = { areaId: '102WABF21', severity: 3,
    from: '2026-11-30T15:54:00Z', to: '2026-12-02T14:30:00Z' };
  const periods = chartWarningPeriods([recent, { ...recent, areaId: 'unrelated' },
    { ...recent, to: iso(60) }, { ...recent, from: iso(0) }], now.getTime());
  expect(periods).toHaveLength(12);
  expect(periods.filter(period => period.areaId === recent.areaId
    && period.from === Date.parse(recent.from))).toEqual([{
    areaId: recent.areaId, areaName: 'River Ewenny and Vale of Glamorgan west', severity: 3,
    from: Date.parse(recent.from), to: Date.parse('2026-12-02T14:44:00Z'),
  }]);
});
