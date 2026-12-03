import areas from '../../data/nrw-warning-areas.json';
import backfill from '../../data/nrw-warning-history.json';
import type { WarningPeriod } from './types';

const areaNames = new Map(areas.filter(area => area.scope !== 'coast').map(area => [area.id, area.name]));
export const warningPeriodLabels = { 1: 'Severe Flood Warning', 2: 'Flood Warning', 3: 'Flood Alert' } as const;

export type ChartWarningPeriod = Omit<WarningPeriod, 'from' | 'to'> & { areaName: string; from: number; to: number };

export function chartWarningPeriods(recorded?: WarningPeriod[], now = Date.now()): ChartWarningPeriod[] {
  const entries = [...backfill, ...(Array.isArray(recorded) ? recorded.slice(-512) : [])];
  const periods = entries.flatMap((entry): ChartWarningPeriod[] => {
    const areaName = areaNames.get(entry?.areaId);
    if (!areaName || (entry.severity !== 1 && entry.severity !== 2 && entry.severity !== 3)) return [];
    if (typeof entry.from !== 'string' || typeof entry.to !== 'string' || !entry.from.endsWith('Z') || !entry.to.endsWith('Z')) return [];
    const from = Date.parse(entry.from);
    const to = Date.parse(entry.to);
    if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to || to > now) return [];
    return [{ areaId: entry.areaId, areaName, severity: entry.severity, from, to }];
  });
  periods.sort((a, b) => a.areaId.localeCompare(b.areaId) || a.severity - b.severity || a.from - b.from);

  const merged: ChartWarningPeriod[] = [];
  for (const period of periods) {
    const last = merged.at(-1);
    if (last && last.areaId === period.areaId && last.severity === period.severity && period.from <= last.to) {
      last.to = Math.max(last.to, period.to);
    } else {
      merged.push(period);
    }
  }
  return merged;
}
