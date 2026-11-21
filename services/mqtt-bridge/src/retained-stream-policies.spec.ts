import assert from 'node:assert/strict';
import test from 'node:test';
import { RetainedStreamPolicies } from './retained-stream-policies';

test('replays only the current route after a camera moves and ignores delayed older versions', async () => {
  const observed: string[] = [];
  const bridge = new RetainedStreamPolicies(async ({ topic }) => { observed.push(topic); });
  const base = { tenantId: 'tenant-a', payload: '{}', version: 1 };
  await bridge.publish({ ...base, topic: 'old-route' }, 'stable-camera');
  await bridge.publish({ ...base, topic: 'new-route', version: 2 }, 'stable-camera');
  await bridge.publish({ ...base, topic: 'old-route' }, 'stable-camera');
  await bridge.publish({ ...base, tenantId: 'tenant-b', topic: 'other-tenant' }, 'stable-camera');

  observed.length = 0;
  assert.deepEqual(await bridge.replay(), { published: 2, skipped: 0, failed: 0 });
  assert.deepEqual(observed, ['new-route', 'other-tenant']);
});

test('one unavailable path does not stop other routes replaying', async () => {
  let reconnecting = false;
  const bridge = new RetainedStreamPolicies(async ({ topic }) => {
    if (reconnecting && topic === 'unavailable') throw new Error('bridge unavailable');
  });
  const base = { tenantId: 'tenant-a', payload: '{}', version: 1 };
  await bridge.publish({ ...base, topic: 'unavailable' }, 'camera-a');
  await bridge.publish({ ...base, topic: 'reachable' }, 'camera-b');
  reconnecting = true;
  assert.deepEqual(await bridge.replay(), { published: 1, skipped: 0, failed: 1 });
});

test('replays a topic reassigned to a new camera once with its new policy', async () => {
  const observed: string[] = [];
  const bridge = new RetainedStreamPolicies(async ({ payload }) => { observed.push(payload); });
  const base = { tenantId: 'tenant-a', topic: 'route' };
  await bridge.publish({ ...base, payload: 'old', version: 4 }, 'old-record');
  await bridge.publish({ ...base, payload: 'new', version: 1 }, 'new-record');
  observed.length = 0;
  await bridge.replay();
  assert.deepEqual(observed, ['new']);
});
