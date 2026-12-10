import type { ScheduledController } from '@cloudflare/workers-types';
import { refreshModelSnapshot, serveSnapshot, type SnapshotEnv } from './service.ts';

export default {
  async scheduled(_controller: ScheduledController, env: SnapshotEnv) {
    // Await completion so a failed update is recorded as a failed Cron invocation.
    // Use actual execution time, never backdate the data to a delayed scheduled time.
    await refreshModelSnapshot(env);
  },
  fetch: serveSnapshot,
};
