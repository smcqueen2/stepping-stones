import { createTideProjector } from '../../scripts/lib/forecast-model.ts';

it('projects a 12.5-hour tide from unsorted extrema without mutating the observations', () => {
  const reference = Date.parse('2026-10-25T12:30:00Z');
  const extrema = [
    { type: 'high' as const, time: new Date(reference).toISOString(), value: 2.1 },
    { type: 'high' as const, time: '2026-10-25T00:00:00Z', value: 2.4 },
    { type: 'low' as const, time: '2026-10-25T06:15:00Z', value: -2.1 },
  ];
  const original = structuredClone(extrema);
  const projector = createTideProjector(extrema, .4, 1.5);
  for (let hour = 0; hour < 48; hour++) {
    const time = reference + hour * 3_600_000;
    const expected = 2.1 + 2.25 * Math.cos(2 * Math.PI * hour / 12.5);
    expect(projector(new Date(time).toISOString())).toBeCloseTo(expected, 10);
  }
  expect(extrema).toEqual(original);
});

it.each([[-2, 2], [-4, -2]])('projects a tide from low %s to high %s around its measured midpoint', (low, high) => {
  const reference = '2026-11-10T12:00:00Z';
  const cycle = [
    { type: 'low' as const, time: '2026-11-10T06:00:00Z', value: low },
    { type: 'high' as const, time: reference, value: high },
    { type: 'low' as const, time: '2026-11-10T18:00:00Z', value: low },
    { type: 'high' as const, time: '2026-11-11T00:00:00Z', value: high },
  ];
  const projector = createTideProjector(cycle, 1.3, 1.2);
  expect(projector(reference)).toBe(high);
  expect(projector('2026-11-10T15:00:00Z')).toBeCloseTo((low + high) / 2);
});

it('uses a single zero extremum as the midpoint with the fallback amplitude', () => {
  const time = '2026-11-10T12:00:00Z';
  const low = { type: 'low' as const, time, value: 0 };
  expect(createTideProjector([low], .7, 0)(time)).toBe(0);
  expect(createTideProjector([low], .7, 1.2)(time)).toBe(-1.2);
});

it('uses the latest observed level when there are no usable extrema', () => {
  const time = '2026-11-10T12:00:00Z';
  const invalid = [undefined, null, '', NaN, Infinity, -Infinity]
    .map(value => ({ type: 'low' as const, time, value }));
  expect(createTideProjector([], .7, 1.2)(time)).toBe(.7);
  for (const point of invalid) {
    expect(createTideProjector([point], .7, 1.2)(time)).toBe(.7);
  }
});

it('projects from valid extrema when an invalid observation is also present', () => {
  const time = '2026-11-10T12:00:00Z';
  const extrema = [
    { type: 'low' as const, time: '2026-11-10T06:00:00Z', value: -2 },
    { type: 'high' as const, time, value: 2 },
    { type: 'low' as const, time: '2026-11-10T18:00:00Z', value: Infinity },
  ];
  expect(createTideProjector(extrema, 1.3, 1.2)(time)).toBe(2);
});
