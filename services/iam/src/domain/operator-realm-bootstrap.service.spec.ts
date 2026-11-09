import { BadRequestException, Get, Post } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { MetadataScanner, Reflector } from '@nestjs/core';
import { flattenCanonicalPermissionCatalog } from '@veyviz/shared/dist/domain/permission-catalog';
import { isExplicitOnlyPermission } from '@veyviz/shared/dist/domain/explicit-permission-policy';
import { createHmac } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// The SAME constant `PermissionsGuard` reads. Imported rather than restated as `'permissions'`,
// because a test that spells the key out itself would go on agreeing with a decorator that had
// stopped writing it.
import {
  PERMISSIONS_KEY,
  RequirePermission,
} from '../../../api-gateway/src/auth/permissions.decorator';
import {
  OPERATOR_ADMIN_REALM_ROLE,
  OPERATOR_ADMIN_ROLE_ID,
  OPERATOR_PERMISSION_IDS,
  OPERATOR_REALM_BOOTSTRAP_REASONS,
  OPERATOR_REALM_PURPOSE,
  OperatorRealmBootstrapService,
} from './operator-realm-bootstrap.service';
import { REALM_PURPOSE_MISMATCH_REASON } from './keycloak-provisioner.service';
import { INVITATION_REASONS } from './tenant-invitation.service';
import { TENANT_BOOTSTRAP_ROLE_IDS } from './tenant-role-bootstrap.service';

const OPERATOR_REALM = 'veyviz-operators';
const ADMIN_EMAIL = 'owner@veyviz.com';
const ACTOR = 'operator-1';
const BOOTSTRAP_SECRET = 'a-deployment-bootstrap-secret';

/**
 * The assertion, computed HERE from literals rather than by calling anything the service exports.
 *
 * M7's lesson, applied before it could be repeated: a test that derives its expected value from the
 * code under test moves with it and proves nothing. This spells the canonical message out, so a
 * change to the format is a failing test rather than a silent re-agreement between two halves of
 * the same file — and the format is what a deploy-side signer has to reproduce.
 */
const authorizationFor = (
  realm: string,
  adminEmail: string,
  secret: string = BOOTSTRAP_SECRET,
): string =>
  createHmac('sha256', secret)
    .update(`command=iam.operator-realm.bootstrap\nrealm=${realm}\nadminEmail=${adminEmail}`)
    .digest('hex');

type Outcome = 'created' | 'converged' | 'unchanged';

function converged(resources: Array<[string, Outcome]>, extra: Record<string, unknown> = {}) {
  return {
    success: true,
    realm: OPERATOR_REALM,
    results: resources.map(([resource, outcome]) => ({ resource, outcome })),
    ...extra,
  };
}

/**
 * @param storedRole the `prod.admin` row already in `iam_roles` for the operator realm, or
 *   `undefined` for a realm that has never been bootstrapped.
 */
function harness(
  options: {
    storedRole?: { id: string; name: string; description?: string; permissionIds: string[]; explicitPermissionIds?: string[] };
    smtpConfigured?: boolean;
    invitationStatus?: ReturnType<typeof jest.fn>;
  } = {},
) {
  const iam = {
    listRoles: jest
      .fn()
      .mockResolvedValue({ data: options.storedRole ? [options.storedRole] : [] }),
    ensurePermissionCatalogEntries: jest.fn().mockResolvedValue(undefined),
    upsertRole: jest.fn().mockResolvedValue({ data: { id: OPERATOR_ADMIN_ROLE_ID } }),
    upsertBinding: jest.fn(),
  };
  const keycloak = {
    ensureRealm: jest.fn().mockResolvedValue(
      converged(
        [
          [`realm:${OPERATOR_REALM}`, 'created'],
          [`realm-user-profile:${OPERATOR_REALM}`, 'created'],
        ],
        { smtpConfigured: options.smtpConfigured ?? true },
      ),
    ),
    ensureClients: jest.fn().mockResolvedValue(converged([['client:veyviz-web', 'created']])),
    ensureRealmRoles: jest
      .fn()
      .mockResolvedValue(converged([[`role:${OPERATOR_ADMIN_REALM_ROLE}`, 'created']])),
  };
  const invitations = {
    status:
      options.invitationStatus ??
      jest.fn().mockResolvedValue({
        success: false,
        degraded: false,
        reason: INVITATION_REASONS.notFound,
      }),
    invite: jest.fn().mockResolvedValue({
      success: true,
      tenantId: OPERATOR_REALM,
      email: ADMIN_EMAIL,
      role: OPERATOR_ADMIN_REALM_ROLE,
      status: 'pending',
      expiresAt: new Date().toISOString(),
      sentAt: new Date().toISOString(),
      resendCount: 0,
      userId: 'kc-uuid-1',
      adminBindingPending: true,
    }),
  };
  const service = new OperatorRealmBootstrapService(
    iam as never,
    keycloak as never,
    invitations as never,
  );
  return { service, iam, keycloak, invitations };
}

const run = (
  service: OperatorRealmBootstrapService,
  tenantId = OPERATOR_REALM,
  overrides: { adminEmail?: string; bootstrapAuthorization?: string | undefined } = {},
) => {
  const adminEmail = overrides.adminEmail ?? ADMIN_EMAIL;
  return service.bootstrap({
    tenantId,
    adminEmail,
    actorId: ACTOR,
    // Bound to the CONFIGURED realm, which is what the service verifies against — not to the
    // envelope, so a test that names another realm still carries a genuinely valid assertion and
    // the envelope assertion is what refuses it.
    bootstrapAuthorization:
      'bootstrapAuthorization' in overrides
        ? overrides.bootstrapAuthorization
        : authorizationFor(OPERATOR_REALM, adminEmail),
  });
};

/** Every write this command can issue, so "zero writes" can be asserted rather than described. */
function assertNothingWasWritten(harnessed: ReturnType<typeof harness>) {
  expect(harnessed.keycloak.ensureClients).not.toHaveBeenCalled();
  expect(harnessed.keycloak.ensureRealmRoles).not.toHaveBeenCalled();
  expect(harnessed.iam.ensurePermissionCatalogEntries).not.toHaveBeenCalled();
  expect(harnessed.iam.upsertRole).not.toHaveBeenCalled();
  expect(harnessed.iam.upsertBinding).not.toHaveBeenCalled();
  expect(harnessed.invitations.invite).not.toHaveBeenCalled();
}

describe('operator realm bootstrap', () => {
  const original = process.env.PLATFORM_OPERATOR_REALM;
  const originalSecret = process.env.IAM_OPERATOR_BOOTSTRAP_SECRET;
  const originalSecretFile = process.env.IAM_OPERATOR_BOOTSTRAP_SECRET_FILE;

  beforeEach(() => {
    process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
    process.env.IAM_OPERATOR_BOOTSTRAP_SECRET = BOOTSTRAP_SECRET;
    delete process.env.IAM_OPERATOR_BOOTSTRAP_SECRET_FILE;
  });

  afterAll(() => {
    if (original === undefined) delete process.env.PLATFORM_OPERATOR_REALM;
    else process.env.PLATFORM_OPERATOR_REALM = original;
    if (originalSecret === undefined) delete process.env.IAM_OPERATOR_BOOTSTRAP_SECRET;
    else process.env.IAM_OPERATOR_BOOTSTRAP_SECRET = originalSecret;
    if (originalSecretFile === undefined) delete process.env.IAM_OPERATOR_BOOTSTRAP_SECRET_FILE;
    else process.env.IAM_OPERATOR_BOOTSTRAP_SECRET_FILE = originalSecretFile;
  });

  describe('the realm name comes from deployment, never from the caller', () => {
    it('refuses and writes NOTHING when PLATFORM_OPERATOR_REALM is unset', async () => {
      // The state of every environment today. A default here would provision a cross-tenant
      // console on any cell whose values file forgot the key.
      delete process.env.PLATFORM_OPERATOR_REALM;
      const { service, keycloak, iam, invitations } = harness();

      await expect(run(service)).resolves.toMatchObject({
        success: false,
        reason: OPERATOR_REALM_BOOTSTRAP_REASONS.realmUnconfigured,
        results: [],
      });

      expect(keycloak.ensureRealm).not.toHaveBeenCalled();
      expect(iam.upsertRole).not.toHaveBeenCalled();
      expect(invitations.invite).not.toHaveBeenCalled();
    });

    it('refuses an envelope naming any other realm, so the field is asserted and not a decoy', async () => {
      const { service, keycloak } = harness();

      await expect(run(service, 'kgf-studio')).resolves.toMatchObject({
        success: false,
        reason: OPERATOR_REALM_BOOTSTRAP_REASONS.realmMismatch,
      });

      expect(keycloak.ensureRealm).not.toHaveBeenCalled();
    });

    it('provisions the configured realm and nothing else, with no caller-supplied name reaching Keycloak', async () => {
      const { service, keycloak } = harness();

      await expect(run(service)).resolves.toMatchObject({ success: true, realm: OPERATOR_REALM });

      expect(keycloak.ensureRealm).toHaveBeenCalledWith(
        expect.objectContaining({ tenantId: OPERATOR_REALM }),
      );
      expect(keycloak.ensureClients).toHaveBeenCalledWith({ tenantId: OPERATOR_REALM });
      expect(keycloak.ensureRealmRoles).toHaveBeenCalledWith({
        tenantId: OPERATOR_REALM,
        roles: [OPERATOR_ADMIN_REALM_ROLE],
      });
    });
  });

  describe('the realm, its clients and its roles are created when absent', () => {
    it('reports every resource each converge produced, in the order they were written', async () => {
      const { service } = harness();

      await expect(run(service)).resolves.toMatchObject({
        success: true,
        results: [
          { resource: `realm:${OPERATOR_REALM}`, outcome: 'created' },
          { resource: `realm-user-profile:${OPERATOR_REALM}`, outcome: 'created' },
          { resource: 'client:veyviz-web', outcome: 'created' },
          { resource: `role:${OPERATOR_ADMIN_REALM_ROLE}`, outcome: 'created' },
          { resource: `iam-role:${OPERATOR_ADMIN_ROLE_ID}`, outcome: 'created' },
          { resource: 'invitation', outcome: 'created' },
        ],
      });
    });

    it('stops on the first failed converge and reports how far it got', async () => {
      const { service, keycloak, iam, invitations } = harness();
      keycloak.ensureClients.mockResolvedValue({
        success: false,
        realm: OPERATOR_REALM,
        results: [],
        failedResource: 'client:veyviz-web',
        reason: 'client_write_failed_500',
      });

      await expect(run(service)).resolves.toMatchObject({
        success: false,
        failedResource: 'client:veyviz-web',
        reason: 'client_write_failed_500',
      });

      expect(keycloak.ensureRealmRoles).not.toHaveBeenCalled();
      expect(iam.upsertRole).not.toHaveBeenCalled();
      expect(invitations.invite).not.toHaveBeenCalled();
    });
  });

  describe('the operator role carries exactly the platform keys the gateway enforces', () => {
    it('seeds the catalog rows and the role with exactly those keys and no others', async () => {
      const { service, iam } = harness();

      await run(service);

      const desired = [
        // Owner decision D15's compose, `POST /api/platform/tenants/:id/modules`. It is the first
        // key on this list that is not about a customer's LIFECYCLE: it decides what they are SOLD,
        // and through D15a's fence what their own administrator may hand out inside their tenant.
        'platform.entitlements.manage',
        'platform.operations.retry',
        // Veyviz's OWN staff, arriving with `GET`/`POST /api/platform/operators`. Split into a read
        // and a write because `invite` mints a principal holding every key in this list — including
        // this one — so seeing who is on staff and adding to it are not one entitlement.
        'platform.operators.invite',
        'platform.operators.view',
        'platform.tenants.approve',
        'platform.tenants.create',
        'platform.tenants.delete',
        'platform.tenants.suspend',
        // The operator acceptance of a verification nobody could complete. New in the catalogue and
        // new here in the same commit as the route it gates, because the set-equality assertion at
        // the bottom of this file makes a grant and a route inseparable.
        'platform.tenants.verify',
        'platform.tenants.view',
      ];
      expect(iam.ensurePermissionCatalogEntries).toHaveBeenCalledWith(OPERATOR_REALM, [...desired, 'platform.tenants.purge'].sort());
      expect(iam.upsertRole).toHaveBeenCalledWith(
        expect.objectContaining({ id: OPERATOR_ADMIN_ROLE_ID, permissionIds: desired }),
        OPERATOR_REALM,
        ACTOR,
        OPERATOR_ADMIN_ROLE_ID,
        { defaultGrant: true },
      );
      // Named individually rather than by count: a future edit that swapped one key for another
      // would keep the length and change the grant.
      expect(OPERATOR_PERMISSION_IDS).toEqual([
        'platform.entitlements.manage',
        'platform.operations.retry',
        'platform.operators.invite',
        'platform.operators.view',
        'platform.tenants.approve',
        'platform.tenants.create',
        'platform.tenants.delete',
        'platform.tenants.suspend',
        'platform.tenants.verify',
        'platform.tenants.view',
      ]);
    });

    /**
     * `platform.tenants.delete` LEFT THIS LIST, and `platform.entitlements.manage` has now left it
     * for the same reason: the reason each was on it expired, rather than the rule being relaxed.
     *
     * It was here as "gates a route that does not exist yet". `POST /api/platform/tenants/:id/delete`
     * exists as of the retry-and-purge lane, and the set-equality assertion at the bottom of this
     * file makes the grant and the route inseparable — so keeping it here would have been asserting
     * that the operator must be locked out of a button the console shows them.
     *
     * `platform.entitlements.manage` gates `POST /api/platform/tenants/:id/modules` as of owner
     * decision D15's Plan & Features lane. Keeping it here would assert that the operator must be
     * locked out of the module checkboxes the console draws for them.
     *
     * The two that remain are still here for the original reason, unchanged: no route in the
     * gateway enforces either, so granting one would be a power nobody asked for. This test is
     * therefore still doing its job — it is two keys shorter because the repository is two routes
     * longer.
     */
    it('grants no other platform.* key — not break_glass, not support_access', async () => {
      const { service, iam } = harness();

      await run(service);

      const granted = (iam.upsertRole.mock.calls[0][0] as { permissionIds: string[] })
        .permissionIds;
      for (const forbidden of ['platform.break_glass.execute', 'platform.support_access.approve']) {
        expect(granted).not.toContain(forbidden);
      }
    });

    it('binds the IAM role id the invitation acceptance path will look up, named as literals', () => {
      // `convergeAdminBinding` maps the realm role through `ADMIN_BINDING_ROLE_IDS`, which IS
      // `TENANT_BOOTSTRAP_ROLE_IDS`. A realm role outside that map grants NOTHING and only says so
      // in a log line — `satisfies keyof` refuses that shape at compile time.
      //
      // ASSERTED AS LITERALS, and the first version of this test was not. It read
      // `TENANT_BOOTSTRAP_ROLE_IDS[OPERATOR_ADMIN_REALM_ROLE] === OPERATOR_ADMIN_ROLE_ID`, which is
      // true by construction: swapping the realm role to `viewer` moved both sides together and
      // the mutation stayed GREEN. The thing worth pinning is that the operator gets the ADMIN
      // pair — `prod.viewer` is the read-only role everywhere else in this platform, and an
      // operator realm whose administrator wears it is a mislabelled grant nobody would notice.
      expect(OPERATOR_ADMIN_REALM_ROLE).toBe('admin');
      expect(OPERATOR_ADMIN_ROLE_ID).toBe('prod.admin');
      expect(TENANT_BOOTSTRAP_ROLE_IDS.admin).toBe('prod.admin');
    });
  });

  describe('a re-run over a complete bootstrap writes nothing and does not conflict', () => {
    const complete = () =>
      harness({
        storedRole: {
          id: OPERATOR_ADMIN_ROLE_ID,
          name: OPERATOR_ADMIN_ROLE_ID,
          description:
            'Platform operator: default platform permissions; purge requires an explicit grant',
          // Deliberately in a DIFFERENT order from `OPERATOR_PERMISSION_IDS`: `ensureOperatorRole`
          // compares sorted sets, so a stored role that agrees on contents and disagrees on order
          // must read as `unchanged`. Spelled as literals rather than spread from the constant, for
          // the reason the under-grant test below gives — a stored role derived from the constant
          // under test moves with it and stops being a stored role at all.
          permissionIds: [
            'platform.tenants.view',
            'platform.tenants.approve',
            'platform.tenants.suspend',
            'platform.tenants.verify',
            'platform.tenants.create',
            'platform.tenants.delete',
            'platform.operations.retry',
            'platform.operators.view',
            'platform.operators.invite',
            // Deliberately out of order, like the rest of this fixture: `ensureOperatorRole`
            // compares SORTED SETS, so a stored role that holds the same keys in a different order
            // must still settle `unchanged`. That property is the whole point of the fixture.
            'platform.entitlements.manage',
          ],
        },
        invitationStatus: jest.fn().mockResolvedValue({
          success: true,
          tenantId: OPERATOR_REALM,
          email: ADMIN_EMAIL,
          role: OPERATOR_ADMIN_REALM_ROLE,
          status: 'accepted',
          adminBindingPending: false,
        }),
      });

    it('issues no role write and no invitation write', async () => {
      const { service, iam, invitations } = complete();

      const result = await run(service);

      expect(result.success).toBe(true);
      expect(iam.ensurePermissionCatalogEntries).toHaveBeenCalledWith(OPERATOR_REALM, [...OPERATOR_PERMISSION_IDS, 'platform.tenants.purge'].sort());
      expect(iam.upsertRole).not.toHaveBeenCalled();
      expect(invitations.invite).not.toHaveBeenCalled();
    });

    it('reports both as unchanged rather than as repairs', async () => {
      const { service } = complete();

      await expect(run(service)).resolves.toMatchObject({
        results: expect.arrayContaining([
          { resource: `iam-role:${OPERATOR_ADMIN_ROLE_ID}`, outcome: 'unchanged' },
          { resource: 'invitation', outcome: 'unchanged' },
        ]),
        invitationStatus: 'accepted',
      });
    });

    it('rewrites the role when the stored permission set drifted, reported as converged', async () => {
      const { service, iam } = harness({
        storedRole: {
          id: OPERATOR_ADMIN_ROLE_ID,
          name: OPERATOR_ADMIN_ROLE_ID,
          description:
            'Platform operator: default platform permissions; purge requires an explicit grant',
          // Somebody added a key by hand. A converge that called this `unchanged` would leave it.
          permissionIds: [...OPERATOR_PERMISSION_IDS, 'platform.break_glass.execute'],
        },
      });

      await expect(run(service)).resolves.toMatchObject({
        results: expect.arrayContaining([
          { resource: `iam-role:${OPERATOR_ADMIN_ROLE_ID}`, outcome: 'converged' },
        ]),
      });
      expect(iam.upsertRole).toHaveBeenCalledTimes(1);
    });

    it('preserves a deliberate canonical purge grant while repairing the default role', async () => {
      const { service, iam } = harness({ storedRole: {
        id: OPERATOR_ADMIN_ROLE_ID, name: OPERATOR_ADMIN_ROLE_ID,
        permissionIds: [...OPERATOR_PERMISSION_IDS.slice(1), 'platform.tenants.purge'],
        explicitPermissionIds: ['platform.tenants.purge'],
      } });
      await run(service);
      expect(iam.upsertRole).toHaveBeenCalledWith(
        expect.objectContaining({ permissionIds: [...OPERATOR_PERMISSION_IDS, 'platform.tenants.purge'].sort() }),
        OPERATOR_REALM, ACTOR, OPERATOR_ADMIN_ROLE_ID, { defaultGrant: true },
      );
    });

    it('removes an accidental purge membership rather than upgrading it into a deliberate grant', async () => {
      const { service, iam } = harness({ storedRole: {
        id: OPERATOR_ADMIN_ROLE_ID, name: OPERATOR_ADMIN_ROLE_ID,
        permissionIds: [...OPERATOR_PERMISSION_IDS, 'platform.tenants.purge'],
      } });
      await run(service);
      expect(iam.upsertRole.mock.calls[0][0]).toMatchObject({ permissionIds: [...OPERATOR_PERMISSION_IDS].sort() });
    });

    it('does not regrant a revoked purge action during a later bootstrap', async () => {
      const { service, iam } = harness({ storedRole: {
        id: OPERATOR_ADMIN_ROLE_ID, name: OPERATOR_ADMIN_ROLE_ID,
        description: 'Platform operator: default platform permissions; purge requires an explicit grant',
        permissionIds: [...OPERATOR_PERMISSION_IDS], explicitPermissionIds: [],
      } });
      await run(service);
      expect(iam.upsertRole).not.toHaveBeenCalled();
      expect(iam.ensurePermissionCatalogEntries).toHaveBeenCalledWith(OPERATOR_REALM, [...OPERATOR_PERMISSION_IDS, 'platform.tenants.purge'].sort());
    });

    /**
     * THE UPGRADE DIRECTION, which the drift test above does not cover and which is the one that
     * actually happened. That test seeds an OVER-grant — a key somebody added by hand — and an
     * over-grant is caught by a length comparison alone. This seeds an UNDER-grant: the exact
     * three-key role a cell bootstrapped before `platform.tenants.suspend` was added to the list.
     *
     * Spelled as literals rather than as `OPERATOR_PERMISSION_IDS.slice(...)`, because a stored
     * role derived from the constant under test moves with it and stops being an old role at all.
     *
     * THE STORED DESCRIPTION IS DELIBERATELY THE CURRENT ONE, and the first version of this test got
     * that wrong. It seeded the old three-key description alongside the old three-key list, which is
     * what a real pre-2026-08-14 cell holds — and `ensureOperatorRole` compares the description too,
     * so the converge was forced by the DESCRIPTION and the missing permission was never what the
     * test measured. Proven rather than reasoned: weakening the permission comparison from set
     * equality to containment, so a stored under-grant reads as `unchanged`, left the whole suite
     * GREEN. Holding the description equal makes the missing key the ONLY difference between stored
     * and desired, so that same mutation now reddens here. The realistic both-stale case converges a
     * fortiori and needs no separate test; the case worth pinning is the one a single wrong
     * comparison can lose.
     *
     * WHAT THIS DOES AND DOES NOT PROMISE. It proves the command is a converge in both directions:
     * an existing short role is rewritten to exactly the four keys and reported `converged`, and no
     * re-provisioning or rebinding is needed because the role id the bindings point at never
     * changes. It does NOT promise the converge happens on its own. `operatorRealmBootstrap.enabled`
     * is `false` in `deploy/helm/veyviz-hub/values.yaml` and no committed profile overrides it, so a
     * routine upgrade renders no Job and reconciles nothing. A cell whose operator role predates the
     * suspend key converges when somebody switches the Job on for one deploy — the same deliberate
     * act documented in `docs/operations/operator-realm-bootstrap.md`, and the reason this is a
     * converge rather than a migration.
     */
    it('converges a role bootstrapped before the suspend key existed, rather than leaving it short', async () => {
      const { service, iam } = harness({
        storedRole: {
          id: OPERATOR_ADMIN_ROLE_ID,
          name: OPERATOR_ADMIN_ROLE_ID,
          description:
            'Platform operator: default platform permissions; purge requires an explicit grant',
          permissionIds: [
            'platform.tenants.approve',
            'platform.tenants.create',
            'platform.tenants.view',
          ],
        },
      });

      await expect(run(service)).resolves.toMatchObject({
        results: expect.arrayContaining([
          { resource: `iam-role:${OPERATOR_ADMIN_ROLE_ID}`, outcome: 'converged' },
        ]),
      });
      expect(iam.upsertRole).toHaveBeenCalledWith(
        expect.objectContaining({
          id: OPERATOR_ADMIN_ROLE_ID,
          description:
            'Platform operator: default platform permissions; purge requires an explicit grant',
          permissionIds: [
            'platform.entitlements.manage',
            'platform.operations.retry',
            'platform.operators.invite',
            'platform.operators.view',
            'platform.tenants.approve',
            'platform.tenants.create',
            'platform.tenants.delete',
            'platform.tenants.suspend',
            'platform.tenants.verify',
            'platform.tenants.view',
          ],
        }),
        OPERATOR_REALM,
        ACTOR,
        OPERATOR_ADMIN_ROLE_ID,
        { defaultGrant: true },
      );
    });

    it('leaves a MAILED pending invitation alone instead of spending one of its resends', async () => {
      // `invite` on a live pending row recycles the Keycloak account and increments
      // `resendCount`, so a command driven twice would burn the budget and then refuse
      // `invitation_resend_limit` — a converge that degrades what it converges. Worse than the
      // budget: the recycle DELETES the account, so the link already in the owner's inbox stops
      // working. `linkMailed: true` is what says there is such a link.
      const { service, invitations } = harness({
        invitationStatus: jest.fn().mockResolvedValue({
          success: true,
          status: 'pending',
          adminBindingPending: true,
          linkMailed: true,
        }),
      });

      await expect(run(service)).resolves.toMatchObject({
        success: true,
        invitationStatus: 'pending',
      });
      expect(invitations.invite).not.toHaveBeenCalled();
    });
  });

  describe('the first operator account arrives by invitation and never by a password', () => {
    it('invites the supplied address with the admin realm role and no credential of any kind', async () => {
      const { service, invitations } = harness();

      await run(service);

      expect(invitations.invite).toHaveBeenCalledTimes(1);
      const [request] = invitations.invite.mock.calls[0];
      expect(request).toEqual({
        tenantId: OPERATOR_REALM,
        email: ADMIN_EMAIL,
        // The literal, not the constant: the constant would move with the code under test.
        role: 'admin',
        actorId: ACTOR,
      });
      // Pinned as an absence, because the standing no-credentials rule is what this asserts:
      // nothing on this path may carry a password, a credential list or a reset instruction.
      const serialized = JSON.stringify(request);
      for (const forbidden of ['password', 'credential', 'secret', 'temporary']) {
        expect(serialized.toLowerCase()).not.toContain(forbidden);
      }
    });

    it('refuses BEFORE creating an invitation when the realm has no SMTP block', async () => {
      const { service, invitations } = harness({ smtpConfigured: false });

      await expect(run(service)).resolves.toMatchObject({
        success: false,
        failedResource: 'invitation',
        reason: OPERATOR_REALM_BOOTSTRAP_REASONS.smtpUnconfigured,
      });
      expect(invitations.invite).not.toHaveBeenCalled();
    });

    it('treats an absent smtpConfigured as unconfigured, so undefined refuses like false', async () => {
      const { service, keycloak, invitations } = harness();
      keycloak.ensureRealm.mockResolvedValue(converged([[`realm:${OPERATOR_REALM}`, 'unchanged']]));

      await expect(run(service)).resolves.toMatchObject({
        success: false,
        reason: OPERATOR_REALM_BOOTSTRAP_REASONS.smtpUnconfigured,
      });
      expect(invitations.invite).not.toHaveBeenCalled();
    });

    it('relays the invitation service own refusal rather than inventing one', async () => {
      const { service, invitations } = harness();
      invitations.invite.mockResolvedValue({
        success: false,
        degraded: false,
        reason: INVITATION_REASONS.revoked,
      });

      await expect(run(service)).resolves.toMatchObject({
        success: false,
        failedResource: 'invitation',
        reason: INVITATION_REASONS.revoked,
      });
    });

    it('reports a degraded invitation read instead of inviting over the top of it', async () => {
      const { service, invitations } = harness({
        invitationStatus: jest.fn().mockResolvedValue({
          success: false,
          degraded: true,
          reason: INVITATION_REASONS.revocationIncomplete,
        }),
      });

      await expect(run(service)).resolves.toMatchObject({
        success: false,
        failedResource: 'invitation',
        reason: INVITATION_REASONS.revocationIncomplete,
      });
      expect(invitations.invite).not.toHaveBeenCalled();
    });

    it('re-invites an EXPIRED invitation, because that one genuinely should be re-sent', async () => {
      const { service, invitations } = harness({
        invitationStatus: jest.fn().mockResolvedValue({ success: true, status: 'expired' }),
      });

      await run(service);

      expect(invitations.invite).toHaveBeenCalledTimes(1);
    });
  });

  describe('a role write that does not land is reported, not swallowed', () => {
    it('reports roleConvergeFailed and never reaches the invitation', async () => {
      const { service, iam, invitations } = harness();
      iam.upsertRole.mockRejectedValue(new Error('mongo is gone'));

      await expect(run(service)).resolves.toMatchObject({
        success: false,
        failedResource: `iam-role:${OPERATOR_ADMIN_ROLE_ID}`,
        reason: OPERATOR_REALM_BOOTSTRAP_REASONS.roleConvergeFailed,
      });
      expect(invitations.invite).not.toHaveBeenCalled();
    });

    it('does not relay the refusal message, which echoes permission keys', async () => {
      const { service, iam } = harness();
      iam.ensurePermissionCatalogEntries.mockRejectedValue(
        new Error('operator-reserved permission keys cannot be granted to this tenant: x.y.z'),
      );

      const result = await run(service);

      expect(JSON.stringify(result)).not.toContain('x.y.z');
    });
  });

  describe('the realm must PROVE it is the operator realm before anything is written to it', () => {
    it('asks for the operator purpose, so a name-addressed converge cannot be pointed at a customer', async () => {
      const { service, keycloak } = harness();

      await run(service);

      expect(keycloak.ensureRealm).toHaveBeenCalledWith({
        tenantId: OPERATOR_REALM,
        displayName: 'Veyviz Platform Operators',
        // The literal, not the constant: the constant would move with the code under test, and
        // what is being pinned is that SOME purpose is demanded at all.
        purpose: 'platform-operator',
      });
      expect(OPERATOR_REALM_PURPOSE).toBe('platform-operator');
    });

    it('writes NOTHING when the named realm cannot show that purpose', async () => {
      // The schedule this closes: `PLATFORM_OPERATOR_REALM` is set to a live customer's realm.
      // Every converge below is name-addressed, so without this the customer's realm is converged,
      // its realm roles are touched, and the operator role write hands `platform.tenants.*` to the
      // `prod.admin` that customer's own administrators already hold.
      const harnessed = harness();
      harnessed.keycloak.ensureRealm.mockResolvedValue({
        success: false,
        realm: OPERATOR_REALM,
        results: [],
        failedResource: `realm:${OPERATOR_REALM}`,
        reason: REALM_PURPOSE_MISMATCH_REASON,
      });

      await expect(run(harnessed.service)).resolves.toMatchObject({
        success: false,
        reason: REALM_PURPOSE_MISMATCH_REASON,
      });

      assertNothingWasWritten(harnessed);
    });
  });

  describe('holding the shared mesh token is not authorization to mint a platform operator', () => {
    it('refuses a caller that presents no assertion, and writes nothing', async () => {
      // `IAM_INTERNAL_SERVICE_TOKEN` is one key mounted into every pod in the cell. Before this,
      // any one of them could send this command with an `adminEmail` of its choosing.
      const harnessed = harness();

      await expect(
        run(harnessed.service, OPERATOR_REALM, { bootstrapAuthorization: undefined }),
      ).resolves.toMatchObject({
        success: false,
        reason: OPERATOR_REALM_BOOTSTRAP_REASONS.authorizationInvalid,
        results: [],
      });

      expect(harnessed.keycloak.ensureRealm).not.toHaveBeenCalled();
      assertNothingWasWritten(harnessed);
    });

    it('refuses an assertion computed under a different secret', async () => {
      const harnessed = harness();

      await expect(
        run(harnessed.service, OPERATOR_REALM, {
          bootstrapAuthorization: authorizationFor(OPERATOR_REALM, ADMIN_EMAIL, 'a-guessed-secret'),
        }),
      ).resolves.toMatchObject({
        success: false,
        reason: OPERATOR_REALM_BOOTSTRAP_REASONS.authorizationInvalid,
      });

      expect(harnessed.keycloak.ensureRealm).not.toHaveBeenCalled();
    });

    it('refuses a VALID assertion replayed at another address, which is the whole point of it', async () => {
      // The reported defect in one line: `actorId` is caller-controlled and `adminEmail` chose who
      // became a platform operator. Binding the address into the MAC is what stops a caller that
      // observed one legitimate call from re-sending it with its own address.
      const harnessed = harness();

      await expect(
        run(harnessed.service, OPERATOR_REALM, {
          adminEmail: 'attacker@example.test',
          bootstrapAuthorization: authorizationFor(OPERATOR_REALM, ADMIN_EMAIL),
        }),
      ).resolves.toMatchObject({
        success: false,
        reason: OPERATOR_REALM_BOOTSTRAP_REASONS.authorizationInvalid,
      });

      assertNothingWasWritten(harnessed);
      expect(harnessed.keycloak.ensureRealm).not.toHaveBeenCalled();
    });

    it('refuses an assertion minted for a different realm', async () => {
      const harnessed = harness();

      await expect(
        run(harnessed.service, OPERATOR_REALM, {
          bootstrapAuthorization: authorizationFor('kgf-studio', ADMIN_EMAIL),
        }),
      ).resolves.toMatchObject({
        success: false,
        reason: OPERATOR_REALM_BOOTSTRAP_REASONS.authorizationInvalid,
      });
    });

    it('refuses with its own reason when no bootstrap secret is mounted, never by allowing', async () => {
      // Absence must not be permissive, and it must not be reported as a bad assertion either:
      // one needs a deployment change and the other needs a correctly computed value.
      delete process.env.IAM_OPERATOR_BOOTSTRAP_SECRET;
      const harnessed = harness();

      await expect(run(harnessed.service)).resolves.toMatchObject({
        success: false,
        reason: OPERATOR_REALM_BOOTSTRAP_REASONS.authorizationUnconfigured,
        results: [],
      });

      expect(harnessed.keycloak.ensureRealm).not.toHaveBeenCalled();
      assertNothingWasWritten(harnessed);
    });

    it('accepts the secret from a CSI file mount, the way every other IAM secret arrives', async () => {
      const file = join(tmpdir(), `operator-bootstrap-secret-${process.pid}`);
      writeFileSync(file, `${BOOTSTRAP_SECRET}\n`);
      delete process.env.IAM_OPERATOR_BOOTSTRAP_SECRET;
      process.env.IAM_OPERATOR_BOOTSTRAP_SECRET_FILE = file;
      const { service } = harness();

      try {
        await expect(run(service)).resolves.toMatchObject({ success: true });
      } finally {
        rmSync(file, { force: true });
      }
    });

    it('accepts the hex the DOCUMENTED openssl recipe actually prints', async () => {
      // The one executable signing vector. Reproduce it by hand — this is the recipe from
      // `operator-realm-bootstrap.service.ts`'s `OPERATOR_BOOTSTRAP_SECRET_ENV` header with
      // OPERATOR_REALM, ADMIN_EMAIL and BOOTSTRAP_SECRET substituted:
      //
      //   printf 'command=%s\nrealm=%s\nadminEmail=%s' \
      //     iam.operator-realm.bootstrap veyviz-operators owner@veyviz.com |
      //     openssl dgst -sha256 -hmac 'a-deployment-bootstrap-secret' -hex |
      //     awk '{print $NF}'
      //
      // Executed against OpenSSL 3.5.5, whose labelled output is
      // `SHA2-256(stdin)= dddcaa…`. Without the `awk` the recipe hands the verifier that whole
      // line and is refused `operator_bootstrap_authorization_invalid` — the defect this vector
      // exists to keep closed. The hex is a LITERAL, not computed by `authorizationFor`: a vector
      // derived from this file's own helper would move with a format change and prove nothing.
      const { service } = harness();

      await expect(
        run(service, OPERATOR_REALM, {
          bootstrapAuthorization:
            'dddcaa3e6766cfa6efb3ac13fda85233f34636fb1fc4913c7e85844d457f6c3b',
        }),
      ).resolves.toMatchObject({ success: true });
    });

    it('refuses BEFORE it says whether the envelope named the operator realm', async () => {
      // Otherwise the one command that mints platform operators is an enumeration oracle: a
      // mesh-token holder learns the configured realm name by trying names until the refusal
      // changes. An unauthorized caller now gets the same answer whatever it names.
      const { service } = harness();

      await expect(
        run(service, 'kgf-studio', { bootstrapAuthorization: undefined }),
      ).resolves.toMatchObject({
        reason: OPERATOR_REALM_BOOTSTRAP_REASONS.authorizationInvalid,
      });
    });
  });

  describe('a crash before the link was mailed is repaired, not reported as done', () => {
    const readingBack = (row: Record<string, unknown>) =>
      harness({ invitationStatus: jest.fn().mockResolvedValue(row) });

    it('re-drives a pending row whose link was never sent', async () => {
      // Crash point 1: the claim landed and the process died before the send. `status` answers
      // `success: true, status: 'pending'` — which the first version of this converge reported as
      // `unchanged`, so the bootstrap said "done" for ever and the owner's inbox stayed empty.
      const { service, invitations } = readingBack({
        success: true,
        status: 'pending',
        linkMailed: false,
        adminBindingPending: true,
      });

      await expect(run(service)).resolves.toMatchObject({ success: true });

      expect(invitations.invite).toHaveBeenCalledTimes(1);
    });

    it('re-drives when the send result was ambiguous, so the row never recorded a mail', async () => {
      // Crash point 2: the mail may or may not have gone out; the write that would have recorded
      // it did not. The row is indistinguishable from crash point 1 and is treated the same.
      //
      // DECLARED, as what it costs: if the mail DID go out, the re-drive recycles the account and
      // that first link stops working. The owner receives two mails and the second one works. The
      // alternative is the state this finding is about — a bootstrap that can never be repaired.
      const { service, invitations } = readingBack({
        success: true,
        status: 'pending',
        adminBindingPending: true,
        // The field absent entirely, not `false`: a row written before it existed must also
        // re-drive rather than be assumed mailed.
      });

      await run(service);

      expect(invitations.invite).toHaveBeenCalledTimes(1);
    });

    it('re-drives when the account has been deleted out from under the invitation', async () => {
      // Crash point 3. Every link this invitation minted named that account, and Keycloak refuses
      // a link whose account is gone — so there is nothing live for the rebuild to destroy.
      const { service, invitations } = readingBack({
        success: true,
        status: 'pending',
        linkMailed: true,
        adminBindingPending: true,
        degraded: true,
        reason: INVITATION_REASONS.accountMissing,
      });

      await run(service);

      expect(invitations.invite).toHaveBeenCalledTimes(1);
    });

    it('reports an accepted invitation whose binding never landed, rather than calling it done', async () => {
      // Crash point 4. The human set their password and holds no product permission: told "done"
      // here, they open the console and are refused on every route with nothing to read.
      const { service, invitations } = readingBack({
        success: true,
        status: 'accepted',
        linkMailed: true,
        adminBindingPending: true,
      });

      await expect(run(service)).resolves.toMatchObject({
        success: false,
        failedResource: 'invitation',
        reason: OPERATOR_REALM_BOOTSTRAP_REASONS.invitationBindingPending,
        invitationStatus: 'accepted',
      });
      // Reported, never re-invited: the account is redeemed and `invite` would be a credential
      // reset. Re-driving the COMMAND is the repair, because `status` runs `convergeAdminBinding`.
      expect(invitations.invite).not.toHaveBeenCalled();
    });

    it('reports a degraded read on a successful status instead of rebuilding over a live link', async () => {
      // A degraded read is not evidence that no live link exists, so this one is reported and the
      // account is left exactly where it is.
      const { service, invitations } = readingBack({
        success: true,
        status: 'pending',
        linkMailed: false,
        adminBindingPending: true,
        degraded: true,
        reason: INVITATION_REASONS.tampered,
      });

      await expect(run(service)).resolves.toMatchObject({
        success: false,
        failedResource: 'invitation',
        reason: INVITATION_REASONS.tampered,
      });
      expect(invitations.invite).not.toHaveBeenCalled();
    });

    it('still reports an accepted, bound invitation as unchanged', async () => {
      const { service, invitations } = readingBack({
        success: true,
        status: 'accepted',
        linkMailed: true,
        adminBindingPending: false,
      });

      await expect(run(service)).resolves.toMatchObject({
        success: true,
        results: expect.arrayContaining([{ resource: 'invitation', outcome: 'unchanged' }]),
        invitationStatus: 'accepted',
      });
      expect(invitations.invite).not.toHaveBeenCalled();
    });
  });

  describe('a realm name the provisioner would fold is refused, not folded', () => {
    it('refuses a non-canonical PLATFORM_OPERATOR_REALM and writes nothing', async () => {
      // `platformOperatorRealm()` trims and deliberately does not case-fold; the provisioner
      // lower-cases every realm name before it converges anything. Composed, a configured
      // `Veyviz-Operators` provisions the Keycloak realm `veyviz-operators` while IAM, the
      // permission guard and every invitation operation target `Veyviz-Operators` — the operator
      // signs in and is refused on every route. The split is proved against the real provisioner
      // in `keycloak-provisioner.service.spec.ts`; this is the refusal that stops it happening.
      process.env.PLATFORM_OPERATOR_REALM = 'Veyviz-Operators';
      const harnessed = harness();

      await expect(
        harnessed.service.bootstrap({
          tenantId: 'Veyviz-Operators',
          adminEmail: ADMIN_EMAIL,
          actorId: ACTOR,
          bootstrapAuthorization: authorizationFor('Veyviz-Operators', ADMIN_EMAIL),
        }),
      ).resolves.toMatchObject({
        success: false,
        reason: OPERATOR_REALM_BOOTSTRAP_REASONS.realmNotCanonical,
        results: [],
      });

      expect(harnessed.keycloak.ensureRealm).not.toHaveBeenCalled();
      assertNothingWasWritten(harnessed);
    });

    it('accepts a realm that is already canonical, so the guard is not refusing everything', async () => {
      const { service } = harness();

      await expect(run(service)).resolves.toMatchObject({ success: true });
    });
  });

  describe('the inputs it will not guess', () => {
    it('requires an administrator address', async () => {
      const { service } = harness();

      await expect(
        service.bootstrap({ tenantId: OPERATOR_REALM, adminEmail: '  ', actorId: ACTOR }),
      ).rejects.toThrow(BadRequestException);
    });

    it('requires an actor, so the role write is attributable', async () => {
      const { service } = harness();

      await expect(
        service.bootstrap({ tenantId: OPERATOR_REALM, adminEmail: ADMIN_EMAIL, actorId: '' }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});

/**
 * The grant is DERIVED from what the gateway actually serves, rather than copied from it.
 *
 * WHY THIS BLOCK EXISTS. `OPERATOR_PERMISSION_IDS` named three keys; the suspension lane added
 * `POST tenants/:id/suspend` and `POST tenants/:id/reactivate`, both gated on
 * `platform.tenants.suspend`; and every test in this file stayed green, because every one of them
 * compared a literal here against a literal there. Two copies agreeing with each other is not
 * evidence about a third file. The console showed the first operator a stop button that 403'd.
 *
 * WHY THIS READS RUNTIME METADATA AND NOT SOURCE TEXT. Two earlier versions of this derivation read
 * the controller directory off disk -- first with a regular expression, then with a TypeScript AST
 * walk. The AST walk was a genuine improvement over the regex and was still the same defect one
 * layer down: it asserted about DECORATOR NAMES IN A FILE, and a decorator in a file is not a route
 * a browser can reach. Three mutations were reproduced against it and all three stayed GREEN:
 *
 *   1. delete `@Post('tenants')` and leave `@RequirePermission('platform.tenants.create')` behind --
 *      the route stops existing, nobody can create a tenant, and a scan that counts decorators still
 *      counts the key;
 *   2. change `RequirePermission` so it no longer writes `PERMISSIONS_KEY` -- every route becomes
 *      unguarded, and a scan reading the decorator's NAME cannot tell;
 *   3. drop `PlatformTenantsController` out of the module's `controllers` array -- Nest serves none
 *      of these routes at all, and a scan that walks a directory never looks at the module.
 *
 * Each of those is a way for the console and the grant to disagree while this file is green, and
 * none of them is reachable by reading source text, because in all three the source text still says
 * what it always said. So the derivation below asks the same three things Nest itself asks at
 * request time:
 *
 *   - WHICH CONTROLLERS ARE REGISTERED -- `Reflect.getMetadata('controllers', ApiDomainModule)`,
 *     the array `@Module` was constructed with, resolved through the same env-driven route-group
 *     selection a deployed pod uses (`API_GATEWAY_ROUTE_GROUPS`, set to `all` here so no cell
 *     profile can hide a platform route from this test);
 *   - WHICH OF THEIR METHODS ARE ROUTES -- `MetadataScanner.getAllMethodNames`, the call
 *     `RouterExplorer` itself makes, filtered by `METHOD_METADATA`, which only `@Get`/`@Post`/…
 *     write. The scanner walks the prototype CHAIN, so a route a controller INHERITS counts, which
 *     is what Nest serves; a method with a permission decorator and no HTTP verb is not a route and
 *     must not contribute a key;
 *   - WHAT EACH ROUTE ENFORCES -- `Reflector.getAllAndOverride(PERMISSIONS_KEY, [handler, class])`.
 *     Not a reproduction of the guard's precedence: the guard's own resolver, on the guard's own
 *     key imported from the gateway's decorator module, with the guard's own target order.
 *
 * The scan is not filtered to `platform.*`. Every key enforced on a platform route is a key the
 * operator needs, whatever its prefix; the grant happens to be all-`platform.` because that is all
 * these routes enforce today. An `iam.*` key appearing on a platform route must redden here so
 * somebody decides, rather than being filtered out of sight.
 *
 * THE LABEL THAT USED TO SIT HERE IS RETIRED, and the argument behind it was wrong. It said the
 * class-level fallback could only be `believed`, because a fixture controller would be "a second
 * implementation of Nest's precedence agreeing with the first". That held while the precedence was
 * ours — a hand-rolled `??` chain. It is not ours any more: `Reflector.getAllAndOverride` IS the
 * implementation, so a fixture exercising it is not a copy agreeing with a copy. The last describe
 * block in this file therefore covers both branches no real controller reaches today — an inherited
 * route and a class-level decorator — on controllers decorated with the gateway's real
 * `@RequirePermission`.
 *
 * Loading the gateway module costs a few seconds of ts-jest compilation on a cold cache. That is the
 * price of asking the running system instead of asking a file, and it is the whole point.
 */
const PLATFORM_CONTROLLER_PREFIX = 'api/platform';

// Nest's own scanner and Nest's own metadata resolver -- the same classes `RouterExplorer` and
// `PermissionsGuard` construct. Nothing here re-implements either.
const metadataScanner = new MetadataScanner();
const reflector = new Reflector();

type ControllerClass = new (...args: never[]) => object;

const controllerPath = (controller: ControllerClass): string =>
  (Reflect.getMetadata(PATH_METADATA, controller) as string | undefined) ?? '';

/**
 * Every method an HTTP verb decorator turned into a route -- INCLUDING INHERITED ONES.
 *
 * `MetadataScanner.getAllMethodNames` is the same call `RouterExplorer` makes to decide what a
 * controller serves, and it walks the prototype CHAIN. `Object.getOwnPropertyNames`, which this
 * used before, stops at the class's own prototype: a controller extending a base that carries a
 * decorated route would serve that route while this derivation never saw the key it enforces.
 */
const routeHandlersOf = (controller: ControllerClass): unknown[] =>
  metadataScanner
    .getAllMethodNames(controller.prototype)
    .map((name) => (controller.prototype as Record<string, unknown>)[name])
    .filter(
      (handler) =>
        typeof handler === 'function' &&
        Reflect.getMetadata(METHOD_METADATA, handler) !== undefined,
    );

/**
 * `PermissionsGuard.canActivate` reads
 * `reflector.getAllAndOverride(PERMISSIONS_KEY, [context.getHandler(), context.getClass()])`.
 * This calls THAT function on THAT key with THOSE targets in THAT order, rather than restating its
 * rule: the first defined value wins, so a handler decorator carrying no keys still shadows the
 * class decorator whole. Only the target order is ours, and the fixtures below pin it.
 */
const permissionsEnforcedOn = (controller: ControllerClass, handler: unknown): string[] =>
  reflector.getAllAndOverride<string[] | undefined>(PERMISSIONS_KEY, [
    handler as ControllerClass,
    controller,
  ]) ?? [];

const loadRegisteredPlatformControllers = async (): Promise<ControllerClass[]> => {
  const previousGroups = process.env.API_GATEWAY_ROUTE_GROUPS;
  const previousTicketSecret = process.env.WS_TICKET_SECRET;
  const previousTicketSecretFile = process.env.WS_TICKET_SECRET_FILE;
  // `all` rather than `core`: a platform route moved into another route group must still be seen.
  process.env.API_GATEWAY_ROUTE_GROUPS = 'all';
  // The gateway refuses to load without one. Length only; this signs nothing in this process.
  //
  // `WS_TICKET_SECRET_FILE` is removed rather than left alone, and the value is set unconditionally
  // rather than with `??=`, because `resolveSecretEnvValue` tries the FILE key first: an operator
  // shell carrying a path to a mounted secret that does not exist on this machine makes
  // `readFileSync` throw during the import, and this suite would fail on an environment variable
  // that has nothing to do with the operator grant.
  process.env.WS_TICKET_SECRET = 'operator-grant-derivation-ws-ticket-secret';
  delete process.env.WS_TICKET_SECRET_FILE;
  try {
    const { ApiDomainModule } = await import('../../../api-gateway/src/api-domain.module');
    const registered = (Reflect.getMetadata('controllers', ApiDomainModule) ??
      []) as ControllerClass[];
    return registered.filter((controller) =>
      controllerPath(controller).startsWith(PLATFORM_CONTROLLER_PREFIX),
    );
  } finally {
    if (previousGroups === undefined) delete process.env.API_GATEWAY_ROUTE_GROUPS;
    else process.env.API_GATEWAY_ROUTE_GROUPS = previousGroups;
    if (previousTicketSecret === undefined) delete process.env.WS_TICKET_SECRET;
    else process.env.WS_TICKET_SECRET = previousTicketSecret;
    if (previousTicketSecretFile === undefined) delete process.env.WS_TICKET_SECRET_FILE;
    else process.env.WS_TICKET_SECRET_FILE = previousTicketSecretFile;
  }
};

describe('the operator grant is derived from the gateway, not copied from it', () => {
  let platformControllers: ControllerClass[];

  beforeAll(async () => {
    platformControllers = await loadRegisteredPlatformControllers();
  });

  /**
   * CONTROL 1 of 2. An empty scan produces an empty expected set, and an empty set is trivially
   * satisfiable -- the exact defect class this block exists to close. This one fails if the module
   * stops registering a controller mounted under `api/platform` at all.
   *
   * It DISCRIMINATES from control 2 below, and that was proven rather than assumed: dropping
   * `PlatformTenantsController` from the module's `controllers` array reddens BOTH controls, while
   * making `RequirePermission` stop writing `PERMISSIONS_KEY` reddens control 2 ALONE. Two controls
   * that can only ever redden together are one control wearing two names.
   */
  it('finds a registered controller actually mounted under the platform prefix', () => {
    expect(platformControllers.map((controller) => controller.name)).toContain(
      'PlatformTenantsController',
    );
  });

  /**
   * CONTROL 2 of 2. Routes exist and not one of them enforces anything -- which is what a no-op
   * permission decorator looks like from here, and is a wide-open operator console rather than a
   * grant question. Asserted separately from the set equality below so the failure names the cause.
   */
  it('finds those routes enforcing at least one permission', () => {
    const enforced = platformControllers.flatMap((controller) =>
      routeHandlersOf(controller).flatMap((handler) => permissionsEnforcedOn(controller, handler)),
    );
    expect(enforced.length).toBeGreaterThan(0);
  });

  it('defaults every non-explicit key those routes enforce, and no other', () => {
    // Set equality, not containment, and deliberately so. Containment in one direction alone lets
    // an under-grant through (the operator gets a 403 on a button the console shows him); in the
    // other it lets an over-grant through (a key nobody authorised this account for). Both are
    // findings, and both should stop a merge rather than a deploy.
    const enforced = new Set(
      platformControllers.flatMap((controller) =>
        routeHandlersOf(controller).flatMap((handler) =>
          permissionsEnforcedOn(controller, handler),
        ),
      ),
    );
    expect([...OPERATOR_PERMISSION_IDS].sort()).toEqual([...enforced].filter(permission => !isExplicitOnlyPermission(permission)).sort());
    expect(OPERATOR_PERMISSION_IDS).not.toContain('platform.tenants.purge');
  });

  it('grants nothing that is not a real key in the canonical permission catalogue', () => {
    // `upsertRole` refuses a permission id with no `iam_permissions` row behind it -- but that
    // refusal lives in the real IamService, and every other test in this file mocks it. Without
    // this assertion a typo ('platform.tenants.suspned') would converge a role granting nothing at
    // all and the suite would be green about it.
    const canonical = new Set(flattenCanonicalPermissionCatalog());
    const unknown = OPERATOR_PERMISSION_IDS.filter((id) => !canonical.has(id));
    expect(unknown).toEqual([]);
  });
});

/**
 * WHAT THE DERIVATION MUST SEE, measured on controllers built here rather than on the real tree.
 *
 * No platform controller inherits a route today and none carries a class-level
 * `@RequirePermission`, so no mutation of the real tree can reach either branch — which is exactly
 * why they were the two places the derivation could be wrong and stay green. These fixtures reach
 * them.
 *
 * They are NOT a second implementation of Nest's rules agreeing with a first one. The helpers under
 * test call `MetadataScanner.getAllMethodNames` and `Reflector.getAllAndOverride` — Nest's own
 * scanner and Nest's own resolver, the same objects `RouterExplorer` and `PermissionsGuard` use.
 * What is asserted here is the only part that is ours: that we hand Nest a whole controller and the
 * target order `[handler, class]`. The routes are decorated with the gateway's real
 * `@RequirePermission`, so a decorator that stopped writing `PERMISSIONS_KEY` reddens these too.
 */
describe('the derivation sees what Nest serves, not only what a class declares', () => {
  // Deliberately keys the grant does NOT hold, so a derivation that saw them would move the set
  // equality above rather than agreeing with it by accident.
  //
  // `INHERITED_KEY` WAS `platform.tenants.delete` AND HAD TO MOVE, which is worth recording because
  // the reason is the fixture working as designed. The retry-and-purge lane added a real
  // `POST tenants/:id/delete` route, so that key is now GRANTED — and a fixture key the grant holds
  // proves nothing here: a derivation that wrongly picked it up off this synthetic controller would
  // still satisfy the set equality above, which is precisely the accident this comment warns about.
  // IT HAD TO MOVE A SECOND TIME, exactly as its own warning predicted. `platform.entitlements.manage`
  // took over from `platform.tenants.delete` on the argument that no route enforced it — and owner
  // decision D15's Plan & Features lane added `POST /api/platform/tenants/:id/modules`, which does.
  // `platform.support_access.approve` restores the property. Sweep before reusing any of these:
  // this trap re-arms itself every time the operator grant grows, and it has now re-armed twice.
  const INHERITED_KEY = 'platform.support_access.approve';
  const CLASS_LEVEL_KEY = 'platform.break_glass.execute';
  const HANDLER_KEY = 'platform.tenants.view';

  class InheritedRouteBase {
    @Get('inherited')
    @RequirePermission(INHERITED_KEY)
    inheritedRoute(): string {
      return 'inherited';
    }
  }

  class InheritingController extends InheritedRouteBase {
    @Post('own')
    @RequirePermission(HANDLER_KEY)
    ownRoute(): string {
      return 'own';
    }
  }

  // A key no platform route enforces and the grant does not hold, carried by a method that is NOT a
  // route. Distinct from every other key in this block so its arrival can only mean one thing.
  const NON_ROUTE_KEY = 'platform.support_access.approve';

  /**
   * SHADOWING, on a controller carrying NO unmarked route — and the reason it carries none is the
   * whole point.
   *
   * This and the fallback controller below were ONE fixture, holding an unmarked route and a marked
   * route together, and its expected set was the union `[CLASS_LEVEL_KEY, HANDLER_KEY]`. That set is
   * produced by shadowing AND by merging alike: the unmarked route hands the class key to the union
   * under either rule, so nothing in it could tell the two apart. MEASURED, not reasoned — swapping
   * `Reflector.getAllAndOverride` for `getAllAndMerge<string[]>` in `permissionsEnforcedOn` left the
   * whole suite green, so the guard semantics this block claims to pin were pinned nowhere. A merging
   * derivation OVER-GRANTS: every route on a class-guarded controller would hand the operator the
   * class key on top of its own.
   *
   * With no unmarked route the class key has exactly one way into the set — a merge — so the expected
   * set is the handler key ALONE, and `getAllAndMerge` reddens here.
   */
  @RequirePermission(CLASS_LEVEL_KEY)
  class ClassShadowedController {
    @Post('marked')
    @RequirePermission(HANDLER_KEY)
    markedRoute(): string {
      return 'marked';
    }
  }

  /**
   * FALLBACK, and the route filter that the fallback used to hide.
   *
   * `notARoute` carries its own `@RequirePermission` and NO HTTP verb. It used to carry none, and
   * inherited the class key instead — a key the unmarked route above it already contributed, so
   * neutering the `METHOD_METADATA` filter in `routeHandlersOf` changed nothing and left the suite
   * green. The real controllers cannot cover this either: none of them has a non-route method
   * carrying a permission decorator, so "a decorated method with no HTTP verb is not a route" was
   * asserted nowhere. Its own distinct key makes its arrival visible.
   */
  @RequirePermission(CLASS_LEVEL_KEY)
  class ClassFallbackController {
    @Get('unmarked')
    unmarkedRoute(): string {
      return 'unmarked';
    }

    // No HTTP verb: not a route, and must contribute nothing even though it is decorated.
    @RequirePermission(NON_ROUTE_KEY)
    notARoute(): string {
      return 'not-a-route';
    }
  }

  const keysDerivedFrom = (controller: ControllerClass): string[] =>
    [
      ...new Set(
        routeHandlersOf(controller).flatMap((handler) =>
          permissionsEnforcedOn(controller, handler),
        ),
      ),
    ].sort();

  /**
   * THE ONE THAT WAS RED. Nest scans the prototype CHAIN, so a controller extending a base with a
   * decorated route serves that route. A derivation enumerating `Object.getOwnPropertyNames` never
   * sees it: the key is enforced on a live route, absent from the expected set, and the operator
   * gets a 403 on a button nobody knew was guarded — the same defect this file already fixed one
   * level up.
   */
  it('sees a permission on a route the controller inherits rather than declares', () => {
    expect(keysDerivedFrom(InheritingController)).toEqual([HANDLER_KEY, INHERITED_KEY].sort());
  });

  /**
   * Retires the `believed` label the class-level fallback used to carry. Split from the shadowing
   * assertion below rather than sharing one union with it: a single expected set covering both
   * directions is satisfied by shadowing and by merging alike, which is how it stayed green while
   * the resolver was swapped underneath it.
   */
  it('falls back to the class decorator on a route that declares none', () => {
    expect(keysDerivedFrom(ClassFallbackController)).toEqual([CLASS_LEVEL_KEY]);
  });

  /**
   * The other direction, and the one that decides over-grant. `getAllAndOverride` returns the FIRST
   * defined value, so a handler decorator shadows the class decorator whole; `getAllAndMerge` would
   * return both and hand the operator `platform.break_glass.execute` for free.
   */
  it('lets a handler decorator shadow the class decorator whole rather than merge with it', () => {
    expect(keysDerivedFrom(ClassShadowedController)).toEqual([HANDLER_KEY]);
  });

  /**
   * Asserted separately from the fallback set above so the failure names its cause, the same way
   * controls 1 and 2 are split in the block before this one. A decorated method with no HTTP verb is
   * not a route Nest serves, and a key only it enforces is a key the operator must not be granted.
   */
  it('takes no key from a decorated method that no HTTP verb made into a route', () => {
    expect(keysDerivedFrom(ClassFallbackController)).not.toContain(NON_ROUTE_KEY);
  });
});
