import assert from 'node:assert/strict';
import test from 'node:test';
import type { RecurringPaymentEvent } from '@veyviz/shared/dist/domain/integration-providers';
import {
  SANDBOX_EVENT_ID_HEADER,
  SANDBOX_REPLAY_WINDOW_SECONDS,
  SANDBOX_SIGNATURE_HEADER,
  SANDBOX_TIMESTAMP_HEADER,
  SandboxPaymentProvider,
} from './sandbox-payment-provider';

const NOW = new Date('2026-09-01T00:00:00.000Z');

const EVENT: RecurringPaymentEvent = {
  kind: 'subscription_renewed',
  tenantId: 't1',
  subscriptionId: 's1',
  providerSubscriptionRef: 'sandbox_sub_s1',
  providerPaymentRef: 'sandbox_pay_1',
  amountMinor: 0,
  currency: 'INR',
  periodStartsAt: '2026-09-01T00:00:00.000Z',
  periodEndsAt: '2026-10-01T00:00:00.000Z',
};

function provider() {
  return new SandboxPaymentProvider('staging-only-signing-key');
}

test('an adapter with no signing key refuses to exist', () => {
  // An HMAC over an empty key verifies anything anyone sends, which is the same as not verifying.
  for (const key of ['', '   ']) {
    assert.throws(() => new SandboxPaymentProvider(key), /requires a signing key/);
  }
});

test('an emitted event verifies through the same code a real provider event would', () => {
  const sandbox = provider();
  const signed = sandbox.emit(EVENT, NOW, 'evt_1');
  const verified = sandbox.verifySignedWebhook(signed.rawBody, signed.headers, NOW);

  assert.equal(verified.ok, true);
  if (!verified.ok) return;
  assert.deepEqual(verified.event, EVENT);
  assert.equal(verified.providerEventId, 'evt_1');
});

test('a tampered body is refused', () => {
  const sandbox = provider();
  const signed = sandbox.emit(EVENT, NOW, 'evt_1');
  const tampered = Buffer.from(JSON.stringify({ ...EVENT, amountMinor: 999_00 }), 'utf8');

  const verified = sandbox.verifySignedWebhook(tampered, signed.headers, NOW);
  assert.equal(verified.ok, false);
  if (verified.ok) return;
  assert.match(verified.reason, /signature does not verify/);
});

test('the event id is inside the signed material, so it cannot be rewritten', () => {
  // Without this the whole idempotency story collapses: one genuine, correctly signed payment can
  // be re-presented under any number of fresh ids, each one passing the inbox's uniqueness check.
  const sandbox = provider();
  const signed = sandbox.emit(EVENT, NOW, 'evt_1');
  const rekeyed = { ...signed.headers, [SANDBOX_EVENT_ID_HEADER]: 'evt_2' };

  const verified = sandbox.verifySignedWebhook(signed.rawBody, rekeyed, NOW);
  assert.equal(verified.ok, false);
});

test('the timestamp is inside the signed material, so an old event cannot be re-dated', () => {
  const sandbox = provider();
  const signed = sandbox.emit(EVENT, NOW, 'evt_1');
  const later = new Date(NOW.getTime() + 3_600_000);
  const redated = {
    ...signed.headers,
    [SANDBOX_TIMESTAMP_HEADER]: Math.floor(later.getTime() / 1000).toString(),
  };

  const verified = sandbox.verifySignedWebhook(signed.rawBody, redated, later);
  assert.equal(verified.ok, false, 'rewriting the timestamp must break the signature');
});

test('a genuinely signed event outside the replay window is refused', () => {
  const sandbox = provider();
  const signed = sandbox.emit(EVENT, NOW, 'evt_1');
  const wellInside = new Date(NOW.getTime() + (SANDBOX_REPLAY_WINDOW_SECONDS - 1) * 1000);
  const outside = new Date(NOW.getTime() + (SANDBOX_REPLAY_WINDOW_SECONDS + 1) * 1000);

  assert.equal(sandbox.verifySignedWebhook(signed.rawBody, signed.headers, wellInside).ok, true);
  const stale = sandbox.verifySignedWebhook(signed.rawBody, signed.headers, outside);
  assert.equal(stale.ok, false);
  if (!stale.ok) assert.match(stale.reason, /replay window/);
});

test('a signature from a different key is refused', () => {
  const signed = provider().emit(EVENT, NOW, 'evt_1');
  const other = new SandboxPaymentProvider('a-different-key');
  assert.equal(other.verifySignedWebhook(signed.rawBody, signed.headers, NOW).ok, false);
});

test('a missing header is refused rather than throwing', () => {
  const sandbox = provider();
  const signed = sandbox.emit(EVENT, NOW, 'evt_1');
  for (const header of [
    SANDBOX_SIGNATURE_HEADER,
    SANDBOX_TIMESTAMP_HEADER,
    SANDBOX_EVENT_ID_HEADER,
  ]) {
    const headers = { ...signed.headers };
    delete headers[header];
    const verified = sandbox.verifySignedWebhook(signed.rawBody, headers, NOW);
    assert.equal(verified.ok, false, `missing ${header} must refuse`);
  }
});

test('a short signature is refused rather than crashing timingSafeEqual', () => {
  // `timingSafeEqual` throws on a length mismatch, and a throw here becomes a 500 rather than a
  // recorded refusal — which is the class-2 shape the contract's own comment warns about.
  const sandbox = provider();
  const signed = sandbox.emit(EVENT, NOW, 'evt_1');
  const short = { ...signed.headers, [SANDBOX_SIGNATURE_HEADER]: 'ab' };
  assert.equal(sandbox.verifySignedWebhook(signed.rawBody, short, NOW).ok, false);
});

test('headers are matched case-insensitively, as HTTP delivers them', () => {
  const sandbox = provider();
  const signed = sandbox.emit(EVENT, NOW, 'evt_1');
  const upper = Object.fromEntries(
    Object.entries(signed.headers).map(([key, value]) => [key.toUpperCase(), value]),
  );
  assert.equal(sandbox.verifySignedWebhook(signed.rawBody, upper, NOW).ok, true);
});

test('the sandbox settles zero, and it is a recorded amount rather than an absent one', () => {
  // Pack 13 § 10: sandbox writes REAL ledger rows with `isTest: true` and `amountMinor: 0`, so the
  // activation rule ("no activation without a recorded payment") is unchanged and untouched.
  const signed = provider().emit(EVENT, NOW, 'evt_1');
  const body = JSON.parse(Buffer.from(signed.rawBody).toString('utf8'));
  assert.equal(body.amountMinor, 0);
  assert.equal(body.currency, 'INR');
});

test('the provider is unreachable until a snapshot is set, and can be made unreachable again', () => {
  // This is what makes pack 13 § 14's reconciliation drill runnable at all.
  const sandbox = provider();
  assert.rejects(() => sandbox.getSubscription({ providerSubscriptionRef: 'sandbox_sub_s1' }));

  sandbox.setSubscriptionSnapshot({
    providerSubscriptionRef: 'sandbox_sub_s1',
    mandateState: 'active',
    status: 'active',
    live: true,
    currentPeriodEndsAt: '2026-10-01T00:00:00.000Z',
    lastPaymentAmountMinor: 0,
    currency: 'INR',
  });
  assert.doesNotReject(() =>
    sandbox.getSubscription({ providerSubscriptionRef: 'sandbox_sub_s1' }),
  );

  sandbox.forgetSubscriptionSnapshot('sandbox_sub_s1');
  assert.rejects(() => sandbox.getSubscription({ providerSubscriptionRef: 'sandbox_sub_s1' }));
});
