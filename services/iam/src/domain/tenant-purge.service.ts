import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { TenantPurgeResult } from '@veyviz/contracts';
import type { Model } from 'mongoose';
import { KeycloakAdminService } from '../clients/keycloak-admin.service';
import { IamDestroyedPrincipalEntity } from '../models/iam-destroyed-principal.model';
import { IamInvitationEntity } from '../models/iam-invitation.model';
import { IamPrincipalBindingEntity } from '../models/iam-principal-binding.model';
import { IamRoleEntity } from '../models/iam-role.model';
import { IamRolePermissionEntity } from '../models/iam-role-permission.model';
import { LiveReaderSecurityOutboxEntity } from '../models/live-reader-security-outbox.model';
import { SessionRevocationEntity } from '../models/session-revocation.model';
import { platformOperatorRealm } from './iam.service';
import { StaffGroupsService } from './staff-groups.service';

/**
 * `iam.tenant.purge` — the one purge command that closes a SECURITY hole rather than reclaiming
 * storage, and the reason it is the handler this lane implemented first.
 *
 * A deleted customer whose Keycloak realm survives can still authenticate. The published catalog's
 * `ACTIVE`-only allowlist means the gateway refuses their requests, so the door is shut — but the
 * credentials, the sessions and the clients all still exist, and the only thing standing between
 * them and the product is one document that a bug, a rollback or a manual edit can change. Deleting
 * the realm removes the users, their passwords, their live sessions, the confidential clients and
 * the client secrets in one authoritative call.
 *
 * WHY REALM DELETION RATHER THAN ITERATING USERS, which was the other candidate and is what
 * `KeycloakAdminService.deleteUser` would have supported. Iterating leaves the realm, its clients,
 * its client secrets and its identity-provider configuration behind, and it leaves the ANSWER
 * dependent on a paged listing being complete. One `DELETE /admin/realms/{realm}` is the operation
 * Keycloak itself defines as removing the tenant's identity store, and it is atomic on their side.
 *
 * THREE REALMS ARE REFUSED OUTRIGHT, and the refusal is terminal rather than an empty success:
 * `master` and the configured admin realm (deleting either locks every operator out of Keycloak
 * permanently), `platform` (IAM's reserved governance tenant), and the configured
 * `PLATFORM_OPERATOR_REALM` (the staff console's own realm — deleting it removes every Veyviz
 * operator, including whoever is running the purge). The last one is read through
 * `platformOperatorRealm()`, the same function `iam.service.ts` uses to decide who may hold a
 * `platform.*` key, so the two cannot drift.
 *
 * A MISSING REALM IS A SUCCESS. Keycloak answers `404` to a delete of a realm that is not there,
 * and that is precisely the state a re-driven purge finds. Treating it as a failure would break
 * every resume, which is the property the whole purge chain is built on.
 */

/**
 * IAM's tenant-scoped collections, enumerated — and the enumeration is the load-bearing part.
 *
 * `iam_permissions` IS DELIBERATELY ABSENT and its absence is the one judgement in this file.
 * `IamPermissionEntity` carries NO `tenantId`: it is the global permission catalogue every tenant's
 * roles are written against. A `deleteMany({tenantId})` over it would match nothing, which is
 * harmless, and listing it would be worse than harmless — it would report a collection as purged
 * that this service cannot purge per tenant, and the next reader would believe the list is
 * complete in a way it is not.
 *
 * `iam_destroyed_principals` IS PRESENT, and it is the one entry that deserves an argument. It is a
 * tombstone — it records that a principal was destroyed — so it has the shape of evidence. It is
 * purged anyway, because the evidence that survives a tenant deletion is `policy-audit`'s hash
 * chain, which is a `TENANT_PURGE_SURVIVORS` member for exactly that purpose. Keeping a second,
 * unsigned copy of who existed inside the tenant's own authority after the tenant is gone is
 * retention nobody decided on.
 */
const PURGED_COLLECTIONS = [
  'iam_principal_bindings',
  'iam_roles',
  'iam_role_permissions',
  'iam_invitations',
  'session_revocations',
  'iam_destroyed_principals',
  'iam_live_reader_security_outbox',
] as const;

/** Matches `KeycloakProvisionerService`'s own realm grammar. Anchored, lowercase, no dots. */
const REALM_NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])$/;

@Injectable()
export class TenantPurgeService {
  private readonly logger = new Logger(TenantPurgeService.name);

  constructor(
    private readonly keycloak: KeycloakAdminService,
    @InjectModel(IamPrincipalBindingEntity.name)
    private readonly bindings: Model<IamPrincipalBindingEntity>,
    @InjectModel(IamRoleEntity.name)
    private readonly roles: Model<IamRoleEntity>,
    @InjectModel(IamRolePermissionEntity.name)
    private readonly rolePermissions: Model<IamRolePermissionEntity>,
    @InjectModel(IamInvitationEntity.name)
    private readonly invitations: Model<IamInvitationEntity>,
    @InjectModel(SessionRevocationEntity.name)
    private readonly revocations: Model<SessionRevocationEntity>,
    @InjectModel(IamDestroyedPrincipalEntity.name)
    private readonly destroyed: Model<IamDestroyedPrincipalEntity>,
    @InjectModel(LiveReaderSecurityOutboxEntity.name)
    private readonly securityOutbox: Model<LiveReaderSecurityOutboxEntity>,
    private readonly staffGroups: StaffGroupsService,
  ) {}

  /**
   * THE REALM GOES FIRST, AND THE ORDER IS THE DESIGN.
   *
   * A partial purge is always possible — the pod can be evicted between two awaits — so the question
   * is which half is safe to be left holding. Realm-first means a partial run leaves rows in IAM's
   * database describing a tenant nobody can authenticate as, which is inert. Rows-first would leave
   * a live realm whose users can still sign in while their roles and bindings are gone: a customer
   * who authenticates successfully and then gets an unpredictable authorization answer, which is
   * strictly worse than either complete state.
   *
   * `retryable: true` on a realm failure and NOT on a Mongo failure, and that asymmetry is
   * deliberate. A Keycloak that refuses or is unreachable is the ordinary rollout case and the next
   * attempt converges it. A `deleteMany` that throws is either a database this service cannot reach
   * — in which case IAM is failing every other command too and an operator needs to see that — or a
   * malformed filter, which no retry fixes. Terminal parks it in front of a person; that is the safe
   * direction for a half-purged customer.
   */
  async purgeTenant(tenantId: string): Promise<TenantPurgeResult> {
    const realm = tenantId.trim();
    if (!REALM_NAME_PATTERN.test(realm)) {
      return { ok: false, reason: 'iam_purge_tenant_id_not_a_realm' };
    }
    const reserved = this.reservedRealms();
    if (reserved.has(realm)) {
      // Terminal, and NOT an empty success. A purge that quietly did nothing for `master` would be
      // recorded on the operation timeline as IAM having purged the tenant.
      return { ok: false, reason: 'iam_purge_realm_is_reserved' };
    }

    const realmDeleted = await this.deleteRealm(realm);
    if (!realmDeleted.ok) return realmDeleted;

    const deleted: Record<string, number> = {};
    try {
      const staff = await this.staffGroups.purgeAfterRealmDeletion(realm);
      this.logger.log(`Staff group purge verified: groups removed=${staff.groups}, commands removed=${staff.commands}`);
      for (const [collection, model] of this.tenantScopedModels()) {
        const result = await model.deleteMany({ tenantId: realm }).exec();
        deleted[collection] = result?.deletedCount ?? 0;
      }
    } catch (error) {
      this.logger.error(
        `iam.tenant.purge could not clear its own collections for realm ${realm}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
      return { ok: false, reason: 'iam_purge_store_unavailable' };
    }
    return { ok: true, deleted };
  }

  /**
   * PAIRED WITH `PURGED_COLLECTIONS`, and the pairing is asserted rather than trusted.
   *
   * The names in that constant are what an operator reads on the timeline; these are the models that
   * are actually emptied. Two lists that are meant to agree and that nothing compares is how a
   * collection comes to be named in a report and never touched — so the length check below is the
   * cheapest thing that makes the pair one fact. `tenant-purge.service.spec.ts` pins the names too.
   */
  private tenantScopedModels(): ReadonlyArray<readonly [string, Model<unknown>]> {
    const models = [
      this.bindings,
      this.roles,
      this.rolePermissions,
      this.invitations,
      this.revocations,
      this.destroyed,
      this.securityOutbox,
    ] as unknown as Model<unknown>[];
    if (models.length !== PURGED_COLLECTIONS.length) {
      throw new Error('IAM purge collection list and model list disagree');
    }
    return PURGED_COLLECTIONS.map((collection, index) => [collection, models[index]] as const);
  }

  /**
   * `master`, the configured admin realm, `platform`, and the platform operator realm.
   *
   * The first three are `KeycloakProvisionerService.reservedRealms()`'s set, restated here rather
   * than imported because that function is private to a service this one must not depend on — and
   * restated with the fourth ADDED, which that set does not carry. It does not need to: a converge
   * of the operator realm is what the operator bootstrap does on purpose. A DELETE of it is not
   * something any code path should be able to reach, and reaching it would remove every Veyviz
   * operator including whoever pressed the button.
   */
  private reservedRealms(): ReadonlySet<string> {
    const reserved = new Set([
      'master',
      'platform',
      process.env.KEYCLOAK_ADMIN_REALM?.trim() || 'master',
    ]);
    const operator = platformOperatorRealm();
    if (operator) reserved.add(operator);
    return reserved;
  }

  private async deleteRealm(realm: string): Promise<TenantPurgeResult> {
    let response: Response;
    try {
      const session = await this.keycloak.openAdminSession();
      response = await session.request(`realms/${encodeURIComponent(realm)}`, {
        method: 'DELETE',
      });
    } catch (error) {
      this.logger.warn(
        `iam.tenant.purge could not reach Keycloak for realm ${realm}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
      // Retryable, including `keycloak_admin_not_configured`: that one arrives with a deploy, and a
      // retryable failure re-drives itself through the engine's backoff and then parks anyway once
      // the budget is spent. The alternative — terminal — would need an operator to re-drive by hand
      // for a case a rollout fixes on its own.
      return { ok: false, reason: 'iam_purge_keycloak_unreachable', retryable: true };
    }
    // 404 IS A SUCCESS. The realm is already gone, which is exactly what a re-driven purge finds.
    if (response.ok || response.status === 404) return { ok: true, deleted: {} };
    this.logger.warn(`iam.tenant.purge realm delete for ${realm} answered ${response.status}`);
    return { ok: false, reason: 'iam_purge_realm_delete_failed', retryable: true };
  }
}
