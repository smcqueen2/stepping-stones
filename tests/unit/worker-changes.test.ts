import { workerChanges } from '../../.github/scripts/worker-changes.mjs';

it('keeps tests, frontend and calibration edits out of production deployments', () => {
  expect(workerChanges(['tests/unit/model.test.ts', 'src/lib/report-contract.ts', 'scripts/calibrate-observations.ts']))
    .toEqual({ data: false, reports: false, check_data: false, check_reports: false });
});

it.each([
  ['scripts/lib/model-data.ts', true, false],
  ['scripts/lib/provider-json.ts', true, true],
  ['data/nrw-warning-areas.json', true, false],
  ['workers/data-refresh/wrangler.monitoring.json', true, false],
  ['workers/data-refresh/package.json', true, false],
  ['workers/reports/migrations/0001_observations.sql', false, true],
  ['workers/reports/scripts/deploy.mjs', false, true],
  ['workers/data-refresh/package-lock.json', true, true],
])('selects the affected production services for %s', (file, data, reports) => {
  expect(workerChanges([file])).toEqual({ data, reports, check_data: data, check_reports: reports });
});

it('checks changes to the workflow and local reports harness without deploying', () => {
  expect(workerChanges(['.github/workflows/deploy-worker.yml']))
    .toEqual({ data: false, reports: false, check_data: true, check_reports: true });
  expect(workerChanges(['workers/reports/wrangler.local.json', 'workers/reports/scripts/integration.mjs']))
    .toEqual({ data: false, reports: false, check_data: false, check_reports: true });
});
