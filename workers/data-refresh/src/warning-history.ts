import type { FloodWarning, FloodWarnings, WarningPeriod } from '../../../src/lib/types.ts';
import areas from '../../../data/nrw-warning-areas.json' with { type: 'json' };

const trackedAreas = new Set(areas.filter(area => area.scope !== 'coast').map(area => area.id));
const retentionMs = 366 * 24 * 60 * 60_000;
const maxPeriods = 512;
const key = ({ areaId, severity, from }: WarningPeriod) => [areaId, severity, from].join(':');

/** Record confirmed phases in the existing monitoring KV record. */
export function advanceWarningHistory(
  history: WarningPeriod[] | undefined, previous: FloodWarnings | undefined, current: FloodWarnings | undefined, now: Date,
): WarningPeriod[] {
  const cutoff = now.getTime() - retentionMs;
  const periods = new Map((history ?? []).filter(period => Date.parse(period.to) > cutoff)
    .map(period => [key(period), period]));
  const last = previous?.status === 'available' ? previous : previous?.lastKnown;
  const next = current?.status === 'available' ? current : undefined;
  const lastCheck = Date.parse(last?.checkedAt ?? '');
  const nextCheck = Date.parse(next?.checkedAt ?? '');
  const newer = next && (!last || nextCheck > lastCheck);
  const byArea = new Map(newer ? next.warnings.map(warning => [warning.areaId, warning]) : []);

  function record(warning: FloodWarning, end: number) {
    const { areaId, severity } = warning;
    if (!trackedAreas.has(areaId) || severity === 4) return;
    const start = Math.max(Date.parse(warning.raisedAt), Date.parse(warning.severityChangedAt));
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end <= cutoff || end > now.getTime()) return;
    const period: WarningPeriod = { areaId, severity, from: new Date(start).toISOString(), to: new Date(end).toISOString() };
    const id = key(period);
    const saved = periods.get(id);
    if (!saved || saved.to < period.to) periods.set(id, period);
  }

  // An explicit transition in the same incident can confirm when a prior phase ended.
  // Without one, keep only the time confirmed by the last successful check.
  if (last && (!history || newer)) {
    for (const warning of last.warnings) {
      const changed = byArea.get(warning.areaId);
      const transition = Date.parse(changed?.severityChangedAt ?? '');
      const confirmedEnd = changed && changed.raisedAt === warning.raisedAt && changed.severity !== warning.severity
        && transition >= lastCheck && transition <= nextCheck;
      record(warning, confirmedEnd ? transition : lastCheck);
    }
  }
  if (newer) {
    for (const warning of next.warnings) record(warning, nextCheck);
  }
  return [...periods.values()].sort((a, b) => a.to.localeCompare(b.to)).slice(-maxPeriods);
}
