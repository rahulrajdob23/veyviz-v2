import type { DeliveryProviderAdapter } from '@veyviz/shared';
import { DeliveryProviderError } from '@veyviz/shared/dist/domain/delivery-outbox';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DeliveryOutboxService, readMobilePushTrialPolicy, readMobilePushDispatchScope, matchesMobilePushDispatchJob, type DeliveryJobRecord, type DurableAdapter } from './delivery-outbox.service';
import { MobilePushDeliveryService } from './mobile-push-delivery.service';
import { enqueueExistingTrialNotification, existingNotificationChildEnvironment, sendExistingNotification } from '../maintenance/send-existing-notification';

jest.mock('node:fs', () => ({ ...jest.requireActual('node:fs'), readFileSync: jest.fn() }));

const originalPolicyFile = process.env.MOBILE_PUSH_TRIAL_POLICY_FILE;
const originalEnabled = process.env.MOBILE_PUSH_ENABLED;
const originalMode = process.env.MOBILE_PUSH_PROVIDER_MODE;
const originalScope = process.env.MOBILE_PUSH_DISPATCH_SCOPE;
const originalFreshPolicy = process.env.MOBILE_PUSH_FRESH_EVENT_POLICY_FILE;
beforeEach(() => {
  delete process.env.MOBILE_PUSH_DISPATCH_SCOPE;
  delete process.env.MOBILE_PUSH_FRESH_EVENT_POLICY_FILE;
  (readFileSync as jest.Mock).mockClear();
  process.env.MOBILE_PUSH_TRIAL_POLICY_FILE = '/private/trial-policy-test';
  process.env.MOBILE_PUSH_ENABLED = 'true';
  process.env.MOBILE_PUSH_PROVIDER_MODE = 'expo';
  (readFileSync as jest.Mock).mockReturnValue(JSON.stringify(trialPolicy()));
  jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected provider call in negative test'));
});
afterEach(() => {
  if (originalScope === undefined) delete process.env.MOBILE_PUSH_DISPATCH_SCOPE;
  else process.env.MOBILE_PUSH_DISPATCH_SCOPE = originalScope;
  if (originalFreshPolicy === undefined) delete process.env.MOBILE_PUSH_FRESH_EVENT_POLICY_FILE;
  else process.env.MOBILE_PUSH_FRESH_EVENT_POLICY_FILE = originalFreshPolicy;
  if (originalPolicyFile === undefined) delete process.env.MOBILE_PUSH_TRIAL_POLICY_FILE;
  else process.env.MOBILE_PUSH_TRIAL_POLICY_FILE = originalPolicyFile;
  if (originalEnabled === undefined) delete process.env.MOBILE_PUSH_ENABLED;
  else process.env.MOBILE_PUSH_ENABLED = originalEnabled;
  if (originalMode === undefined) delete process.env.MOBILE_PUSH_PROVIDER_MODE;
  else process.env.MOBILE_PUSH_PROVIDER_MODE = originalMode;
  jest.restoreAllMocks();
});

type Payload = {
  tenantId: string;
  eventId: string;
  cameraId: string;
  registrationId: string;
  notificationId: string;
  ttl: number;
};

describe('MobilePushDeliveryService current authorization', () => {
  it.each([
    ['role reduction', { revoked: false, allowed: false }, 'permission has been removed'],
    ['camera-scope reduction', { revoked: false, allowed: false }, 'permission has been removed'],
    ['logout', { revoked: true, allowed: false }, 'session has been revoked'],
    ['user disablement', { revoked: true, allowed: false }, 'session has been revoked'],
    ['session revocation', { revoked: true, allowed: false }, 'session has been revoked'],
  ])(
    'revokes and cryptographically erases the registration after %s',
    async (_label, authorization, message) => {
      const revokeRegistration = jest.fn().mockResolvedValue(undefined);
      const { adapter, iam } = serviceHarness({
        authorization,
        revokeRegistration,
      });
      const value = payload();
      await expect(adapter.sendWithJob!(value, claimedJob(value))).rejects.toThrow(message);
      expect(iam.authorizeAlertPush).toHaveBeenCalledWith({
        tenantId: 'tenant-a',
        principalId: 'user-a',
        sessionIdHash: `sha256:${'a'.repeat(64)}`,
        cameraId: 'camera-a',
      });
      expect(revokeRegistration).toHaveBeenCalledWith({
        tenantId: 'tenant-a',
        registrationId: 'registration-a',
      });
    },
  );

  it('keeps the registration and retries when current IAM authorization is unavailable', async () => {
    const revokeRegistration = jest.fn();
    const { adapter } = serviceHarness({
      authorizationError: new Error('iam unavailable'),
      revokeRegistration,
    });
    const value = payload();
    await expect(adapter.sendWithJob!(value, claimedJob(value))).rejects.toThrow(
      'Mobile push authorization is temporarily unavailable',
    );
    expect(revokeRegistration).not.toHaveBeenCalled();
  });
});

describe('MobilePushDeliveryService preference-only filtering', () => {
  it('enqueues an alert carrying no severity signal while the preference is on', async () => {
    const { service, outbox } = serviceHarness({
      authorization: { revoked: false, allowed: true },
      revokeRegistration: jest.fn(),
      allowsCriticalAlert: true,
    });
    await expect(service.enqueueNotification(event())).resolves.toEqual({
      queued: 1,
    });
    expect(outbox.enqueueAndSend).toHaveBeenCalledTimes(1);
  });

  it('enqueues nothing for a device whose notification preference is off', async () => {
    const { service, outbox } = serviceHarness({
      authorization: { revoked: false, allowed: true },
      revokeRegistration: jest.fn(),
      allowsCriticalAlert: false,
    });
    await expect(service.enqueueNotification(event())).resolves.toEqual({
      queued: 0,
    });
    expect(outbox.enqueueAndSend).not.toHaveBeenCalled();
  });
});

function serviceHarness(input: {
  authorization?: { revoked: boolean; allowed: boolean };
  authorizationError?: Error;
  revokeRegistration: jest.Mock;
  allowsCriticalAlert?: boolean;
}) {
  let adapter!: DeliveryProviderAdapter<Payload> & Pick<DurableAdapter, 'sendWithJob'>;
  const outbox = {
    registerAdapter: jest.fn((value: DeliveryProviderAdapter<Payload> & Pick<DurableAdapter, 'sendWithJob'>) => {
      adapter = value;
    }),
    enqueueAndSend: jest.fn().mockResolvedValue(undefined),
  };
  const devices = {
    recipientsForAlert: jest
      .fn()
      .mockResolvedValue([{ principalId: 'user-a', registrationId: 'registration-a' }]),
    resolveDeliveryTarget: jest.fn().mockResolvedValue({
      pushToken: 'ExponentPushToken[abcdefghijklmnop]',
      platform: 'android',
      principalId: 'user-a',
      sessionIdHash: `sha256:${'a'.repeat(64)}`,
    }),
    revokeRegistration: input.revokeRegistration,
  };
  const iam = {
    authorizeAlertPush: input.authorizationError
      ? jest.fn().mockRejectedValue(input.authorizationError)
      : jest.fn().mockResolvedValue(input.authorization),
  };
  const config = {
    get: jest.fn((key: string) => {
      if (key === 'MOBILE_PUSH_ENABLED') return 'true';
      if (key === 'MOBILE_PUSH_PROVIDER_MODE') return 'expo';
      return undefined;
    }),
  };
  const preferences = { allowsCriticalAlert: jest.fn().mockResolvedValue(input.allowsCriticalAlert ?? true) };
  const service = new MobilePushDeliveryService(
    config as never,
    devices as never,
    iam as never,
    outbox as never,
    preferences as never,
  );
  return { adapter, iam, outbox, service, devices, preferences };
}

function event() {
  return {
    tenantId: 'tenant-a',
    eventId: 'event-a',
    cameraId: 'camera-a',
    notificationId: 'notification-a',
    severity: 'high',
  };
}

function payload(): Payload {
  return {
    tenantId: 'tenant-a',
    eventId: 'event-a',
    cameraId: 'camera-a',
    registrationId: 'registration-a',
    notificationId: 'notification-a',
    ttl: 3_600,
  };
}

function trialPolicy() {
  const { tenantId, eventId, cameraId, notificationId } = event();
  return {
    tenantId,
    eventId,
    cameraId,
    notificationId,
    registrationId: 'registration-a',
    principalId: 'user-a',
    sessionIdHash: `sha256:${'a'.repeat(64)}`,
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
}

function claimedJob(value: Payload = payload()): DeliveryJobRecord {
  const now = new Date();
  return {
    _id: 'job-a', tenantId: value.tenantId, sourceDomain: 'alerts', sourceId: value.eventId,
    recipientHash: `sha256:${createHash('sha256').update(value.registrationId).digest('hex')}`,
    recipientMasked: 'registration-a', channel: 'push', provider: 'expo', payload: value,
    status: 'sending', attemptCount: 1, maxAttempts: 1, idempotencyKey: 'test-storage-key',
    providerAcceptanceState: 'pending', claimToken: 'worker-a',
    claimExpiresAt: new Date(now.getTime() + 30_000), expiresAt: new Date(now.getTime() + 60_000),
    retryAfter: new Date(now.getTime() - 1000),
  };
}

describe('Samsung trial policy trust boundaries', () => {
  it.each(['', '{}', '{broken', '[]', JSON.stringify({ ...trialPolicy(), expiresAt: '2000-01-01' })])(
    'leaves queues untouched with an incomplete or expired policy: %s', async (raw) => {
      (readFileSync as jest.Mock).mockReturnValue(raw);
      const { service, outbox, devices } = serviceHarness({ revokeRegistration: jest.fn() });
      expect(readMobilePushTrialPolicy()).toBeUndefined();
      await expect(service.enqueueNotification(event())).resolves.toEqual({ queued: 0 });
      expect(outbox.enqueueAndSend).not.toHaveBeenCalled();
      expect(devices.recipientsForAlert).not.toHaveBeenCalled();
    },
  );

  it('fails closed when the private file is missing; raw env is not a fallback', async () => {
    delete process.env.MOBILE_PUSH_TRIAL_POLICY_FILE;
    expect(readMobilePushTrialPolicy()).toBeUndefined();
    expect(readFileSync).not.toHaveBeenCalled();
  });

  it('filters the exact registration before fanout, then rejects another recipient', async () => {
    const { service, devices, outbox } = serviceHarness({ revokeRegistration: jest.fn() });
    devices.recipientsForAlert.mockResolvedValue([{ principalId: 'user-a', registrationId: 'other-device' }]);
    await expect(service.enqueueNotification(event())).resolves.toEqual({ queued: 0 });
    expect(devices.recipientsForAlert).toHaveBeenCalledWith('tenant-a', 'camera-a', expect.any(Date), 'registration-a');
    expect(outbox.enqueueAndSend).not.toHaveBeenCalled();
  });

  it.each(['tenantId', 'eventId', 'cameraId', 'notificationId'])('rejects another enqueue %s', async (key) => {
    const { service, outbox } = serviceHarness({ revokeRegistration: jest.fn() });
    await expect(service.enqueueNotification({ ...event(), [key]: 'other' })).resolves.toEqual({ queued: 0 });
    expect(outbox.enqueueAndSend).not.toHaveBeenCalled();
  });

  it('blocks direct token delivery without verified job identity', async () => {
    const { adapter, devices } = serviceHarness({ revokeRegistration: jest.fn() });
    await expect(adapter.send(payload())).rejects.toThrow('verified durable job identity');
    expect(devices.resolveDeliveryTarget).not.toHaveBeenCalled();
  });

  it.each(['tenantId', 'sourceId', 'sourceDomain', 'recipientHash'])('rejects mismatched durable %s before token resolution', async (key) => {
    const { adapter, devices } = serviceHarness({ revokeRegistration: jest.fn() });
    const value = payload();
    await expect(adapter.sendWithJob!(value, { ...claimedJob(value), [key]: 'other' })).rejects.toThrow('job identity');
    expect(devices.resolveDeliveryTarget).not.toHaveBeenCalled();
  });

  it('rejects payload substitution and already attempted jobs', async () => {
    const { adapter } = serviceHarness({ revokeRegistration: jest.fn() });
    const value = payload();
    await expect(adapter.sendWithJob!({ ...value }, claimedJob(value))).rejects.toThrow('job identity');
    await expect(adapter.sendWithJob!(value, { ...claimedJob(value), attemptCount: 2 })).rejects.toThrow('job identity');
  });

  it('rejects an expired or session-changed registration', async () => {
    const { adapter, devices, iam } = serviceHarness({ revokeRegistration: jest.fn() });
    devices.resolveDeliveryTarget.mockResolvedValue(null as never);
    const value = payload();
    await expect(adapter.sendWithJob!(value, claimedJob(value))).rejects.toThrow('no longer authorized');
    devices.resolveDeliveryTarget.mockResolvedValue({ pushToken: 'test-token', platform: 'android', principalId: 'user-a', sessionIdHash: 'changed' });
    await expect(adapter.sendWithJob!(value, claimedJob(value))).rejects.toThrow('no longer authorized');
    expect(iam.authorizeAlertPush).not.toHaveBeenCalled();
  });

  it('rechecks policy expiry after asynchronous IAM and before provider submission', async () => {
    const { adapter, iam } = serviceHarness({ authorization: { revoked: false, allowed: true }, revokeRegistration: jest.fn() });
    iam.authorizeAlertPush.mockImplementation(async () => {
      (readFileSync as jest.Mock).mockReturnValue(JSON.stringify({ ...trialPolicy(), expiresAt: '2000-01-01' }));
      return { revoked: false, allowed: true };
    });
    const value = payload();
    await expect(adapter.sendWithJob!(value, claimedJob(value))).rejects.toThrow('expired before provider');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects registration revocation during IAM authorization before provider submission', async () => {
    const { adapter, iam, devices } = serviceHarness({ authorization: { revoked: false, allowed: true }, revokeRegistration: jest.fn() });
    iam.authorizeAlertPush.mockImplementation(async () => {
      devices.resolveDeliveryTarget.mockResolvedValue(null as never);
      return { revoked: false, allowed: true };
    });
    const value = payload();
    await expect(adapter.sendWithJob!(value, claimedJob(value))).rejects.toThrow('expired before provider');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('submits the exact policy notification after current registry and IAM checks', async () => {
    const { adapter, devices, iam } = serviceHarness({ authorization: { revoked: false, allowed: true }, revokeRegistration: jest.fn() });
    (fetch as jest.Mock).mockResolvedValue({
      ok: true, headers: new Headers(), text: async () => JSON.stringify({ data: { status: 'ok', id: 'fixture-ticket' } }),
    });
    const value = payload();
    await expect(adapter.sendWithJob!(value, claimedJob(value))).resolves.toEqual({ providerMessageId: 'fixture-ticket' });
    expect(devices.resolveDeliveryTarget).toHaveBeenCalledTimes(2);
    expect(iam.authorizeAlertPush).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse((fetch as jest.Mock).mock.calls[0][1].body).data).toEqual({ notificationId: 'notification-a' });
  });
});

describe('Samsung trial durable outbox containment', () => {
  it('does not consume the one attempt while sender mode remains no-send', async () => {
    process.env.MOBILE_PUSH_PROVIDER_MODE = 'no-send';
    const row = queuedJob();
    const { service, model, adapter } = outboxHarness([row]);
    service.registerAdapter(adapter);
    await expect(service.processDueJobs()).resolves.toEqual({ processed: 0 });
    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    expect(row.attemptCount).toBe(0);
  });
  it('does not claim or recover any Expo job without a complete policy', async () => {
    delete process.env.MOBILE_PUSH_TRIAL_POLICY_FILE;
    const { service, model, adapter } = outboxHarness([]);
    service.registerAdapter(adapter);
    await expect(service.processDueJobs()).resolves.toEqual({ processed: 0 });
    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    expect(adapter.sendWithJob).not.toHaveBeenCalled();
  });

  it('rejects a mismatched enqueue before adapter registration or database access', async () => {
    const { service, model, adapter } = outboxHarness([]);
    const register = jest.spyOn(service, 'registerAdapter');
    await expect(service.enqueueAndSend({
      tenantId: 'other', sourceDomain: 'alerts', sourceId: 'event-a', recipient: 'registration-a',
      channel: 'push', provider: 'expo', idempotencyKey: 'fixture', payload: payload(),
    }, adapter)).rejects.toThrow('policy does not authorize');
    expect(register).not.toHaveBeenCalled();
    expect(model.findOne).not.toHaveBeenCalled();
  });

  it('sends only the fresh exact job; other tenant/event/device/payload and stale leases stay unchanged', async () => {
    const exact = queuedJob();
    const unrelated = [
      { ...queuedJob(), _id: 'foreign', tenantId: 'foreign' },
      { ...queuedJob(), _id: 'old-event', sourceId: 'old-event' },
      { ...queuedJob(), _id: 'other-device', recipientHash: 'other-device' },
      { ...queuedJob(), _id: 'wrong-camera', payload: { ...payload(), cameraId: 'other' } },
      { ...queuedJob(), _id: 'old-lease', sourceId: 'old-event', status: 'sending' as const, attemptCount: 1,
        claimExpiresAt: new Date(Date.now() - 1000) },
    ];
    const before = structuredClone(unrelated);
    const { service, adapter } = outboxHarness([exact, ...unrelated]);
    service.registerAdapter(adapter);
    await expect(service.processDueJobs()).resolves.toEqual({ processed: 1 });
    expect(adapter.sendWithJob).toHaveBeenCalledTimes(1);
    expect(adapter.send).not.toHaveBeenCalled();
    expect(exact.attemptCount).toBe(1);
    expect(unrelated).toEqual(before);
  });

  it('uses the durable attempt count across concurrent workers and restart, even after a status reset', async () => {
    const row = queuedJob();
    const first = outboxHarness([row]);
    const second = outboxHarness([row], first.model);
    first.service.registerAdapter(first.adapter);
    second.service.registerAdapter(first.adapter);
    await Promise.all([first.service.processDueJobs(), second.service.processDueJobs()]);
    expect(first.adapter.sendWithJob).toHaveBeenCalledTimes(1);
    Object.assign(row, { status: 'queued', payload: payload(), providerAcceptanceState: 'not_started' });
    const restarted = outboxHarness([row], first.model);
    restarted.service.registerAdapter(first.adapter);
    await restarted.service.processDueJobs();
    expect(first.adapter.sendWithJob).toHaveBeenCalledTimes(1);
    expect(row.attemptCount).toBe(1);
  });

  it('adapter re-registration cannot bypass a missing policy or remove the guarded provider path', async () => {
    const row = queuedJob();
    const { service, model, adapter } = outboxHarness([row]);
    service.registerAdapter(adapter);
    service.registerAdapter({ channel: 'push', provider: 'expo', send: adapter.send });
    await service.processDueJobs();
    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    expect(adapter.send).not.toHaveBeenCalled();
    expect(row.attemptCount).toBe(0);
  });

  it('preserves ambiguous submission truth and never automatically replays it', async () => {
    const row = queuedJob();
    const { service, adapter } = outboxHarness([row]);
    (adapter.sendWithJob as jest.Mock).mockRejectedValue(new DeliveryProviderError('transport interrupted', {
      retryable: true, acceptanceIndeterminate: true,
    }));
    service.registerAdapter(adapter);
    await service.processDueJobs();
    await service.retryForTenant({ tenantId: 'tenant-a' });
    await service.processDueJobs();
    expect(adapter.sendWithJob).toHaveBeenCalledTimes(1);
    expect(row.attemptCount).toBe(1);
    expect(row.status).toBe('retry_dead');
    expect(row.providerAcceptanceState).toBe('indeterminate');
  });

  it('does not reset Expo jobs via retry or resend; unrelated nonpush retry still works', async () => {
    const push = { ...queuedJob(), status: 'failed' as const, attemptCount: 1 };
    const email = { ...queuedJob(), _id: 'email-a', channel: 'email' as const, provider: 'smtp' as const, status: 'failed' as const };
    const { service, adapter } = outboxHarness([push, email]);
    const before = structuredClone(push);
    await service.retryForTenant({ tenantId: 'tenant-a' });
    expect(push).toEqual(before);
    expect(email.status).toBe('queued');
    await expect(service.resendForTenant({ tenantId: 'tenant-a', deliveryJobId: 'job-a' }, adapter)).rejects.toThrow('cannot be resent');
    expect(push).toEqual(before);
  });

  it('terminates the exact expired lease without resubmission while preserving another lease', async () => {
    const exact = { ...claimedJob(), claimExpiresAt: new Date(Date.now() - 1000) };
    const other = { ...exact, _id: 'other', sourceId: 'other' };
    const before = structuredClone(other);
    const { service, adapter } = outboxHarness([exact, other]);
    service.registerAdapter(adapter, { supportsProviderIdempotency: true });
    await service.processDueJobs();
    expect(exact.providerAcceptanceState).toBe('indeterminate');
    expect(exact.status).toBe('retry_dead');
    expect(other).toEqual(before);
    expect(adapter.sendWithJob).not.toHaveBeenCalled();
  });

  it('leaves ordinary SMTP claim and provider behavior available without a trial policy', async () => {
    delete process.env.MOBILE_PUSH_TRIAL_POLICY_FILE;
    const email = { ...queuedJob(), channel: 'email' as const, provider: 'smtp' as const };
    const { service } = outboxHarness([email]);
    const send = jest.fn().mockResolvedValue({ providerMessageId: 'smtp-ticket' });
    service.registerAdapter({ channel: 'email', provider: 'smtp', send });
    await expect(service.processDueJobs()).resolves.toEqual({ processed: 1 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(email.status).toBe('sent');
  });
});

function queuedJob(): DeliveryJobRecord {
  return { ...claimedJob(), status: 'queued', attemptCount: 0, providerAcceptanceState: 'not_started' };
}

function outboxHarness(rows: DeliveryJobRecord[], sharedModel?: ReturnType<typeof outboxModel>) {
  const model = sharedModel ?? outboxModel(rows);
  const attempts = { create: jest.fn().mockResolvedValue({}), updateOne: jest.fn().mockResolvedValue({}) };
  const service = new DeliveryOutboxService(model as never, attempts as never);
  jest.spyOn(service as unknown as { requestDrain(): void }, 'requestDrain').mockImplementation(() => {});
  const adapter: DurableAdapter = {
    channel: 'push', provider: 'expo', send: jest.fn().mockResolvedValue({}),
    sendWithJob: jest.fn().mockResolvedValue({ providerMessageId: 'fixture-ticket' }),
  };
  return { service, model, adapter };
}

function outboxModel(rows: DeliveryJobRecord[]) {
  const matches = (row: DeliveryJobRecord, query: Record<string, unknown>): boolean =>
    Object.entries(query).every(([key, expected]) => {
      if (key === '$nor') return !(expected as Record<string, unknown>[]).some((part) => matches(row, part));
      const value = key.split('.').reduce<unknown>((current, part) =>
        current && typeof current === 'object' ? (current as Record<string, unknown>)[part] : undefined, row);
      if (expected && typeof expected === 'object' && !(expected instanceof Date)) {
        return Object.entries(expected).every(([operator, bound]) => {
          if (operator === '$in') return (bound as unknown[]).includes(value);
          if (operator === '$exists') return (value !== undefined) === bound;
          if (operator === '$ne') return value !== bound;
          if (operator === '$lte') return Number(value) <= Number(bound);
          if (operator === '$gt') return Number(value) > Number(bound);
          throw new Error(`Unimplemented test query operator: ${operator}`);
        });
      }
      return value === expected;
    });
  const apply = (row: DeliveryJobRecord, update: Record<string, Record<string, unknown>>) => {
    const record = row as unknown as Record<string, unknown>;
    Object.assign(row, update.$set ?? {});
    for (const [key, value] of Object.entries(update.$inc ?? {})) record[key] = Number(record[key] ?? 0) + Number(value);
    for (const key of Object.keys(update.$unset ?? {})) delete record[key];
  };
  return {
    findOne: jest.fn(async (query: Record<string, unknown>) => rows.find((row) => matches(row, query))),
    create: jest.fn(async (input: DeliveryJobRecord) => {
      if (rows.some(row => row.tenantId === input.tenantId && row.idempotencyKey === input.idempotencyKey)) {
        throw Object.assign(new Error('duplicate fixture key'), { code: 11000 });
      }
      const row = { ...input, _id: `created-${rows.length}` };
      rows.push(row);
      return row;
    }),
    findOneAndUpdate: jest.fn(async (query: Record<string, unknown>, update: Record<string, Record<string, unknown>>, options: { new: boolean }) => {
      const row = rows.find((item) => matches(item, query));
      if (!row) return null;
      const before = structuredClone(row);
      apply(row, update);
      return options.new ? structuredClone(row) : before;
    }),
    updateOne: jest.fn(async (query: Record<string, unknown>, update: Record<string, Record<string, unknown>>) => {
      const row = rows.find((item) => matches(item, query));
      if (row) apply(row, update);
      return { modifiedCount: row ? 1 : 0 };
    }),
    updateMany: jest.fn(async (query: Record<string, unknown>, update: Record<string, Record<string, unknown>>) => {
      const selected = rows.filter((row) => matches(row, query));
      selected.forEach((row) => apply(row, update));
      return { modifiedCount: selected.length };
    }),
  };
}

describe('one existing genuine notification owner operation', () => {
  it('refuses same-process maintenance invocation before changing sender configuration', async () => {
    process.env.MOBILE_PUSH_DISPATCH_SCOPE = 'ordinary';
    const before = { ...process.env };
    await expect(sendExistingNotification()).rejects.toThrow('MOBILE_PUSH_SINGLE_CHILD_PROCESS_REQUIRED');
    expect({ ...process.env }).toEqual(before);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['ordinary', 'restricted-trial'])('isolates inherited %s in the legacy child while preserving the parent environment', async inheritedScope => {
    process.env.MOBILE_PUSH_DISPATCH_SCOPE = inheritedScope;
    process.env.MOBILE_PUSH_FRESH_EVENT_POLICY_FILE = '/private/inherited-fresh-policy';
    const parentEnvironment = process.env;
    const before = { ...parentEnvironment };
    const childEnvironment = existingNotificationChildEnvironment(parentEnvironment);
    expect(parentEnvironment).toEqual(before);
    expect(childEnvironment.MOBILE_PUSH_DISPATCH_SCOPE).toBeUndefined();
    expect(childEnvironment.MOBILE_PUSH_FRESH_EVENT_POLICY_FILE).toBeUndefined();
    expect(childEnvironment.MOBILE_PUSH_TRIAL_POLICY_FILE).toBe(parentEnvironment.MOBILE_PUSH_TRIAL_POLICY_FILE);
    process.env = childEnvironment;
    try {
      const h = existingNotificationHarness();
      const otherJob = { ...queuedJob(), _id: 'unrelated', sourceId: 'other-event', payload: { ...payload(), eventId: 'other-event' } };
      h.rows.push(otherJob);
      const beforeOther = structuredClone(otherJob);
      (fetch as jest.Mock).mockResolvedValue(new Response(JSON.stringify({ data: { status: 'ok', id: 'legacy-child-ticket' } }), { status: 200 }));
      await expect(enqueueExistingTrialNotification(h.owner as never)).resolves.toEqual({ queued: 1, processed: 1 });
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(JSON.parse((fetch as jest.Mock).mock.calls[0][1].body).data).toEqual({ notificationId: 'notification-a' });
      expect(h.rows.find(row => row.sourceId === 'event-a')?.attemptCount).toBe(1);
      expect(otherJob).toEqual(beforeOther);
      await expect(enqueueExistingTrialNotification(h.owner as never)).rejects.toThrow('MOBILE_PUSH_SINGLE_DELIVERY_ALREADY_EXISTS');
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      process.env = parentEnvironment;
    }
    expect({ ...parentEnvironment }).toEqual(before);
  });

  it.each(['missing', 'expired'] as const)('refuses %s private policy before any canonical lookup or send', async kind => {
    const h = existingNotificationHarness();
    if (kind === 'missing') delete process.env.MOBILE_PUSH_TRIAL_POLICY_FILE;
    else (readFileSync as jest.Mock).mockReturnValue(JSON.stringify({ ...trialPolicy(), expiresAt: new Date(0).toISOString() }));
    await expect(enqueueExistingTrialNotification(h.owner as never)).rejects.toThrow('MOBILE_PUSH_SINGLE_POLICY_REQUIRED');
    expect(h.notifications.findOne).not.toHaveBeenCalled();
    expect(h.jobs.create).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses a missing canonical notification without ingesting or creating one', async () => {
    const h = existingNotificationHarness();
    h.notifications.findOne.mockResolvedValueOnce(null as never);
    await expect(enqueueExistingTrialNotification(h.owner as never)).rejects.toThrow('MOBILE_PUSH_SINGLE_NOTIFICATION_MISMATCH');
    expect(h.jobs.create).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not enqueue an existing low-severity notification for the maintenance trial', async () => {
    const h = existingNotificationHarness();
    h.notifications.findOne.mockResolvedValueOnce({ ...h.notification, severity: 'low' });
    await expect(enqueueExistingTrialNotification(h.owner as never)).resolves.toEqual({ queued: 0, processed: 0 });
    expect(h.jobs.create).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not create or drain a delivery when the owner remains in no-send mode', async () => {
    const h = existingNotificationHarness();
    process.env.MOBILE_PUSH_PROVIDER_MODE = 'no-send';
    const drain = jest.spyOn(h.outbox, 'processDueJobs');
    await expect(enqueueExistingTrialNotification(h.owner as never)).resolves.toEqual({ queued: 0, processed: 0 });
    expect(h.jobs.create).not.toHaveBeenCalled();
    expect(drain).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    { tenantId: 'other' }, { notificationId: 'other' }, { sourceEventId: 'other' },
    { resourceId: 'other' }, { cameraId: 'other' }, { sourceDomain: 'reports' },
    { sourceEventType: 'reports.delivery.accepted' }, { resourceType: 'report-delivery' },
    { expiresAt: new Date(0) }, { occurredAt: new Date(Date.now() + 86_400_000) },
  ])('rejects a mismatched or expired canonical record %o without a job or send', async changed => {
    const h = existingNotificationHarness();
    Object.assign(h.notification, changed);
    const before = structuredClone(h.notification);
    await expect(enqueueExistingTrialNotification(h.owner as never)).rejects.toThrow('MOBILE_PUSH_SINGLE_NOTIFICATION_MISMATCH');
    expect(h.jobs.create).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(h.notification).toEqual(before);
    expect(h.notifications.findOne).toHaveBeenCalledWith({ tenantId: 'tenant-a', notificationId: 'notification-a' });
  });

  it.each([null, { platform: 'ios' }, { principalId: 'other' }, { sessionIdHash: `sha256:${'b'.repeat(64)}` }])(
    'refuses revoked or mismatched current Android authority %o', async changed => {
      const h = existingNotificationHarness();
      h.devices.resolveDeliveryTarget.mockResolvedValue(changed === null ? null : { ...h.target, ...changed } as never);
      await expect(enqueueExistingTrialNotification(h.owner as never)).rejects.toThrow('MOBILE_PUSH_SINGLE_REGISTRATION_MISMATCH');
      expect(h.jobs.create).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it.each(['job', 'attempt'] as const)('refuses an existing %s, including ambiguous or previously reset state', async kind => {
    const h = existingNotificationHarness();
    const existing = { ...queuedJob(), attemptCount: 1, providerAcceptanceState: 'indeterminate' };
    (kind === 'job' ? h.rows : h.attemptRows).push(existing);
    const before = structuredClone(existing);
    await expect(enqueueExistingTrialNotification(h.owner as never)).rejects.toThrow('MOBILE_PUSH_SINGLE_DELIVERY_ALREADY_EXISTS');
    expect(existing).toEqual(before);
    expect(h.jobs.create).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('uses current IAM inside the real sender and cannot deliver after revocation', async () => {
    const h = existingNotificationHarness();
    h.iam.authorizeAlertPush.mockResolvedValue({ revoked: true, allowed: false });
    await enqueueExistingTrialNotification(h.owner as never);
    expect(h.iam.authorizeAlertPush).toHaveBeenCalledWith({ tenantId: 'tenant-a', principalId: 'user-a', sessionIdHash: trialPolicy().sessionIdHash, cameraId: 'camera-a' });
    expect(fetch).not.toHaveBeenCalled();
    expect(h.rows[0].attemptCount).toBe(1);
  });

  it('does not run automatic drains or start polling when the sender registers its adapter', async () => {
    const h = existingNotificationHarness();
    const drain = jest.spyOn(h.outbox, 'processDueJobs');
    h.outbox.onModuleInit();
    await new Promise(resolve => setImmediate(resolve));
    expect(drain).not.toHaveBeenCalled();
    expect(h.jobs.findOneAndUpdate).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    h.outbox.onModuleDestroy();
  });

  it('submits only the exact existing notification once across concurrent instances and repeated invocation', async () => {
    const first = existingNotificationHarness();
    const otherJob = { ...queuedJob(), _id: 'unrelated', sourceId: 'unrelated-event', payload: { ...payload(), eventId: 'unrelated-event' } };
    first.rows.push(otherJob);
    const beforeOther = structuredClone(otherJob);
    const beforeNotification = structuredClone(first.notification);
    const second = existingNotificationHarness(first);
    (fetch as jest.Mock).mockResolvedValue(new Response(JSON.stringify({ data: { status: 'ok', id: 'fixture-ticket' } }), { status: 200 }));
    await Promise.allSettled([enqueueExistingTrialNotification(first.owner as never), enqueueExistingTrialNotification(second.owner as never)]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse((fetch as jest.Mock).mock.calls[0][1].body).data).toEqual({ notificationId: 'notification-a' });
    expect(first.rows.filter(row => row.sourceId === 'event-a')).toHaveLength(1);
    expect(first.rows.find(row => row.sourceId === 'event-a')?.attemptCount).toBe(1);
    expect(first.rows.find(row => row.sourceId === 'event-a')?.status).toBe('sent');
    expect(first.rows.find(row => row.sourceId === 'event-a')?.providerAcceptanceState).toBe('accepted');
    expect(first.attemptRows).toHaveLength(1);
    expect(first.attemptRows[0].providerAcceptanceState).toBe('accepted');
    expect(first.notification).toEqual(beforeNotification);
    expect(otherJob).toEqual(beforeOther);
    await expect(enqueueExistingTrialNotification(first.owner as never)).rejects.toThrow('MOBILE_PUSH_SINGLE_DELIVERY_ALREADY_EXISTS');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('cannot claim a different policy tuple if the private policy rotates during the operation', async () => {
    const h = existingNotificationHarness();
    const otherJob = { ...queuedJob(), _id: 'unrelated', sourceId: 'other-event', payload: { ...payload(), eventId: 'other-event' } };
    h.rows.push(otherJob);
    const before = structuredClone(otherJob);
    (readFileSync as jest.Mock).mockReturnValue(JSON.stringify({ ...trialPolicy(), eventId: 'other-event' }));
    await expect(h.outbox.processDueJobs()).resolves.toEqual({ processed: 0 });
    await expect(enqueueExistingTrialNotification(h.owner as never)).rejects.toThrow('MOBILE_PUSH_SINGLE_POLICY_CHANGED');
    await expect(h.owner.push.enqueueNotification({ ...event(), eventId: 'other-event' })).rejects.toThrow('trial policy does not authorize');
    expect(h.jobs.findOneAndUpdate).not.toHaveBeenCalled();
    expect(h.jobs.create).not.toHaveBeenCalled();
    expect(otherJob).toEqual(before);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('cannot process unrelated SMTP jobs even if an adapter is accidentally registered in the manual instance', async () => {
    const h = existingNotificationHarness();
    const email = { ...queuedJob(), channel: 'email' as const, provider: 'smtp' as const };
    h.rows.push(email);
    const before = structuredClone(email);
    const send = jest.fn();
    h.outbox.registerAdapter({ channel: 'email', provider: 'smtp', send });
    await expect(h.outbox.processDueJobs()).resolves.toEqual({ processed: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(email).toEqual(before);
    expect(h.jobs.findOneAndUpdate.mock.calls.some(call => call[0].channel === 'email')).toBe(false);
  });

  it('retains indeterminate provider acceptance and refuses a second owner invocation', async () => {
    const h = existingNotificationHarness();
    (fetch as jest.Mock).mockRejectedValue(new Error('transport interrupted'));
    await enqueueExistingTrialNotification(h.owner as never);
    expect(h.rows[0].providerAcceptanceState).toBe('indeterminate');
    expect(h.rows[0].attemptCount).toBe(1);
    await expect(enqueueExistingTrialNotification(h.owner as never)).rejects.toThrow('MOBILE_PUSH_SINGLE_DELIVERY_ALREADY_EXISTS');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('automatic mobile push dispatch scopes', () => {
  function ordinary() {
    delete process.env.MOBILE_PUSH_TRIAL_POLICY_FILE;
    process.env.MOBILE_PUSH_DISPATCH_SCOPE = 'ordinary';
  }

  function fresh(changes: Record<string, unknown> = {}) {
    delete process.env.MOBILE_PUSH_TRIAL_POLICY_FILE;
    process.env.MOBILE_PUSH_DISPATCH_SCOPE = 'restricted-trial';
    process.env.MOBILE_PUSH_FRESH_EVENT_POLICY_FILE = '/private/fresh-policy';
    const { notificationId: _notificationId, ...policy } = trialPolicy();
    (readFileSync as jest.Mock).mockReturnValue(JSON.stringify({ ...policy, ...changes }));
  }

  function automaticPayload(scope: 'ordinary' | 'restricted-trial') {
    return { ...payload(), dispatchScope: scope, principalId: 'user-a', sessionIdHash: trialPolicy().sessionIdHash };
  }

  function providerAccepts() {
    (fetch as jest.Mock).mockResolvedValue(new Response(JSON.stringify({ data: { status: 'ok', id: 'automatic-ticket' } }), { status: 200 }));
  }

  it('fans out ordinary alerts without a trial policy, binding each current registration session', async () => {
    ordinary();
    const h = serviceHarness({ authorization: { revoked: false, allowed: true }, revokeRegistration: jest.fn() });
    h.devices.recipientsForAlert.mockResolvedValue([
      { principalId: 'user-a', registrationId: 'registration-a' },
      { principalId: 'user-b', registrationId: 'registration-b' },
    ]);
    h.devices.resolveDeliveryTarget.mockImplementation(async input => ({
      pushToken: 'ExponentPushToken[abcdefghijklmnop]', platform: 'android',
      principalId: input.registrationId === 'registration-a' ? 'user-a' : 'user-b', sessionIdHash: trialPolicy().sessionIdHash,
    }));
    await expect(h.service.enqueueNotification({ ...event(), notificationId: 'genuine-generated-id' })).resolves.toEqual({ queued: 2 });
    expect(h.devices.recipientsForAlert).toHaveBeenCalledWith('tenant-a', 'camera-a', expect.any(Date), undefined);
    expect(h.outbox.enqueueAndSend).toHaveBeenCalledTimes(2);
    for (const [job] of h.outbox.enqueueAndSend.mock.calls) {
      expect(job.payload).toEqual(expect.objectContaining({ dispatchScope: 'ordinary', notificationId: 'genuine-generated-id', sessionIdHash: trialPolicy().sessionIdHash }));
      expect(matchesMobilePushDispatchJob({ ...job, recipientHash: `sha256:${createHash('sha256').update(job.recipient).digest('hex')}` })).toBe(true);
    }
  });

  it('requires explicit ordinary scope and refuses any configured trial fallback', async () => {
    delete process.env.MOBILE_PUSH_TRIAL_POLICY_FILE;
    expect(readMobilePushDispatchScope()).toBeUndefined();
    ordinary();
    expect(readMobilePushDispatchScope()).toEqual({ kind: 'ordinary' });
    process.env.MOBILE_PUSH_TRIAL_POLICY_FILE = '/missing-policy';
    expect(readMobilePushDispatchScope()).toBeUndefined();
    delete process.env.MOBILE_PUSH_TRIAL_POLICY_FILE;
    process.env.MOBILE_PUSH_FRESH_EVENT_POLICY_FILE = '/missing-policy';
    expect(readMobilePushDispatchScope()).toBeUndefined();
  });

  it('binds a fresh event to exactly one registration while using its persisted notification ID', async () => {
    fresh();
    const h = serviceHarness({ revokeRegistration: jest.fn() });
    h.devices.recipientsForAlert.mockResolvedValue([
      { principalId: 'user-a', registrationId: 'registration-a' },
      { principalId: 'user-a', registrationId: 'other-device' },
      { principalId: 'other-user', registrationId: 'registration-a' },
    ]);
    await expect(h.service.enqueueNotification({ ...event(), notificationId: 'fresh-inbox-generated-id' })).resolves.toEqual({ queued: 1 });
    expect(h.outbox.enqueueAndSend.mock.calls[0][0].payload).toEqual(expect.objectContaining({ notificationId: 'fresh-inbox-generated-id', dispatchScope: 'restricted-trial' }));
    expect(h.devices.recipientsForAlert).toHaveBeenCalledWith('tenant-a', 'camera-a', expect.any(Date), 'registration-a');
  });

  it.each(['tenantId', 'eventId', 'cameraId'])('refuses a fresh event with another %s', async key => {
    fresh();
    const h = serviceHarness({ revokeRegistration: jest.fn() });
    await expect(h.service.enqueueNotification({ ...event(), [key]: 'other' })).resolves.toEqual({ queued: 0 });
    expect(h.devices.recipientsForAlert).not.toHaveBeenCalled();
  });

  it.each([
    { eventId: '' }, { eventId: '*' }, { expiresAt: '2000-01-01' }, { sessionIdHash: 'invalid' },
    { notificationId: 'preconfigured-notification' }, { principalId: null },
  ])('refuses malformed/expired or nonexact fresh policy %o', async changed => {
    fresh(changed);
    const h = serviceHarness({ revokeRegistration: jest.fn() });
    await expect(h.service.enqueueNotification(event())).resolves.toEqual({ queued: 0 });
    expect(h.outbox.enqueueAndSend).not.toHaveBeenCalled();
  });

  it.each(['', '{}', '{broken', '[]'])('fails closed for unreadable/incomplete fresh policy %s', raw => {
    fresh();
    (readFileSync as jest.Mock).mockReturnValue(raw);
    expect(readMobilePushDispatchScope()).toBeUndefined();
  });

  it.each(['tenantId', 'eventId', 'cameraId', 'registrationId', 'principalId', 'sessionIdHash'])('rejects altered fresh durable %s', key => {
    fresh();
    const value = { ...automaticPayload('restricted-trial'), [key]: 'other' };
    expect(matchesMobilePushDispatchJob(claimedJob(value))).toBe(false);
  });

  it('rechecks fresh policy expiry immediately before provider submission', async () => {
    fresh();
    const h = serviceHarness({ authorization: { revoked: false, allowed: true }, revokeRegistration: jest.fn() });
    h.iam.authorizeAlertPush.mockImplementation(async () => {
      fresh({ expiresAt: new Date(0).toISOString() });
      return { revoked: false, allowed: true };
    });
    const value = automaticPayload('restricted-trial');
    await expect(h.adapter.sendWithJob!(value, claimedJob(value))).rejects.toThrow('before provider');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['ordinary', 'restricted-trial'] as const)('submits %s only through one durable claim, and deduplicates replay', async kind => {
    if (kind === 'ordinary') ordinary(); else fresh();
    const value = automaticPayload(kind);
    const row = { ...queuedJob(), payload: value };
    const h = outboxHarness([row]);
    h.service.registerAdapter(h.adapter);
    await Promise.all([h.service.processDueJobs(), h.service.processDueJobs()]);
    await h.service.processDueJobs();
    expect(h.adapter.sendWithJob).toHaveBeenCalledTimes(1);
    expect(row.attemptCount).toBe(1);
    expect(row.status).toBe('sent');
  });

  it.each(['ordinary', 'restricted-trial'] as const)('rechecks IAM, preferences, final target and finite lease for %s', async kind => {
    if (kind === 'ordinary') ordinary(); else fresh();
    const h = serviceHarness({ authorization: { revoked: false, allowed: true }, revokeRegistration: jest.fn() });
    const value = automaticPayload(kind);
    h.preferences.allowsCriticalAlert.mockResolvedValue(false);
    await expect(h.adapter.sendWithJob!(value, claimedJob(value))).rejects.toThrow('before provider');
    expect(fetch).not.toHaveBeenCalled();
    h.preferences.allowsCriticalAlert.mockResolvedValue(true);
    h.devices.resolveDeliveryTarget.mockResolvedValueOnce({ pushToken: 'old', platform: 'android', principalId: 'user-a', sessionIdHash: trialPolicy().sessionIdHash });
    await expect(h.adapter.sendWithJob!(value, claimedJob(value))).rejects.toThrow('before provider');
    expect(fetch).not.toHaveBeenCalled();
    await expect(h.adapter.sendWithJob!(value, { ...claimedJob(value), claimExpiresAt: new Date(0) })).rejects.toThrow('job identity');
    providerAccepts();
    await expect(h.adapter.sendWithJob!(value, claimedJob(value))).resolves.toEqual({ providerMessageId: 'automatic-ticket' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each(['ordinary', 'restricted-trial'] as const)('blocks revoked sessions, IAM failure and replaced sessions for %s', async kind => {
    if (kind === 'ordinary') ordinary(); else fresh();
    const h = serviceHarness({ authorization: { revoked: true, allowed: false }, revokeRegistration: jest.fn() });
    const value = automaticPayload(kind);
    await expect(h.adapter.sendWithJob!(value, claimedJob(value))).rejects.toThrow('revoked');
    h.iam.authorizeAlertPush.mockRejectedValue(new Error('IAM offline'));
    await expect(h.adapter.sendWithJob!(value, claimedJob(value))).rejects.toThrow('temporarily unavailable');
    h.devices.resolveDeliveryTarget.mockResolvedValue({ pushToken: 'token', platform: 'android', principalId: 'user-a', sessionIdHash: `sha256:${'b'.repeat(64)}` });
    await expect(h.adapter.sendWithJob!(value, claimedJob(value))).rejects.toThrow('no longer authorized');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not widen queued fresh jobs when ordinary mode is later configured', async () => {
    fresh();
    const row = { ...queuedJob(), payload: automaticPayload('restricted-trial') };
    ordinary();
    delete process.env.MOBILE_PUSH_FRESH_EVENT_POLICY_FILE;
    const h = outboxHarness([row]);
    h.service.registerAdapter(h.adapter);
    await expect(h.service.processDueJobs()).resolves.toEqual({ processed: 0 });
    expect(h.adapter.sendWithJob).not.toHaveBeenCalled();
  });

  it.each(['ordinary', 'restricted-trial'] as const)('preserves ambiguous acceptance and expires leases without replay for %s', async kind => {
    if (kind === 'ordinary') ordinary(); else fresh();
    const row = { ...queuedJob(), payload: automaticPayload(kind) };
    const h = outboxHarness([row]);
    (h.adapter.sendWithJob as jest.Mock).mockRejectedValue(new DeliveryProviderError('transport interrupted', { retryable: true, acceptanceIndeterminate: true }));
    h.service.registerAdapter(h.adapter);
    await h.service.processDueJobs();
    await h.service.retryForTenant({ tenantId: 'tenant-a' });
    await h.service.processDueJobs();
    expect(h.adapter.sendWithJob).toHaveBeenCalledTimes(1);
    expect(row.providerAcceptanceState).toBe('indeterminate');
    const leased = { ...claimedJob(automaticPayload(kind)), claimExpiresAt: new Date(0) };
    const restarted = outboxHarness([leased]);
    restarted.service.registerAdapter(restarted.adapter);
    await restarted.service.processDueJobs();
    expect(leased.status).toBe('retry_dead');
    expect(leased.providerAcceptanceState).toBe('indeterminate');
    expect(restarted.adapter.sendWithJob).not.toHaveBeenCalled();
  });
});

function existingNotificationHarness(shared?: { rows: DeliveryJobRecord[]; jobs: ReturnType<typeof outboxModel>; attemptRows: DeliveryJobRecord[]; attempts: ReturnType<typeof outboxModel> }) {
  const rows = shared?.rows ?? [];
  const attemptRows = shared?.attemptRows ?? [];
  const jobs = shared?.jobs ?? outboxModel(rows);
  const attempts = shared?.attempts ?? outboxModel(attemptRows);
  const notification = {
    ...event(), sourceEventId: 'event-a', sourceEventType: 'alerts.alert.created', sourceDomain: 'alerts',
    resourceType: 'alert', resourceId: 'event-a', occurredAt: new Date(Date.now() - 1_000), expiresAt: new Date(Date.now() + 60_000),
  };
  const notifications = { findOne: jest.fn(async () => notification) };
  const target = { pushToken: 'ExpoPushToken[fixture_token_123456]', platform: 'android', principalId: 'user-a', sessionIdHash: trialPolicy().sessionIdHash };
  const devices = {
    recipientsForAlert: jest.fn(async () => [{ registrationId: 'registration-a', principalId: 'user-a' }]),
    resolveDeliveryTarget: jest.fn(async () => target as typeof target | null),
    revokeRegistration: jest.fn(async () => undefined),
  };
  const iam = { authorizeAlertPush: jest.fn(async () => ({ revoked: false, allowed: true })) };
  const config = { get: (key: string) => process.env[key] };
  const policy = readMobilePushTrialPolicy()!;
  const outbox = new DeliveryOutboxService(jobs as never, attempts as never, { automaticDrain: false, trialPolicy: policy });
  const push = new MobilePushDeliveryService(config as never, devices as never, iam as never, outbox, { allowsCriticalAlert: async () => true } as never);
  return { owner: { policy, notifications, jobs, attempts, devices, push, outbox }, rows, jobs, attemptRows, attempts, notification, notifications, target, devices, iam, outbox };
}
