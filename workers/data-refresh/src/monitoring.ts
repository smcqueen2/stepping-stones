import type { ScheduledController } from '@cloudflare/workers-types';
import { refreshMonitoringSnapshot, type SnapshotEnv } from './service.ts';

export default {
  async scheduled(_controller: ScheduledController, env: SnapshotEnv) {
    await refreshMonitoringSnapshot(env);
  },
};
