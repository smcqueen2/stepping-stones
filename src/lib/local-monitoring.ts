import type { LocalGauge } from './types';

export const LOCAL_STATIONS = {
  ewenny: { stationId: 4099, parameterId: 64, name: 'Ewenny at Keepers Lodge' },
  downstream: { stationId: 4115, parameterId: 112, name: 'Ogmore at Penybont' },
};

export function localGaugeIdentity(spec: Pick<LocalGauge, 'stationId' | 'parameterId' | 'name'>) {
  return { ...spec, unit: 'm', datum: 'unspecified', source: 'NRW',
    sourceUrl: `https://rivers-and-seas.naturalresources.wales/Station/${spec.stationId}` } as const;
}

export function localGaugeStatus(gauge: LocalGauge | undefined, role: keyof typeof LOCAL_STATIONS, now = Date.now(), staleAfter = 120) {
  const at = Date.parse(gauge?.observedAt ?? '');
  const { stationId, parameterId } = LOCAL_STATIONS[role];
  const identity = gauge?.stationId === stationId && gauge.parameterId === parameterId
    && gauge.unit === 'm' && gauge.source === 'NRW' && gauge.datum === 'unspecified';
  const valid = identity && gauge?.status === 'available' && typeof gauge.value === 'number'
    && Number.isFinite(gauge.value) && Number.isFinite(at) && at <= now + 10 * 60000;
  const ageMinutes = Math.max(0, Math.ceil((now - at) / 60000));
  return { available: Boolean(valid && ageMinutes <= staleAfter), stale: Boolean(valid && ageMinutes > staleAfter), ageMinutes };
}
