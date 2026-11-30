import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { test, after } from 'node:test';
import Redis from 'ioredis';
import { LiveControlService } from '../src/live-control-service.js';
import { RedisLiveControlStore } from '../src/live-control-store.js';
import type { LiveControlLease } from '../src/live-control-types.js';

const url = process.env.LIVE_CONTROL_REDIS_TEST_URL;
assert.ok(url, 'an isolated real Redis fixture is required');
const redis = new Redis(url, { maxRetriesPerRequest: 0, lazyConnect: true });
after(() => redis.disconnect());

const input = { agentId: 'agent', cameraId: 'camera', idempotencyKey: 'one-logical-tile' };
const kind = 'sd_viewer' as const;
const identity = () => ({
  tenantId: randomUUID(),
  ownerSubject: 'viewer',
  principalType: 'user' as const,
});

test('concurrent starts and a lost reply recover one SD viewing lease', async () => {
  const viewer = identity();
  const stores = Array.from({ length: 8 }, () => new RedisLiveControlStore(() => redis));
  const owners = stores.map((store) => new LiveControlService(store, async () => {}));
  const starts = await Promise.all(owners.map((owner) => owner.createSd(input, viewer, kind)));
  const [lease] = starts;
  assert.equal(new Set(starts.map(({ leaseId }) => leaseId)).size, 1);

  const retry = await owners[0].createSd(input, viewer, kind);
  assert.equal(retry.leaseId, lease.leaseId);
  assert.equal(retry.activeLeaseCount, 1);
  assert.equal(retry.renewAfterMs, 10_000);
  const stored = await stores[0].getLease(kind, viewer.tenantId, retry.leaseId);
  assert.ok(stored);
  assert.equal(stored.expiresAt - stored.updatedAt, 30_000);
});

test('an old cleanup cannot release or redirect a successor lease', async () => {
  const viewer = identity();
  const store = new RedisLiveControlStore(() => redis);
  const owner = new LiveControlService(store, async () => {});
  const old = await owner.createSd(input, viewer, kind);
  assert.equal((await owner.releaseSd(old.leaseId, {}, viewer, kind)).state, 'released');

  // The Redis reservation lasts one second after a new lease is created.
  await delay(1_100);
  const successor = await owner.createSd(input, viewer, kind);
  assert.notEqual(successor.leaseId, old.leaseId);
  assert.equal((await owner.releaseSd(old.leaseId, {}, viewer, kind)).state, 'missing');
  const retry = await owner.createSd(input, viewer, kind);
  assert.equal(retry.leaseId, successor.leaseId);
  assert.equal(retry.activeLeaseCount, 1);
});

test('a renewal in flight during cleanup cannot resurrect the old viewing lease', async () => {
  const viewer = identity();
  const store = new RedisLiveControlStore(() => redis);
  const owner = new LiveControlService(store, async () => {});
  const old = await owner.createSd(input, viewer, kind);
  let allowStaleWrite!: () => void;
  let reachedStaleWrite!: () => void;
  const paused = new Promise<void>((resolve) => { reachedStaleWrite = resolve; });
  const gate = new Promise<void>((resolve) => { allowStaleWrite = resolve; });
  class PausedStore extends RedisLiveControlStore {
    override async refreshViewerLease(lease: LiveControlLease) {
      reachedStaleWrite();
      await gate;
      return await super.refreshViewerLease(lease);
    }
  }
  const slowOwner = new LiveControlService(new PausedStore(() => redis), async () => {});
  const stale = slowOwner.renewSd(old.leaseId, {}, viewer, kind);
  const pending = await Promise.race([paused.then(() => true), delay(1000).then(() => false)]);
  assert.ok(pending, 'renewal did not reach the write boundary');

  let successor;
  try {
    await owner.releaseSd(old.leaseId, {}, viewer, kind);
    await delay(1_100);
    successor = await owner.createSd(input, viewer, kind);
  } finally {
    allowStaleWrite();
    assert.equal((await stale).state, 'missing');
  }

  const retry = await owner.createSd(input, viewer, kind);
  assert.equal(retry.leaseId, successor.leaseId);
  assert.equal(retry.activeLeaseCount, 1);
});
