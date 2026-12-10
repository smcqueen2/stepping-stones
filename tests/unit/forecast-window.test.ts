import { projectRiverReading, rainfallWindow } from '../../scripts/lib/forecast-window.ts';

const start = Date.parse('2026-10-24T00:00:00Z');
const now = new Date('2026-10-24T16:40:00Z');
const hours = () => ({
  time: Array.from({ length: 48 }, (_, index) => new Date(start + index * 3_600_000).toISOString().slice(0, 16)),
  rain: Array<number | string | null>(48).fill(0),
  precipitation: Array<number | null>(48).fill(0),
  precipitation_probability: Array<number | string | null>(48).fill(0),
});

describe('future forecast generation', () => {
  it('uses the next full hour and preserves zeros and the total-precipitation fallback', () => {
    const hourly = hours();
    hourly.rain[18] = null;
    hourly.precipitation[17] = 9;
    hourly.precipitation[18] = 2;
    hourly.precipitation_probability[18] = 30;
    // Missing measurements before the selected window do not affect the estimate.
    hourly.rain[16] = hourly.precipitation[16] = hourly.precipitation_probability[16] = null;
    for (const column of Object.values(hourly)) column.reverse();
    const result = rainfallWindow(hourly, now);
    expect(result).toHaveLength(24);
    expect(result.slice(0, 2)).toEqual([
      { timestamp: '2026-10-24T17:00:00.000Z', rainfallMm: 0, precipitationProbabilityPct: 0 },
      { timestamp: '2026-10-24T18:00:00.000Z', rainfallMm: 2, precipitationProbabilityPct: 30 },
    ]);
    expect(result.at(-1)?.timestamp).toBe('2026-10-25T16:00:00.000Z');
  });

  it('includes a row exactly on the hour and has a full window after 23:00 UTC', () => {
    expect(rainfallWindow(hours(), new Date('2026-10-24T23:00:00Z'))[0].timestamp).toBe('2026-10-24T23:00:00.000Z');
    expect(rainfallWindow(hours(), new Date('2026-10-24T23:40:00Z')).at(-1)?.timestamp).toBe('2026-10-25T23:00:00.000Z');
  });

  it.each(['missing first hour', 'duplicate and gap', 'extra duplicate', 'short window'])('rejects %s', problem => {
    const hourly = hours();
    if (problem === 'missing first hour') hourly.time.splice(17, 1);
    if (problem === 'duplicate and gap') hourly.time[18] = hourly.time[17];
    if (problem === 'extra duplicate') hourly.time.push(hourly.time[40]);
    if (problem === 'short window') hourly.time.length = 40;
    expect(() => rainfallWindow(hourly, now)).toThrow('24 consecutive hours');
  });

  it('rejects invalid or off-hour times in the provider response', () => {
    const hourly = hours();
    hourly.time[0] = '2026-13-01T00:00';
    expect(() => rainfallWindow(hourly, now)).toThrow('Invalid rainfall timestamp');
    hourly.time[0] = '2026-10-24T00:30';
    expect(() => rainfallWindow(hourly, now)).toThrow('Invalid rainfall timestamp');
  });

  it.each([-1, NaN, Infinity, '0', null])('rejects an unusable rainfall amount %s', amount => {
    const hourly = hours();
    hourly.rain[17] = amount;
    hourly.precipitation[17] = null;
    expect(() => rainfallWindow(hourly, now)).toThrow('Invalid rainfall');
  });

  it.each([-1, 101, NaN, Infinity, '0', null])('rejects an unusable probability %s', probability => {
    const hourly = hours();
    hourly.precipitation_probability[17] = probability;
    expect(() => rainfallWindow(hourly, now)).toThrow('Invalid rainfall');
  });

  it('rejects a missing rainfall or probability column', () => {
    const { time, precipitation_probability } = hours();
    expect(() => rainfallWindow({ time, precipitation_probability }, now)).toThrow('Invalid rainfall');
    expect(() => rainfallWindow({ time, rain: hours().rain }, now)).toThrow('Precipitation probability unavailable');
  });

  it('projects river trend from observation time rather than a row index from midnight', () => {
    expect(projectRiverReading(1.5, .1, '2026-10-24T16:30:00Z', '2026-10-24T18:00:00Z', 0)).toBeCloseTo(1.65);
    expect(projectRiverReading(1.5, .1, '2026-10-24T16:30:00Z', '2026-10-24T18:00:00Z', 2)).toBeCloseTo(1.662);
  });
});
