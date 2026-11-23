import { Injectable } from '@nestjs/common';
import { createHmac, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  deleteAlreadyGone,
  INVITATION_SHELL_ATTRIBUTE,
  KeycloakAdminService,
  readKeycloakSecret,
  type KeycloakAdminSession,
} from '../clients/keycloak-admin.service';

/**
 * Keycloak runtime provisioner (multi-tenant provisioning pack 03 WI-2).
 *
 * This is the Helm-hook bootstrap Job's `ensureRealm` / `ensureClient` / `ensureRealmRole`
 * logic (`deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml:408-611`) ported
 * into IAM-owned internal commands, so a tenant realm can be created at runtime with zero
 * Terraform, zero Helm and zero deploys. IAM is the home because it already owns the
 * Keycloak admin client and its credentials.
 *
 * Three properties are load-bearing and every one of them is covered by a spec:
 *
 * 1. **Converge-only.** Nothing here creates, updates, enables, disables or deletes a
 *    USER, and nothing here sends a password, a credential, or a `requiredActions` block.
 *    The Job's `ensureUser` (`:613-688`) is deliberately NOT ported — humans arrive by
 *    invitation only (pack 04), and the invitation aggregate is a later work item.
 * 2. **Idempotent.** Desired state is compared against what Keycloak actually holds before
 *    anything is written, so a second run issues zero writes and reports `unchanged`. The
 *    Job blind-PUTs on every upgrade; that is fine for a once-per-release hook and wrong
 *    for a step a saga retries.
 * 3. **A failure never reads as success** (delivery/03 RCA class 2). Every converge returns
 *    an explicit `success` plus a per-resource outcome, and a partial failure names the
 *    resource it died on and keeps the outcomes that did land.
 *
 * No Mongo, no transaction, no persisted state: these handlers are purely Keycloak-facing,
 * so the C8 replica-set prerequisite does not gate them. `iam.tenant.bootstrap-roles`
 * (pack 03 WI-3) DOES write Mongo and is deliberately not in this module.
 *
 * The Job stays in place for cell bootstrap (primary realm, system clients) and legacy
 * tenants. The two writers must never converge on the same realm, and today they can: the
 * Job loops every catalog tenant (`keycloak-prod-bootstrap.yaml:1061`) and its update body
 * (`:515`) does not strip `secret`, so a later `helm upgrade` can overwrite a saga-converged
 * realm and re-assert a rotated client secret. Both fixes are in `deploy/helm`, which this
 * lane does not own — requested in
 * `docs/platform/multi-tenant-provisioning/delivery/contract-requests/l2-1.md`. Until it
 * lands, WI-2 is incomplete.
 */

export const IAM_KEYCLOAK_ENSURE_REALM_COMMAND = 'iam.keycloak.ensure-realm' as const;
export const IAM_KEYCLOAK_ENSURE_CLIENTS_COMMAND = 'iam.keycloak.ensure-clients' as const;
export const IAM_KEYCLOAK_ENSURE_REALM_ROLES_COMMAND = 'iam.keycloak.ensure-realm-roles' as const;

/**
 * What a converge actually did to one resource. `unchanged` means zero writes were issued.
 *
 * `foreign` means zero writes were issued AND the converge declined to issue any: the resource
 * exists and was not written by this machinery, so this machinery does not own it. Reported rather
 * than folded into `unchanged` because the two are opposite facts — `unchanged` says the stored
 * value was compared and matches, `foreign` says it was deliberately not compared. Only
 * `tenant-role-bootstrap.service.ts` produces it; see `plannedOutcome` there for how ownership is
 * established.
 *
 * ADDING A VALUE HERE IS A CROSS-SERVICE CHANGE. `services/tenancy/src/iam-identity-provisioner.ts`
 * validates every outcome against a closed set and treats an unknown one as a MALFORMED reply, so
 * an older tenancy against a newer IAM refuses the step rather than passing it. That skew direction
 * is deliberate and fail-safe; the reverse (tenancy knowing a value IAM never sends) is inert.
 */
export type KeycloakConvergeOutcome = 'created' | 'converged' | 'unchanged' | 'foreign';

export type KeycloakResourceResult = {
  /**
   * `realm:<name>`, `client:<clientId>`, `role:<name>`, or a client sub-resource
   * (`client:<clientId>/protocol-mappers`, `.../default-client-scopes`,
   * `.../optional-client-scopes`). Sub-resources are reported separately because they are
   * written separately: a client can land and its mappers fail, and the report has to be
   * able to say so.
   */
  resource: string;
  outcome: KeycloakConvergeOutcome;
};

export type KeycloakConvergeResult = {
  success: boolean;
  realm: string;
  /** Outcomes for every resource that completed, including on a partial failure. */
  results: KeycloakResourceResult[];
  /** Native POST acknowledgements, retained even if later reconciliation fails. */
  clientCreationReceipts?: Array<{
    realm: string;
    clientId: string;
    clientUuid: string;
    invocationId: string;
  }>;
  /** Present only when `success` is false: the resource the converge died on. */
  failedResource?: string;
  /** Present only when `success` is false. Operator-safe code, never a payload or secret. */
  reason?: string;
  /**
   * `iam.keycloak.ensure-realm` only.
   *
   * True means exactly one thing: the platform's SMTP environment was complete enough to
   * produce a realm SMTP block, and that block was applied. It does NOT mean the relay
   * credentials were verified, that the relay accepts them, or that a message has ever been
   * delivered — nothing here talks to the relay. False is the stronger statement: Keycloak
   * definitely cannot send an action email from this realm, so pack 04 must not dispatch an
   * invitation. True means "worth attempting", not "proven to work".
   *
   * Declared here rather than left as an untyped extra, or the caller that the comment on
   * `smtpServer()` describes could not see the field at all.
   */
  smtpConfigured?: boolean;
};

/** `iam.keycloak.ensure-realm` request body. */
export type EnsureRealmInput = {
  tenantId: string;
  displayName: string;
  /**
   * What this realm is for. When set, an EXISTING realm must already carry the same value in
   * `veyviz.realmPurpose` or the converge refuses before writing anything; a realm this call
   * creates is stamped with it. Unset on every customer path — see `REALM_PURPOSE_ATTRIBUTE`.
   */
  purpose?: string;
};

/** `iam.keycloak.ensure-clients` request body. */
export type EnsureClientsInput = {
  tenantId: string;
  /** AUTH-001: the confidential direct-grant client is only created where it is allowed. */
  nativeCredentialLoginEnabled?: boolean;
};

/** `iam.keycloak.ensure-realm-roles` request body. */
export type EnsureRealmRolesInput = {
  tenantId: string;
  roles: string[];
};

/**
 * A Keycloak realm name is also the tenant slug and lands in URLs and token issuers.
 * Anchored, lowercase, no dots — deliberately tighter than the discovery-side
 * `[A-Za-z0-9._-]+`, because this side CREATES realms rather than reading them.
 */
const REALM_NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])$/;

/**
 * `platform` is IAM's reserved governance tenant, not a customer realm. The admin realm is
 * refused for the obvious reason: a tenant provisioner that can rewrite `master` can lock
 * every operator out of Keycloak.
 */
function reservedRealms() {
  return new Set(['master', 'platform', process.env.KEYCLOAK_ADMIN_REALM?.trim() || 'master']);
}

const REALM_ROLE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

type ClientOptions = {
  serviceAccountsEnabled?: boolean;
  directAccessGrantsEnabled?: boolean;
};

type ClientPlan = {
  clientId: string;
  /** Empty for public clients. A confidential client with no secret fails closed. */
  secret: string;
  /** Named so a missing secret can be reported as the deployment key an operator must set. */
  secretEnvKey: string;
  confidential: boolean;
  options: ClientOptions;
};

/**
 * A keyed fingerprint of the SMTP block as applied, password included, kept as a realm
 * attribute. Keycloak masks the password on read-back (`**********`), so comparing the block
 * itself can never see a rotated relay credential; comparing this can. The password itself is
 * never stored or logged, here or anywhere.
 *
 * Keyed, not a bare digest: every other field of the block (host, port, from, user, the two
 * TLS booleans) is either public or guessable, so an unkeyed SHA-256 over it is an offline
 * verifier for the one unknown — the relay password. Any Keycloak principal holding
 * `view-realm` or `realm-admin` can read realm attributes through the Admin API, so that
 * digest is reachable by more people than the credential is. See `smtpHashKey()`.
 */
const SMTP_CONFIG_HASH_ATTRIBUTE = 'veyviz.smtpConfigHash';

/** Marks what the attribute is, so a later reader cannot mistake it for a bare digest. */
const SMTP_CONFIG_HASH_PREFIX = 'hmac-sha256:';

/**
 * WHAT A REALM IS FOR, written by whoever provisioned it and READ BACK BEFORE ANY WRITE.
 *
 * A converge is deliberately blind to the difference between "the realm I meant" and "a realm that
 * happens to have this name". That is right for a customer tenant — the name comes from the tenancy
 * aggregate, which owns it — and wrong for the platform operator realm, whose name comes from one
 * environment variable on one Deployment. `PLATFORM_OPERATOR_REALM` set to a LIVE CUSTOMER's realm
 * makes `ensureRealm` converge that customer's realm, `ensureRealmRoles` touch its roles, and the
 * operator role write grant `platform.tenants.*` to the very `prod.admin` its own administrators
 * already hold. One wrong string in a values file, and a customer's administrators become platform
 * operators over every other customer.
 *
 * So a caller that has a purpose in mind states it, and an EXISTING realm must already carry that
 * purpose or nothing is written to it. Absent the marker the realm is refused — which covers a
 * customer realm and, equally, a hand-built one whose provenance nobody can vouch for.
 *
 * `purpose` is optional and every customer path leaves it unset, so nothing about customer tenant
 * provisioning changes: no marker is written and no marker is required.
 *
 * DECLARED CEILING, and it is the same one `INVITATION_SHELL_ATTRIBUTE` carries. A realm attribute
 * is not immutable — anything holding `realm-admin` on the Keycloak instance can forge or clear it.
 * This separates realms THIS platform provisioned for THIS purpose from realms it did not; it is
 * not a defence against an adversary who already holds Keycloak's admin credential, and that
 * adversary does not need this command. What it does close is the reported defect: a misconfigured
 * `PLATFORM_OPERATOR_REALM` silently escalating a customer realm.
 *
 * SECOND CEILING, stated because it fails CLOSED and stuck rather than open: a realm this platform
 * created before the marker existed reads back unmarked, so the operator bootstrap refuses it. The
 * remedy is an operator decision (mark it, or point the variable at a realm this command creates),
 * deliberately not a "trust it because it looks right" fallback.
 */
const REALM_PURPOSE_ATTRIBUTE = 'veyviz.realmPurpose';

/**
 * The refusal an existing realm produces when it cannot show the purpose the caller required.
 * Exported so a caller can distinguish it from a transport failure without matching on prose.
 */
export const REALM_PURPOSE_MISMATCH_REASON = 'realm_purpose_mismatch';

/**
 * The user-profile declaration for the invitation ownership marker, byte-for-byte as Keycloak
 * 24.0.4 echoes it back — measured, not guessed (`.review-scratch/l2inv-r6/marker-probe.txt`,
 * `Q5 marker declared`). Drift from what the server returns would make the whole-object
 * comparison in `ensureInvitationShellAttribute` false on every pass, so the converge would
 * re-PUT the profile for ever and never report `unchanged`.
 *
 * `permissions` is the security-bearing half. `view`/`edit` restricted to `admin` is what keeps
 * the attribute off the VERIFY_PROFILE form the invited human submits when they set their
 * password; adding `"user"` to either would let them read or rewrite their own account's
 * ownership proof. NOT `required`: every account that predates the declaration, and every account
 * this platform does not own, must stay creatable and updatable without it.
 */
const INVITATION_SHELL_DECLARATION = {
  name: INVITATION_SHELL_ATTRIBUTE,
  displayName: '',
  permissions: { view: ['admin'], edit: ['admin'] },
  multivalued: false,
} as const;

/**
 * The key the SMTP fingerprint is computed under. Best available rung wins:
 *
 * 1. `IAM_KEYCLOAK_SMTP_HASH_KEY` — a dedicated key for exactly this. Requested from L0 in
 *    `docs/platform/multi-tenant-provisioning/delivery/contract-requests/l2-1.md`; not
 *    mounted on IAM today, which is why the rungs below exist.
 * 2. `IAM_AUTHORIZATION_SNAPSHOT_SIGNING_SECRET` — IAM's existing HMAC key material
 *    (`authorization-snapshot-signer.ts:111`), read through the same CSI file convention.
 * 3. `KEYCLOAK_ADMIN_PASSWORD` — explicitly weaker: a credential doing double duty, and
 *    rotating it forces one spurious SMTP rewrite per realm. It is here because it is the
 *    one secret guaranteed present wherever this provisioner can run at all
 *    (`openAdminSession()` cannot open without it), so the fingerprint can never quietly
 *    degrade back to an unkeyed digest. Drop this rung once (1) is mounted.
 *
 * The property is the same on every rung and is the point: a `view-realm` principal reading
 * the realm representation gets an HMAC tag under a key they do not hold, not a digest they
 * can run a dictionary against. HMAC output does not leak its key, so rung 3 does not expose
 * the admin password either.
 */
function smtpHashKey() {
  return (
    readKeycloakSecret('IAM_KEYCLOAK_SMTP_HASH_KEY', 'IAM_KEYCLOAK_SMTP_HASH_KEY_FILE') ||
    readKeycloakSecret(
      'IAM_AUTHORIZATION_SNAPSHOT_SIGNING_SECRET',
      'IAM_AUTHORIZATION_SNAPSHOT_SIGNING_SECRET_FILE',
    ) ||
    readKeycloakSecret('KEYCLOAK_ADMIN_PASSWORD', 'KEYCLOAK_ADMIN_PASSWORD_FILE')
  );
}

/**
 * The protocol mappers Keycloak 26 seeds into each built-in client scope, keyed on the mapper
 * `name` AND its `protocolMapper` type — the mapper's identity, so an impostor that reuses a
 * seeded NAME with a claim-forging TYPE is still outside the baseline.
 *
 * A client scope carries its own protocol mappers, and those mappers live on the SCOPE, not on
 * the client — so `ensureProtocolMappers`, which reconciles a client's OWN mappers, is blind to
 * them. That made a mapper planted on a scope a managed client carries (e.g. `roles`) a
 * permanent claim leak every converge reported as `unchanged`. A client scope is realm-shared,
 * so its mappers are a surface every client in the realm reads and are NOT this provisioner's to
 * rewrite; `ensureClientScopes` therefore DETECTS rather than remediates — a scope carrying a
 * mapper outside this baseline fails the converge closed, naming the scope and the mapper.
 *
 * The profile/email/roles/web-origins values remain verbatim from Keycloak 24.0.5. Keycloak 25+
 * moved the mandatory OIDC `sub` and `auth_time` claims into the `basic` default client scope;
 * the two `basic` entries below were verified against the deployed Keycloak 26.7.4 catalogue.
 * The older values came from `OIDCLoginProtocolFactory` (`initBuiltIns` and
 * `createDefaultClientScopesImpl` / `addRolesClientScope` / `addWebOriginsClientScope`):
 * https://github.com/keycloak/keycloak/blob/24.0.5/services/src/main/java/org/keycloak/protocol/oidc/OIDCLoginProtocolFactory.java
 *
 * Only the scopes this provisioner assigns to a client are pinned; a desired scope with no
 * entry here fails closed rather than passing uninspected.
 */
const KC26_BASELINE_SCOPE_MAPPERS: Record<
  string,
  ReadonlyArray<readonly [name: string, protocolMapper: string]>
> = {
  basic: [
    ['sub', 'oidc-sub-mapper'],
    ['auth_time', 'oidc-usersessionmodel-note-mapper'],
  ],
  profile: [
    ['full name', 'oidc-full-name-mapper'],
    ['family name', 'oidc-usermodel-attribute-mapper'],
    ['given name', 'oidc-usermodel-attribute-mapper'],
    ['middle name', 'oidc-usermodel-attribute-mapper'],
    ['nickname', 'oidc-usermodel-attribute-mapper'],
    ['username', 'oidc-usermodel-attribute-mapper'],
    ['profile', 'oidc-usermodel-attribute-mapper'],
    ['picture', 'oidc-usermodel-attribute-mapper'],
    ['website', 'oidc-usermodel-attribute-mapper'],
    ['gender', 'oidc-usermodel-attribute-mapper'],
    ['birthdate', 'oidc-usermodel-attribute-mapper'],
    ['zoneinfo', 'oidc-usermodel-attribute-mapper'],
    ['locale', 'oidc-usermodel-attribute-mapper'],
    ['updated at', 'oidc-usermodel-attribute-mapper'],
  ],
  email: [
    ['email', 'oidc-usermodel-attribute-mapper'],
    ['email verified', 'oidc-usermodel-property-mapper'],
  ],
  roles: [
    ['realm roles', 'oidc-usermodel-realm-role-mapper'],
    ['client roles', 'oidc-usermodel-client-role-mapper'],
    ['audience resolve', 'oidc-audience-resolve-mapper'],
  ],
  'web-origins': [['allowed web origins', 'oidc-allowed-origins-mapper']],
  // Created by `DefaultClientScopes.createOfflineAccessClientScope`; it carries the
  // `offline_access` role scope mapping but no protocol mappers.
  offline_access: [],
};

/** A mapper's identity for baseline comparison. `\u0000` cannot occur in either field. */
const scopeMapperKey = (name: unknown, protocolMapper: unknown) =>
  `${String(name)}\u0000${String(protocolMapper)}`;

const KC26_BASELINE_SCOPE_MAPPER_KEYS: Record<string, Set<string>> = Object.fromEntries(
  Object.entries(KC26_BASELINE_SCOPE_MAPPERS).map(([scope, mappers]) => [
    scope,
    new Set(mappers.map(([name, protocolMapper]) => scopeMapperKey(name, protocolMapper))),
  ]),
);

class ConvergeFailure extends Error {
  constructor(
    readonly resource: string,
    readonly code: string,
  ) {
    super(code);
  }
}

function intEnv(key: string, fallback: number) {
  const parsed = Number(process.env[key]);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

/**
 * True when every key of `desired` is present and equal in `actual`, recursing into plain
 * objects. Subset rather than deep-equal because Keycloak echoes back dozens of defaults we
 * do not manage: a whole-object comparison of `attributes` or `smtpServer` would never
 * match, so every converge would write and `unchanged` would be unreachable.
 */
function isSubsetEqual(desired: unknown, actual: unknown): boolean {
  if (desired && typeof desired === 'object' && !Array.isArray(desired)) {
    if (!actual || typeof actual !== 'object' || Array.isArray(actual)) return false;
    const actualRecord = actual as Record<string, unknown>;
    return Object.entries(desired as Record<string, unknown>).every(
      ([key, value]) => value === undefined || isSubsetEqual(value, actualRecord[key]),
    );
  }
  return isDeepStrictEqual(desired, actual);
}

/**
 * Desired-state equality for one protocol mapper — WHOLE, not subset, unlike everything else
 * compared in this file.
 *
 * The realm and client representations are compared as subsets because Keycloak echoes back
 * dozens of defaults nobody here manages. A protocol mapper is the opposite: its
 * representation is exactly what was declared plus the server-assigned `id`, and every key of
 * its `config` changes what lands in a token. A subset comparison let an existing
 * `hub-api-audience` mapper keep every field declared here and add
 * `included.custom.audience=attacker-api` — the token audience widens, the converge reports
 * `unchanged`. So an unexpected key is drift, and drift is written back to desired.
 */
function mapperMatchesDesired(desired: Record<string, unknown>, actual: Record<string, unknown>) {
  const { id: _id, ...comparable } = actual;
  // KC24 serializes `ProtocolMapperRepresentation.consentText` as `null` on read-back (it is a
  // nullable field), and our desired mappers never set it. `defined()` strips `undefined`, not
  // `null`, so left in place that server-emitted null differs from desired on every pass and the
  // converge re-PUTs the mapper forever. It is not drift, so it is normalized away here — while
  // `config`, where an injected claim would hide, is still compared exactly.
  if (comparable.consentText === null) delete comparable.consentText;
  return isDeepStrictEqual(defined(desired), defined(comparable));
}

function defined(representation: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(representation).filter(([, value]) => value !== undefined),
  );
}

@Injectable()
export class KeycloakProvisionerService {
  constructor(private readonly keycloak: KeycloakAdminService) {}

  async isEnabledTenantRealm(tenantId: string): Promise<boolean> {
    try {
      const realm = this.assertRealm(tenantId);
      if (realm !== tenantId) return false;
      const session = await this.keycloak.openAdminSession();
      const response = await session.request(`realms/${encodeURIComponent(realm)}`);
      if (!response.ok) return false;
      const actual = await response.json();
      return actual?.realm === realm && actual?.enabled === true;
    } catch {
      return false;
    }
  }

  async ensureRealm(input: EnsureRealmInput): Promise<KeycloakConvergeResult> {
    const realm = this.assertRealm(input.tenantId);
    const displayName = input.displayName?.trim();
    if (!displayName) throw new Error('displayName is required');
    const purpose = input.purpose?.trim() || undefined;

    return this.converge(realm, async (session, results) => {
      const smtpServer = this.smtpServer();
      // Both markers live in the one `attributes` map Keycloak stores on the realm. Built with
      // `defined()` and only attached when non-empty, so a customer converge — no SMTP fingerprint
      // and no purpose — sends exactly what it sent before this landed.
      const attributes = defined({
        [SMTP_CONFIG_HASH_ATTRIBUTE]: smtpServer
          ? this.smtpConfigHash(realm, smtpServer)
          : undefined,
        [REALM_PURPOSE_ATTRIBUTE]: purpose,
      });
      const representation = defined({
        realm,
        enabled: true,
        attributes: Object.keys(attributes).length ? attributes : undefined,
        displayName,
        loginTheme: process.env.KEYCLOAK_LOGIN_THEME?.trim() || 'veyviz',
        loginWithEmailAllowed: true,
        // Self-registration stays shut on every realm this creates. The first
        // administrator arrives by invitation (pack 04), never by signing themselves up.
        registrationAllowed: false,
        resetPasswordAllowed: true,
        verifyEmail: false,
        revokeRefreshToken: true,
        accessTokenLifespan: intEnv('KEYCLOAK_ACCESS_TOKEN_LIFESPAN_SECONDS', 900),
        ssoSessionIdleTimeout: intEnv('KEYCLOAK_SSO_SESSION_IDLE_TIMEOUT_SECONDS', 28800),
        ssoSessionMaxLifespan: intEnv('KEYCLOAK_SSO_SESSION_MAX_LIFESPAN_SECONDS', 28800),
        bruteForceProtected: true,
        permanentLockout: false,
        maxFailureWaitSeconds: 900,
        minimumQuickLoginWaitSeconds: 60,
        waitIncrementSeconds: 60,
        failureFactor: 10,
        passwordPolicy: 'length(15) and maxLength(128) and notUsername(undefined)',
        smtpServer,
      });

      const resource = `realm:${realm}`;
      const existing = await this.call(session, resource, `realms/${encodeURIComponent(realm)}`);
      if (existing.status === 404) {
        await this.write(session, resource, 'realms', 'POST', representation, [201]);
        // Read-back is the step's exit evidence (pack 03 step 4), not decoration: a 201
        // from Keycloak has been followed by an absent realm often enough that the saga
        // needs the realm to answer before it moves on.
        const created = await this.call(session, resource, `realms/${encodeURIComponent(realm)}`);
        if (!created.ok)
          throw new ConvergeFailure(resource, `realm_read_back_failed_${created.status}`);
        results.push({ resource, outcome: 'created' });
      } else if (!existing.ok) {
        throw new ConvergeFailure(resource, `realm_lookup_failed_${existing.status}`);
      } else {
        const actual = (await this.readBody(existing, resource)) as Record<string, unknown>;
        // BEFORE THE COMPARISON AND BEFORE ANY WRITE. `results` is still empty here and the only
        // request issued so far is the GET above, so a refusal on this line is provably a converge
        // that touched nothing — which is the whole property, not a nicety. Putting it after the
        // subset comparison would still refuse, but only on a realm that happened to differ.
        if (
          purpose &&
          (actual.attributes as Record<string, unknown> | undefined)?.[REALM_PURPOSE_ATTRIBUTE] !==
            purpose
        ) {
          throw new ConvergeFailure(resource, REALM_PURPOSE_MISMATCH_REASON);
        }
        if (isSubsetEqual(this.comparableRealm(representation), actual)) {
          results.push({ resource, outcome: 'unchanged' });
        } else {
          await this.write(
            session,
            resource,
            `realms/${encodeURIComponent(realm)}`,
            'PUT',
            representation,
            [204],
          );
          results.push({ resource, outcome: 'converged' });
        }
      }

      // The realm exists on every path that reaches here, which is the only precondition the
      // user profile has. It is a separate resource because it is a separate write and a
      // separate failure: the realm can land and its profile fail, and the report must say so.
      await this.ensureInvitationShellAttribute(session, realm, results);
      return { smtpConfigured: Boolean(smtpServer) };
    });
  }

  /**
   * Declares `INVITATION_SHELL_ATTRIBUTE` on the realm's user profile, admin-only.
   *
   * WHY THIS IS PROVISIONING RATHER THAN A HAND-EDITED REALM. It is realm CONFIGURATION, and every
   * other piece of realm configuration this platform depends on is converged here — a marker that
   * only works on realms somebody remembered to edit is a marker that fails silently on the ones
   * they did not. `TenantInvitationService` is the only consumer, and it fails CLOSED without the
   * declaration: an undeclared attribute is dropped by Keycloak's default profile, so no account
   * carries the marker, so no account can be shown to be ours, so nothing gets deleted.
   *
   * WHAT AN UNDECLARED REALM COSTS, stated as what fails and to whom: on a realm that has never
   * run `ensure-realm` since this landed, a resend that crashed between building the replacement
   * account and recording it refuses with `invitation_account_not_owned` and stays refused. The
   * operator's remedy is to re-run realm provisioning; the invitation is stuck, not unsafe.
   *
   * WHOLE-OBJECT COMPARISON, like the protocol mappers and unlike the realm and client
   * representations. A subset comparison would accept a declaration whose `permissions.edit` had
   * grown `"user"`, and that single added string is what would put the marker on the
   * VERIFY_PROFILE form the invited human submits — letting them clear or forge their own account's
   * ownership proof. An unexpected key here is drift, and drift is written back to desired.
   *
   * THE READ-MODIFY-WRITE IS NOT OPTIONAL EITHER. The profile document carries `username`,
   * `email`, `firstName` and `lastName` with their validators and `required` roles; PUTting only
   * our attribute would drop all four, which breaks `createUser`'s optional name fields and the
   * VERIFY_PROFILE form. Measured default shape: `.review-scratch/l2inv-r6/marker-probe.txt` Q4.
   */
  private async ensureInvitationShellAttribute(
    session: KeycloakAdminSession,
    realm: string,
    results: KeycloakResourceResult[],
  ) {
    const resource = `realm-user-profile:${realm}`;
    const path = `realms/${encodeURIComponent(realm)}/users/profile`;
    const profile = (await this.readJson(session, resource, path)) as Record<string, unknown>;
    const attributes = Array.isArray(profile.attributes)
      ? (profile.attributes as Array<Record<string, unknown>>)
      : [];
    const declared = attributes.find((entry) => entry?.name === INVITATION_SHELL_ATTRIBUTE);
    if (declared && isDeepStrictEqual(defined(declared), INVITATION_SHELL_DECLARATION)) {
      results.push({ resource, outcome: 'unchanged' });
      return;
    }
    // A 200, not a 204 like the realm PUT: measured against the pinned Keycloak 24.0.4
    // (`.review-scratch/l2inv-r6/marker-probe.txt`, `Q5 profile PUT: 200`).
    await this.write(
      session,
      resource,
      path,
      'PUT',
      {
        ...profile,
        attributes: [
          ...attributes.filter((entry) => entry?.name !== INVITATION_SHELL_ATTRIBUTE),
          INVITATION_SHELL_DECLARATION,
        ],
      },
      [200],
    );
    results.push({ resource, outcome: declared ? 'converged' : 'created' });
  }

  async ensureClients(input: EnsureClientsInput): Promise<KeycloakConvergeResult> {
    const realm = this.assertRealm(input.tenantId);
    const plans = this.clientPlans(Boolean(input.nativeCredentialLoginEnabled));
    const appHost = this.assertClientConfig(plans);

    const invocationId = randomUUID();
    const receipts: NonNullable<KeycloakConvergeResult['clientCreationReceipts']> = [];
    const result = await this.converge(realm, async (session, results) => {
      for (const plan of plans) {
        await this.ensureClient(session, realm, appHost, plan, results, receipts, invocationId);
      }
      return {};
    });
    return receipts.length ? { ...result, clientCreationReceipts: receipts } : result;
  }

  async ensureNativeClient(input: EnsureClientsInput): Promise<KeycloakConvergeResult> {
    const realm = this.assertRealm(input.tenantId);
    if (input.nativeCredentialLoginEnabled !== true) {
      throw new Error('Native credential login must be enabled for native-only maintenance');
    }
    const plan = this.nativeClientPlan();
    const appHost = this.assertClientConfig([plan]);
    const representation = this.clientRepresentation(plan, appHost);
    const invocationId = randomUUID();
    const receipts: NonNullable<KeycloakConvergeResult['clientCreationReceipts']> = [];
    const result = await this.converge(realm, async (session, results) => {
      const resource = 'client:hub-mobile-native-direct/prerequisites';
      const desired = [
        ...(representation.defaultClientScopes as string[]),
        ...(representation.optionalClientScopes as string[]),
      ];
      const listed = await this.readJson(session, resource, `realms/${encodeURIComponent(realm)}/client-scopes`);
      if (!Array.isArray(listed)) throw new ConvergeFailure(resource, 'client_scope_catalogue_invalid');
      const scopes = listed as Array<{ id?: string; name?: string }>;
      for (const name of desired) {
        const matches = scopes.filter((scope) => scope?.name === name);
        if (matches.length !== 1 || typeof matches[0]?.id !== 'string' || !matches[0].id.trim()) {
          throw new ConvergeFailure(resource, `client_scope_unavailable_${name}`);
        }
      }
      // Shared prerequisites must pass before even the native client's first write.
      await this.assertScopeMappersPinned(session, realm, resource, desired, scopes, async () => scopes, true);
      await this.ensureClient(session, realm, appHost, plan, results, receipts, invocationId);
      return {};
    });
    return receipts.length ? { ...result, clientCreationReceipts: receipts } : result;
  }

  /**
   * Every piece of deployment configuration this command needs, checked in one pass and
   * named in one message.
   *
   * Two failure modes are being closed here. Failing on the first missing key sent an
   * operator round the deploy loop once per key. Worse, the client-secret check used to fire
   * mid-converge — after earlier clients had already been written — so a config an operator
   * could have fixed in one edit still left a half-provisioned realm behind. Nothing is
   * written until the whole set is present.
   */
  private assertClientConfig(plans: ClientPlan[]) {
    const appHost = process.env.APP_HOST?.trim();
    const missing: string[] = [];
    // Read from IAM's own environment rather than the request. The redirect URIs of a
    // realm's web client are an open-redirect surface, and a caller that could name the
    // host could point a tenant's sign-in at anything. The cell knows its own host.
    if (!appHost || !/^[a-z0-9.-]+$/i.test(appHost)) missing.push('APP_HOST');
    for (const plan of plans) {
      // Fail closed. Letting Keycloak mint a random secret would produce a client the
      // gateway and web app cannot authenticate as, on a realm that looks provisioned.
      if (plan.confidential && !plan.secret) missing.push(plan.secretEnvKey);
    }
    if (missing.length) {
      throw new Error(`missing IAM configuration for realm clients: ${missing.join(', ')}`);
    }
    return appHost as string;
  }

  async ensureRealmRoles(input: EnsureRealmRolesInput): Promise<KeycloakConvergeResult> {
    const realm = this.assertRealm(input.tenantId);
    const roles = Array.isArray(input.roles)
      ? [
          ...new Set(input.roles.map((role) => (typeof role === 'string' ? role.trim() : ''))),
        ].filter(Boolean)
      : [];
    if (!roles.length) throw new Error('roles is required');
    for (const role of roles) {
      if (!REALM_ROLE_NAME_PATTERN.test(role)) throw new Error(`invalid realm role name: ${role}`);
    }

    return this.converge(realm, async (session, results) => {
      for (const role of roles) {
        const resource = `role:${role}`;
        const existing = await this.call(
          session,
          resource,
          `realms/${encodeURIComponent(realm)}/roles/${encodeURIComponent(role)}`,
        );
        if (existing.status === 404) {
          await this.write(
            session,
            resource,
            `realms/${encodeURIComponent(realm)}/roles`,
            'POST',
            { name: role },
            [201],
          );
          results.push({ resource, outcome: 'created' });
          continue;
        }
        if (!existing.ok) {
          throw new ConvergeFailure(resource, `role_lookup_failed_${existing.status}`);
        }
        // A realm role carries nothing but its name here, so an existing one is by
        // definition already at desired state. `converged` is unreachable for roles.
        results.push({ resource, outcome: 'unchanged' });
      }
      return {};
    });
  }

  /**
   * Converges one client and its sub-resources, recording each outcome in `results` the
   * moment it lands rather than at the end. A client can be created and then have its mapper
   * convergence fail; reporting only on completion made that landed client vanish from the
   * evidence, which is the failure-reads-as-nothing-happened defect one level down.
   */
  private async ensureClient(
    session: KeycloakAdminSession,
    realm: string,
    appHost: string,
    plan: ClientPlan,
    results: KeycloakResourceResult[],
    receipts: NonNullable<KeycloakConvergeResult['clientCreationReceipts']>,
    invocationId: string,
  ): Promise<void> {
    const resource = `client:${plan.clientId}`;
    const representation = this.clientRepresentation(plan, appHost);
    const listPath = `realms/${encodeURIComponent(realm)}/clients?clientId=${encodeURIComponent(plan.clientId)}`;
    const matches = await this.readJson(session, resource, listPath);
    const existingId = Array.isArray(matches) ? (matches[0] as { id?: string })?.id : undefined;

    let clientUuid: string;
    if (!existingId) {
      const response = await this.write(
        session,
        resource,
        `realms/${encodeURIComponent(realm)}/clients`,
        'POST',
        representation,
        [201],
      );
      const location = response.headers.get('Location');
      let acknowledgedId: string | undefined;
      if (location) {
        try {
          const url = new URL(location, 'http://keycloak.invalid');
          const prefix = `/admin/realms/${encodeURIComponent(realm)}/clients/`;
          const offset = url.pathname.lastIndexOf(prefix);
          const id = offset >= 0 ? url.pathname.slice(offset + prefix.length) : '';
          if (!url.search && !url.hash && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
            acknowledgedId = id;
          }
        } catch { /* An invalid Location cannot prove which client was created. */ }
      }
      if (!acknowledgedId) throw new ConvergeFailure(resource, 'client_creation_receipt_missing');
      receipts.push({ realm, clientId: plan.clientId, clientUuid: acknowledgedId, invocationId });
      const created = await this.readJson(session, resource, listPath);
      const createdId = Array.isArray(created) ? (created[0] as { id?: string })?.id : undefined;
      if (!createdId) throw new ConvergeFailure(resource, 'client_read_back_failed');
      if (createdId !== acknowledgedId) throw new ConvergeFailure(resource, 'client_creation_read_back_mismatch');
      results.push({ resource, outcome: 'created' });
      clientUuid = createdId;
    } else {
      const update = this.clientUpdateRepresentation(representation);
      const actual = (await this.readJson(
        session,
        resource,
        `realms/${encodeURIComponent(realm)}/clients/${encodeURIComponent(existingId)}`,
      )) as Record<string, unknown>;
      if (isSubsetEqual(update, actual)) {
        results.push({ resource, outcome: 'unchanged' });
      } else {
        await this.write(
          session,
          resource,
          `realms/${encodeURIComponent(realm)}/clients/${encodeURIComponent(existingId)}`,
          'PUT',
          update,
          [204],
        );
        results.push({ resource, outcome: 'converged' });
      }
      clientUuid = existingId;
    }

    await this.ensureProtocolMappers(session, realm, resource, clientUuid, representation, results);
    // Default and optional scopes are separate Keycloak sub-resources; a client PUT does not
    // carry either, which is why omitting them from the update body left them unmanaged.
    await this.ensureClientScopes(
      session,
      realm,
      resource,
      clientUuid,
      'default',
      representation.defaultClientScopes,
      results,
    );
    await this.ensureClientScopes(
      session,
      realm,
      resource,
      clientUuid,
      'optional',
      representation.optionalClientScopes,
      results,
    );
  }

  /**
   * Full desired-state convergence of the client's own protocol mappers: missing added,
   * differing updated, and — the part that matters — unexpected ones REMOVED.
   *
   * Converge-only means desired state wins. A mapper nobody declared, sitting on a client
   * this provisioner manages, is drift; and the drift worth naming is a mapper that quietly
   * adds a claim to every token the tenant issues. Tolerating it would let `ensure-clients`
   * report `unchanged` over a claim leak. Mappers that come from a client SCOPE live on the
   * scope, not on the client, so nothing Keycloak owns is reachable from here.
   */
  private async ensureProtocolMappers(
    session: KeycloakAdminSession,
    realm: string,
    resource: string,
    clientUuid: string,
    representation: Record<string, unknown>,
    results: KeycloakResourceResult[],
  ) {
    const desired = (representation.protocolMappers ?? []) as Array<Record<string, unknown>>;
    if (!desired.length) return;
    const subResource = `${resource}/protocol-mappers`;
    const basePath = `realms/${encodeURIComponent(realm)}/clients/${encodeURIComponent(clientUuid)}/protocol-mappers/models`;
    const listed = (await this.readJson(session, subResource, basePath)) ?? [];
    const existing = (Array.isArray(listed) ? listed : []) as Array<Record<string, unknown>>;

    let wrote = false;
    for (const mapper of desired) {
      const match = existing.find((candidate) => candidate?.name === mapper.name);
      if (!match?.id) {
        await this.write(session, subResource, basePath, 'POST', mapper, [201]);
        wrote = true;
        continue;
      }
      if (mapperMatchesDesired(mapper, match)) continue;
      await this.write(
        session,
        subResource,
        `${basePath}/${encodeURIComponent(match.id as string)}`,
        'PUT',
        { ...mapper, id: match.id },
        [204],
      );
      wrote = true;
    }

    const desiredNames = new Set(desired.map((mapper) => mapper.name));
    for (const mapper of existing) {
      if (!mapper?.id || desiredNames.has(mapper.name)) continue;
      await this.write(
        session,
        subResource,
        `${basePath}/${encodeURIComponent(mapper.id as string)}`,
        'DELETE',
        undefined,
        [204],
      );
      wrote = true;
    }

    results.push({ resource: subResource, outcome: wrote ? 'converged' : 'unchanged' });
  }

  /**
   * Full desired-state convergence of the client's default or optional scope assignment,
   * through the dedicated client-scope endpoints — a client PUT carries neither, which is why
   * omitting them left both unmanaged.
   *
   * Both directions, and per-client. A scope an operator detached — `roles`, say — is put back,
   * where the converge used to report `unchanged` over a token missing its role claims. And a
   * scope assigned but NOT declared for this client is DETACHED, including a Keycloak-seeded one
   * like `microprofile-jwt` or `phone`: the realm-seeded set is the floor KC creates on a fresh
   * client, not a licence for a given client to keep any of it. `microprofile-jwt` on `hub-web`
   * would add `upn`/`groups`; `phone` would add phone claims — neither belongs, so a realm-wide
   * allowlist that retained them was a claim leak. Each managed client keeps EXACTLY the scopes
   * it declares in `clientRepresentation` (hub-api / hub-web: `basic`, `profile`, `email`, `roles`,
   * `web-origins` default and no optional; the mobile clients add `offline_access` optional).
   *
   * Then, because a client scope carries its own protocol mappers and those live on the SCOPE
   * — unreachable from `ensureProtocolMappers` — every scope the client will carry is checked
   * against its pinned mapper baseline, failing the converge closed on anything planted
   * there. The scope is realm-shared and not this provisioner's to rewrite, so it detects
   * rather than remediates: see `assertScopeMappersPinned`.
   *
   * Runs the whole reconciliation even when nothing is desired for this kind. `hub-api`
   * declares no optional scopes at all, and an early return there is exactly the client an
   * attacker would pick to park an alien scope on.
   */
  private async ensureClientScopes(
    session: KeycloakAdminSession,
    realm: string,
    resource: string,
    clientUuid: string,
    kind: 'default' | 'optional',
    desiredScopes: unknown,
    results: KeycloakResourceResult[],
  ) {
    const desired = (desiredScopes ?? []) as string[];
    const subResource = `${resource}/${kind}-client-scopes`;
    const clientScopesPath = `realms/${encodeURIComponent(realm)}/clients/${encodeURIComponent(clientUuid)}/${kind}-client-scopes`;
    const listed = (await this.readJson(session, subResource, clientScopesPath)) ?? [];
    const assigned = (Array.isArray(listed) ? listed : []) as Array<{ id?: string; name?: string }>;
    const assignedNames = new Set(assigned.map((scope) => scope?.name).filter(Boolean));
    const missing = desired.filter((name) => !assignedNames.has(name));
    const alien = assigned.filter(
      (scope) => scope?.id && scope.name && !desired.includes(scope.name),
    );

    // The realm client-scope catalogue, resolved at most once and only when needed: to attach a
    // missing scope, and to locate the id of a just-attached desired scope for the inspection.
    let catalogue: Array<{ id?: string; name?: string }> | undefined;
    const realmClientScopes = async () => {
      if (!catalogue) {
        const available =
          (await this.readJson(
            session,
            subResource,
            `realms/${encodeURIComponent(realm)}/client-scopes`,
          )) ?? [];
        catalogue = (Array.isArray(available) ? available : []) as Array<{
          id?: string;
          name?: string;
        }>;
      }
      return catalogue;
    };

    for (const name of missing) {
      const scope = (await realmClientScopes()).find((candidate) => candidate?.name === name);
      if (!scope?.id) throw new ConvergeFailure(subResource, `client_scope_unavailable_${name}`);
      await this.write(
        session,
        subResource,
        `${clientScopesPath}/${encodeURIComponent(scope.id)}`,
        'PUT',
        undefined,
        [204],
      );
    }
    for (const scope of alien) {
      await this.write(
        session,
        subResource,
        `${clientScopesPath}/${encodeURIComponent(scope.id as string)}`,
        'DELETE',
        undefined,
        [204],
      );
    }

    await this.assertScopeMappersPinned(
      session,
      realm,
      subResource,
      desired,
      assigned,
      realmClientScopes,
    );

    results.push({
      resource: subResource,
      outcome: missing.length || alien.length ? 'converged' : 'unchanged',
    });
  }

  /**
   * Fails the converge closed if any scope the client will carry holds a protocol mapper outside
   * its pinned baseline (`KC26_BASELINE_SCOPE_MAPPERS`). These mappers live on the SCOPE and
   * are invisible to the client's own mapper reconciliation, so a claim planted on `roles` (or
   * any assigned scope) was otherwise inherited by every managed client and reported `unchanged`.
   *
   * Detection, deliberately not remediation: a client scope is realm-shared, so rewriting its
   * mappers would silently alter a surface non-managed clients also read. Failing closed and
   * naming the scope + mapper hands the shared-scope decision to an operator instead of a
   * provisioner unilaterally editing something that is not its own.
   */
  private async assertScopeMappersPinned(
    session: KeycloakAdminSession,
    realm: string,
    subResource: string,
    desired: string[],
    assigned: Array<{ id?: string; name?: string }>,
    realmClientScopes: () => Promise<Array<{ id?: string; name?: string }>>,
    strictRead = false,
  ) {
    for (const name of desired) {
      const baseline = KC26_BASELINE_SCOPE_MAPPER_KEYS[name];
      // A desired scope with no pinned baseline cannot be vouched for — fail closed rather than
      // pass it uninspected. Reachable only if a new desired scope is added without a baseline.
      if (!baseline) throw new ConvergeFailure(subResource, `scope_baseline_unpinned_${name}`);
      const scopeId =
        assigned.find((scope) => scope?.name === name)?.id ??
        (await realmClientScopes()).find((scope) => scope?.name === name)?.id;
      // A desired scope the realm does not offer would already have failed the attach above.
      if (!scopeId) continue;
      const listed = await this.readJson(
        session,
        subResource,
        `realms/${encodeURIComponent(realm)}/client-scopes/${encodeURIComponent(scopeId)}/protocol-mappers/models`,
      );
      if (strictRead && (!Array.isArray(listed) || listed.some((mapper) =>
        !mapper || typeof mapper !== 'object' ||
        typeof mapper.name !== 'string' || typeof mapper.protocolMapper !== 'string'
      ))) {
        throw new ConvergeFailure(subResource, `scope_mapper_reply_invalid_${name}`);
      }
      for (const mapper of (Array.isArray(listed) ? listed : []) as Array<
        Record<string, unknown>
      >) {
        if (!baseline.has(scopeMapperKey(mapper?.name, mapper?.protocolMapper))) {
          throw new ConvergeFailure(
            subResource,
            `scope_mapper_unpinned_${name}:${String(mapper?.name)}`,
          );
        }
      }
    }
  }

  private nativeClientPlan(): ClientPlan {
    return {
      clientId: 'hub-mobile-native-direct',
      secret: readKeycloakSecret('MOBILE_OIDC_NATIVE_CLIENT_SECRET', 'MOBILE_OIDC_NATIVE_CLIENT_SECRET_FILE'),
      secretEnvKey: 'MOBILE_OIDC_NATIVE_CLIENT_SECRET',
      confidential: true,
      options: { directAccessGrantsEnabled: true },
    };
  }

  /**
   * The client set a customer realm needs, ported from the Job's `main()` (`:844-857`).
   * The bridge obtains a tenant-realm token before forwarding machine telemetry,
   * so every customer realm needs its service account as well. The cell Job
   * continues to own the primary realm; hub-e2e remains cell-only.
   */
  private clientPlans(nativeCredentialLoginEnabled: boolean): ClientPlan[] {
    return [
      {
        clientId: 'hub-api',
        secret: readKeycloakSecret('KEYCLOAK_CLIENT_SECRET_API', 'KEYCLOAK_CLIENT_SECRET_API_FILE'),
        secretEnvKey: 'KEYCLOAK_CLIENT_SECRET_API',
        confidential: true,
        options: {},
      },
      {
        clientId: 'hub-web',
        secret: readKeycloakSecret('KEYCLOAK_CLIENT_SECRET_WEB', 'KEYCLOAK_CLIENT_SECRET_WEB_FILE'),
        secretEnvKey: 'KEYCLOAK_CLIENT_SECRET_WEB',
        confidential: true,
        options: {},
      },
      { clientId: 'hub-mobile', secret: '', secretEnvKey: '', confidential: false, options: {} },
      {
        clientId: 'hub-bridge',
        secret: readKeycloakSecret('KEYCLOAK_CLIENT_SECRET_BRIDGE', 'KEYCLOAK_CLIENT_SECRET_BRIDGE_FILE'),
        secretEnvKey: 'KEYCLOAK_CLIENT_SECRET_BRIDGE',
        confidential: true,
        options: { serviceAccountsEnabled: true },
      },
      ...(nativeCredentialLoginEnabled
        ? [
            this.nativeClientPlan(),
          ]
        : []),
    ];
  }

  /** Ported verbatim in shape from the Job's `clientRepresentation` (`:449-513`). */
  private clientRepresentation(plan: ClientPlan, appHost: string) {
    const { clientId } = plan;
    const isWeb = clientId === 'hub-web';
    const isMobile = clientId === 'hub-mobile';
    const isNativeMobile = clientId === 'hub-mobile-native-direct';
    return defined({
      clientId,
      name: clientId,
      enabled: true,
      protocol: 'openid-connect',
      publicClient: !plan.confidential,
      clientAuthenticatorType: plan.confidential ? 'client-secret' : undefined,
      secret: plan.confidential ? plan.secret : undefined,
      standardFlowEnabled: isWeb || isMobile,
      implicitFlowEnabled: false,
      directAccessGrantsEnabled: plan.options.directAccessGrantsEnabled === true,
      serviceAccountsEnabled: plan.options.serviceAccountsEnabled === true,
      redirectUris: isWeb
        ? [`https://${appHost}/api/auth/callback/keycloak`]
        : isMobile
          ? ['veyviz://auth/callback']
          : [],
      webOrigins: isWeb ? [`https://${appHost}`] : [],
      baseUrl: isWeb ? `https://${appHost}` : undefined,
      rootUrl: isWeb ? `https://${appHost}` : undefined,
      attributes: isWeb
        ? { 'post.logout.redirect.uris': `https://${appHost}/*` }
        : isMobile
          ? {
              'pkce.code.challenge.method': 'S256',
              'post.logout.redirect.uris': 'veyviz://auth/callback',
            }
          : undefined,
      protocolMappers: [
        {
          name: 'realm-roles',
          protocol: 'openid-connect',
          protocolMapper: 'oidc-usermodel-realm-role-mapper',
          consentRequired: false,
          config: {
            'access.token.claim': 'true',
            'id.token.claim': 'true',
            'userinfo.token.claim': 'true',
            'claim.name': 'realm_access.roles',
            multivalued: 'true',
            'jsonType.label': 'String',
          },
        },
        {
          name: 'hub-api-audience',
          protocol: 'openid-connect',
          protocolMapper: 'oidc-audience-mapper',
          consentRequired: false,
          config: {
            'included.client.audience': 'hub-api',
            'id.token.claim': 'false',
            'access.token.claim': 'true',
          },
        },
      ],
      // `openid` is deliberately absent, unlike the Job's copy of this list. It is the OIDC
      // scope parameter, not a Keycloak client scope — no realm has one by that name, so
      // Keycloak silently dropped it on create. Now that the default scopes are reconciled
      // against what the realm actually offers, an assignment that can never be satisfied
      // would fail every converge.
      defaultClientScopes: ['basic', 'profile', 'email', 'roles', 'web-origins'],
      optionalClientScopes: isMobile || isNativeMobile ? ['offline_access'] : [],
    });
  }

  /**
   * The update body. Scopes and mappers come out because they are converged through their
   * own sub-resources — and `secret` comes out because this provisioner is converge-only:
   * re-asserting a secret on an existing client would overwrite one an operator rotated,
   * which is the same defect the Job's `preserveExistingPasswords` flag exists to stop.
   * A confidential client's secret is written once, on create.
   */
  private clientUpdateRepresentation(representation: Record<string, unknown>) {
    const {
      protocolMappers: _protocolMappers,
      defaultClientScopes: _defaultClientScopes,
      optionalClientScopes: _optionalClientScopes,
      secret: _secret,
      ...update
    } = representation;
    return update;
  }

  /**
   * The realm SMTP block, so Keycloak action emails work on a runtime-provisioned realm
   * (pack 03 WI-2, pack 04 WI-2 option 1). Built from the platform's own SMTP environment —
   * the same keys the alerts and reports senders read — never from the request.
   *
   * Returns undefined when SMTP is not configured, which leaves the key out of the realm
   * representation entirely rather than writing an empty block over a hand-configured one.
   * The caller sees `smtpConfigured: false` and can refuse to send invitations.
   */
  private smtpServer() {
    const host = process.env.SMTP_HOST?.trim();
    const from = (process.env.SMTP_FROM ?? process.env.ALERTS_EMAIL_FROM)?.trim();
    if (!host || !from) return undefined;
    const user = (process.env.SMTP_USER ?? process.env.SMTP_USERNAME)?.trim();
    const password =
      readKeycloakSecret('SMTP_PASS', 'SMTP_PASS_FILE') ||
      readKeycloakSecret('SMTP_PASSWORD', 'SMTP_PASSWORD_FILE');
    const secure = /^true$/i.test(process.env.SMTP_SECURE ?? 'false');
    return defined({
      host,
      port: String(intEnv('SMTP_PORT', 587)),
      from,
      fromDisplayName: process.env.SMTP_FROM_DISPLAY_NAME?.trim() || 'Veyviz',
      ssl: String(secure),
      starttls: String(!secure),
      auth: String(Boolean(user)),
      user: user || undefined,
      password: password || undefined,
    });
  }

  /**
   * The fingerprint stored as `veyviz.smtpConfigHash`, computed over the SMTP block as
   * applied — password included, which is the whole point: rotating the relay credential in
   * Secret Manager changes this tag, the realm's stored tag no longer matches, and the
   * converge rewrites the SMTP block instead of reporting `unchanged` over a dead credential
   * until some unrelated realm drift happened to force a write.
   *
   * HMAC rather than a plain digest, and it fails closed rather than falling back to one: an
   * unkeyed SHA-256 over a block whose every other field is public is an offline verifier for
   * the relay password, readable by any `view-realm` principal. See `smtpHashKey()` — a cell
   * that cannot reach Keycloak at all cannot reach this line either, so the failure is
   * unreachable in a deployment where the converge could have worked.
   */
  private smtpConfigHash(realm: string, smtpServer: Record<string, unknown>) {
    const key = smtpHashKey();
    if (!key) throw new ConvergeFailure(`realm:${realm}`, 'smtp_hash_key_unavailable');
    return `${SMTP_CONFIG_HASH_PREFIX}${createHmac('sha256', key)
      .update(JSON.stringify(smtpServer))
      .digest('hex')}`;
  }

  /**
   * The realm representation as it can be compared against a live realm.
   *
   * Keycloak returns the SMTP password masked (`**********`), so comparing it directly would
   * differ on every pass and `unchanged` would never be reachable. It comes out of the
   * comparison and `veyviz.smtpConfigHash` in `attributes` carries the rotation signal in its
   * place — see `smtpConfigHash`.
   */
  private comparableRealm(representation: Record<string, unknown>) {
    const smtpServer = representation.smtpServer as Record<string, unknown> | undefined;
    if (!smtpServer) return representation;
    const { password: _password, ...comparableSmtp } = smtpServer;
    return { ...representation, smtpServer: comparableSmtp };
  }

  private assertRealm(tenantId: unknown) {
    const realm = typeof tenantId === 'string' ? tenantId.trim().toLowerCase() : '';
    if (!REALM_NAME_PATTERN.test(realm)) throw new Error('tenantId is not a valid realm name');
    if (reservedRealms().has(realm)) throw new Error(`realm ${realm} is reserved`);
    return realm;
  }

  private async converge(
    realm: string,
    run: (
      session: KeycloakAdminSession,
      results: KeycloakResourceResult[],
    ) => Promise<Pick<KeycloakConvergeResult, 'smtpConfigured'>>,
  ): Promise<KeycloakConvergeResult> {
    const results: KeycloakResourceResult[] = [];
    try {
      const session = await this.keycloak.openAdminSession();
      const extra = await run(session, results);
      return { success: true, realm, results, ...extra };
    } catch (error) {
      if (error instanceof ConvergeFailure) {
        return {
          success: false,
          realm,
          results,
          failedResource: error.resource,
          reason: error.code,
        };
      }
      // Everything that touches Keycloak now goes through `call()` and arrives as a
      // ConvergeFailure naming its own resource, so what reaches here is a failure of the
      // converge itself — opening the admin session, or a defect in this file. The realm is
      // the honest resource for that: nothing below it was reached.
      return {
        success: false,
        realm,
        results,
        failedResource: `realm:${realm}`,
        reason: error instanceof Error ? error.message : 'keycloak_converge_error',
      };
    }
  }

  /**
   * Every Keycloak call a converge makes, so a transport failure names the resource it was
   * touching. A timeout, a reset connection or a DNS failure carries no HTTP status, so
   * before this it escaped `ConvergeFailure` entirely and the converge reported
   * `realm:<tenant>` as the failed resource however deep into the clients it actually was.
   */
  private async call(
    session: KeycloakAdminSession,
    resource: string,
    path: string,
    init?: RequestInit,
  ) {
    try {
      return await session.request(path, init);
    } catch (error) {
      throw this.transportFailure(resource, error);
    }
  }

  /**
   * The response BODY, under the same resource naming as the request that produced it.
   *
   * Headers arriving is not the call succeeding. A `200` whose body stalls or arrives
   * truncated throws from `json()`, and parsing outside the guard meant that error escaped
   * `ConvergeFailure` entirely — so the converge blamed `realm:<tenant>` however deep into the
   * clients it actually was, which is the same misreporting `call()` exists to stop. The
   * matching half of this fix is in `keycloak-admin.service.ts`, where the request timeout now
   * stays armed until the body has been read rather than being cleared on headers.
   */
  private async readBody(response: Response, resource: string) {
    try {
      return (await response.json()) as unknown;
    } catch (error) {
      throw this.transportFailure(resource, error);
    }
  }

  private transportFailure(resource: string, error: unknown) {
    const aborted = (error as { name?: string })?.name === 'AbortError';
    return new ConvergeFailure(resource, aborted ? 'keycloak_timeout' : 'keycloak_unreachable');
  }

  private async readJson(session: KeycloakAdminSession, resource: string, path: string) {
    const response = await this.call(session, resource, path);
    if (!response.ok) throw new ConvergeFailure(resource, `read_failed_${response.status}`);
    return this.readBody(response, resource);
  }

  private async write(
    session: KeycloakAdminSession,
    resource: string,
    path: string,
    method: 'POST' | 'PUT' | 'DELETE',
    body: Record<string, unknown> | undefined,
    expected: number[],
  ) {
    const response = await this.call(session, resource, path, {
      method,
      ...(body
        ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
        : {}),
    });
    // A DELETE that finds nothing is at desired state — including the retried DELETE whose
    // first attempt landed and lost its response. Insisting on 204 turned that into a
    // reported converge failure over work that had already succeeded.
    if (!expected.includes(response.status) && !deleteAlreadyGone(method, response.status)) {
      throw new ConvergeFailure(
        resource,
        `write_failed_${method.toLowerCase()}_${response.status}`,
      );
    }
    return response;
  }
}
