import assert from 'node:assert/strict';
import test from 'node:test';
import { SandboxPaymentProvider } from './adapters/sandbox-payment-provider';
import { createPaymentProvider } from './integration-hub.module';

/**
 * The adapter is selected ONCE, in this factory. These cases are the difference between "the
 * sandbox exists" and "the sandbox is what this process will actually use", and they are asserted
 * against the factory the module wires rather than against `resolvePaymentProviderMode` alone.
 */

test('staging with sandbox mode gets the sandbox adapter', () => {
  const provider = createPaymentProvider({
    PAYMENT_PROVIDER_MODE: 'sandbox',
    BILLING_ENVIRONMENT: 'staging',
    BILLING_SANDBOX_WEBHOOK_SECRET: 'staging-only-signing-key',
  });
  assert.ok(provider instanceof SandboxPaymentProvider);
});

test('sandbox mode without a signing key refuses to build an adapter', () => {
  assert.throws(
    () =>
      createPaymentProvider({
        PAYMENT_PROVIDER_MODE: 'sandbox',
        BILLING_ENVIRONMENT: 'staging',
      }),
    /requires a signing key/,
  );
});

test('sandbox mode outside a sandbox environment never reaches adapter construction', () => {
  assert.throws(
    () =>
      createPaymentProvider({
        PAYMENT_PROVIDER_MODE: 'sandbox',
        BILLING_ENVIRONMENT: 'prod',
        BILLING_SANDBOX_WEBHOOK_SECRET: 'staging-only-signing-key',
      }),
    /refused in environment 'prod'/,
  );
});

test('a live provider mode throws rather than falling back to something that accepts events', () => {
  // Razorpay and PhonePe are separate work items. A stub that accepted events would be an adapter
  // that settles unsigned money, which is worse than a cell that will not start.
  for (const mode of ['razorpay', 'phonepe']) {
    assert.throws(
      () => createPaymentProvider({ PAYMENT_PROVIDER_MODE: mode, BILLING_ENVIRONMENT: 'prod' }),
      /has no adapter yet/,
      `${mode} must refuse rather than stub`,
    );
  }
});
