import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const localReportFiles = new Set(['workers/reports/wrangler.local.json', 'workers/reports/scripts/integration.mjs']);
const workflowFiles = new Set(['.github/workflows/deploy-worker.yml', '.github/scripts/worker-changes.mjs',
  'package.json', 'package-lock.json', 'tsconfig.json']);

export function workerChanges(files) {
  // Reports uses the Wrangler version pinned in the data Worker's lockfile.
  const sharedTooling = files.includes('workers/data-refresh/package-lock.json');
  const sharedChecks = files.some(file => workflowFiles.has(file));
  const data = files.some(file => file.startsWith('workers/data-refresh/')
    || file.startsWith('scripts/lib/') || file === 'data/nrw-warning-areas.json');
  const reports = sharedTooling || files.some(file => file === 'scripts/lib/provider-json.ts'
    || file.startsWith('workers/reports/') && !localReportFiles.has(file));
  return {
    data, reports,
    check_data: data || sharedChecks,
    check_reports: reports || sharedChecks || files.some(file => localReportFiles.has(file)),
  };
}

function changedFiles(base, head) {
  const args = /^0+$/.test(base)
    ? ['ls-tree', '-r', '-z', '--name-only', head]
    : ['diff', '--no-renames', '--name-only', '-z', base, head, '--'];
  return execFileSync('git', args, { encoding: 'utf8' }).split('\0').filter(Boolean);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [base, head] = process.argv.slice(2);
  if (!base || !head) throw new Error('Specify the old and new revisions to compare.');
  for (const [key, value] of Object.entries(workerChanges(changedFiles(base, head)))) {
    console.log(`${key}=${value}`);
  }
}
