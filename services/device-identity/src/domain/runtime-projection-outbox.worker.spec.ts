import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { RuntimeProjectionOutboxWorker } from './runtime-projection-outbox.worker';

const originalEnv = { ...process.env };

afterEach(() => {
  process.env = { ...originalEnv };
});

function event(tenantId = 'tenant-a', eventId = 'event-a', attempts = 1) {
  return {
    tenantId,
    eventId,
    action: 'device_identity.mappings_replaced.v1',
    attempts,
  };
}

test('startup reconciliation queues every existing tenant and records successful delivery', async () => {
  const pending = event();
  const calls: string[] = [];
  let deliveryComplete!: () => void;
  const delivered = new Promise<void>((resolve) => {
    deliveryComplete = resolve;
  });
  const store = {
    enqueueRuntimeProjectionForAllTenants: async () => void calls.push('reconcile'),
    listDevices: async () => [],
    claimRuntimeProjectionEvents: async () =>
      calls.includes('claimed') ? [] : (calls.push('claimed'), [pending]),
    markRuntimeProjectionDelivered: async (value: unknown) => {
      calls.push('delivered');
      assert.deepEqual(value, pending);
      deliveryComplete();
    },
    markRuntimeProjectionFailed: async () => void calls.push('failed'),
  };
  const topology = {
    requestRuntimeConfigAclProjection: async (tenantId: string, eventId: string) => {
      calls.push('topology');
      return { data: { tenantId, eventId, generation: 8 } };
    },
  };
  const worker = new RuntimeProjectionOutboxWorker(
    store as never,
    topology as never,
    {
      reconcile: async () => ({}),
    } as never,
  );

  await worker.onApplicationBootstrap();
  await delivered;
  worker.onModuleDestroy();

  assert.deepEqual(calls, ['reconcile', 'claimed', 'topology', 'delivered']);
});

test('startup does not block service readiness while topology is unavailable', async () => {
  const pending = event();
  let claims = 0;
  const store = {
    enqueueRuntimeProjectionForAllTenants: async () => undefined,
    listDevices: async () => [],
    claimRuntimeProjectionEvents: async () => (++claims === 1 ? [pending] : []),
    markRuntimeProjectionDelivered: async () => undefined,
    markRuntimeProjectionFailed: async () => undefined,
  };
  const topology = {
    requestRuntimeConfigAclProjection: async () => new Promise(() => undefined),
  };
  const worker = new RuntimeProjectionOutboxWorker(
    store as never,
    topology as never,
    {
      reconcile: async () => ({}),
    } as never,
  );

  await Promise.race([
    worker.onApplicationBootstrap(),
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error('startup blocked on downstream topology')), 50),
    ),
  ]);
  worker.onModuleDestroy();
});

test('failed delivery records a bounded retry and succeeds on the next drain', async () => {
  process.env.DEVICE_IDENTITY_RUNTIME_PROJECTION_INITIAL_BACKOFF_MS = '1000';
  process.env.DEVICE_IDENTITY_RUNTIME_PROJECTION_MAX_BACKOFF_MS = '4000';
  const failedEvent = event('tenant-a', 'event-a', 3);
  let drain = 0;
  const failures: unknown[][] = [];
  const delivered: unknown[] = [];
  const store = {
    enqueueRuntimeProjectionForAllTenants: async () => undefined,
    listDevices: async () => [],
    claimRuntimeProjectionEvents: async () => {
      drain += 1;
      return drain === 1 || drain === 3 ? [failedEvent] : [];
    },
    markRuntimeProjectionDelivered: async (value: unknown) => void delivered.push(value),
    markRuntimeProjectionFailed: async (...args: unknown[]) => void failures.push(args),
  };
  let attempts = 0;
  const topology = {
    requestRuntimeConfigAclProjection: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('runtime owner unavailable');
      return { data: { tenantId: 'tenant-a', eventId: 'event-a', generation: 9 } };
    },
  };
  const worker = new RuntimeProjectionOutboxWorker(
    store as never,
    topology as never,
    {
      reconcile: async () => ({}),
    } as never,
  );

  await worker.drainOnce();
  await worker.drainOnce();

  assert.equal(failures.length, 1);
  assert.equal(failures[0][1], 4_000);
  assert.equal(failures[0][2], 'runtime owner unavailable');
  assert.deepEqual(delivered, [failedEvent]);
});

test('does not mark delivery when topology acknowledges another tenant or event', async () => {
  const pending = event('tenant-a', 'event-a');
  let claims = 0;
  const failures: unknown[][] = [];
  const store = {
    enqueueRuntimeProjectionForAllTenants: async () => undefined,
    listDevices: async () => [],
    claimRuntimeProjectionEvents: async () => (++claims === 1 ? [pending] : []),
    markRuntimeProjectionDelivered: async () => assert.fail('must not mark delivered'),
    markRuntimeProjectionFailed: async (...args: unknown[]) => void failures.push(args),
  };
  const topology = {
    requestRuntimeConfigAclProjection: async () => ({
      data: { tenantId: 'tenant-b', eventId: 'event-a', generation: 10 },
    }),
  };
  const worker = new RuntimeProjectionOutboxWorker(
    store as never,
    topology as never,
    {
      reconcile: async () => ({}),
    } as never,
  );

  await worker.drainOnce();

  assert.equal(failures.length, 1);
  assert.equal(failures[0][0], pending);
  assert.equal(failures[0][2], 'runtime projection acknowledgement mismatch');
});

test('rejects malformed acknowledgements before marking delivery', async () => {
  const pending = event('tenant-a', 'event-a');
  let claims = 0;
  const failures: unknown[][] = [];
  const store = {
    enqueueRuntimeProjectionForAllTenants: async () => undefined,
    listDevices: async () => [],
    claimRuntimeProjectionEvents: async () => (++claims === 1 ? [pending] : []),
    markRuntimeProjectionDelivered: async () => assert.fail('must not mark delivered'),
    markRuntimeProjectionFailed: async (...args: unknown[]) => void failures.push(args),
  };
  const topology = {
    requestRuntimeConfigAclProjection: async () => ({
      data: { tenantId: 'tenant-a', eventId: 'event-a', generation: '10' },
    }),
  };
  const worker = new RuntimeProjectionOutboxWorker(
    store as never,
    topology as never,
    {
      reconcile: async () => ({}),
    } as never,
  );

  await worker.drainOnce();

  assert.equal(failures.length, 1);
  assert.equal(failures[0][2], 'runtime projection acknowledgement invalid');
});

test('reconciles every tenant device in IAM before publishing the runtime snapshot', async () => {
  const pending = event('tenant-a', 'event-a');
  const calls: string[] = [];
  let claims = 0;
  const store = {
    enqueueRuntimeProjectionForAllTenants: async () => undefined,
    listDevices: async () => [
      { deviceId: 'device-active', status: 'active' },
      { deviceId: 'device-disabled', status: 'disabled' },
    ],
    claimRuntimeProjectionEvents: async () => (++claims === 1 ? [pending] : []),
    markRuntimeProjectionDelivered: async () => void calls.push('delivered'),
    markRuntimeProjectionFailed: async () => assert.fail('must not mark failed'),
  };
  const iam = {
    reconcile: async (_tenantId: string, deviceId: string, enabled: boolean) =>
      void calls.push(`iam:${deviceId}:${enabled}`),
  };
  const topology = {
    requestRuntimeConfigAclProjection: async () => {
      calls.push('topology');
      return { data: { tenantId: 'tenant-a', eventId: 'event-a', generation: 11 } };
    },
  };
  const worker = new RuntimeProjectionOutboxWorker(store as never, topology as never, iam as never);

  await worker.drainOnce();

  assert.deepEqual(calls, [
    'iam:device-active:true',
    'iam:device-disabled:false',
    'topology',
    'delivered',
  ]);
});
