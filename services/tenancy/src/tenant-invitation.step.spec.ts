import assert from 'node:assert/strict';
import test from 'node:test';
import type { Model } from 'mongoose';
import type { TenantOperationEntity } from './models/tenant-operation.model';
import type { TenantEntity } from './models/tenant.model';
import {
  TENANT_ADMIN_ROLE,
  type AdministratorInvitation,
  type IdentityProvisionRequest,
  type InvitationState,
  type TenancyIdentityProvisioner,
} from './identity-provisioner';
import {
  TENANCY_DETAIL_CODES,
  TENANCY_OPERATION_ERROR_CODES,
  TENANCY_OPERATION_STATES,
  TENANCY_OPERATION_TYPES,
  TENANCY_STEP_STATES,
  TENANT_CREATE_STEPS,
  TenantOperationEngine,
  TenancyStepError,
  safeDetail,
  type TenancyOperationStep,
  type TenancyStepOutcome,
} from './tenant-operation.engine';
import {
  FakeCollection,
  fakeModel,
  operationCollection,
  tenantCollection,
  type FakeDocument,
} from './testing/fake-mongo';

/**
 * Pack 04 WI-2/WI-3 — the step that actually mails the first administrator, and the activation
 * read that refuses to call a tenant ACTIVE when no invitation stands behind it.
 *
 * The step body is driven DIRECTLY for what a direct call can assert (what was sent, and what the
 * step returns), and through the REAL ENGINE for the two dispositions that only the engine can
 * show: a terminal failure recorded FAILED, and a configuration park recorded WAITING_CONFIGURATION
 * rather than as a dead operation. Both matter — a park that is not a park is an operator whose
 * SMTP deploy fixes nothing.
 */

const T0 = new Date('2026-08-12T10:00:00.000Z');
const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const ADMIN_EMAIL = 'admin@acme-corp.example';

const DISPATCH_STEP = TENANT_CREATE_STEPS.find(
  (step) => step.name === 'dispatch-invitation',
) as TenancyOperationStep;
const ACTIVATE_STEP = TENANT_CREATE_STEPS.find(
  (step) => step.name === 'activate',
) as TenancyOperationStep;

/** The real engine over ONE real step. Only `stepsFor` is overridden; everything else is production. */
class OneStepEngine extends TenantOperationEngine {
  constructor(
    operations: FakeCollection,
    tenants: FakeCollection,
    private readonly step: TenancyOperationStep,
    provisioner?: TenancyIdentityProvisioner,
  ) {
    super(
      fakeModel(operations) as unknown as Model<TenantOperationEntity>,
      fakeModel(tenants) as unknown as Model<TenantEntity>,
      provisioner,
    );
  }

  protected stepsFor(): readonly TenancyOperationStep[] {
    return [this.step];
  }
}

function seedTenant(collection: FakeCollection, overrides: FakeDocument = {}) {
  return collection.insert({
    id: TENANT_ID,
    slug: 'acme-corp',
    displayName: 'Acme Corp',
    adminEmail: ADMIN_EMAIL,
    // Seeded already IN the step's `enterState`, so these tests turn on the step body rather than
    // on the lifecycle machine.
    lifecycleState: 'PROVISIONING',
    planId: 'premium-shared',
    dataRegion: 'asia-south1',
    isolationTier: 'shared-cell',
    supportAccessPolicy: 'approval-required',
    retentionPolicy: 'standard-30d',
    createdBy: 'operator-a',
    ...overrides,
  });
}

function seedOperation(collection: FakeCollection) {
  return collection.insert({
    operationId: 'op-1',
    tenantId: TENANT_ID,
    idempotencyKey: 'key-1',
    operationType: TENANCY_OPERATION_TYPES.tenantCreate,
    state: TENANCY_OPERATION_STATES.pending,
    nextAttemptAt: T0,
    actorId: 'operator-a',
  });
}

function tenantFixture(overrides: FakeDocument = {}): TenantEntity {
  return seedTenant(tenantCollection(), overrides) as unknown as TenantEntity;
}

type Sent = { command: string; slug: string; payload: unknown };

/**
 * A provisioner double whose invite/read answers are supplied per test, and which RECORDS what it
 * was asked. `smtpConfigured` defaults to `true` so a test that is not about SMTP does not have to
 * say so; the refusals below set it deliberately.
 */
function doubleProvisioner(options: {
  smtpConfigured?: boolean;
  invite?: () => Promise<{ alreadyAccepted: boolean }>;
  invitation?: InvitationState;
}): { provisioner: TenancyIdentityProvisioner; sent: Sent[] } {
  const sent: Sent[] = [];
  const smtp = 'smtpConfigured' in options ? options.smtpConfigured : true;
  const provisioner: TenancyIdentityProvisioner = {
    async ensureRealm(request: IdentityProvisionRequest) {
      sent.push({ command: 'ensureRealm', slug: request.slug, payload: undefined });
      return {
        evidenceRefs: [`realm:${request.slug}`],
        ...(smtp === undefined ? {} : { smtpConfigured: smtp }),
      };
    },
    async ensureClients() {
      return {};
    },
    async ensureRealmRoles() {
      return {};
    },
    async bootstrapTenantRoles() {
      return {};
    },
    async inviteAdministrator(
      request: IdentityProvisionRequest,
      invitation: AdministratorInvitation,
    ) {
      sent.push({ command: 'inviteAdministrator', slug: request.slug, payload: invitation });
      return options.invite ? options.invite() : { alreadyAccepted: false };
    },
    async readInvitation(request: IdentityProvisionRequest, email: string) {
      sent.push({ command: 'readInvitation', slug: request.slug, payload: email });
      return options.invitation ?? { status: 'pending', degraded: false };
    },
  };
  return { provisioner, sent };
}

function runDispatch(
  provisioner: TenancyIdentityProvisioner,
  tenant: TenantEntity = tenantFixture(),
): Promise<TenancyStepOutcome> {
  return DISPATCH_STEP.run({
    tenant,
    operation: { operationId: 'op-1', actorId: 'operator-a' } as TenantOperationEntity,
    provisioner,
  });
}

// ---------------------------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------------------------

// THE TEST THIS WHOLE LANE EXISTS FOR. Before it, `iam.users.invite` had four handlers, four
// internal routes and ZERO callers, because a create request had nowhere to name a human.
//
// MUTATION PROOF: change `email` in the step body to `context.tenant.slug` and this goes red on
// the payload assertion; delete the `inviteAdministrator` call entirely and it goes red on the
// command list, because nothing was sent at all.
test('dispatch-invitation mails the stored administrator, as admin, naming the operation', async () => {
  const { provisioner, sent } = doubleProvisioner({});

  const outcome = await runDispatch(provisioner);

  assert.deepEqual(
    sent.map((entry) => entry.command),
    ['ensureRealm', 'inviteAdministrator'],
    'the SMTP answer is read first, and only then is anything mailed',
  );
  assert.deepEqual(sent[1], {
    command: 'inviteAdministrator',
    slug: 'acme-corp',
    payload: {
      email: ADMIN_EMAIL,
      role: TENANT_ADMIN_ROLE,
      operationId: 'op-1',
      // IAM writes an audit row for an invitation, and a row that names no operator is a weaker
      // record than the one this service can supply. Taken from the OPERATION, which is where the
      // verified operator's subject was recorded at create time.
      //
      // MUTATION PROOF: drop the `actorId` spread from the step body and this goes red.
      actorId: 'operator-a',
    },
  });
  assert.equal(outcome.detailSafe, TENANCY_DETAIL_CODES.invitationDispatched);
});

// The address is business data on a CROSS-TENANT timeline. `evidenceRefs` and `detailSafe` are
// both persisted onto `tenant_operations`, which every platform operator can read.
//
// MUTATION PROOF: return `{ ..., evidenceRefs: [`realm:${context.tenant.slug}`] }` and the first
// assertion goes red; return the email in a detail and `safeDetail` replaces it, which the second
// assertion catches as the withheld marker rather than as the address.
test('the dispatch records no evidence and no detail that could carry an email address', async () => {
  const { provisioner } = doubleProvisioner({});

  const outcome = await runDispatch(provisioner);

  assert.equal(outcome.evidenceRefs, undefined);
  assert.equal(
    safeDetail(outcome.detailSafe),
    outcome.detailSafe,
    'the detail has to be IN the closed vocabulary, or it is silently replaced on the record',
  );
  assert.ok(!JSON.stringify(outcome).includes('@'), 'nothing this step returns names a human');
});

// `l2-5.md`: the human already set their password, so re-sending would be a credential reset and
// not an invitation. A SUCCESS for the saga — but not the same success, and the timeline has to
// say which, or an operator chasing an email nobody received cannot tell.
//
// MUTATION PROOF: return `invitationDispatched` unconditionally and this goes red.
test('an administrator who has already accepted is a success, recorded as its own fact', async () => {
  const { provisioner } = doubleProvisioner({
    invite: async () => ({ alreadyAccepted: true }),
  });

  const outcome = await runDispatch(provisioner);

  assert.equal(outcome.detailSafe, TENANCY_DETAIL_CODES.invitationAlreadyAccepted);
  assert.notEqual(outcome.detailSafe, TENANCY_DETAIL_CODES.invitationDispatched);
});

// `l2-5.md`: refusing on `smtpConfigured: false` is the difference between "the link is on its
// way" and a tenant whose administrator will never receive anything.
//
// BOTH VALUES, and the second is the one a `=== false` implementation gets wrong. An IAM that
// stopped reporting the field must read as "cannot mail", never as "can".
//
// MUTATION PROOF: change `realm.smtpConfigured !== true` to `=== false` and the `undefined` case
// goes red — the invitation is dispatched into a realm that cannot send it.
for (const smtpConfigured of [false, undefined]) {
  test(`no invitation is dispatched when smtpConfigured is ${String(smtpConfigured)}`, async () => {
    const { provisioner, sent } = doubleProvisioner({ smtpConfigured });

    await assert.rejects(
      () => runDispatch(provisioner),
      (error: unknown) => {
        const step = error as { code?: string; detailSafe?: string; retryable?: boolean };
        assert.equal(step.code, TENANCY_OPERATION_ERROR_CODES.invitationSmtpUnconfigured);
        assert.equal(step.detailSafe, TENANCY_DETAIL_CODES.invitationSmtpNotConfigured);
        assert.equal(step.retryable, false, 'a retry does not configure a relay; a deploy does');
        return true;
      },
    );
    assert.deepEqual(
      sent.map((entry) => entry.command),
      ['ensureRealm'],
      'nothing may be mailed from a realm that cannot mail',
    );
  });
}

// A row that predates the field, or a pack 01 WI-2 import that carried no address. There is
// nobody to invite, and no retry invents one.
//
// MUTATION PROOF: replace `requireAdminEmail(context.tenant)` with
// `context.tenant.adminEmail ?? ''` and this goes red — an empty address is mailed to Keycloak,
// which refuses it several steps and one attempt budget later.
test('a tenant with no administrator address fails decisively, and mails nothing', async () => {
  const { provisioner, sent } = doubleProvisioner({});

  await assert.rejects(
    () => runDispatch(provisioner, tenantFixture({ adminEmail: undefined })),
    (error: unknown) => {
      const step = error as { code?: string; detailSafe?: string; retryable?: boolean };
      assert.equal(step.code, TENANCY_OPERATION_ERROR_CODES.invalidIntent);
      assert.equal(step.detailSafe, TENANCY_DETAIL_CODES.adminEmailAbsent);
      assert.equal(step.retryable, false);
      return true;
    },
  );
  assert.deepEqual(sent, [], 'not even the SMTP probe, because there is nothing to send');
});

// The property `identity-provisioner.ts`'s header makes the whole seam depend on. A worker that
// loses its lease mid-step cannot cancel the call it already made, so this worker's dispatch and
// its successor's can be live at once. That is safe only because IAM's resend REPLACES the link
// rather than adding one (`l2-5.md` request 4) — at most one link is redeemable at any moment.
//
// The name is the assertion: if that ever stops being true on IAM's side, this title says why the
// engine's safety argument stops holding.
test("the engine's safety depends on iam.users.invite being a converge: a re-run asks the same thing", async () => {
  const { provisioner, sent } = doubleProvisioner({});
  const tenant = tenantFixture();

  const first = await runDispatch(provisioner, tenant);
  const second = await runDispatch(provisioner, tenant);

  assert.deepEqual(second, first, 'the same outcome, however many times the step runs');
  assert.deepEqual(sent.slice(2), sent.slice(0, 2), 'asking for exactly the same things');
});

// The park, end to end through the real engine. A terminal FAILED here would be unrecoverable
// without a database mutation: the claim query never selects FAILED, so the SMTP deploy that fixes
// the cause would move nothing.
//
// MUTATION PROOF: remove `invitationSmtpUnconfigured` from `CONFIGURATION_BLOCKED_CODES` and this
// goes red — the operation is FAILED instead of WAITING_CONFIGURATION and the deploy-alone
// recovery is gone.
test('an unmailable realm PARKS the operation on configuration, it does not kill it', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  seedOperation(operations);
  const { provisioner } = doubleProvisioner({ smtpConfigured: false });
  const engine = new OneStepEngine(operations, tenants, DISPATCH_STEP, provisioner);

  const result = await engine.runOnce(T0);

  assert.equal(result.status, 'waiting');
  assert.equal(
    result.status === 'waiting' && result.state,
    TENANCY_OPERATION_STATES.waitingConfiguration,
  );
  const stored = operations.documents[0];
  assert.equal(stored.state, TENANCY_OPERATION_STATES.waitingConfiguration);
  const step = (stored.stepResults as FakeDocument[])[0];
  assert.equal(step.step, 'dispatch-invitation');
  assert.equal(step.detailSafe, TENANCY_DETAIL_CODES.invitationSmtpNotConfigured);
});

// The other end of the adapter's classification: a terminal refusal has to come to rest as a
// FAILED step on the record with its reason intact — and the reason has to survive `safeDetail`,
// which is what proves the new codes are actually IN the closed vocabulary rather than merely
// spelled in the step.
//
// MUTATION PROOF: delete `invitationRefused` from `TENANCY_DETAIL_CODES` and this goes red at
// `detail_withheld_unsafe`.
test('a refusal IAM authored is recorded FAILED with a detail the vocabulary admits', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  seedOperation(operations);
  const { provisioner } = doubleProvisioner({
    invite: async () => {
      // A REAL `TenancyStepError`, not a look-alike. `toStepFailure` only treats an error this
      // service authored as carrying a code — a duck-typed object is an unexpected step error and
      // is RETRYABLE, which is what this test measured on its first run: the operation went back to
      // PENDING instead of FAILED. Worth recording, because a refusal that reads as an outage burns
      // the attempt budget and then reports the wrong cause.
      throw new TenancyStepError(
        TENANCY_OPERATION_ERROR_CODES.upstreamRejected,
        TENANCY_DETAIL_CODES.invitationRefused,
        false,
      );
    },
  });
  const engine = new OneStepEngine(operations, tenants, DISPATCH_STEP, provisioner);

  const result = await engine.runOnce(T0);

  assert.equal(result.status, 'failed');
  const stored = operations.documents[0];
  assert.equal(stored.state, TENANCY_OPERATION_STATES.failed);
  assert.equal(stored.failureDetailSafe, TENANCY_DETAIL_CODES.invitationRefused);
  assert.equal((stored.stepResults as FakeDocument[])[0].state, TENANCY_STEP_STATES.failed);
});

// ---------------------------------------------------------------------------------------------
// Activation
// ---------------------------------------------------------------------------------------------

function runActivate(provisioner: TenancyIdentityProvisioner): Promise<TenancyStepOutcome> {
  return ACTIVATE_STEP.run({
    tenant: tenantFixture(),
    operation: { operationId: 'op-1' } as TenantOperationEntity,
    provisioner,
  });
}

// `pack-04:80-85`: `pending` at minimum, and `accepted` also passes — an administrator who has
// already set their password is the outcome the invitation exists to produce.
//
// MUTATION PROOF: drop the `'accepted'` half of the condition and the second case goes red — a
// tenant whose administrator is already working can never be activated.
for (const status of ['pending', 'accepted']) {
  test(`activate proceeds on a ${status} invitation`, async () => {
    const { provisioner, sent } = doubleProvisioner({
      invitation: { status, degraded: false },
    });

    const outcome = await runActivate(provisioner);

    assert.equal(outcome.detailSafe, TENANCY_DETAIL_CODES.activated);
    assert.deepEqual(sent, [
      { command: 'readInvitation', slug: 'acme-corp', payload: ADMIN_EMAIL },
    ]);
  });
}

// `expired` and `revoked` are settled facts; `revoking` is `l2-5.md`'s fifth status and means the
// revocation is claimed and unconfirmed — "nothing may read `revoking` as settled". `absent` is
// what the adapter reports for `invitation_not_found`. None of them may activate a tenant.
//
// MUTATION PROOF: accept any status that is not `expired` and `revoking` goes red — a tenant is
// activated on an invitation somebody is in the middle of revoking.
for (const status of ['expired', 'revoked', 'revoking', 'absent']) {
  test(`activate refuses a ${status} invitation, terminally`, async () => {
    const { provisioner } = doubleProvisioner({
      invitation: { status, degraded: false },
    });

    await assert.rejects(
      () => runActivate(provisioner),
      (error: unknown) => {
        const step = error as { code?: string; detailSafe?: string; retryable?: boolean };
        assert.equal(step.code, TENANCY_OPERATION_ERROR_CODES.upstreamRejected);
        assert.equal(step.detailSafe, TENANCY_DETAIL_CODES.invitationNotConfirmed);
        assert.equal(step.retryable, false, 'no retry un-expires a link or un-revokes a decision');
        return true;
      },
    );
  });
}

// `l2-5.md`: "A reply carrying `degraded: true` is NOT evidence of anything ... Treat it as
// retryable, never as a verdict." It means Keycloak could not be read and the STORED status is
// being echoed, so the status beside it is a value nobody confirmed.
//
// BOTH DIRECTIONS ARE WRONG AND BOTH ARE COVERED: a degraded `pending` must not activate, and a
// degraded `expired` must not fail terminally — an IAM outage would otherwise kill a tenant whose
// invitation is perfectly good.
//
// MUTATION PROOF: delete the `state.degraded` branch and the first case activates the tenant on an
// unread invitation while the second records a terminal failure for an outage.
for (const status of ['pending', 'expired']) {
  test(`a degraded read of a ${status} invitation is retryable, never a verdict`, async () => {
    const { provisioner } = doubleProvisioner({
      invitation: { status, degraded: true, reason: 'invitation_account_missing' },
    });

    await assert.rejects(
      () => runActivate(provisioner),
      (error: unknown) => {
        const step = error as { code?: string; detailSafe?: string; retryable?: boolean };
        assert.equal(step.code, TENANCY_OPERATION_ERROR_CODES.invitationDispatchIncomplete);
        assert.equal(step.detailSafe, TENANCY_DETAIL_CODES.invitationReadDegraded);
        assert.equal(step.retryable, true);
        return true;
      },
    );
  });
}
