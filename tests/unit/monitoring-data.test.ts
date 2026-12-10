import feed from '../fixtures/nrw-warning-feed.json';
import { buildMonitoringData } from '../../scripts/lib/monitoring-data.ts';

const now = new Date('2026-11-07T12:00:00Z');

it('publishes warnings independently of gauge outages and retains their last successful timestamp', async () => {
  const fetcher = vi.fn(async (url: string) => {
    if (url.includes('/floodwarnings/')) return new Response(JSON.stringify(feed));
    throw new Error('gauge down');
  });
  const result = await buildMonitoringData({ key: 'fixture-secret', now, fetcher });
  expect(result.gauges.ewenny.status).toBe('unavailable');
  expect(result.gauges.downstream.status).toBe('unavailable');
  expect(result.floodWarnings).toMatchObject({ status: 'available', checkedAt: now.toISOString() });
  if (result.floodWarnings.status !== 'available') throw new Error('Expected a verified warning response');
  expect(JSON.stringify(result)).not.toContain('fixture-secret');

  const later = new Date(now.getTime() + 15 * 60_000);
  const failed = await buildMonitoringData({
    key: 'fixture-secret',
    previous: result.floodWarnings,
    now: later,
    fetcher: vi.fn().mockRejectedValue(new Error('failure')),
  });
  expect(failed.floodWarnings).toMatchObject({
    status: 'unavailable',
    attemptedAt: later.toISOString(),
    lastKnown: { checkedAt: now.toISOString(), warnings: result.floodWarnings.warnings },
  });
});
