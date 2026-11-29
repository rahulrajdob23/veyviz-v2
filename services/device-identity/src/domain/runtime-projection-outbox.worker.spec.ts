import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { RuntimeProjectionOutboxWorker } from './runtime-projection-outbox.worker';
import { SignalingPublisherControlClient } from './signaling-publisher-control.client';

const originalEnv = { ...process.env };
beforeEach(() => {
  mock.method(SignalingPublisherControlClient.prototype, 'listAiSessions', async () => []);
  mock.method(SignalingPublisherControlClient.prototype, 'reconcileAiCertificates', async () => ({ applied: true }));
});

afterEach(() => {
  process.env = { ...originalEnv };
  mock.restoreAll();
});

test('certificate invalidations must be acknowledged before the existing outbox is delivered', async () => {
  let claimed = false;
  let delivered = false;
  let failed = false;
  mock.method(SignalingPublisherControlClient.prototype, 'listAiSessions', async () => [{ clientId: 'ai' }]);
  mock.method(SignalingPublisherControlClient.prototype, 'reconcileAiCertificates', async (tenant: string, id: string, rows: unknown) => {
    assert.equal(tenant, 'tenant-a'); assert.equal(id, 'event-a');
    assert.deepEqual(rows, [{ clientId: 'ai', revokedAt: 1000 }]);
    throw new Error('connector not acknowledged');
  });
  const worker = new RuntimeProjectionOutboxWorker({
    stageMeasurementCertificateWithdrawals: async () => 0,
    listPendingMeasurementWork: async () => [],
    listPendingMeasurementPlanControl: async () => [],
    claimRuntimeProjectionEvents: async () => claimed ? [] : (claimed = true, [event()]),
    aiCertificateInvalidations: async () => [{ clientId: 'ai', revokedAt: 1000 }],
    markRuntimeProjectionDelivered: async () => { delivered = true; },
    markRuntimeProjectionFailed: async () => { failed = true; },
  } as never, {} as never, {} as never);
  await worker.drainOnce();
  assert.equal(delivered, false); assert.equal(failed, true);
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
    stageMeasurementCertificateWithdrawals: async () => 0,
    listPendingMeasurementWork: async () => [],
    listPendingMeasurementPlanControl: async () => [],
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
    stageMeasurementCertificateWithdrawals: async () => 0,
    listPendingMeasurementWork: async () => [],
    listPendingMeasurementPlanControl: async () => [],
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
    stageMeasurementCertificateWithdrawals: async () => 0,
    listPendingMeasurementWork: async () => [],
    listPendingMeasurementPlanControl: async () => [],
    claimRuntimeProjectionEvents: async () => {
      drain += 1;
      return drain === 1 || drain === 2 ? [failedEvent] : [];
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

  assert.equal(drain, 2);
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
    stageMeasurementCertificateWithdrawals: async () => 0,
    listPendingMeasurementWork: async () => [],
    listPendingMeasurementPlanControl: async () => [],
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
    stageMeasurementCertificateWithdrawals: async () => 0,
    listPendingMeasurementWork: async () => [],
    listPendingMeasurementPlanControl: async () => [],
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
    stageMeasurementCertificateWithdrawals: async () => 0,
    listPendingMeasurementWork: async () => [],
    listPendingMeasurementPlanControl: async () => [],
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

test('enabled periodic reconciliation schedules unchanged assignments so expired certificates are re-evaluated', async () => {
  process.env.FORENSICS_AI_INBOX_ENABLED = 'true';
  process.env.DEVICE_IDENTITY_AI_ACL_RECONCILE_MS = '30000';
  const actions: string[] = [];
  const worker = new RuntimeProjectionOutboxWorker(
    {
      enqueueAiAssignmentRuntimeProjectionPage: async (cursor: string | null, limit: number) => {
        actions.push(JSON.stringify({ cursor, limit }));
        return { hasMore: false, lastTenantId: 'tenant-a' };
      },
      stageMeasurementCertificateWithdrawals: async () => 0,
      listPendingMeasurementWork: async () => [],
      listPendingMeasurementPlanControl: async () => [],
      claimRuntimeProjectionEvents: async () => [],
    } as never,
    {} as never,
    {} as never,
  );
  assert.equal(await worker.reconcileAiExpiryIfDue(1000), true);
  assert.equal(await worker.reconcileAiExpiryIfDue(30999), false);
  assert.equal(await worker.reconcileAiExpiryIfDue(31000), true);
  assert.deepEqual(actions, [
    JSON.stringify({ cursor: null, limit: 200 }),
    JSON.stringify({ cursor: null, limit: 200 }),
  ]);
});
test('expiry reconciliation stays disabled with the existing feature flag off', async () => {
  delete process.env.FORENSICS_AI_INBOX_ENABLED;
  const worker = new RuntimeProjectionOutboxWorker(
    { enqueueAiAssignmentRuntimeProjectionPage: async () => assert.fail('disabled') } as never,
    {} as never,
    {} as never,
  );
  assert.equal(await worker.reconcileAiExpiryIfDue(1000), false);
});
test('expiry scheduling is single-flight and a failed enqueue retries after bounded backoff', async () => {
  process.env.FORENSICS_AI_INBOX_ENABLED = '1';
  let release!: () => void;
  let calls = 0;
  const worker = new RuntimeProjectionOutboxWorker(
    {
      enqueueAiAssignmentRuntimeProjectionPage: async () => {
        calls++;
        if (calls === 1) {
          await new Promise<void>((resolve) => {
            release = resolve;
          });
          throw new Error('queue unavailable');
        }
        return { hasMore: false, lastTenantId: 'tenant-a' };
      },
      stageMeasurementCertificateWithdrawals: async () => 0,
      listPendingMeasurementWork: async () => [],
      listPendingMeasurementPlanControl: async () => [],
      claimRuntimeProjectionEvents: async () => [],
    } as never,
    {} as never,
    {} as never,
  );
  const running = worker.reconcileAiExpiryIfDue(1000);
  assert.equal(await worker.reconcileAiExpiryIfDue(1000), false);
  release();
  await assert.rejects(running);
  assert.equal(await worker.reconcileAiExpiryIfDue(1999), false);
  assert.equal(await worker.reconcileAiExpiryIfDue(2000), true);
  assert.equal(calls, 2);
});

test('periodic scan advances one bounded monotonic page per poll and starts fresh after the last page', async () => {
  process.env.FORENSICS_AI_INBOX_ENABLED = 'true';
  process.env.DEVICE_IDENTITY_RUNTIME_PROJECTION_POLL_MS = '1000';
  const calls: Array<[string | null, number]> = [];
  const worker = new RuntimeProjectionOutboxWorker(
    {
      enqueueAiAssignmentRuntimeProjectionPage: async (cursor: string | null, limit: number) => {
        calls.push([cursor, limit]);
        return calls.length === 1
          ? { hasMore: true, lastTenantId: 'tenant-200' }
          : { hasMore: false, lastTenantId: 'tenant-250' };
      },
      stageMeasurementCertificateWithdrawals: async () => 0,
      listPendingMeasurementWork: async () => [],
      listPendingMeasurementPlanControl: async () => [],
      claimRuntimeProjectionEvents: async () => [],
    } as never,
    {} as never,
    {} as never,
  );
  assert.equal(await worker.reconcileAiExpiryIfDue(1000), true);
  assert.equal(await worker.reconcileAiExpiryIfDue(1999), false);
  assert.equal(await worker.reconcileAiExpiryIfDue(2000), true);
  assert.equal(await worker.reconcileAiExpiryIfDue(31999), false);
  assert.equal(await worker.reconcileAiExpiryIfDue(32000), true);
  assert.deepEqual(calls, [
    [null, 200],
    ['tenant-200', 200],
    [null, 200],
  ]);
});
