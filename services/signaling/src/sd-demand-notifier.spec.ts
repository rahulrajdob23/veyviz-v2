import assert from 'node:assert/strict';
import test from 'node:test';
import { createSdDemandNotifier } from './sd-demand-notifier.ts';

test('wake uses internal authentication without accepting caller-supplied demand', async () => {
  const notify = createSdDemandNotifier('test-token', 'http://controller:4012', (async (
    url,
    init,
  ) => {
    assert.equal(url, 'http://controller:4012/runtime-config/sd-demand/reconcile');
    assert.equal(init?.method, 'POST');
    assert.deepEqual(init?.headers, { 'x-veyviz-internal-token': 'test-token' });
    assert.equal(init?.body, undefined);
    return new Response('{}', { status: 200 });
  }) as typeof fetch);
  await notify();
});

test('only explicitly disabled demand is tolerated; auth/unavailable fails', async () => {
  await createSdDemandNotifier(
    'token',
    'http://controller',
    (async () => new Response('{"error":"sd_demand_disabled"}', { status: 503 })) as typeof fetch,
  )();
  for (const status of [401, 500, 503]) {
    await assert.rejects(
      createSdDemandNotifier(
        'token',
        'http://controller',
        (async () => new Response('{}', { status })) as typeof fetch,
      ),
      /sd_demand_wakeup_failed/,
    );
  }
});
