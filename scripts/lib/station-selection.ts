interface StationPriority { stationId: number; priority: number }
type TideCandidate = StationPriority & { latestTime: string };

function ageOf(latestTime: string | undefined, now: number) {
  const age = (now - Date.parse(latestTime ?? '')) / 60_000;
  return Number.isFinite(age) && age >= 0 ? age : undefined;
}

export function pickPreferredTideStation<T extends TideCandidate>(candidates: readonly T[], staleAfterMinutes: number, nowIso = new Date().toISOString()) {
  if (!Array.isArray(candidates) || candidates.length === 0) {
    throw new Error('No tide station candidates provided');
  }

  const now = Date.parse(nowIso);

  const ranked = candidates
    .flatMap((candidate: T) => {
      const ageMinutes = ageOf(candidate?.latestTime, now);
      return ageMinutes === undefined ? [] : [{
        ...candidate,
        ageMinutes,
        isFresh: ageMinutes <= staleAfterMinutes,
      }];
    })
    .sort((a, b) => a.priority - b.priority || a.ageMinutes - b.ageMinutes);

  if (!ranked.length) {
    throw new Error('No tide candidates with valid latestTime');
  }

  const fresh = ranked.find((station) => station.isFresh);

  if (fresh) {
    return {
      station: fresh,
      usedFallback: fresh.priority !== 0,
      stale: false,
      reason:
        fresh.priority === 0
          ? 'Primary tide station current'
          : `Primary station stale or unavailable; fallback station ${fresh.stationId} selected`,
    };
  }

  const freshest = ranked.slice().sort((a, b) => a.ageMinutes - b.ageMinutes)[0];

  return {
    station: freshest,
    usedFallback: freshest.priority !== 0,
    stale: true,
    reason: 'All tide candidates stale; freshest available station selected',
  };
}

/** A fresh higher-priority station cannot be displaced by a lower-priority candidate. */
export async function loadPreferredTideStation<S extends StationPriority, T extends TideCandidate>(
  specs: readonly S[], loadCandidate: (spec: S) => Promise<T | undefined>, staleAfterMinutes: number, nowIso: string,
) {
  const candidates: T[] = [];
  const now = Date.parse(nowIso);
  for (const spec of [...specs].sort((a, b) => a.priority - b.priority)) {
    let candidate;
    try { candidate = await loadCandidate(spec); } catch { continue; }
    if (!candidate || ageOf(candidate.latestTime, now) === undefined) continue;
    candidates.push(candidate);
    const selected = pickPreferredTideStation(candidates, staleAfterMinutes, nowIso);
    if (!selected.stale) return selected;
  }
  // If none is fresh, all candidates were checked and the original freshest-stale rule applies.
  return candidates.length ? pickPreferredTideStation(candidates, staleAfterMinutes, nowIso) : undefined;
}
