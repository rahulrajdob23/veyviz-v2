import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Logger } from '@nestjs/common';
import { ClientProxyFactory, type ClientProxy } from '@nestjs/microservices';
import { Observable } from 'rxjs';
import { IAM_INTERNAL_COMMANDS } from '@veyviz/contracts';
import { IAM_PROVISIONER_COMMANDS, type IdentityProvisionRequest } from './identity-provisioner';
import {
  IamIdentityProvisioner,
  TENANT_REALM_ROLES,
  evidenceRefsFrom,
} from './iam-identity-provisioner';
import {
  TENANCY_DETAIL_CODES,
  TENANCY_OPERATION_ERROR_CODES,
  TenancyStepError,
  safeEvidenceRefs,
} from './tenant-operation.engine';

const REQUEST: IdentityProvisionRequest = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  slug: 'acme-corp',
  displayName: 'Acme Corp',
  planId: 'premium-shared',
  entitlementRevision: 3,
};

/**
 * Module-scoped rather than instance fields, and that is not a style choice: `createClient()` runs
 * inside the base constructor, which is BEFORE a subclass's field initializers, so a `clients = 0`
 * field would be reset to zero straight after the constructor counted the first one — and the
 * reconnect test would then pass no matter what the adapter did.
 */
let respond: (command: string, message: Record<string, unknown>) => unknown = () => ({});
let sent: { command: string; message: Record<string, unknown> }[] = [];
let clientsCreated = 0;

class StubbedProvisioner extends IamIdentityProvisioner {
  protected override createClient(): ClientProxy {
    clientsCreated += 1;
    return {
      send: (pattern: { cmd: string }, message: Record<string, unknown>) =>
        new Observable((subscriber) => {
          sent.push({ command: pattern.cmd, message });
          try {
            subscriber.next(respond(pattern.cmd, message));
            subscriber.complete();
          } catch (error) {
            subscriber.error(error);
          }
        }),
      close: async () => undefined,
    } as unknown as ClientProxy;
  }
}

function provisioner(responder: (command: string, message: Record<string, unknown>) => unknown) {
  process.env.IAM_INTERNAL_SERVICE_TOKEN = 'iam-token';
  delete process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE;
  respond = responder;
  sent = [];
  clientsCreated = 0;
  return new StubbedProvisioner();
}

function restoreEnv(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

test('constructs the IAM client from the configured host and port', async () => {
  const originalHost = process.env.IAM_SERVICE_HOST;
  const originalPort = process.env.IAM_SERVICE_PORT;
  const originalNodeEnv = process.env.NODE_ENV;
  const originalCreate = ClientProxyFactory.create;
  const calls: unknown[] = [];

  process.env.IAM_SERVICE_HOST = 'iam-alt-cell.internal';
  process.env.IAM_SERVICE_PORT = '17429';
  process.env.NODE_ENV = 'test';
  (ClientProxyFactory as unknown as { create: (options: unknown) => ClientProxy }).create = (
    options,
  ) => {
    calls.push(options);
    return {
      send: () => new Observable(() => undefined),
      close: async () => undefined,
    } as unknown as ClientProxy;
  };

  try {
    const adapter = new IamIdentityProvisioner();
    assert.equal(calls.length, 1);
    const options = calls[0] as { options?: { host?: string; port?: number } };
    assert.equal(options.options?.host, 'iam-alt-cell.internal');
    assert.equal(options.options?.port, 17429);
    await adapter.onModuleDestroy();
  } finally {
    (ClientProxyFactory as unknown as { create: typeof originalCreate }).create = originalCreate;
    restoreEnv('IAM_SERVICE_HOST', originalHost);
    restoreEnv('IAM_SERVICE_PORT', originalPort);
    restoreEnv('NODE_ENV', originalNodeEnv);
  }
});

/** The converge shape IAM answers with, reduced to the fields this adapter reads. */
function converged(...resources: string[]) {
  return {
    success: true,
    realm: REQUEST.slug,
    results: resources.map((resource) => ({ resource, outcome: 'created' })),
  };
}

async function stepErrorFrom(run: () => Promise<unknown>): Promise<TenancyStepError> {
  try {
    await run();
  } catch (error) {
    assert.ok(
      error instanceof TenancyStepError,
      `expected a TenancyStepError, got ${String(error)}`,
    );
    return error;
  }
  throw new assert.AssertionError({ message: 'expected the call to reject, it resolved' });
}

test('provision-identity sends the three live IAM commands against the realm, which is the slug', async () => {
  const adapter = provisioner(() => converged('realm:acme-corp'));

  await adapter.ensureRealm(REQUEST);
  await adapter.ensureClients(REQUEST);
  await adapter.ensureRealmRoles(REQUEST);

  assert.deepEqual(
    sent.map((entry) => entry.command),
    [
      IAM_PROVISIONER_COMMANDS.ensureRealm,
      IAM_PROVISIONER_COMMANDS.ensureClients,
      IAM_PROVISIONER_COMMANDS.ensureRealmRoles,
    ],
  );
  for (const entry of sent) {
    // The realm, never the aggregate id: Keycloak has no idea what a tenant UUID is, and IAM reads
    // the realm off the envelope tenantId.
    assert.equal(entry.message.tenantId, 'acme-corp');
    assert.equal(entry.message.internalToken, 'iam-token');
  }
  assert.deepEqual(sent[0].message.body, { displayName: 'Acme Corp' });
  assert.deepEqual(sent[2].message.body, { roles: [...TENANT_REALM_ROLES] });
});

test('customer ensure-clients follows the strict default-off native sign-in policy', async () => {
  const original = process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED;
  try {
    for (const value of [undefined, 'false', 'TRUE', 'true']) {
      restoreEnv('MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED', value);
      const native = 'client:hub-mobile-native-direct';
      const adapter = provisioner(() => value === 'true'
        ? converged(native, `${native}/protocol-mappers`, `${native}/default-client-scopes`, `${native}/optional-client-scopes`)
        : converged('client:hub-web'));
      await adapter.ensureClients(REQUEST);
      assert.deepEqual(sent[0].message.body, { nativeCredentialLoginEnabled: value === 'true' });
      assert.equal(sent[0].message.tenantId, REQUEST.slug);
      await adapter.onModuleDestroy();
    }
  } finally {
    restoreEnv('MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED', original);
  }
});


test('native-enabled customer creation refuses success missing any required native completion receipt', async () => {
  const previous = process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED;
  const native = 'client:hub-mobile-native-direct';
  const required = [native, `${native}/protocol-mappers`, `${native}/default-client-scopes`, `${native}/optional-client-scopes`];
  process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED = 'true';
  try {
    for (const resources of [[], ['client:hub-web'], ...required.map((omitted) => required.filter((resource) => resource !== omitted))]) {
      const adapter = provisioner(() => converged(...resources));
      try {
        const error = await stepErrorFrom(() => adapter.ensureClients(REQUEST));
        assert.equal(error.code, TENANCY_OPERATION_ERROR_CODES.identityConvergeFailed);
        assert.equal(error.detailSafe, TENANCY_DETAIL_CODES.iamConvergeIncomplete);
        assert.equal(error.retryable, true);
      } finally {
        await adapter.onModuleDestroy();
      }
    }
  } finally {
    restoreEnv('MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED', previous);
  }
});

test('native-enabled customer creation accepts completed resources without creation-only receipts', async () => {
  const previous = process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED;
  const native = 'client:hub-mobile-native-direct';
  const required = [native, `${native}/protocol-mappers`, `${native}/default-client-scopes`, `${native}/optional-client-scopes`];
  process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED = 'true';
  try {
    for (const outcome of ['created', 'converged', 'unchanged']) {
      const adapter = provisioner(() => ({
        success: true,
        realm: REQUEST.slug,
        results: required.map((resource) => ({ resource, outcome })),
      }));
      try {
        await adapter.ensureClients(REQUEST);
        assert.equal(sent[0].message.tenantId, REQUEST.slug);
        assert.deepEqual(sent[0].message.body, { nativeCredentialLoginEnabled: true });
      } finally {
        await adapter.onModuleDestroy();
      }
    }
  } finally {
    restoreEnv('MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED', previous);
  }
});

/* ---------------------------------------------------------------------------------------------
 * TOKEN RESOLUTION.
 *
 * CORRECTED, LOUDLY. The test here used to assert the opposite of what it now asserts: that a
 * missing token throws a RAW error, "deliberately NOT a TenancyStepError". That reasoning was half
 * right and half wrong. Right: an empty token must never go on the wire, because IAM answers 403
 * and this adapter reads a 403 as terminal, so every tenant would fail naming the wrong cause.
 * Wrong: a raw throw reaches the engine as `tenancy_unexpected_step_error`, the code for "nobody
 * knows" — so a broken secret mount on THIS pod still reported the wrong cause, just a vaguer one,
 * and sent the on-call to inspect an IAM that was perfectly healthy. The requirement was never
 * "escape the taxonomy", it was "do not be classified as an IAM refusal". A code of its own does
 * both.
 * ------------------------------------------------------------------------------------------- */

test('a token this pod does not have fails closed, inside the failure taxonomy', async () => {
  const adapter = provisioner(() => converged('realm:acme-corp'));
  delete process.env.IAM_INTERNAL_SERVICE_TOKEN;

  const error = await stepErrorFrom(() => adapter.ensureRealm(REQUEST));

  assert.equal(error.code, TENANCY_OPERATION_ERROR_CODES.identityTokenUnavailable);
  assert.equal(error.detailSafe, TENANCY_DETAIL_CODES.iamTokenUnavailable);
  // Retryable: a remounted secret fixes this without a redeploy, and the detail code survives onto
  // the exhausted record either way, so retrying is never the quiet option here.
  assert.equal(error.retryable, true);
  // Not `tenancy_unexpected_step_error`, which is what a raw throw from `readIamToken` used to
  // become. TypeScript will not let that be asserted as an inequality — the two literals do not
  // overlap — which is itself the strongest statement available that the codes are distinct.
  assert.deepEqual(sent, [], 'nothing may go on the wire without a token');
  process.env.IAM_INTERNAL_SERVICE_TOKEN = 'iam-token';
});

/**
 * A CONFIGURED SOURCE THAT FAILS IS AN ERROR, NOT A CUE TO TRY SOMETHING ELSE.
 *
 * Both cases below are exactly the state a broken CSI mount is in DURING A ROTATION, with a stale
 * value still sitting in the environment beside it. Falling back would either fail every tenant
 * while naming the wrong cause, or — worse — keep working on the old credential so the rotation
 * looked successful while nothing had rotated.
 *
 * MUTATION PROOF: restore the `|| process.env.IAM_INTERNAL_SERVICE_TOKEN` fallback in
 * `readIamToken` and both of these go green-by-accident: the adapter sends `stale-env-token`.
 */
test('a configured token file that is missing or empty never falls back to the environment', async () => {
  const emptyFile = join(mkdtempSync(join(tmpdir(), 'tenancy-token-')), 'token');
  writeFileSync(emptyFile, '   \n');

  for (const path of [join(tmpdir(), 'tenancy-token-does-not-exist', 'token'), emptyFile]) {
    const adapter = provisioner(() => converged('realm:acme-corp'));
    process.env.IAM_INTERNAL_SERVICE_TOKEN = 'stale-env-token';
    process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE = path;

    const error = await stepErrorFrom(() => adapter.ensureRealm(REQUEST));

    assert.equal(error.code, TENANCY_OPERATION_ERROR_CODES.identityTokenUnavailable);
    assert.equal(error.retryable, true);
    assert.deepEqual(sent, [], `${path} must fail before client.send()`);
  }

  delete process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE;
  process.env.IAM_INTERNAL_SERVICE_TOKEN = 'iam-token';
});

test('a configured token file that IS readable outranks the environment value', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'tenancy-token-')), 'token');
  writeFileSync(path, 'mounted-token\n');
  const adapter = provisioner(() => converged('realm:acme-corp'));
  process.env.IAM_INTERNAL_SERVICE_TOKEN = 'stale-env-token';
  process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE = path;

  await adapter.ensureRealm(REQUEST);

  assert.equal(sent[0].message.internalToken, 'mounted-token');
  delete process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE;
  process.env.IAM_INTERNAL_SERVICE_TOKEN = 'iam-token';
});

/* ---------------------------------------------------------------------------------------------
 * Failure classification. The engine acts on `retryable`, so getting these backwards is the whole
 * difference between a tenant that finishes on the next attempt and one stranded on a human.
 * ------------------------------------------------------------------------------------------- */

test('an unreachable IAM is RETRYABLE, after one reconnect', async () => {
  const adapter = provisioner(() => {
    throw Object.assign(new Error('connect ECONNREFUSED 10.0.0.9:7013'), {
      code: 'ECONNREFUSED',
    });
  });

  const error = await stepErrorFrom(() => adapter.ensureRealm(REQUEST));

  assert.equal(error.code, TENANCY_OPERATION_ERROR_CODES.upstreamUnavailable);
  assert.equal(error.detailSafe, TENANCY_DETAIL_CODES.iamUnreachable);
  assert.equal(error.retryable, true);
  // One reconnect, not a retry budget: a Nest TCP client whose socket died stays dead for every
  // later send, so without the recreate the engine's own retries would never reach IAM again.
  assert.equal(clientsCreated, 2);
  assert.equal(sent.length, 2);
});

test('a dead socket that comes back on the reconnect is not reported as a failure', async () => {
  let attempts = 0;
  const adapter = provisioner(() => {
    attempts += 1;
    if (attempts === 1) throw new Error('socket disconnected before secure TLS connection');
    return converged('realm:acme-corp');
  });

  const result = await adapter.ensureRealm(REQUEST);

  assert.deepEqual(result.evidenceRefs, ['realm:acme-corp']);
  assert.equal(clientsCreated, 2);
});

test('an IAM that read the request and refused it is TERMINAL', async () => {
  for (const rejection of [
    // Both ends run HttpRpcExceptionFilter, so an IAM BadRequestException crosses the wire as a
    // plain object with a status on it — there is no getStatus() on this side of a TCP hop.
    { status: 400, statusCode: 400, message: 'displayName is required' },
    { statusCode: 403, message: 'invalid internal token for iam service' },
    { response: { statusCode: 409, code: 'realm_conflict' } },
  ]) {
    const adapter = provisioner(() => {
      throw rejection;
    });

    const error = await stepErrorFrom(() => adapter.ensureRealm(REQUEST));

    assert.equal(
      error.code,
      TENANCY_OPERATION_ERROR_CODES.upstreamRejected,
      `${JSON.stringify(rejection)} is a refusal, not an outage`,
    );
    assert.equal(error.detailSafe, TENANCY_DETAIL_CODES.iamRejectedRequest);
    assert.equal(error.retryable, false);
    // A refusal is not a transport fault, so it must not burn a reconnect either.
    assert.equal(clientsCreated, 1);
  }
});

test('a 5xx from IAM stays retryable rather than being read as a refusal', async () => {
  const adapter = provisioner(() => {
    throw { status: 500, message: 'Internal server error' };
  });

  const error = await stepErrorFrom(() => adapter.ensureRealm(REQUEST));

  assert.equal(error.code, TENANCY_OPERATION_ERROR_CODES.upstreamUnavailable);
  assert.equal(error.retryable, true);
});

// The converge started and did not finish. Retryable because every command on this seam is a
// converge by contract, so the retry re-drives exactly the resources that are still wrong — and
// because the alternative reading (terminal) strands a half-built realm on an operator.
test('a converge IAM could not finish is retryable and never reported as evidence', async () => {
  const adapter = provisioner(() => ({
    success: false,
    realm: 'acme-corp',
    results: [{ resource: 'realm:acme-corp', outcome: 'created' }],
    failedResource: 'client:hub-web',
    reason: 'client_write_failed_502',
  }));

  const error = await stepErrorFrom(() => adapter.ensureClients(REQUEST));

  assert.equal(error.code, TENANCY_OPERATION_ERROR_CODES.identityConvergeFailed);
  assert.equal(error.detailSafe, TENANCY_DETAIL_CODES.iamConvergeIncomplete);
  assert.equal(error.retryable, true);
});

/**
 * A CONFIGURATION GAP IS NOT AN INCOMPLETE CONVERGE, and collapsing the two is what made a missing
 * ConfigMap key a permanently FAILED customer.
 *
 * Every `success: false` used to become a retryable `identityConvergeFailed`, so a cell that had
 * simply never been given `TENANCY_SERVICE_HOST` — the state of every cell today — spent all eight
 * attempts on it and then recorded `tenancy_attempts_exhausted`. That is `FAILED`, and the engine's
 * claim query never selects `FAILED`, so the deploy that supplied the key moved nothing and recovery
 * needed a hand-written database mutation. These two codes are in `CONFIGURATION_BLOCKED_CODES`
 * instead, so the operation PARKS: no attempt spent, re-driven every 30 s, recovered by the deploy
 * alone. Exactly what `placementCellUnconfigured` already does one step earlier.
 *
 * MUTATION PROOF: delete the `configurationBlocker` branch in `converge` and both rows go red as
 * retryable `identityConvergeFailed`.
 */
test('IAM reporting an unconfigured entitlement authority parks instead of burning the budget', async () => {
  const cases: Array<[string, string]> = [
    [
      'entitlement_snapshot_reader_unconfigured',
      TENANCY_DETAIL_CODES.iamEntitlementReaderNotConfigured,
    ],
    [
      'entitlement_plan_catalogue_unconfigured',
      TENANCY_DETAIL_CODES.iamEntitlementPlanCatalogueNotConfigured,
    ],
  ];

  for (const [reason, detailSafe] of cases) {
    const adapter = provisioner(() => ({
      success: false,
      realm: 'acme-corp',
      results: [],
      reason,
    }));

    const error = await stepErrorFrom(() => adapter.bootstrapTenantRoles(REQUEST, false));

    assert.equal(error.code, TENANCY_OPERATION_ERROR_CODES.identityEntitlementUnconfigured, reason);
    assert.equal(error.detailSafe, detailSafe, reason);
    // Terminal for the ATTEMPT. The engine reads the CODE, not this flag, to decide the park; a
    // retryable error would be recorded as a failure and re-driven into the attempt budget.
    assert.equal(error.retryable, false, reason);
  }
});

// A reason this build does not know keeps the OLD disposition, so a version skew that invents a
// reason code is retried rather than parked forever on a fault no deploy fixes. Fail toward the
// budget, not toward the park — the park is the one disposition that spends nothing and re-runs for
// ever, and a code that parks and CANNOT be fixed by configuration parks for ever.
test('an IAM refusal reason this build does not know is still a retryable converge failure', async () => {
  const adapter = provisioner(() => ({
    success: false,
    realm: 'acme-corp',
    results: [],
    reason: 'entitlement_something_invented_later',
  }));

  const error = await stepErrorFrom(() => adapter.bootstrapTenantRoles(REQUEST, false));

  assert.equal(error.code, TENANCY_OPERATION_ERROR_CODES.identityConvergeFailed);
  assert.equal(error.retryable, true);
});

/**
 * THE WORST FAILURE THIS SEAM HAD, and it looked like a pass.
 *
 * The adapter used to refuse exactly one reply — `success === false` — and return SUCCESS for every
 * other value. So `undefined`, `null`, `[]`, `{}`, `{ success: 'true' }` and a converge for somebody
 * else's realm all came back as "identity provisioned". The engine recorded the step SUCCEEDED, the
 * saga walked on, and the tenant reached ACTIVE with no realm, no clients and no roles — a customer
 * invited into a login that does not exist. Nothing ever retried it, because nothing thought
 * anything had failed.
 *
 * Every case below must therefore be a RETRYABLE step error, which is the disposition this adapter
 * already documents for an answer it does not recognise.
 *
 * MUTATION PROOF: change `convergeRejection`'s `success !== true` back to `success === false` and
 * the six rows that carry no `success: false` go red.
 */
test('an IAM reply this adapter cannot read as a completed converge is never a pass', async () => {
  const cases: Array<[string, unknown, string]> = [
    ['undefined', undefined, TENANCY_DETAIL_CODES.iamConvergeMalformed],
    ['null', null, TENANCY_DETAIL_CODES.iamConvergeMalformed],
    ['an array', [], TENANCY_DETAIL_CODES.iamConvergeMalformed],
    ['an empty object', {}, TENANCY_DETAIL_CODES.iamConvergeMalformed],
    ['a string', 'ok', TENANCY_DETAIL_CODES.iamConvergeMalformed],
    // The string 'true' is not `true`. A JSON round trip through a proxy that stringifies values
    // is exactly how this arrives, and `!== false` waved it through.
    [
      'success as the string "true"',
      { success: 'true', realm: REQUEST.slug, results: [] },
      TENANCY_DETAIL_CODES.iamConvergeMalformed,
    ],
    ['no realm', { success: true, results: [] }, TENANCY_DETAIL_CODES.iamConvergeMalformed],
    // Somebody else's tenant. A converge that succeeded against the wrong realm is not this
    // tenant's evidence, and recording it would attach another tenant's realm to this timeline.
    [
      'another realm',
      { success: true, realm: 'other-tenant', results: [] },
      TENANCY_DETAIL_CODES.iamConvergeRealmMismatch,
    ],
    [
      'results that are not a list',
      { success: true, realm: REQUEST.slug, results: { 'realm:acme-corp': 'created' } },
      TENANCY_DETAIL_CODES.iamConvergeMalformed,
    ],
    [
      'a result entry that is not a resource/outcome pair',
      { success: true, realm: REQUEST.slug, results: ['realm:acme-corp'] },
      TENANCY_DETAIL_CODES.iamConvergeMalformed,
    ],
    [
      'a result entry with no resource',
      { success: true, realm: REQUEST.slug, results: [{ outcome: 'created' }] },
      TENANCY_DETAIL_CODES.iamConvergeMalformed,
    ],
    // A fourth outcome is a version skew between the two services, not a new kind of success.
    [
      'an outcome IAM does not define',
      {
        success: true,
        realm: REQUEST.slug,
        results: [{ resource: 'realm:acme-corp', outcome: 'skipped' }],
      },
      TENANCY_DETAIL_CODES.iamConvergeMalformed,
    ],
  ];

  for (const [label, reply, detail] of cases) {
    const adapter = provisioner(() => reply);

    const error = await stepErrorFrom(() => adapter.ensureRealm(REQUEST));

    assert.equal(error.code, TENANCY_OPERATION_ERROR_CODES.identityConvergeFailed, label);
    assert.equal(error.detailSafe, detail, label);
    assert.equal(error.retryable, true, `${label} must be retryable, never a recorded success`);
  }
});

/**
 * `foreign` IS A FOURTH OUTCOME THIS ADAPTER CAN READ, and until now nothing said so.
 *
 * IAM reports it for a role that exists carrying no `entitlementRevision` stamp — evidence that IAM
 * did not author it — and declines to overwrite rather than clobbering a legacy or hand-edited role.
 * That is a COMPLETED converge with zero writes, so it is not the malformed branch.
 *
 * MUTATION PROOF: delete `FOREIGN_OUTCOME` from `CONVERGE_OUTCOMES` and this goes red — the repair
 * would then read a legitimate reply as a version skew and retry a converge that already finished
 * correctly, eight times, before failing a customer whose grant was never in question. That mutation
 * survived the previous round because no test in this file had ever sent the word.
 */
test('a repair accepts a declined foreign role as a completed converge', async () => {
  const adapter = provisioner(() => ({
    success: true,
    realm: REQUEST.slug,
    results: [
      { resource: 'role:prod.admin', outcome: 'foreign' },
      { resource: 'role:prod.viewer', outcome: 'converged' },
    ],
  }));

  const result = await adapter.bootstrapTenantRoles(REQUEST, true);

  assert.deepEqual(result.evidenceRefs, ['role:prod.admin', 'role:prod.viewer']);
});

/**
 * THE SAME REPLY, ON A CREATE, IS A COLLISION — and this is the half the decline could not decide.
 *
 * A create mints the realm two steps earlier in the same saga, so a role already sitting in it
 * belongs to a PREVIOUS occupant of this slug: reused after an incomplete purge, or a legacy realm
 * enrolled into the catalog. `ensureRealm` cannot have cleared it, because these roles live in IAM's
 * own `iam_roles` collection and the Keycloak provisioner never touches it. Completing the saga would
 * report a brand-new customer ACTIVE while their administrator inherits a stranger's grant — measured
 * at 171 keys on the one such realm this cell has.
 *
 * TERMINAL, and that is the point of giving it a code of its own rather than reusing the converge
 * failure: the collision is a fact about the realm, so eight retries find it eight times and only
 * delay the operator learning why. They fix it by purging the old realm or choosing another slug.
 *
 * PER ENTRY, not per reply: one declined role is enough, because a create whose `prod.admin` was
 * declined and whose `prod.viewer` was written has still handed half the realm away.
 *
 * MUTATION PROOF: default `acceptForeignRoles` to `true` in `converge`, or move the check outside the
 * per-entry loop so it only fires when EVERY role is foreign, and this goes red.
 */
test('a create refuses a foreign role terminally, naming the collision', async () => {
  const adapter = provisioner(() => ({
    success: true,
    realm: REQUEST.slug,
    results: [
      { resource: 'role:prod.admin', outcome: 'foreign' },
      { resource: 'role:prod.viewer', outcome: 'created' },
    ],
  }));

  const error = await stepErrorFrom(() => adapter.bootstrapTenantRoles(REQUEST, false));

  assert.equal(error.code, TENANCY_OPERATION_ERROR_CODES.upstreamRejected);
  assert.equal(error.detailSafe, TENANCY_DETAIL_CODES.iamRoleForeign);
  assert.equal(error.retryable, false, 'the role is there; retrying finds it there');
});

/**
 * THE PERMISSION IS NOT INHERITED BY THE THREE REALM-STRUCTURE CONVERGES.
 *
 * `ensureRealm`, `ensureClients` and `ensureRealmRoles` have no reason to meet a `foreign` outcome —
 * they converge Keycloak, not `iam_roles` — so if one ever reports it, something is answering for a
 * command nobody thinks it serves. The default is refusal, which is why `acceptForeignRoles` is
 * defaulted `false` on `converge` rather than threaded through every caller.
 *
 * MUTATION PROOF: change that default to `true` and this goes red.
 */
test('a realm-structure converge refuses a foreign outcome, whatever the bootstrap allows', async () => {
  const adapter = provisioner(() => ({
    success: true,
    realm: REQUEST.slug,
    results: [{ resource: 'realm:acme-corp', outcome: 'foreign' }],
  }));

  const error = await stepErrorFrom(() => adapter.ensureRealm(REQUEST));

  assert.equal(error.detailSafe, TENANCY_DETAIL_CODES.iamRoleForeign);
});

/**
 * CORRECTED TEST. This used to assert the opposite — that `ACME-CORP` "still matches the slug" —
 * and it blessed the very fold that made this check unable to do its job.
 *
 * The fold was justified as tolerance for a slug grammar that might one day admit an uppercase
 * letter. No honest reply needs it: IAM canonicalises the realm before echoing it (`assertRealm`)
 * and `TENANT_SLUG_PATTERN` refuses to store a slug in any other form. What it DID admit is a
 * reply about a realm we did not ask about — including one that only "matches" through a Unicode
 * case mapping — being recorded as this tenant's identity evidence. The saga then walks on toward
 * ACTIVE while the realm people must log into does not exist.
 *
 * Retryable, never a recorded success: if IAM is echoing a realm we did not ask for, the right
 * answer is to ask again, not to write down that it worked.
 *
 * MUTATION PROOF: put `.trim().toLowerCase()` back on either side of the comparison and all three
 * rows go green as successes.
 */
test('a realm echoed back in any other spelling is a mismatch, never a success', async () => {
  const cases: Array<[string, IdentityProvisionRequest, string]> = [
    ['uppercase', REQUEST, REQUEST.slug.toUpperCase()],
    ['surrounding whitespace', REQUEST, `  ${REQUEST.slug}  `],
    // U+212A KELVIN SIGN. `'K'.toLowerCase()` is `'k'`, so a case fold made this equal to
    // `kgf-studio` — a realm name Keycloak would hold as a DIFFERENT realm from the one we asked
    // for. This is the case a fold cannot be made safe against.
    ['a Unicode case mapping', { ...REQUEST, slug: 'kgf-studio' }, 'Kgf-studio'],
  ];

  for (const [label, request, realm] of cases) {
    const adapter = provisioner(() => ({
      success: true,
      realm,
      results: [{ resource: `realm:${request.slug}`, outcome: 'unchanged' }],
    }));

    const error = await stepErrorFrom(() => adapter.ensureRealm(request));

    assert.equal(error.code, TENANCY_OPERATION_ERROR_CODES.identityConvergeFailed, label);
    assert.equal(error.detailSafe, TENANCY_DETAIL_CODES.iamConvergeRealmMismatch, label);
    assert.equal(error.retryable, true, `${label} must be retryable, never a recorded success`);
  }
});

// The exact echo — the only one IAM ever sends — still passes, so the rule above did not simply
// break the happy path.
test('the realm IAM was asked for, echoed exactly, converges', async () => {
  const adapter = provisioner(() => ({
    success: true,
    realm: REQUEST.slug,
    results: [{ resource: 'realm:acme-corp', outcome: 'unchanged' }],
  }));

  const result = await adapter.ensureRealm(REQUEST);

  assert.deepEqual(result.evidenceRefs, ['realm:acme-corp']);
});

/* ---------------------------------------------------------------------------------------------
 * `iam.tenant.bootstrap-roles` is served by IAM as of `mtp/l2-iam-bootstrap`. What is pinned here
 * is that a build calling a command the other side has NOT shipped can never read as a pass.
 * ------------------------------------------------------------------------------------------- */

test('the bootstrap command name is taken from the shared constant, not re-spelled here', () => {
  assert.equal(
    IAM_PROVISIONER_COMMANDS.bootstrapTenantRoles,
    IAM_INTERNAL_COMMANDS.tenantBootstrapRoles,
  );

  // The line above is true by construction once the import is in place, and that is the point —
  // this is what stops it being true by coincidence. A literal in the source is how the two sides
  // drifted before: each held its own spelling, so a rename in one went unnoticed until a live
  // call found no handler.
  // `scripts/run-tests.mjs` compiles these specs to `<pkg>/.tmp/test-dist`, so `__dirname` is the
  // build output and the source sits two levels up. Read the SOURCE: the compiled JS inlines the
  // imported constant, so a literal and an import look identical there.
  const source = readFileSync(
    join(__dirname, '..', '..', 'src', 'identity-provisioner.ts'),
    'utf8',
  );
  const literals = source.match(/(['"])iam\.tenant\.bootstrap-roles\1/g) ?? [];

  assert.deepEqual(literals, [], 'identity-provisioner.ts must not spell the command name itself');
});

test('bootstrap-iam-roles against a command IAM does not serve fails loudly, with its own code', async () => {
  const adapter = provisioner(() => {
    // Nest's ServerTCP answers an unregistered pattern with this exact sentence, and rejects with
    // the bare string — not an Error and not a status — which is why the classifier reads all three.
    throw 'There is no matching message handler defined in the remote service.';
  });

  const error = await stepErrorFrom(() => adapter.bootstrapTenantRoles(REQUEST, false));

  assert.equal(error.code, TENANCY_OPERATION_ERROR_CODES.identityCommandUnserved);
  assert.equal(error.detailSafe, TENANCY_DETAIL_CODES.iamCommandNotServed);
  // Terminal: no amount of retrying registers a handler, and eight attempts would only delay the
  // operator being told that this build calls a command the other side has not shipped.
  assert.equal(error.retryable, false);
  assert.equal(sent[0].command, IAM_PROVISIONER_COMMANDS.bootstrapTenantRoles);
});

/**
 * A REAL OUTAGE MUST NOT BE READ AS A MISSING HANDLER.
 *
 * Nest's `ServerTCP` rejects an unregistered pattern with that bare sentence and nothing else — no
 * Error, no status. So the sentence ARRIVING WITH A STATUS is a different animal: an IAM 500 whose
 * body relays it, or a proxy echoing an upstream message. Matching on the text alone turned a
 * transient into terminal `tenancy_identity_command_unserved` and failed the tenant permanently,
 * with a code that tells the operator to go and ship a handler that is already shipped.
 *
 * MUTATION PROOF: drop the `status === undefined` guard in `toStepError` and the 500 row goes red.
 */
test('a 5xx that quotes the no-handler sentence stays retryable', async () => {
  for (const [label, rejection, expected] of [
    [
      'the bare Nest string',
      'There is no matching message handler defined in the remote service.',
      {
        code: TENANCY_OPERATION_ERROR_CODES.identityCommandUnserved,
        detail: TENANCY_DETAIL_CODES.iamCommandNotServed,
        retryable: false,
      },
    ],
    [
      'a 500 that relays the same sentence',
      {
        status: 500,
        message: 'There is no matching message handler defined in the remote service.',
      },
      {
        code: TENANCY_OPERATION_ERROR_CODES.upstreamUnavailable,
        detail: TENANCY_DETAIL_CODES.iamUnreachable,
        retryable: true,
      },
    ],
    [
      'a 503 that relays the same sentence',
      {
        response: {
          statusCode: 503,
          message: 'There is no matching message handler defined in the remote service.',
        },
      },
      {
        code: TENANCY_OPERATION_ERROR_CODES.upstreamUnavailable,
        detail: TENANCY_DETAIL_CODES.iamUnreachable,
        retryable: true,
      },
    ],
  ] as Array<[string, unknown, { code: string; detail: string; retryable: boolean }]>) {
    const adapter = provisioner(() => {
      throw rejection;
    });

    const error = await stepErrorFrom(() => adapter.bootstrapTenantRoles(REQUEST, false));

    assert.equal(error.code, expected.code, label);
    assert.equal(error.detailSafe, expected.detail, label);
    assert.equal(error.retryable, expected.retryable, label);
  }
});

test('the bootstrap request carries the entitlement snapshot and no caller-supplied role list', async () => {
  const adapter = provisioner(() => converged('role:tenant-admin'));

  await adapter.bootstrapTenantRoles(REQUEST, false);

  assert.deepEqual(sent[0].message.body, {
    tenantAggregateId: REQUEST.tenantId,
    planId: 'premium-shared',
    entitlementRevision: 3,
  });
  // The permission sets are DERIVED by IAM from the snapshot. A caller-supplied role or permission
  // list would put the entitlement decision in tenancy and in IAM at once and make the saga a
  // privilege-granting path (contract request l1-2, semantics 1).
  const body = sent[0].message.body as Record<string, unknown>;
  for (const forbidden of ['roles', 'permissions', 'permissionIds', 'bindings']) {
    assert.equal(
      Object.prototype.hasOwnProperty.call(body, forbidden),
      false,
      `bootstrap-roles must not carry ${forbidden}`,
    );
  }
});

// The engine re-runs a step whose worker died mid-flight, so the second run is the normal case, not
// an edge case. A cached "already tried" verdict, or any per-instance memoisation, would turn the
// second run into a silent pass over a bootstrap that never happened.
test('re-running a partially complete bootstrap fails again; it never converts to a pass', async () => {
  const adapter = provisioner(() => {
    throw 'There is no matching message handler defined in the remote service.';
  });

  const first = await stepErrorFrom(() => adapter.bootstrapTenantRoles(REQUEST, false));
  const second = await stepErrorFrom(() => adapter.bootstrapTenantRoles(REQUEST, false));

  assert.equal(first.code, TENANCY_OPERATION_ERROR_CODES.identityCommandUnserved);
  assert.equal(second.code, first.code);
  assert.equal(second.retryable, false);
  assert.equal(
    sent.length,
    2,
    'the second run must reach IAM, not answer from a remembered result',
  );
});

/* ------------------------------------------------------------------------------------------- */

/**
 * CORRECTED TEST. It used to assert that `client:hub-web/protocol-mappers` was DROPPED, on the
 * grounds that the engine's grammar had no slash in it and is all-or-nothing.
 *
 * That was the wrong half to fix. Client sub-resources are real IAM evidence — they are reported
 * separately from the client precisely so a report can say the client landed and its mappers did
 * not — and dropping them silently deleted the only proof that mappers and client scopes ever
 * converged, from exactly the timeline an operator reads when a provision goes wrong. The grammar
 * now covers the forms IAM actually emits, in ONE place both this filter and the engine test
 * against, so every legitimate reference survives both.
 *
 * MUTATION PROOF: narrow `TENANCY_EVIDENCE_REF_PATTERN` back to a single lowercase value class and
 * the sub-resource and `role:Admin` rows disappear from the first assertion.
 */
test('every reference IAM legitimately reports survives both filters', () => {
  const refs = evidenceRefsFrom(
    converged(
      'realm:acme-corp',
      'client:hub-web',
      'client:hub-web/protocol-mappers',
      'client:hub-api/default-client-scopes',
      'client:hub-api/optional-client-scopes',
      'role:admin',
      // IAM's realm-role grammar is `[A-Za-z0-9][A-Za-z0-9._-]{0,63}`, so a capitalised role name
      // is a legal role, not a suspicious string.
      'role:Admin',
    ),
  );

  const expected = [
    'realm:acme-corp',
    'client:hub-web',
    'client:hub-web/protocol-mappers',
    'client:hub-api/default-client-scopes',
    'client:hub-api/optional-client-scopes',
    'role:admin',
    'role:Admin',
  ];
  assert.deepEqual(refs, expected);
  // The engine is the authority and is all-or-nothing: if it disagreed with the filter above about
  // any one of these, the whole list would be replaced by the withheld marker here.
  assert.deepEqual(safeEvidenceRefs(refs), expected);
});

test('a converge that reports no resources yields no evidence rather than an empty claim', () => {
  assert.equal(evidenceRefsFrom({ success: true, results: [] }), undefined);
  assert.equal(evidenceRefsFrom({ success: true }), undefined);
  assert.equal(evidenceRefsFrom('not an object'), undefined);
});

/**
 * ONE FUTURE RESOURCE KIND MUST NOT ERASE ALL THE EVIDENCE.
 *
 * The engine's allowlist is all-or-nothing, so a reference it cannot read replaces the WHOLE list
 * with the withheld marker. Filtering only slashes let `customer:acme` through, and one new resource
 * kind on IAM's side would then have left every provisioning failure with no evidence to diagnose.
 *
 * MUTATION PROOF: put the old `!resource.includes('/')` filter back and this goes red on the first
 * assertion, with `customer:acme` in the list; `safeEvidenceRefs` then withholds all four.
 */
test('resource kinds outside the evidence grammar are dropped, and the valid refs survive', () => {
  const refs = evidenceRefsFrom(
    converged(
      'realm:acme-corp',
      'customer:acme',
      'client:hub-web',
      'scope:x',
      'role:admin',
      'realm:Acme-Corp',
      'realm:',
      // The three client sub-resources are ENUMERATED, not "anything after a slash": a path IAM
      // does not write is not evidence, and traversal-shaped text never reaches a timeline.
      'client:hub-web/whatever',
      'client:hub-web/../../etc/passwd',
      'client:hub-web/protocol-mappers/extra',
    ),
  );

  assert.deepEqual(refs, ['realm:acme-corp', 'client:hub-web', 'role:admin']);
  assert.deepEqual(safeEvidenceRefs(refs), ['realm:acme-corp', 'client:hub-web', 'role:admin']);
});

// ---------------------------------------------------------------------------------------------
// Pack 04: the invitation commands (`delivery/contract-requests/l2-5.md`)
// ---------------------------------------------------------------------------------------------

const ADMIN_EMAIL = 'admin@acme-corp.example';
const ADMIN = { email: ADMIN_EMAIL, role: 'admin', operationId: 'op-1', actorId: 'operator-a' };

/** IAM's `success: false` shape: no exception on the wire, just a body. That is the whole risk. */
function refused(reason: string) {
  return { success: false, degraded: false, reason };
}

/**
 * IAM's `success: true` shape, which is `InvitationView` — it ECHOES the invitation it acted on.
 * The four fields this adapter binds against are all required there; `expiresAt`, `sentAt`,
 * `resendCount` and `userId` are carried too and are deliberately not read.
 */
function dispatched(overrides: Record<string, unknown> = {}) {
  return {
    success: true,
    tenantId: REQUEST.slug,
    email: ADMIN_EMAIL,
    role: 'admin',
    status: 'pending',
    expiresAt: '2026-08-13T00:00:00.000Z',
    sentAt: '2026-08-12T00:00:00.000Z',
    resendCount: 0,
    userId: '99999999-9999-4999-8999-999999999999',
    ...overrides,
  };
}

test('iam.users.invite is sent against the realm, carrying the address, the role and the operation', async () => {
  const adapter = provisioner(() => dispatched());

  const outcome = await adapter.inviteAdministrator(REQUEST, ADMIN);

  assert.deepEqual(outcome, { alreadyAccepted: false });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].command, IAM_PROVISIONER_COMMANDS.inviteUser);
  // The realm on the envelope, never the aggregate id — IAM reads the realm off `tenantId`, and a
  // body that names a tenant is not read at all.
  assert.equal(sent[0].message.tenantId, 'acme-corp');
  assert.equal(sent[0].message.internalToken, 'iam-token');
  assert.deepEqual(sent[0].message.body, {
    email: ADMIN_EMAIL,
    role: 'admin',
    createdByOperationId: 'op-1',
  });
  // ON THE ENVELOPE, NOT IN THE BODY. IAM reads `payload.actorId` for its audit row; a body field
  // by that name is not read at all, so putting it there would be an audit trail that silently
  // records nobody.
  //
  // MUTATION PROOF: pass `invitation.actorId` inside the body object instead and this goes red
  // twice — once here and once on the body assertion above.
  assert.equal(sent[0].message.actorId, 'operator-a');
});

// The three converges are driven by the saga, not by a person, and they carry no actor. The
// asymmetry is deliberate: only the call that mails a human a credential-equivalent link names the
// operator who caused it.
//
// MUTATION PROOF: pass an actor from `converge` and this goes red.
test('the realm converges carry no actorId, because no person drives them', async () => {
  const adapter = provisioner(() => converged('realm:acme-corp'));

  await adapter.ensureRealm(REQUEST);
  await adapter.ensureClients(REQUEST);

  for (const entry of sent) {
    assert.equal(Object.prototype.hasOwnProperty.call(entry.message, 'actorId'), false);
  }
});

// `l2-5.md`: the human already set their password, so re-sending would be a credential reset. A
// success for the saga, and a DIFFERENT success — nothing was mailed.
//
// MUTATION PROOF: return `{ alreadyAccepted: false }` for this reason and this goes red.
test('invitation_already_accepted resolves as a success that mailed nothing', async () => {
  const adapter = provisioner(() => refused('invitation_already_accepted'));

  assert.deepEqual(await adapter.inviteAdministrator(REQUEST, ADMIN), { alreadyAccepted: true });
});

/**
 * EVERY refusal reason `l2-5.md` documents, and the disposition each one has to get.
 *
 * A table rather than prose, because a `success: false` body is NOT an exception: an unmapped
 * reason sails past `toStepError` and reads as a dispatched invitation. Getting one row wrong is
 * either a tenant stranded on a retry budget it cannot spend, or an operator told to wait for an
 * email that will never arrive.
 *
 * MUTATION PROOF: flip `retryable` on any single row of `INVITATION_DISPOSITIONS` and exactly that
 * case goes red.
 */
const INVITATION_REPLY_TABLE: Array<[string, string, string, boolean]> = [
  ['invitation_resend_limit', 'incomplete', TENANCY_DETAIL_CODES.invitationResendLimit, true],
  ['invitation_state_changed', 'incomplete', TENANCY_DETAIL_CODES.invitationSendIncomplete, true],
  [
    'invitation_revocation_incomplete',
    'incomplete',
    TENANCY_DETAIL_CODES.invitationSendIncomplete,
    true,
  ],
  ['invitation_account_missing', 'incomplete', TENANCY_DETAIL_CODES.invitationSendIncomplete, true],
  [
    'invitation_binding_check_failed',
    'incomplete',
    TENANCY_DETAIL_CODES.invitationSendIncomplete,
    true,
  ],
  // The dynamic family: the HTTP status is part of the reason string, so it is matched by prefix.
  [
    'keycloak_actions_email_failed_500',
    'incomplete',
    TENANCY_DETAIL_CODES.invitationSendIncomplete,
    true,
  ],
  [
    'keycloak_actions_email_error',
    'incomplete',
    TENANCY_DETAIL_CODES.invitationSendIncomplete,
    true,
  ],
  // Terminal, and the defect is on THIS side of the wire.
  ['invitation_invalid_email', 'rejected', TENANCY_DETAIL_CODES.invitationRequestInvalid, false],
  ['invitation_invalid_role', 'rejected', TENANCY_DETAIL_CODES.invitationRequestInvalid, false],
  // Terminal, and an operator has to look at a Keycloak account.
  ['invitation_account_not_owned', 'rejected', TENANCY_DETAIL_CODES.invitationRefused, false],
  ['invitation_account_tampered', 'rejected', TENANCY_DETAIL_CODES.invitationRefused, false],
  ['invitation_account_in_use', 'rejected', TENANCY_DETAIL_CODES.invitationRefused, false],
  [
    'invitation_account_binding_orphaned',
    'rejected',
    TENANCY_DETAIL_CODES.invitationRefused,
    false,
  ],
  ['invitation_orphan_backlog', 'rejected', TENANCY_DETAIL_CODES.invitationRefused, false],
  ['invitation_account_disabled', 'rejected', TENANCY_DETAIL_CODES.invitationRefused, false],
  ['invitation_revoked', 'rejected', TENANCY_DETAIL_CODES.invitationRefused, false],
  ['invitation_not_found', 'rejected', TENANCY_DETAIL_CODES.invitationRefused, false],
];

for (const [reason, family, detailSafe, retryable] of INVITATION_REPLY_TABLE) {
  const disposition = retryable ? 'retryable' : 'terminal';
  test(`iam.users.invite refusing with ${reason} is ${disposition}`, async () => {
    const adapter = provisioner(() => refused(reason));

    const error = await stepErrorFrom(() => adapter.inviteAdministrator(REQUEST, ADMIN));

    assert.equal(
      error.code,
      family === 'incomplete'
        ? TENANCY_OPERATION_ERROR_CODES.invitationDispatchIncomplete
        : TENANCY_OPERATION_ERROR_CODES.upstreamRejected,
    );
    assert.equal(error.detailSafe, detailSafe);
    assert.equal(error.retryable, retryable);
  });
}

// The DEFAULT, and it is the same inversion `converge` argues for: an answer nobody here
// recognises is a retryable failure, never a pass. A reason IAM adds on a future deploy must not
// be able to report an invitation dispatched that was not.
//
// MUTATION PROOF: return instead of throwing when the disposition is unknown, and all four go red.
for (const reply of [
  refused('some_reason_from_a_later_iam'),
  { success: false },
  { success: 'true', status: 'pending' },
  undefined,
]) {
  test(`an invite reply this build cannot read (${JSON.stringify(reply)}) is never a dispatch`, async () => {
    const adapter = provisioner(() => reply);

    const error = await stepErrorFrom(() => adapter.inviteAdministrator(REQUEST, ADMIN));

    assert.equal(error.code, TENANCY_OPERATION_ERROR_CODES.invitationDispatchIncomplete);
    assert.equal(error.detailSafe, TENANCY_DETAIL_CODES.invitationReplyMalformed);
    assert.equal(error.retryable, true);
  });
}

/**
 * ROUND-1 HIGH 1, AND THESE ARE THE REVIEWER'S OWN COUNTEREXAMPLES: a reply naming a DIFFERENT
 * address, and a reply naming NONE.
 *
 * `success: true` used to be the whole test, so any object carrying the flag recorded
 * `invitation_dispatched` on the timeline — a saga step reporting that a named human was mailed a
 * credential-equivalent link, on the strength of a reply that never said so. IAM echoes the
 * invitation it acted on, so the reply is bound to the request instead of believed.
 *
 * Retryable and never a dispatch, which is this file's standing inversion: a reply nobody here can
 * tie to the request is no evidence, and no evidence must not read as success.
 *
 * MUTATION PROOF: restore `if (result.success === true) return undefined;` in `invitationReason`
 * and every case below goes red — each one resolves as `{ alreadyAccepted: false }`.
 */
for (const [what, reply] of [
  ['a different address', dispatched({ email: 'someone-else@acme-corp.example' })],
  ['no address at all', dispatched({ email: undefined })],
  ['a different realm', dispatched({ tenantId: 'globex-corp' })],
  ['no realm at all', dispatched({ tenantId: undefined })],
  ['a role nobody asked for', dispatched({ role: 'viewer' })],
  ['no role at all', dispatched({ role: undefined })],
  ['a status this build does not read as a live invitation', dispatched({ status: 'expired' })],
  ['no status at all', dispatched({ status: undefined })],
  // The literal shape the round-1 test accepted, kept as its own row so the regression is named.
  ['nothing but the flag', { success: true, status: 'pending' }],
] as Array<[string, unknown]>) {
  test(`an invite reply carrying ${what} is never counted as a dispatch`, async () => {
    const adapter = provisioner(() => reply);

    const error = await stepErrorFrom(() => adapter.inviteAdministrator(REQUEST, ADMIN));

    assert.equal(error.code, TENANCY_OPERATION_ERROR_CODES.invitationDispatchIncomplete);
    assert.equal(error.detailSafe, TENANCY_DETAIL_CODES.invitationReplyMalformed);
    assert.equal(error.retryable, true);
  });
}

/**
 * ROUND-1 HIGH 3. An unmapped reason is BY DEFINITION outside this file's allowlist, so it is
 * upstream text of unknown shape — and it used to be interpolated straight into a log line. A
 * future IAM or mail-provider error quoting the recipient, a link or a credential would have
 * written it into the service log of a process that handles other tenants' data.
 *
 * The logger is captured rather than the sanitizer being called directly, because the finding is
 * about WHAT GETS WRITTEN: a fix tested only at the helper stays green if the log line stops
 * calling it. `captured.length` is asserted first so an override that did not take is red rather
 * than vacuously green.
 *
 * MUTATION PROOF: put `${reason}` back in the `logger.warn` template and the last four cases go
 * red — the address, the URL, the free-text error and the JWT are each written verbatim.
 */
test('an unmapped IAM reason is logged only when it is a bare code, never as upstream text', async () => {
  const captured: string[] = [];
  const original = (Logger as unknown as { staticInstanceRef: unknown }).staticInstanceRef;
  Logger.overrideLogger({
    log: () => undefined,
    error: () => undefined,
    debug: () => undefined,
    verbose: () => undefined,
    warn: (message: unknown) => {
      captured.push(String(message));
    },
  });

  try {
    for (const [reason, expected] of [
      // Mapped, and a bare code: kept in full, because collapsing every reason to its detail code
      // would lose the difference between "resend limit" and "account in use" for the operator.
      ['invitation_account_in_use', 'invitation_account_in_use'],
      // Unmapped but still a bare code — the realistic shape of a reason IAM adds on a later
      // deploy. Kept, so the diagnostic value survives the sanitizer.
      ['some_reason_from_a_later_iam', 'some_reason_from_a_later_iam'],
      // The four that must not survive. Each is dropped for a character the grammar excludes:
      // `@`/`.`, `:`/`/`, whitespace, and uppercase with `-`.
      ['smtp_rejected_admin@acme-corp.example', TENANCY_DETAIL_CODES.invitationReplyMalformed],
      [
        'reset_link_https://staging.veyviz.com/auth/x',
        TENANCY_DETAIL_CODES.invitationReplyMalformed,
      ],
      ['could not deliver to Jane Doe', TENANCY_DETAIL_CODES.invitationReplyMalformed],
      ['eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9', TENANCY_DETAIL_CODES.invitationReplyMalformed],
    ]) {
      captured.length = 0;
      const adapter = provisioner(() => refused(reason));

      await stepErrorFrom(() => adapter.inviteAdministrator(REQUEST, ADMIN));

      assert.equal(captured.length, 1, `expected exactly one warn for ${reason}`);
      assert.equal(
        captured[0],
        `${IAM_PROVISIONER_COMMANDS.inviteUser} did not dispatch for realm acme-corp: ${expected}`,
        reason,
      );
      // Belt and braces on the four that are dropped: nothing of the original may survive anywhere
      // in the line, not merely at the end of it.
      if (expected !== reason) assert.equal(captured[0].includes(reason), false, reason);
    }
  } finally {
    Logger.overrideLogger(original as never);
  }
});

// `smtpConfigured` is what stands between "the link is on its way" and a tenant whose
// administrator will never receive anything.
//
// MUTATION PROOF: coerce it (`Boolean(result.smtpConfigured)`) and the last two cases go red —
// `undefined` and a stringly `'true'` both become a definite answer this adapter never received.
// The step refuses on anything that is not `true`, so the relay staying honest is what keeps that
// a decision rather than an accident.
test('smtpConfigured is relayed from ensure-realm exactly, or not at all', async () => {
  for (const [reported, expected] of [
    [true, true],
    [false, false],
    [undefined, undefined],
    ['true', undefined],
  ] as Array<[unknown, boolean | undefined]>) {
    const adapter = provisioner(() => ({
      ...converged('realm:acme-corp'),
      ...(reported === undefined ? {} : { smtpConfigured: reported }),
    }));

    assert.equal((await adapter.ensureRealm(REQUEST)).smtpConfigured, expected, String(reported));
  }
});

// `l2-5.md`: a reply carrying `degraded: true` is NOT evidence of anything — it means Keycloak
// could not be read and the stored status is being echoed.
//
// POLARITY IS THE TRAP, and it was checked against IAM's source rather than guessed: the clean
// path returns no `degraded` key at all and only ever ADDS `degraded: true`. So an absent field
// means healthy, and a "fail closed on absent" reading would park every activation for ever.
//
// MUTATION PROOF: change `view.degraded === true` to `!== false` and the first case goes red.
test('readInvitation reads degraded as stated, and an absent field means healthy', async () => {
  for (const [reply, expected] of [
    [
      { success: true, status: 'pending' },
      { status: 'pending', degraded: false },
    ],
    [
      { success: true, status: 'pending', degraded: true, reason: 'invitation_account_missing' },
      { status: 'pending', degraded: true, reason: 'invitation_account_missing' },
    ],
    // `refuse()` on IAM's side: `success: false`, no status at all. Reported as a status the step
    // can refuse rather than as a transport fault that would say "IAM was unreadable".
    [
      refused('invitation_not_found'),
      { status: 'absent', degraded: false, reason: 'invitation_not_found' },
    ],
  ] as Array<[unknown, Record<string, unknown>]>) {
    const adapter = provisioner(() => reply);
    assert.deepEqual(await adapter.readInvitation(REQUEST, ADMIN_EMAIL), expected);
  }
});

test('readInvitation sends the address in the body and the realm on the envelope', async () => {
  const adapter = provisioner(() => ({ success: true, status: 'pending' }));

  await adapter.readInvitation(REQUEST, ADMIN_EMAIL);

  assert.equal(sent[0].command, IAM_PROVISIONER_COMMANDS.getInvitation);
  assert.equal(sent[0].message.tenantId, 'acme-corp');
  assert.deepEqual(sent[0].message.body, { email: ADMIN_EMAIL });
});

// An unreadable status must never be answered with a made-up one: `readInvitation` returning
// `pending` for a reply it could not parse would activate a tenant on nothing.
//
// MUTATION PROOF: default `status` to `'pending'` instead of throwing and both cases go red.
for (const reply of [undefined, { success: true }]) {
  test(`an invitation read this build cannot parse (${JSON.stringify(reply)}) is retryable, never a status`, async () => {
    const adapter = provisioner(() => reply);

    const error = await stepErrorFrom(() => adapter.readInvitation(REQUEST, ADMIN_EMAIL));

    assert.equal(error.code, TENANCY_OPERATION_ERROR_CODES.invitationDispatchIncomplete);
    assert.equal(error.detailSafe, TENANCY_DETAIL_CODES.invitationReplyMalformed);
    assert.equal(error.retryable, true);
  });
}
