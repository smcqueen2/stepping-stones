import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { StateLabel } from '../src/lib/types.ts';
import config from '../workers/data-refresh/model-config.json' with { type: 'json' };
import { classifyState } from './lib/forecast-model.ts';
import { asArray, asRecord, finiteNumber } from './lib/provider-json.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const observationsPath = process.argv[2] || path.join(rootDir, 'data/observations.json');

function isCrossingState(value: unknown): value is StateLabel {
  return value === 'Likely Passable' || value === 'Caution' || value === 'Likely Unpassable';
}

function statePenalty(predicted: StateLabel, observed: StateLabel) {
  if (predicted === observed) return 0;
  if (
    (predicted === 'Likely Passable' && observed === 'Likely Unpassable') ||
    (predicted === 'Likely Unpassable' && observed === 'Likely Passable')
  ) {
    return 2;
  }
  return 1;
}

async function main() {
  const observations = asArray(JSON.parse(await fs.readFile(observationsPath, 'utf-8')));
  if (!observations) throw new Error('Expected an array of reviewed observations');
  const validRows = observations.flatMap(value => {
    const row = asRecord(value);
    if (!finiteNumber(row?.riskScoreAtTime) || !isCrossingState(row.observedState)) return [];
    return [{ riskScoreAtTime: row.riskScoreAtTime, observedState: row.observedState }];
  });

  if (!validRows.length) {
    console.log('No valid observations. Expect rows with riskScoreAtTime and observedState.');
    return;
  }

  let best = {
    likelyPassableMax: config.stateThresholds.likelyPassableMax,
    cautionMax: config.stateThresholds.cautionMax,
    penalty: Number.POSITIVE_INFINITY,
  };

  for (let passable = 0.25; passable <= 0.65; passable += 0.01) {
    for (let caution = passable + 0.08; caution <= 0.9; caution += 0.01) {
      const thresholds = {
        likelyPassableMax: Number(passable.toFixed(2)),
        cautionMax: Number(caution.toFixed(2)),
      };

      const penalty = validRows.reduce((sum, row) => {
        const predicted = classifyState(row.riskScoreAtTime, thresholds);
        return sum + statePenalty(predicted, row.observedState);
      }, 0);

      if (penalty < best.penalty) {
        best = { ...thresholds, penalty };
      }
    }
  }

  console.log('Observation rows considered:', validRows.length);
  console.log('Current thresholds:', config.stateThresholds);
  console.log('Suggested thresholds:', {
    likelyPassableMax: best.likelyPassableMax,
    cautionMax: best.cautionMax,
  });
  console.log('Penalty score (lower is better):', best.penalty);
}

main().catch((error) => {
  console.error('Calibration failed:', error);
  process.exitCode = 1;
});
