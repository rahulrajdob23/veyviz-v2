import assert from 'node:assert/strict';
import test from 'node:test';
import { HEALTH_SCHEMA_VERSION } from '@veyviz/contracts';
import type { Connection } from 'mongoose';
import type { BillingService } from '../billing.service';
import { BillingClock } from '../domain/billing-clock';
import {
  BILLING_SWEEP_STALE_AFTER_SECONDS,
  IntegrationHubHealthController,
} from './integration-hub-health.controller';

const FIXED = Date.parse('2026-09-01T00:00:00.000Z');

/** A connected Mongo, so the existing required ping check passes and does not mask these. */
function liveConnection(): Connection {
  return { readyState: 1, db: { command: async () => ({ ok: 1 }) } } as unknown as Connection;
}

function controller(lastSweepAt: Date | null, environment = 'staging') {
  const billing = { lastSuccessfulSweepAt: lastSweepAt } as unknown as BillingService;
  return new IntegrationHubHealthController(
    liveConnection(),
    billing,
    new BillingClock(environment, () => FIXED),
    20,
  );
}

/**
 * AWAITS INSIDE THE TRY, and it has to. The synchronous version returned the promise and restored
 * the environment in its `finally` before the probe reached `paymentModeCheck()` — which now sits
 * after an `await this.mongoCheck()`, so it read the restored environment and every sandbox case
 * silently read `pass`. Caught by the move; recorded because it is the same shape as a test that
 * cannot fail, arrived at from the other direction.
 */
async function withEnv<T>(
  env: Record<string, string | undefined>,
  run: () => Promise<T>,
): Promise<T> {
  const previous = Object.entries(env).map(([key]) => [key, process.env[key]] as const);
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return await run();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('all three probes answer with the shared schema version and no tenant data', async () => {
  const health = controller(new Date(FIXED));
  for (const response of [health.live(), await health.ready(), await health.deep()]) {
    assert.equal(response.schemaVersion, HEALTH_SCHEMA_VERSION);
    assert.equal(response.serviceId, 'integration-hub');
    assert.equal(response.tenantSafety.tenantDataExposed, false);
    assert.equal(response.externalContractSafety.internalTokensExposed, false);
    assert.ok(response.checks.length > 0);
  }
});

test('a cell settling money through the sandbox says so on its own probe', async () => {
  // "Visible in the product" is guard 3 of pack 13 § 10. Nobody should ever be unsure which mode
  // they are looking at, and an operator should not have to open a values file to find out.
  const response = await withEnv(
    { PAYMENT_PROVIDER_MODE: 'sandbox', BILLING_ENVIRONMENT: 'staging' },
    () => controller(new Date(FIXED)).ready(),
  );
  const check = response.checks.find((c) => c.name === 'integration-hub.payment-provider-mode');
  assert.equal(check?.status, 'warn');
  assert.equal(check?.reasonCode, 'integration-hub-sandbox-settlement-active');
  assert.equal(response.status, 'warn');
});

test('a live provider reads pass, and the probe never names key material', async () => {
  const response = await withEnv(
    { PAYMENT_PROVIDER_MODE: undefined, BILLING_ENVIRONMENT: 'prod' },
    () => controller(new Date(FIXED)).ready(),
  );
  const check = response.checks.find((c) => c.name === 'integration-hub.payment-provider-mode');
  assert.equal(check?.status, 'pass');
  assert.equal(check?.metadata?.provider, 'razorpay');
  assert.equal(response.status, 'pass');
  assert.ok(!JSON.stringify(response).includes('SECRET'));
});

test('a billing clock that has stopped is visible on the deep probe, and only there', async () => {
  // Pack 13 § 4. Without this the failure is invisible by every other signal: the pods are up, the
  // RPC answers, and nobody's subscription moves.
  const stale = new Date(FIXED - (BILLING_SWEEP_STALE_AFTER_SECONDS + 1) * 1000);
  const deep = await withEnv(
    { PAYMENT_PROVIDER_MODE: undefined, BILLING_ENVIRONMENT: 'prod' },
    () => controller(stale, 'prod').deep(),
  );
  const check = deep.checks.find((c) => c.name === 'integration-hub.reconciliation-sweep');
  assert.equal(check?.status, 'fail');
  assert.equal(check?.criticality, 'required');
  assert.equal(deep.status, 'fail', 'a required fail must aggregate to fail');

  // Readiness must NOT carry it: a stalled sweep is not a reason to take the pod out of service
  // and lose the RPC surface that would let anyone fix it.
  const ready = await withEnv(
    { PAYMENT_PROVIDER_MODE: undefined, BILLING_ENVIRONMENT: 'prod' },
    () => controller(stale, 'prod').ready(),
  );
  assert.equal(ready.status, 'pass');
  assert.equal(
    ready.checks.find((c) => c.name === 'integration-hub.reconciliation-sweep'),
    undefined,
  );
});

test('a pod that has not swept yet warns rather than failing', async () => {
  const deep = await withEnv(
    { PAYMENT_PROVIDER_MODE: undefined, BILLING_ENVIRONMENT: 'prod' },
    () => controller(null, 'prod').deep(),
  );
  const check = deep.checks.find((c) => c.name === 'integration-hub.reconciliation-sweep');
  assert.equal(check?.status, 'warn');
  assert.equal(check?.reasonCode, 'integration-hub-sweep-never-run-in-this-process');
  assert.equal(deep.status, 'warn', 'a restarting pod must not restart-loop a healthy cell');
});

test('a fresh sweep reads pass', async () => {
  const deep = await withEnv(
    { PAYMENT_PROVIDER_MODE: undefined, BILLING_ENVIRONMENT: 'prod' },
    () => controller(new Date(FIXED - 60_000), 'prod').deep(),
  );
  assert.equal(
    deep.checks.find((c) => c.name === 'integration-hub.reconciliation-sweep')?.status,
    'pass',
  );
  assert.equal(deep.status, 'pass');
});
