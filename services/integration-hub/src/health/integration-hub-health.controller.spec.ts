import assert from 'node:assert/strict';
import test from 'node:test';
import type { Connection } from 'mongoose';
import type { BillingService } from '../billing.service';
import { BillingClock } from '../domain/billing-clock';
import { IntegrationHubHealthController } from './integration-hub-health.controller';

type PingBehaviour = 'ok' | 'reject' | 'hang';

/**
 * A fake mongoose connection. `readyState` gates the fast pre-check; `ping` decides how the
 * bounded `{ ping: 1 }` command resolves. 'hang' never settles, which is what exercises the
 * timeout branch — the controller is built with a 20ms deadline so the test is fast.
 */
function controller(readyState: number | undefined, ping: PingBehaviour = 'ok') {
  const db = {
    command: () => {
      if (ping === 'ok') return Promise.resolve({ ok: 1 });
      if (ping === 'reject') return Promise.reject(new Error('connection reset by peer'));
      return new Promise(() => {}); // hang: never settles
    },
  };
  // The billing dependencies are inert for these cases: a fresh sweep and a fixed clock, so the
  // billing checks never decide the aggregate status the Mongo cases below are asserting.
  const billing = { lastSuccessfulSweepAt: new Date() } as unknown as BillingService;
  return new IntegrationHubHealthController(
    { readyState, db } as unknown as Connection,
    billing,
    new BillingClock('prod', () => Date.now()),
    20,
  );
}

const CONNECTED = 1;
const DISCONNECTED = 0;

test('liveness answers pass without consulting the authority at all', () => {
  // `readyState: undefined` stands in for "no connection object to ask". Liveness must still
  // answer, because it reports whether this process is running, not whether Mongo is up.
  const body = controller(undefined).live();

  assert.equal(body.serviceId, 'integration-hub');
  assert.equal(body.kind, 'live');
  assert.equal(body.status, 'pass');
  assert.equal(body.tenantSafety.probeMode, 'none');
  assert.deepEqual(
    body.checks.map((check) => check.name),
    ['integration-hub.live'],
  );
});

for (const kind of ['ready', 'deep'] as const) {
  test(`${kind} reports the Mongo authority connected when the ping answers`, async () => {
    const body = await controller(CONNECTED, 'ok')[kind]();

    assert.equal(body.kind, kind);
    assert.equal(body.status, 'pass');
    const mongo = body.checks.find((check) => check.name === 'integration-hub.mongo-authority');
    assert.equal(mongo?.status, 'pass');
    assert.equal(mongo?.reasonCode, 'integration-hub-mongo-connected');
    assert.equal(mongo?.criticality, 'required');
  });

  // RCA class 2, the whole reason this check exists: an unreachable authority must surface as
  // `fail`, not as a pass with a missing check.
  //
  // MUTATION PROOF: change `mongoCheck` to `status: 'pass'` unconditionally, or drop
  // `criticality: 'required'` to `'optional'`, and this goes red.
  test(`${kind} reports a disconnected authority (readyState != 1) as fail`, async () => {
    const body = await controller(DISCONNECTED, 'ok')[kind]();

    assert.equal(body.status, 'fail');
    const mongo = body.checks.find((check) => check.name === 'integration-hub.mongo-authority');
    assert.equal(mongo?.status, 'fail');
    assert.equal(mongo?.reasonCode, 'integration-hub-mongo-not-connected');
  });

  // P2-4: the stale-readyState case. readyState says 1, but the server does not answer. A probe
  // that only read readyState would report HEALTHY here — the exact window the ping closes.
  //
  // MUTATION PROOF: delete the `await this.pingMongo()` call (return pass on readyState===1 alone)
  // and both this and the timeout case below go red.
  test(`${kind} reports fail when the ping is rejected though readyState is 1`, async () => {
    const body = await controller(CONNECTED, 'reject')[kind]();

    assert.equal(body.status, 'fail');
    const mongo = body.checks.find((check) => check.name === 'integration-hub.mongo-authority');
    assert.equal(mongo?.status, 'fail');
    assert.equal(mongo?.reasonCode, 'integration-hub-mongo-not-connected');
    assert.equal(mongo?.metadata?.provider, 'unreachable');
  });

  test(`${kind} reports fail when the ping never answers within the deadline`, async () => {
    const body = await controller(CONNECTED, 'hang')[kind]();

    assert.equal(body.status, 'fail');
    const mongo = body.checks.find((check) => check.name === 'integration-hub.mongo-authority');
    assert.equal(mongo?.status, 'fail');
    assert.equal(mongo?.reasonCode, 'integration-hub-mongo-not-connected');
    assert.equal(mongo?.metadata?.provider, 'unreachable');
  });

  test(`${kind} reads metadata only and claims no tenant visibility`, async () => {
    const body = await controller(CONNECTED, 'ok')[kind]();

    assert.equal(body.tenantSafety.probeMode, 'metadata-only');
    assert.equal(body.tenantSafety.tenantDataExposed, false);
    assert.equal(body.tenantSafety.tenantAuthorizationBypassed, false);
    assert.equal(body.tenantSafety.crossTenantVisibilityClaimed, false);
    assert.equal(body.externalContractSafety.serviceClientSecretsExposed, false);
    assert.equal(body.externalContractSafety.internalTokensExposed, false);
  });
}

// Deep is at least as strict as ready: for every ping behaviour, they return the same aggregate
// status. This pins the "keep deep at least as strict as ready" rule so a future divergence trips.
for (const ping of ['ok', 'reject', 'hang'] as const) {
  test(`deep is at least as strict as ready for ping=${ping}`, async () => {
    const ready = await controller(CONNECTED, ping).ready();
    const deep = await controller(CONNECTED, ping).deep();
    assert.equal(deep.status, ready.status);
    if (ping !== 'ok') assert.equal(deep.status, 'fail');
  });
}

// The payload the boot proof pins, asserted here too so a shape change fails in the fast suite
// rather than only in the container run.
test('every probe carries the shared health schema version and an ISO timestamp', async () => {
  for (const body of [
    controller(CONNECTED).live(),
    await controller(CONNECTED).ready(),
    await controller(CONNECTED).deep(),
  ]) {
    assert.equal(body.schemaVersion, 'veyviz.health.v1');
    assert.ok(!Number.isNaN(Date.parse(body.checkedAt)));
    assert.ok(body.durationMs >= 0);
  }
});

test('the controller answers exactly the three shared health commands', () => {
  assert.deepEqual(
    [...IntegrationHubHealthController.healthCommands],
    ['health.live', 'health.ready', 'health.deep'],
  );
});
