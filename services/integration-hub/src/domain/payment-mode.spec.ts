import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BILLING_ENVIRONMENT_ENV_KEY,
  PAYMENT_PROVIDER_MODE_ENV_KEY,
  SANDBOX_ENVIRONMENTS,
  resolveBillingEnvironment,
  resolvePaymentProviderMode,
} from './payment-mode';

/**
 * GUARD 1 of pack 13 § 10's three. The sandbox adapter settles an INR 0 payment as paid, so the
 * one thing that must never happen is it running anywhere but a sandbox environment.
 */

test('the sandbox environment list is exactly staging', () => {
  // The list is the single edit that turns this guard off. It has to fail a test rather than pass
  // a review: `['staging', 'prod']` is a one-word change that would otherwise look like a config
  // tweak and would let a live cell mint activations for free.
  assert.deepEqual([...SANDBOX_ENVIRONMENTS], ['staging']);
});

test('sandbox mode boots in staging and refuses everywhere else', () => {
  const staging = resolvePaymentProviderMode({
    [PAYMENT_PROVIDER_MODE_ENV_KEY]: 'sandbox',
    [BILLING_ENVIRONMENT_ENV_KEY]: 'staging',
  });
  assert.equal(staging, 'sandbox');

  // `prod` is what every non-staging Helm profile sets `global.environment` to today.
  for (const environment of ['prod', 'production', 'veyviz-staging', 'STAGING', '']) {
    assert.throws(
      () =>
        resolvePaymentProviderMode({
          [PAYMENT_PROVIDER_MODE_ENV_KEY]: 'sandbox',
          [BILLING_ENVIRONMENT_ENV_KEY]: environment,
        }),
      /refused in environment/,
      `sandbox must be refused in '${environment}'`,
    );
  }
});

test('an unset environment name refuses sandbox rather than assuming one', () => {
  // The situation this guard exists for is a chart that forgot to set the variable. Defaulting to
  // anything at all answers the question the operator failed to answer.
  assert.throws(
    () => resolvePaymentProviderMode({ [PAYMENT_PROVIDER_MODE_ENV_KEY]: 'sandbox' }),
    /refused in environment 'unset'/,
  );
  assert.equal(resolveBillingEnvironment({}), 'unset');
  assert.ok(
    !(SANDBOX_ENVIRONMENTS as readonly string[]).includes('unset'),
    'the unset sentinel must never be a sandbox environment',
  );
});

test('a forgotten provider mode falls back to a live provider, never to sandbox', () => {
  // The failure mode of a missing setting has to be "no free payments", not "free payments".
  assert.equal(resolvePaymentProviderMode({}), 'razorpay');
  assert.equal(
    resolvePaymentProviderMode({ [BILLING_ENVIRONMENT_ENV_KEY]: 'staging' }),
    'razorpay',
  );
});

test('an unknown provider mode throws instead of being coerced', () => {
  assert.throws(
    () => resolvePaymentProviderMode({ [PAYMENT_PROVIDER_MODE_ENV_KEY]: 'stripe' }),
    /is not a known payment provider mode/,
  );
});
