import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AlertFactConsumerService } from './alert-fact-consumer.service';
import { DeliveryOutboxService } from './delivery-outbox.service';
import { MobileNotificationInboxService } from './mobile-notification-inbox.service';
import { MobilePushDeliveryService } from './mobile-push-delivery.service';

const envKeys = ['MOBILE_PUSH_ENABLED', 'MOBILE_PUSH_PROVIDER_MODE', 'MOBILE_PUSH_DISPATCH_SCOPE',
  'MOBILE_PUSH_TRIAL_POLICY_FILE', 'MOBILE_PUSH_FRESH_EVENT_POLICY_FILE'] as const;
const now = new Date('2026-10-16T10:00:00.000Z');
const registration = 'sha256:' + 'a'.repeat(64);
const otherRegistration = 'sha256:' + 'b'.repeat(64);
const session = 'sha256:' + 'c'.repeat(64);
let directory: string;
let previous: Record<string, string | undefined>;

beforeEach(() => {
  previous = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
  for (const key of envKeys) delete process.env[key];
  process.env.MOBILE_PUSH_ENABLED = 'true';
  process.env.MOBILE_PUSH_PROVIDER_MODE = 'expo';
  directory = mkdtempSync(join(tmpdir(), 'veyviz-fresh-alert-push-'));
  jest.useFakeTimers();
  jest.setSystemTime(now);
  jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Provider calls are outside enqueue integration'));
});

afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
  rmSync(directory, { recursive: true, force: true });
  for (const key of envKeys) {
    if (previous[key] === undefined) delete process.env[key];
    else process.env[key] = previous[key];
  }
});

function freshPolicy(overrides: Record<string, unknown> = {}) {
  return { tenantId: 'tenant-a', eventId: 'new-alert', cameraId: 'camera-a', registrationId: registration,
    principalId: 'principal-a', sessionIdHash: session, expiresAt: '2026-10-16T10:10:00.000Z', ...overrides };
}

function configureFresh(policy: unknown = freshPolicy()) {
  process.env.MOBILE_PUSH_DISPATCH_SCOPE = 'restricted-trial';
  const file = join(directory, 'fresh-event-policy.json');
  writeFileSync(file, JSON.stringify(policy), { mode: 0o600 });
  process.env.MOBILE_PUSH_FRESH_EVENT_POLICY_FILE = file;
}

function harness(preference = true, severity = 'high') {
  const persistedNotifications: Record<string, unknown>[] = [];
  const findOneAndUpdate = jest.fn((_query: unknown, update: { $setOnInsert: Record<string, unknown> }) => ({
    exec: async () => {
      persistedNotifications.push(update.$setOnInsert);
      return update.$setOnInsert;
    },
  }));
  const inbox = new MobileNotificationInboxService({ findOneAndUpdate } as never, {} as never);
  let jobOrdinal = 0;
  const create = jest.fn(async (row: Record<string, unknown>) => ({ _id: `job-${++jobOrdinal}`, ...row }));
  const jobs = { findOne: jest.fn(() => ({ exec: async () => null })), create };
  // Keep the actual automatic-drain default. Fake timers hold scheduling at the
  // persistence boundary; provider/claim behavior has its own adapter/outbox specs.
  const outbox = new DeliveryOutboxService(jobs as never, {} as never);
  const recipientsForAlert = jest.fn().mockResolvedValue([
    { registrationId: registration, principalId: 'principal-a' },
    { registrationId: otherRegistration, principalId: 'principal-b' },
  ]);
  const resolveDeliveryTarget = jest.fn(async (input: { registrationId: string }) => ({
    principalId: input.registrationId === registration ? 'principal-a' : 'principal-b',
    sessionIdHash: session, platform: 'android', pushToken: 'ExpoPushToken[synthetic-integration-only]',
  }));
  const push = new MobilePushDeliveryService(
    { get: (key: string) => process.env[key] } as never,
    { recipientsForAlert, resolveDeliveryTarget } as never,
    { authorizeAlertPush: jest.fn() } as never,
    outbox,
    { allowsCriticalAlert: jest.fn().mockResolvedValue(preference) } as never,
  );
  const sendSubscriberSystem = jest.fn(async (_owner: string, command: string) => {
    if (command === 'alerts.notification-facts.claim') return [{ claimId: 'claim-new', claimToken: 'synthetic-claim',
      tenantId: 'tenant-a', aggregateId: 'new-alert', payload: { alertId: 'new-alert', cameraId: 'camera-a',
        severity, occurredAt: '2026-10-16T09:59:00.000Z' } }];
    if (command === 'reports.notification-facts.claim') return [];
    return { acknowledged: true };
  });
  const consumer = new AlertFactConsumerService({ sendSubscriberSystem } as never, inbox, push);
  return { consumer, create, persistedNotifications, recipientsForAlert, resolveDeliveryTarget, sendSubscriberSystem };
}

async function consume(h: ReturnType<typeof harness>) {
  await expect(h.consumer.consumeDue(now)).resolves.toEqual({ claimed: 1, acknowledged: 1, failed: 0 });
  expect(h.persistedNotifications).toHaveLength(1);
  expect(h.persistedNotifications[0].notificationId).toMatch(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
  expect(h.sendSubscriberSystem).toHaveBeenCalledWith('alerts', 'alerts.notification-facts.ack', expect.objectContaining({ tenantId: 'tenant-a', claimId: 'claim-new' }));
  expect(globalThis.fetch).not.toHaveBeenCalled();
}

describe('fresh Alerts inbox to automatic push enqueue', () => {
  it('binds a newly generated inbox notification to the one authorized fresh-event trial registration', async () => {
    const policy = freshPolicy();
    expect(policy).not.toHaveProperty('notificationId');
    configureFresh(policy);
    const h = harness();
    await consume(h);
    expect(h.recipientsForAlert).toHaveBeenCalledWith('tenant-a', 'camera-a', expect.any(Date), registration);
    expect(h.create).toHaveBeenCalledTimes(1);
    expect(h.create.mock.calls[0][0]).toEqual(expect.objectContaining({ tenantId: 'tenant-a', sourceId: 'new-alert',
      channel: 'push', provider: 'expo', payload: expect.objectContaining({ notificationId: h.persistedNotifications[0].notificationId,
        dispatchScope: 'restricted-trial', registrationId: registration, principalId: 'principal-a', sessionIdHash: session }) }));
    expect(jest.getTimerCount()).toBeGreaterThan(0);
  });

  it.each(['high', 'critical'])('fans out an ordinary %s alert without a preknown notification or policy file', async severity => {
    process.env.MOBILE_PUSH_DISPATCH_SCOPE = 'ordinary';
    const h = harness(true, severity);
    await consume(h);
    expect(h.create).toHaveBeenCalledTimes(2);
    expect(h.resolveDeliveryTarget).toHaveBeenCalledTimes(2);
    for (const [row] of h.create.mock.calls) expect(row.payload).toEqual(expect.objectContaining({
      notificationId: h.persistedNotifications[0].notificationId, eventId: 'new-alert', dispatchScope: 'ordinary', sessionIdHash: session,
    }));
    expect(h.create.mock.calls.map(([row]) => (row.payload as Record<string, unknown>).principalId).sort()).toEqual(['principal-a', 'principal-b']);
  });

  it.each(['low', 'medium'])('keeps a %s alert in the inbox without sending push', async severity => {
    process.env.MOBILE_PUSH_DISPATCH_SCOPE = 'ordinary';
    const h = harness(true, severity);
    await consume(h);
    expect(h.persistedNotifications[0].severity).toBe(severity);
    expect(h.recipientsForAlert).not.toHaveBeenCalled();
    expect(h.create).not.toHaveBeenCalled();
  });

  it.each([{ tenantId: 'other' }, { eventId: 'other' }, { cameraId: 'other' }])('projects but does not enqueue a fresh event outside trial scope %j', async mismatch => {
    configureFresh(freshPolicy(mismatch));
    const h = harness();
    await consume(h);
    expect(h.create).not.toHaveBeenCalled();
    expect(h.recipientsForAlert).not.toHaveBeenCalled();
  });

  it.each(['absent-scope', 'missing-fresh-policy', 'expired-policy', 'malformed-policy', 'legacy-policy-in-ordinary', 'legacy-notification-mismatch', 'extra-notification-id'])('refuses policy fallback for %s', async mode => {
    if (mode === 'missing-fresh-policy') process.env.MOBILE_PUSH_DISPATCH_SCOPE = 'restricted-trial';
    if (mode === 'expired-policy') configureFresh(freshPolicy({ expiresAt: now.toISOString() }));
    if (mode === 'extra-notification-id') configureFresh(freshPolicy({ notificationId: 'not-a-fresh-policy' }));
    if (mode === 'malformed-policy') {
      configureFresh();
      writeFileSync(process.env.MOBILE_PUSH_FRESH_EVENT_POLICY_FILE!, '{', { mode: 0o600 });
    }
    if (mode === 'legacy-notification-mismatch') {
      const file = join(directory, 'legacy-policy.json');
      writeFileSync(file, JSON.stringify({ ...freshPolicy(), notificationId: 'existing-notification-only' }), { mode: 0o600 });
      process.env.MOBILE_PUSH_TRIAL_POLICY_FILE = file;
    }
    if (mode === 'legacy-policy-in-ordinary') {
      process.env.MOBILE_PUSH_DISPATCH_SCOPE = 'ordinary';
      process.env.MOBILE_PUSH_TRIAL_POLICY_FILE = join(directory, 'configured-but-unreadable-policy.json');
    }
    const h = harness();
    await consume(h);
    expect(h.create).not.toHaveBeenCalled();
  });

  it.each(['no-send', 'preference-off'])('keeps automatic enqueue closed for %s', async mode => {
    process.env.MOBILE_PUSH_DISPATCH_SCOPE = 'ordinary';
    if (mode === 'no-send') process.env.MOBILE_PUSH_PROVIDER_MODE = 'no-send';
    const h = harness(mode !== 'preference-off');
    await consume(h);
    expect(h.create).not.toHaveBeenCalled();
  });
});
