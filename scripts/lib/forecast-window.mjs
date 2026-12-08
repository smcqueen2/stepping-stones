const hourMs = 3_600_000;

/** Select the next 24 consecutive UTC hours with usable rainfall inputs. */
export function rainfallWindow(hourly, now) {
  if (!Array.isArray(hourly?.time)) throw new Error('Rainfall timestamps unavailable');
  const rain = Array.isArray(hourly.rain) ? hourly.rain : [];
  const precipitation = Array.isArray(hourly.precipitation) ? hourly.precipitation : [];
  const probabilities = hourly.precipitation_probability;
  if (!Array.isArray(probabilities)) throw new Error('Precipitation probability unavailable');

  const hours = 24;
  const start = Math.ceil(now.getTime() / hourMs) * hourMs;
  const end = start + hours * hourMs;
  const selected = hourly.time.map((time, index) => {
    const at = typeof time === 'string' ? Date.parse(`${time}:00Z`) : NaN;
    if (!Number.isFinite(at) || at % hourMs !== 0) throw new RangeError('Invalid rainfall timestamp');
    return { at, index };
  }).filter(({ at }) => at >= start && at < end).sort((a, b) => a.at - b.at);
  if (selected.length !== hours || selected.some(({ at }, index) => at !== start + index * hourMs)) {
    throw new Error('Rainfall forecast must cover 24 consecutive hours');
  }

  return selected.map(({ at, index }) => {
    const timestamp = new Date(at).toISOString();
    if (hourly.time[index] !== timestamp.slice(0, 16)) throw new RangeError('Invalid rainfall timestamp');
    const rainfallMm = rain[index] ?? precipitation[index];
    const precipitationProbabilityPct = probabilities[index];
    if (!Number.isFinite(rainfallMm) || rainfallMm < 0
      || !Number.isFinite(precipitationProbabilityPct) || precipitationProbabilityPct < 0 || precipitationProbabilityPct > 100) {
      throw new Error('Invalid rainfall or precipitation probability');
    }
    return { timestamp, rainfallMm, precipitationProbabilityPct };
  });
}

export function projectRiverReading(value, trend, observedAt, targetAt, cumulativeRain) {
  const hoursAhead = Math.max(0, (Date.parse(targetAt) - Date.parse(observedAt)) / 3_600_000);
  return value + trend * hoursAhead + cumulativeRain * .006;
}
