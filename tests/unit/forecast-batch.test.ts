import { createTideProjector } from '../../scripts/lib/forecast-model.mjs';

it('projects a 12.5-hour tide from unsorted extrema without mutating the observations', () => {
  const reference = Date.parse('2026-10-25T12:30:00Z');
  const extrema = [
    { type: 'high', time: new Date(reference).toISOString(), value: 2.1 },
    { type: 'high', time: '2026-10-25T00:00:00Z', value: 2.4 },
    { type: 'low', time: '2026-10-25T06:15:00Z', value: -2.1 },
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

it('preserves the empty, zero-median and single-extremum fallback behaviour', () => {
  const time = '2026-11-10T13:00:00Z';
  const low = { type: 'low', time: '2026-11-10T12:00:00Z', value: 0 };
  const cycle = [{ type: 'low', time: '2026-11-10T06:00:00Z', value: -1 },
    { type: 'high', time: '2026-11-10T12:00:00Z', value: 1 }];

  expect(createTideProjector([], .7, 1.2)(time)).toBe(.7);
  expect(createTideProjector([low], .7, 0)(time)).toBe(.7);
  expect(createTideProjector([low], .7, 1.2)(time)).toBeCloseTo(-.3496907719, 9);
  expect(createTideProjector(cycle, .7, 1.2)(time)).toBeCloseTo(1.5747423099, 9);
});
