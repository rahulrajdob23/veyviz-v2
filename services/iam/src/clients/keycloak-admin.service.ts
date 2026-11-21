import { Injectable } from '@nestjs/common';
import { existsSync, readFileSync } from 'node:fs';

type KeycloakAdminConfig = {
  baseUrl: string;
  adminRealm: string;
  adminUser: string;
  adminPassword: string;
  timeoutMs: number;
  retries: number;
};

/**
 * One authenticated Keycloak Admin API conversation: the token is fetched once and reused
 * for every request, which is what a converge pass needs (a realm converge is a dozen
 * calls, and re-authenticating per call would be a dozen password grants).
 *
 * `path` is relative to `admin/`, e.g. `realms` or `realms/acme/clients`. It goes through
 * the same base-URL assertion and retry policy as every other call in this service, so a
 * caller cannot steer a request off the configured Keycloak.
 */
export type KeycloakAdminSession = {
  request(path: string, init?: RequestInit): Promise<Response>;
};

/**
 * A credential from either the direct env var or a file mount (CSI, per AUTH-001).
 * Module-level so callers outside this class can read their own secrets the same way
 * rather than growing a second, subtly different resolver.
 */
export function readKeycloakSecret(directKey: string, fileKey: string) {
  const direct = process.env[directKey]?.trim();
  if (direct) return direct;

  const filePath = process.env[fileKey]?.trim();
  if (!filePath || !existsSync(filePath)) return '';
  return readFileSync(filePath, 'utf8').trim();
}

export type UserDisplayNameHints = {
  email?: string;
  preferredUsername?: string;
  username?: string;
  name?: string;
  givenName?: string;
  familyName?: string;
};

export type TenantDiscoveryCandidate = {
  realm: string;
  displayName: string;
};

/**
 * `createUser` input. There is no password field and there never may be — see `pack-04:3-6`.
 * `realmRoles` are Keycloak realm role NAMES that already exist in the realm
 * (`iam.keycloak.ensure-realm-roles` creates them); this never creates a role.
 *
 * `realmRoles` HAS THREE STATES, NOT TWO, AND CONFLATING TWO OF THEM WAS A REAL DEFECT. Absent
 * (`undefined`) means "this caller is not specifying roles", so the account's roles are left
 * exactly as they are. An empty array means "converge to no product role", and it REMOVES what
 * the account holds. A non-empty array means "converge to exactly this set". Round 4 turned an
 * omitted field into `[]` at the controller and then made `[]` a silent no-op in
 * `assignRealmRoles`, so `iam.users.create` could answer success while leaving privileges nobody
 * had asked for in place. The two are now distinct in the type and at both wire surfaces, and the
 * internal HTTP route refuses `[]` outright (`InternalCreateUserSchema`) so the destructive one
 * cannot arrive by accident from a caller that merely built an empty list.
 */
export type CreateUserInput = {
  email: string;
  firstName?: string;
  lastName?: string;
  realmRoles?: string[];
  /**
   * Stamp `INVITATION_SHELL_ATTRIBUTE` on the account this call CREATES, so a later call can tell
   * an account this platform made for an invitation from one any other writer put at the address.
   * Only `TenantInvitationService` sets it — see that attribute's own header for why marking every
   * account would destroy the very distinction the marker exists to draw.
   *
   * It has no effect when the address is already taken: Keycloak answers 409 and the whole request
   * body, attributes included, is discarded. That is the correct behaviour and not a limitation —
   * adopting an account must never be able to forge the proof that we created it.
   */
  ownershipMarker?: boolean;
};

/**
 * The realm-MANAGED, admin-only user attribute that says "this platform created this account as an
 * invitation shell". It is the only durable answer to "is this account mine to destroy", and
 * `TenantInvitationService` refuses every delete without it.
 *
 * ROUND 5 RECORDED IN SOURCE THAT A MARKER ATTRIBUTE WAS "MEASURED NOT TO WORK", AND THAT WAS THE
 * WRONG EXPERIMENT. Its probe wrote an UNMANAGED attribute under a realm's DEFAULT user profile,
 * where Keycloak 24 drops it — true, and irrelevant. Keycloak 24 also lets a realm DECLARE
 * attributes through `PUT /admin/realms/{realm}/users/profile`, and a declared attribute is stored
 * like any other. `KeycloakProvisionerService.ensureRealm` makes that declaration.
 *
 * MEASURED against the pinned `quay.io/keycloak/keycloak:24.0.4` with a live SMTP sink
 * (`.review-scratch/l2inv-r6/marker-probe.txt`, `readback-probe.txt`), every step:
 *
 *   profile PUT declaring it admin-only            -> 200, echoed back on the next GET
 *   POST /users carrying the attribute             -> 201, attribute STORED
 *   bootstrap-hook shaped PUT (no `attributes`)    -> 204, marker SURVIVES
 *   our own disableUser echo PUT (no `attributes`) -> 204, marker SURVIVES
 *   human redeems link and sets a password         -> marker SURVIVES, credential appears
 *   PUT /users/{id}/reset-password                 -> 204, marker SURVIVES
 *   account created WITHOUT it                     -> reads back absent  (the control)
 *
 * WHAT IT IS NOT: a signature. Measured in the same run, an admin PUT that DOES carry an
 * `attributes` map writes or clears it at will (`Q11 AFTER forge: ["forged"]`). Anything holding
 * this realm's admin credential can forge it — but that credential is IAM's own, and the two
 * writers this marker has to separate from (`iam.users.create` and the chart's Keycloak bootstrap
 * Job) send no `attributes` at all, which is why they cannot forge it by accident. It separates
 * platform writers, not attackers who already hold the realm.
 *
 * `admin`-only `view`/`edit` permissions are what keep it off the VERIFY_PROFILE form the human
 * meets on redemption, so the invited administrator can neither see it nor submit it.
 */
export const INVITATION_SHELL_ATTRIBUTE = 'veyvizInvitationShell';

/** Reads the marker off a full user representation. Brief representations do not carry it. */
function hasOwnershipMarker(user: { attributes?: unknown }): boolean {
  const attributes = user.attributes as Record<string, unknown> | undefined;
  const held = attributes?.[INVITATION_SHELL_ATTRIBUTE];
  return Array.isArray(held) ? held.some((value) => value === 'true') : held === 'true';
}

export type TenantDiscoveryMatch = TenantDiscoveryCandidate & { role?: string };

/** Realm roles Keycloak creates itself; they are not the account's product role. */
const KEYCLOAK_BUILT_IN_REALM_ROLES = new Set(['offline_access', 'uma_authorization']);

/**
 * Only methods that are safe to repeat are retried. A POST creates: a network failure after
 * Keycloak accepted the request but before the response arrived is indistinguishable from one
 * before it accepted, so a retried POST can create the resource twice. GET/PUT/DELETE reach
 * the same end state however often they run.
 *
 * THE METHOD IS NOT ALWAYS THE ANSWER. `execute-actions-email` is a PUT that MINTS AND MAILS a
 * fresh one-time action link on every invocation — it does not reach the same end state however
 * often it runs, it produces one more credential-equivalent link each time. Callers whose
 * side effect is not idempotent pass `{ retry: false }` to `request()` and opt out by name.
 */
const RETRYABLE_METHODS = new Set(['GET', 'PUT', 'DELETE']);

/**
 * The user-representation fields `disableUser` is willing to echo back to Keycloak.
 *
 * An ALLOWLIST rather than the whole fetched representation. `fetchUser` returns an unvalidated
 * `Record<string, unknown>` straight off the wire; spreading it into the update meant that a
 * custom user-storage provider, a proxy, a test double or a future Keycloak representation
 * carrying `credentials` / `password` / `temporary` would have been replayed back into a write.
 * Stock Keycloak 24 does not put credential material in `GET /users/{id}`, so this closes a
 * boundary rather than a live leak — but `pack-04:3-6` is absolute and should not depend on the
 * server's discretion.
 *
 * `requiredActions` is on the list and is load-bearing, not profile decoration: the invitation
 * lifecycle reads it to decide `pending` vs `accepted`. If a Keycloak version ever treated an
 * absent field as a clear, dropping it here would silently report a revoked invitation as
 * accepted. Echoing the identity fields keeps this update behaving identically under both
 * Keycloak merge semantics (fields absent are left alone / fields absent are cleared).
 */
const DISABLE_USER_ECHO_FIELDS = [
  'id',
  'username',
  'email',
  'firstName',
  'lastName',
  'emailVerified',
  'requiredActions',
] as const;

/**
 * A DELETE that finds nothing has reached the state it asked for. This is also exactly what a
 * retried DELETE sees when the first attempt landed and its response dropped on the way back —
 * `RETRYABLE_METHODS` includes DELETE, so that is a normal outcome, not an anomaly. Reading
 * that `404` as failure turns a converge that succeeded into a converge that reports failure.
 *
 * Exported and used at every DELETE site rather than patched at the one the review named, so
 * a later caller does not reintroduce it.
 */
export const deleteAlreadyGone = (method: string, status: number) =>
  method.toUpperCase() === 'DELETE' && status === 404;

const RETRY_BACKOFF_BASE_MS = 100;

/**
 * `IAM_KEYCLOAK_RETRIES` is capped rather than trusted. The provisioning saga already retries
 * the whole step, so a misconfigured per-request count multiplies against that into a burst
 * at Keycloak instead of riding out a blip.
 */
const MAX_KEYCLOAK_RETRIES = 5;

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * How much of the admin token's own lifetime is given back so it cannot expire in flight, and the
 * ceiling on how long one is held whatever Keycloak claims.
 *
 * The skew has to cover a whole call chain, not one request: `disableUser` takes a token, logs the
 * user out, reads the account and PUTs it back, and `IAM_KEYCLOAK_TIMEOUT_MS` alone can be seconds
 * per hop with retries on top. Ten seconds is comfortably more than that chain and still leaves a
 * 60-second token — Keycloak's own default for `master` — usable for 50.
 *
 * The ceiling exists because `expires_in` is a claim by a realm an operator can reconfigure, and a
 * token held for hours is a token that outlives the reason it was safe to hold. Four minutes keeps
 * the reconciler at one grant per cycle at any poll interval it uses.
 */
const ADMIN_TOKEN_SKEW_SECONDS = 10;
const ADMIN_TOKEN_MAX_HOLD_SECONDS = 240;

/** Copies only `DISABLE_USER_ECHO_FIELDS`, and only when present. See that constant for why. */
function pickEchoFields(user: Record<string, unknown>): Record<string, unknown> {
  const picked: Record<string, unknown> = {};
  for (const field of DISABLE_USER_ECHO_FIELDS) {
    if (user[field] !== undefined) picked[field] = user[field];
  }
  return picked;
}

type KeycloakUser = {
  id?: string;
  username?: string;
  email?: string;
  firstName?: string;
  lastName?: string;
  enabled?: boolean;
};

@Injectable()
export class KeycloakAdminService {
  /**
   * THE ADMIN TOKEN, HELD RATHER THAN RE-BOUGHT ON EVERY CALL, AND IT IS A LOAD FIX WITH A MEASURED
   * SUBJECT. Every one of the twelve public methods below opened with `getAccessToken`, which is a
   * full `grant_type=password` against `admin-cli` — a PBKDF2 verification on the same Keycloak that
   * serves customer sign-in. So one `readUserAccount` cost a sign-in, and the invitation reconciler
   * sweeping a page of 25 pending rows cost 25 of them per cycle. Cached here rather than at the
   * reconciler because the reconciler is only the loudest of the twelve callers.
   *
   * KEYED BY THE IDENTITY THE GRANT WOULD USE, so a rotated base URL, admin realm or admin user can
   * never be served a token minted for a different one. The password is deliberately NOT in the key:
   * a bearer token stays valid after the password behind it rotates, so re-granting on a rotation
   * would be work with nothing behind it.
   *
   * DECLARED: a token revoked out of band — an admin session logout in Keycloak — keeps being
   * presented until it expires, so calls fail closed (`degraded`) for up to
   * `ADMIN_TOKEN_MAX_HOLD_SECONDS` instead of recovering on the next call. Not worth a 401-invalidate
   * branch: the window is bounded, it self-heals with no operator action, and every affected path
   * already returns a degraded read rather than a wrong answer.
   */
  private held?: { key: string; token: string; expiresAt: number };

  async readStaffLabels(tenantId: string, ids: string[]): Promise<{ available: false } | { available: true; items: Array<{ id: string; label: string }> }> {
    if (!tenantId.trim() || ids.length < 1 || ids.length > 2 || new Set(ids).size !== ids.length || ids.some(id => !id.trim() || id !== id.trim() || id.length > 200)) return { available: false };
    const config = this.getConfig(); if (!config) return { available: false };
    try {
      const token = await this.getAccessToken(config), users = await Promise.all(ids.map(id => this.fetchUser(config, tenantId, id, token)));
      const items = users.map((user, index) => {
        if (!user || user.id !== ids[index] || user.enabled !== true) return null;
        const names = [user.firstName, user.lastName].filter((name): name is string => typeof name === 'string' && !!name.trim()).map(name => name.trim());
        const label = names.join(' ') || (typeof user.username === 'string' ? user.username.trim() : '');
        return label && label !== ids[index] && !label.includes('@') && label.length <= 200 && !/[\u0000-\u001f\u007f]/.test(label) ? { id: ids[index], label } : null;
      });
      if (items.some(item => !item)) return { available: false };
      return { available: true, items: items.filter((item): item is { id: string; label: string } => item !== null) };
    } catch { return { available: false }; }
  }

  async readStaffEnabled(tenantId: string, ids: string[]): Promise<{ available: false } | { available: true; items: Array<{ id: string; enabled: boolean }> }> {
    if (!tenantId.trim() || ids.length < 1 || ids.length > 2 || new Set(ids).size !== ids.length || ids.some(id => typeof id !== 'string' || !id.trim() || id !== id.trim() || id.length > 200)) return { available: false };
    const config = this.getConfig();
    if (!config) return { available: false };
    try {
      const token = await this.getAccessToken(config);
      const users = await Promise.all(ids.map(id => this.fetchUser(config, tenantId, id, token)));
      if (users.some((user, index) => !user || user.id !== ids[index] || typeof user.enabled !== 'boolean')) return { available: false };
      return { available: true, items: users.map((user, index) => ({ id: ids[index], enabled: user!.enabled as boolean })) };
    } catch { return { available: false }; }
  }

  async readStaffGroupAccounts(tenantId: string, ids: readonly string[]) {
    const config = this.getConfig();
    if (!config || !tenantId.trim() || !ids.length || ids.length > 51) return undefined;
    try {
      const token = await this.getAccessToken(config);
      const accounts = new Map<string, { enabled: boolean; label: string }>();
      for (let offset = 0; offset < ids.length; offset += 8) {
        const batch = ids.slice(offset, offset + 8);
        const users = await Promise.all(batch.map(id => this.fetchUser(config, tenantId, id, token)));
        for (let index = 0; index < batch.length; index++) {
          const user = users[index];
          const id = batch[index];
          if (!user) continue;
          if (user.id !== id || typeof user.enabled !== 'boolean') return undefined;
          const names = [user.firstName, user.lastName].filter((name): name is string => typeof name === 'string').map(name => name.trim());
          const label = names.filter(Boolean).join(' ') || (typeof user.username === 'string' ? user.username.trim() : '');
          const safeLabel = label && label !== id && !label.includes('@') && label.length <= 200 &&
            !/[\u0000-\u001f\u007f]/.test(label);
          accounts.set(id, { enabled: user.enabled, label: safeLabel ? label : 'Staff member' });
        }
      }
      return accounts;
    } catch {
      return undefined;
    }
  }

  async listUsers(tenantId: string, query?: string, limit?: number) {
    const resolvedLimit = Number.isFinite(limit)
      ? Math.max(1, Math.min(50, Math.floor(limit as number)))
      : 20;
    const config = this.getConfig();
    if (!config) return this.degradedList('keycloak_admin_lookup_not_configured');

    try {
      const token = await this.getAccessToken(config);
      const usersUrl = this.adminUrl(config, tenantId, 'users');
      usersUrl.searchParams.set('briefRepresentation', 'true');
      usersUrl.searchParams.set('max', String(resolvedLimit));
      if (query?.trim()) usersUrl.searchParams.set('search', query.trim());

      const response = await this.request(config, usersUrl, {
        method: 'GET',
        headers: this.authHeaders(token),
      });
      if (!response.ok) {
        return this.degradedList(`keycloak_user_lookup_failed_${response.status}`);
      }

      const users = (await response.json()) as KeycloakUser[];
      const normalizedQuery = query?.trim().toLowerCase();
      const filtered = Array.isArray(users)
        ? users.filter((user) => {
            if (!user?.id) return false;
            if (!normalizedQuery) return true;
            const fullName = `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim().toLowerCase();
            return (
              (user.email?.toLowerCase() ?? '').includes(normalizedQuery) ||
              (user.username?.toLowerCase() ?? '').includes(normalizedQuery) ||
              fullName.includes(normalizedQuery)
            );
          })
        : [];

      return {
        data: filtered.map((user) => ({
          id: user.id as string,
          sub: user.id as string,
          email: user.email ?? '',
          username: user.username ?? '',
          firstName: user.firstName ?? '',
          lastName: user.lastName ?? '',
          enabled: Boolean(user.enabled),
        })),
      };
    } catch {
      return this.degradedList('keycloak_user_lookup_error');
    }
  }

  async discoverTenantsByUserEmail(email: string, tenants: TenantDiscoveryCandidate[], deadlineAt?: number) {
    if (deadlineAt !== undefined) {
      if (!Number.isSafeInteger(deadlineAt) || deadlineAt <= Date.now()) {
        return { status: 'none' as const, degraded: true, reason: 'keycloak_discovery_deadline_exceeded' };
      }
      deadlineAt = Math.min(deadlineAt, Date.now() + 5_000);
    }
    const normalizedEmail = this.normalizeDiscoveryEmail(email);
    const candidates = this.normalizeTenantCandidates(tenants);
    if (!normalizedEmail || candidates.length === 0) return { status: 'none' as const };

    const config = this.getConfig();
    if (!config) {
      return {
        status: 'none' as const,
        degraded: true,
        reason: 'keycloak_admin_lookup_not_configured',
      };
    }

    try {
      const token = await this.getAccessToken(config, deadlineAt);
      const matches: TenantDiscoveryMatch[] = [];
      // A realm Keycloak refused to answer for is unknown, not a non-match. Saying
      // "none" there would cache a wrong answer, so the whole result is degraded.
      let unanswered = false;
      for (const tenant of candidates) {
        if (deadlineAt !== undefined && Date.now() >= deadlineAt) { unanswered = true; break; }
        let user;
        try {
          user = await this.findEnabledUserByEmail(config, token, tenant.realm, normalizedEmail, deadlineAt);
        } catch (error) {
          if (deadlineAt === undefined) throw error;
          unanswered = true;
          break;
        }
        if (user === 'unavailable') {
          unanswered = true;
          continue;
        }
        if (!user) continue;
        if (deadlineAt !== undefined && Date.now() >= deadlineAt) {
          matches.push(tenant); unanswered = true; break;
        }
        try {
          const role = await this.soleProductRealmRole(config, token, tenant.realm, user.id, deadlineAt);
          matches.push({ ...tenant, ...(role ? { role } : {}) });
        } catch (error) {
          if (deadlineAt === undefined) throw error;
          matches.push(tenant); unanswered = true; break;
        }
      }
      const outage = unanswered
        ? { degraded: true, reason: 'keycloak_user_lookup_unanswered' }
        : {};
      if (matches.length === 0) return { status: 'none' as const, ...outage };
      if (matches.length === 1) return { status: 'single' as const, tenant: matches[0], ...outage };
      return { status: 'multiple' as const, tenants: matches, ...outage };
    } catch {
      return {
        status: 'none' as const,
        degraded: true,
        reason: 'keycloak_user_lookup_error',
      };
    }
  }

  async resolveUserDisplayName(
    tenantId: string,
    userId: string | undefined,
    hints: UserDisplayNameHints = {},
  ) {
    const hintedDisplayName = this.selectUserDisplayName(hints);
    if (hintedDisplayName) return hintedDisplayName;
    if (!userId?.trim()) return undefined;

    const config = this.getConfig();
    if (!config) return undefined;
    try {
      const token = await this.getAccessToken(config);
      const user = await this.fetchUser(config, tenantId, userId.trim(), token);
      return this.selectUserDisplayName(user);
    } catch {
      return undefined;
    }
  }

  async listUserSessions(tenantId: string, userId: string) {
    const config = this.getConfig();
    if (!config) return this.degradedList('keycloak_admin_lookup_not_configured');

    try {
      const token = await this.getAccessToken(config);
      const response = await this.request(
        config,
        this.adminUrl(config, tenantId, `users/${encodeURIComponent(userId)}/sessions`),
        { method: 'GET', headers: this.authHeaders(token) },
      );
      if (!response.ok) {
        return this.degradedList(`keycloak_user_sessions_failed_${response.status}`);
      }
      const sessions = (await response.json()) as Array<{
        id?: string;
        ipAddress?: string;
        start?: number;
        lastAccess?: number;
        clients?: Record<string, string>;
      }>;
      return {
        data: Array.isArray(sessions)
          ? sessions
              .filter((row) => row?.id)
              .map((row) => ({
                id: row.id as string,
                ipAddress: row.ipAddress ?? '',
                start:
                  typeof row.start === 'number' ? new Date(row.start).toISOString() : undefined,
                lastAccess:
                  typeof row.lastAccess === 'number'
                    ? new Date(row.lastAccess).toISOString()
                    : undefined,
                clients: row.clients ? Object.keys(row.clients).sort() : [],
              }))
          : [],
      };
    } catch {
      return this.degradedList('keycloak_user_sessions_error');
    }
  }

  async logoutOwnSessions(
    tenantId: string,
    userId: string,
    mode: 'session' | 'others' | 'all',
    sessionId?: string,
    beforeDelete?: (sessionIds: string[]) => Promise<void>,
  ) {
    const resolvedSessionId = sessionId?.trim();
    if ((mode === 'session' || mode === 'others') && !resolvedSessionId) {
      return { success: false, degraded: true, reason: 'session_id_required' };
    }

    const sessions = await this.listUserSessions(tenantId, userId);
    if ('degraded' in sessions && sessions.degraded === true) {
      return { success: false, degraded: true, reason: sessions.reason };
    }
    const ownedIds = (Array.isArray(sessions.data) ? sessions.data : [])
      .map((row) => row.id?.trim())
      .filter((id): id is string => Boolean(id));
    if (resolvedSessionId && !ownedIds.includes(resolvedSessionId)) {
      return { success: false, degraded: false, reason: 'session_not_owned' };
    }
    const targetIds =
      mode === 'session'
        ? [resolvedSessionId as string]
        : mode === 'others'
          ? ownedIds.filter((id) => id !== resolvedSessionId)
          : ownedIds;
    if (!targetIds.length) return { success: true as const, deletedSessionCount: 0 };

    try {
      await beforeDelete?.(targetIds);
    } catch {
      return { success: false, degraded: true, reason: 'session_revocation_failed' };
    }
    let deletedSessionCount = 0;
    for (const id of targetIds) {
      const deletion = await this.deleteSession(tenantId, id);
      if (!deletion.success) {
        return {
          ...deletion,
          deletedSessionCount,
          revokedSessionCount: targetIds.length,
        };
      }
      deletedSessionCount += 1;
    }
    return {
      success: true as const,
      deletedSessionCount,
      revokedSessionCount: targetIds.length,
    };
  }

  async logoutUserSessions(tenantId: string, userId: string) {
    return this.performMutation(
      tenantId,
      `users/${encodeURIComponent(userId)}/logout`,
      'POST',
      `keycloak_user_logout_failed`,
      'keycloak_user_logout_error',
    );
  }

  async logoutAllSessions(tenantId: string) {
    return this.performMutation(
      tenantId,
      'logout-all',
      'POST',
      'keycloak_logout_all_failed',
      'keycloak_logout_all_error',
    );
  }

  async disableUser(tenantId: string, userId: string) {
    const config = this.getConfig();
    if (!config) return this.degradedMutation('keycloak_admin_lookup_not_configured');
    try {
      await this.logoutUserSessions(tenantId, userId);
      const token = await this.getAccessToken(config);
      const current = await this.fetchUser(config, tenantId, userId, token);
      if (!current) return this.degradedMutation('keycloak_user_not_found');
      const response = await this.request(
        config,
        this.adminUrl(config, tenantId, `users/${encodeURIComponent(userId)}`),
        {
          method: 'PUT',
          headers: { ...this.authHeaders(token), 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...pickEchoFields(current), enabled: false }),
        },
      );
      if (!response.ok) {
        return this.degradedMutation(`keycloak_user_disable_failed_${response.status}`);
      }
      return { success: true as const };
    } catch {
      return this.degradedMutation('keycloak_user_disable_error');
    }
  }

  async deleteUser(tenantId: string, userId: string) {
    const config = this.getConfig();
    if (!config) return this.degradedMutation('keycloak_admin_lookup_not_configured');
    try {
      await this.logoutUserSessions(tenantId, userId);
      const token = await this.getAccessToken(config);
      const response = await this.request(
        config,
        this.adminUrl(config, tenantId, `users/${encodeURIComponent(userId)}`),
        { method: 'DELETE', headers: this.authHeaders(token) },
      );
      if (!response.ok && !deleteAlreadyGone('DELETE', response.status)) {
        return this.degradedMutation(`keycloak_user_delete_failed_${response.status}`);
      }
      // `as const` for the reason `degradedMutation` gives: a bare `true` widens `success` to
      // `boolean` on this arm, and a caller that cannot narrow the union reads a failure as a
      // success. `TenantInvitationService` narrows on it.
      return { success: true as const };
    } catch {
      return this.degradedMutation('keycloak_user_delete_error');
    }
  }

  /**
   * Creates the account a first-administrator invitation is issued against (pack 04 WI-2).
   *
   * WHAT IS DELIBERATELY ABSENT, and it is the security boundary of this whole feature
   * (`pack-04:3-6`): no `credentials` block, no `/reset-password` call, no password anywhere.
   * The account is created with `UPDATE_PASSWORD` outstanding, so the only way it ever gets a
   * password is the human typing one into Keycloak's own screen. The Helm bootstrap Job's
   * `ensureUser` (`keycloak-prod-bootstrap.yaml:626`) is the shape this is ported from; its
   * `/reset-password` half is deliberately NOT ported.
   *
   * IDEMPOTENT-SUCCESS ON 409, and the reason rather than the fact, because both answers are
   * defensible and an unstated one is not: `request()` does not retry a POST, precisely because
   * a create may have landed before the response was lost. The only retry that exists is the
   * saga re-driving the whole step, and it has to be able to find its own user. Treating 409 as
   * terminal would turn one dropped response into a permanently failed provision. The collision
   * cannot be a stranger's account: the realm was created by this same saga minutes earlier and
   * carries `registrationAllowed: false`, so the platform is the only writer that can have put a
   * user there. `created: false` is reported so a caller that cares can see which happened.
   *
   * The account state is read back rather than parsed out of the `Location` header, because that
   * is one code path for 201 and 409 instead of two, and `enabled` is a fact the invitation
   * lifecycle depends on (a revoked invitation leaves a disabled account behind).
   */
  async createUser(tenantId: string, input: CreateUserInput) {
    const email = this.normalizeDiscoveryEmail(input.email ?? '');
    if (!email) return this.degradedMutation('invalid_email');
    // `undefined` survives as `undefined`: an omitted `realmRoles` must not be converged to, or
    // this call silently strips whatever the account already holds. See `CreateUserInput`.
    const roles =
      input.realmRoles === undefined
        ? undefined
        : [...new Set(input.realmRoles.map((role) => role.trim()).filter(Boolean))];
    const config = this.getConfig();
    if (!config) return this.degradedMutation('keycloak_admin_lookup_not_configured');

    try {
      const token = await this.getAccessToken(config);
      const response = await this.request(config, this.adminUrl(config, tenantId, 'users'), {
        method: 'POST',
        headers: { ...this.authHeaders(token), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: email,
          email,
          enabled: true,
          // The platform has not verified this address; the invitation link is what does that.
          emailVerified: false,
          requiredActions: ['UPDATE_PASSWORD'],
          ...(input.firstName?.trim() ? { firstName: input.firstName.trim() } : {}),
          ...(input.lastName?.trim() ? { lastName: input.lastName.trim() } : {}),
          // Only on the create. A 409 discards this body wholesale, so an adopted account never
          // gains the marker from being adopted — which is exactly what makes it proof.
          ...(input.ownershipMarker
            ? { attributes: { [INVITATION_SHELL_ATTRIBUTE]: ['true'] } }
            : {}),
        }),
      });
      if (!response.ok && response.status !== 409) {
        return this.degradedMutation(`keycloak_user_create_failed_${response.status}`);
      }

      const found = await this.findUsersByEmail(config, token, tenantId, email);
      if (found === 'unavailable') {
        return this.degradedMutation('keycloak_user_read_back_unavailable');
      }
      const user = found.find((row) => row?.id);
      if (!user?.id) return this.degradedMutation('keycloak_user_read_back_missing');

      const roleFailure =
        roles === undefined
          ? undefined
          : await this.assignRealmRoles(config, token, tenantId, user.id, roles);
      if (roleFailure) return { ...this.degradedMutation(roleFailure), userId: user.id };

      return {
        success: true as const,
        userId: user.id,
        created: response.status !== 409,
        enabled: user.enabled !== false,
      };
    } catch {
      return this.degradedMutation('keycloak_user_create_error');
    }
  }

  /**
   * Asks Keycloak to email the user a one-time action link (pack 04 WI-2 mechanism 1).
   *
   * `lifespan` is passed EXPLICITLY, in seconds, so the link's TTL is the one the caller chose
   * rather than the realm's `actionTokenGeneratedByAdminLifespan` default. That is what makes
   * pack 04's "TTL <= 72 h" enforceable at all through this mechanism.
   *
   * No `client_id` / `redirect_uri`: `hub-web`'s only registered redirect is the exact
   * `https://<APP_HOST>/api/auth/callback/keycloak`
   * (`keycloak-provisioner.service.ts` `clientRepresentation`), so naming any other product URL
   * here would make Keycloak refuse the request and send NOTHING. Omitting both lands the human
   * on Keycloak's account console after they set their password, from which they sign in
   * normally. A worse link is better than no email.
   *
   * NOT RETRIED, and that is the whole point of the `{ retry: false }` below. `request()` decides
   * retries by method, and PUT is on the retryable list because a PUT normally reaches the same
   * end state however often it runs. This one does not: every invocation MINTS AND MAILS a fresh
   * one-time action link, and Keycloak's admin API gives the caller no token, no handle and no way
   * to revoke a link it already issued. An automatic retry after a 5xx or a dropped response
   * therefore manufactures a SECOND independently valid credential-equivalent link out of one
   * caller intent. One call, one link, and an ambiguous outcome is reported to the caller rather
   * than silently doubled.
   *
   * WHAT STILL FAILS, because no transport can fix it: a single attempt whose response is lost is
   * indistinguishable from one Keycloak never processed. The link may exist. That is why
   * `TenantInvitationService` writes the invitation row BEFORE calling this — an unaccountable
   * live link is worse than a recorded one that may not have been mailed.
   */
  async sendActionsEmail(
    tenantId: string,
    userId: string,
    actions: string[],
    lifespanSeconds: number,
  ) {
    const config = this.getConfig();
    if (!config) return this.degradedMutation('keycloak_admin_lookup_not_configured');
    if (!actions.length) return this.degradedMutation('actions_required');
    try {
      const token = await this.getAccessToken(config);
      const url = this.adminUrl(
        config,
        tenantId,
        `users/${encodeURIComponent(userId)}/execute-actions-email`,
      );
      url.searchParams.set('lifespan', String(Math.floor(lifespanSeconds)));
      const response = await this.request(
        config,
        url,
        {
          method: 'PUT',
          headers: { ...this.authHeaders(token), 'Content-Type': 'application/json' },
          body: JSON.stringify(actions),
        },
        { retry: false },
      );
      return response.ok
        ? { success: true as const }
        : this.degradedMutation(`keycloak_actions_email_failed_${response.status}`);
    } catch {
      return this.degradedMutation('keycloak_actions_email_error');
    }
  }

  /**
   * The account facts an invitation's lifecycle turns on, or a degraded answer.
   *
   * `requiredActions` still containing `UPDATE_PASSWORD` is how "they have not set a password
   * yet" is observed — Keycloak clears the action when the human completes it, and there is no
   * other admin-API signal that an action token was redeemed.
   *
   * WHY THE CREDENTIAL LISTING IS READ TOO, AND IT IS NOT BELT-AND-BRACES. The action
   * DISAPPEARING is not evidence that a human redeemed anything: the chart's Keycloak bootstrap
   * Job PUTs `requiredActions: []` over any account whose username or email matches one it seeds,
   * so a seeded address colliding with an invited one clears the action with nobody having
   * touched the link. Measured against the pinned `quay.io/keycloak/keycloak:24.0.4`
   * (`.review-scratch/l2inv-r5/ownership-probe.txt`), the two are separable by exactly one fact:
   *
   *   redeeming the mailed link  -> requiredActions []  emailVerified true   credentials ['password']
   *   bootstrap-hook shaped PUT  -> requiredActions []  emailVerified true   credentials []
   *
   * So `emailVerified` — the obvious candidate — discriminates NOTHING, and the presence of a
   * password credential discriminates completely. `TenantInvitationService` refuses to call an
   * invitation accepted without one.
   *
   * ONLY THE `type` FIELD LEAVES THIS METHOD. Keycloak 24 already nulls `secretData` on this
   * endpoint, but `pack-04:3-6` does not get to depend on that: nothing but a boolean crosses the
   * boundary, so no credential material can reach a caller, a log line or a reply.
   */
  async readUserAccount(tenantId: string, userId: string) {
    const config = this.getConfig();
    if (!config) return this.degradedMutation('keycloak_admin_lookup_not_configured');
    try {
      const token = await this.getAccessToken(config);
      const user = await this.fetchUser(config, tenantId, userId, token);
      if (!user) return { success: true as const, found: false as const };
      const credentials = await this.request(
        config,
        this.adminUrl(config, tenantId, `users/${encodeURIComponent(userId)}/credentials`),
        { method: 'GET', headers: this.authHeaders(token) },
      );
      // Fails closed rather than defaulting to "no password": reporting no credential is what
      // makes this service call an account tampered-with, and an unanswered read must not be able
      // to manufacture that verdict any more than it may manufacture `accepted`.
      if (!credentials.ok) {
        return this.degradedMutation(`keycloak_user_credentials_read_failed_${credentials.status}`);
      }
      const held = (await credentials.json()) as Array<{ type?: unknown }>;
      return {
        success: true as const,
        found: true as const,
        enabled: user.enabled !== false,
        requiredActions: Array.isArray(user.requiredActions)
          ? user.requiredActions.filter((action): action is string => typeof action === 'string')
          : [],
        hasPasswordCredential: Array.isArray(held) && held.some((row) => row?.type === 'password'),
        // Read here rather than off `createUser`'s read-back, which uses the user SEARCH endpoint
        // with `briefRepresentation=true` — measured to return NO `attributes` at all
        // (`.review-scratch/l2inv-r6/readback-probe.txt`, `Q13 brief marker: null`). This is a
        // `GET /users/{id}`, which carries the full representation, and it is a call the adoption
        // path already makes, so proving ownership costs no extra Keycloak round trip.
        ownershipMarked: hasOwnershipMarker(user),
      };
    } catch {
      return this.degradedMutation('keycloak_user_fetch_error');
    }
  }

  /**
   * `assignRealmRoles` for a caller that already has the account, and the reason it exists is an
   * ORDERING defect rather than a convenience: `createUser` converges roles as part of creating or
   * adopting an account, so an invitation resend that was about to be REFUSED — a stale `pending`
   * row against an administrator who had already set their password, or a caller that then lost
   * the invitation compare-and-set — had already rewritten that live administrator's roles by the
   * time it refused. `TenantInvitationService` now creates the account with no roles and calls
   * this AFTER it has established that it is entitled to mutate the account.
   *
   * Same convergence semantics as the create path, because it is literally the same function.
   */
  async setRealmRoles(tenantId: string, userId: string, roles: string[]) {
    const config = this.getConfig();
    if (!config) return this.degradedMutation('keycloak_admin_lookup_not_configured');
    const wanted = [...new Set(roles.map((role) => role.trim()).filter(Boolean))];
    try {
      const token = await this.getAccessToken(config);
      const failure = await this.assignRealmRoles(config, token, tenantId, userId, wanted);
      return failure ? this.degradedMutation(failure) : { success: true as const };
    } catch {
      return this.degradedMutation('keycloak_realm_role_error');
    }
  }

  /**
   * Makes the account's PRODUCT realm roles exactly the named set: grants what is missing and
   * REMOVES what was not asked for. Same shape as the bootstrap Job's loop
   * (`keycloak-prod-bootstrap.yaml:688-698`) for the granting half — a role is looked up by name
   * and its whole representation posted, because Keycloak's role-mapping endpoint wants the
   * representation.
   *
   * THE REMOVAL HALF IS A FIX, NOT A FLOURISH. Add-only assignment meant that re-inviting an
   * `admin` address as `viewer` left BOTH roles on the Keycloak account while the invitation
   * aggregate recorded only `viewer`. The stored state then UNDERSTATED the account's real
   * privilege, which is the dangerous direction on a permissions surface: an operator reading the
   * invitation sees a viewer and the realm issues an admin token. Converging the account instead
   * of accumulating on it makes the aggregate's `role` true by construction.
   *
   * SCOPE OF THE REMOVAL, deliberately narrow: only roles this service can recognise as product
   * roles. Keycloak's own `default-roles-<realm>` composite and the built-ins (`offline_access`,
   * `uma_authorization`) are what every account in the realm holds and are not this call's to
   * manage — stripping them would break the account rather than converge it. The same two filters
   * `soleProductRealmRole` already uses, so "product role" means one thing in this file.
   *
   * Returns a reason on failure rather than throwing, so `createUser` can report the user id it
   * did create alongside the grant that did not land — an account with no role is a real state
   * an operator has to be able to see, and the retry converges because this skips what is held.
   *
   * AN EMPTY SET CONVERGES TO NONE; IT IS NOT A NO-OP, AND IT USED TO BE. The early return that
   * used to sit here meant "make the roles exactly this set" quietly stopped being true for the
   * one set where the removal is the whole of the work, so a caller asking for no roles was told
   * it had succeeded while every existing product role stayed on the account. The skip belongs to
   * the CALLER that is not specifying roles at all (`realmRoles === undefined`), which is a
   * different question and is now answered in a different place. Nothing reaches this with `[]`
   * unless somebody asked for it in those words.
   */
  private async assignRealmRoles(
    config: KeycloakAdminConfig,
    token: string,
    tenantId: string,
    userId: string,
    roles: string[],
  ) {
    const mappingPath = `users/${encodeURIComponent(userId)}/role-mappings/realm`;
    const current = await this.request(config, this.adminUrl(config, tenantId, mappingPath), {
      method: 'GET',
      headers: this.authHeaders(token),
    });
    if (!current.ok) return `keycloak_role_mapping_read_failed_${current.status}`;
    const heldRepresentations = (await current.json()) as Array<{ name?: unknown }>;
    const held = new Set(
      heldRepresentations
        .map((row) => (typeof row?.name === 'string' ? row.name : ''))
        .filter(Boolean),
    );

    const extraneous = heldRepresentations.filter((row) => {
      const name = typeof row?.name === 'string' ? row.name.trim() : '';
      return (
        Boolean(name) &&
        !roles.includes(name) &&
        !name.startsWith('default-roles-') &&
        !KEYCLOAK_BUILT_IN_REALM_ROLES.has(name)
      );
    });
    if (extraneous.length) {
      const removal = await this.request(config, this.adminUrl(config, tenantId, mappingPath), {
        method: 'DELETE',
        headers: { ...this.authHeaders(token), 'Content-Type': 'application/json' },
        body: JSON.stringify(extraneous),
      });
      if (!removal.ok) return `keycloak_realm_role_remove_failed_${removal.status}`;
    }

    for (const name of roles.filter((role) => !held.has(role))) {
      const lookup = await this.request(
        config,
        this.adminUrl(config, tenantId, `roles/${encodeURIComponent(name)}`),
        { method: 'GET', headers: this.authHeaders(token) },
      );
      if (!lookup.ok) return `keycloak_realm_role_missing_${lookup.status}`;
      const assign = await this.request(config, this.adminUrl(config, tenantId, mappingPath), {
        method: 'POST',
        headers: { ...this.authHeaders(token), 'Content-Type': 'application/json' },
        body: JSON.stringify([await lookup.json()]),
      });
      if (!assign.ok) return `keycloak_realm_role_assign_failed_${assign.status}`;
    }
    return undefined;
  }

  /**
   * Opens an authenticated admin conversation, or throws. Deliberately throws instead of
   * returning a degraded value: the provisioning callers converge real resources, and
   * "not configured" must never be reachable from a result that reads as success.
   */
  async openAdminSession(): Promise<KeycloakAdminSession> {
    const config = this.getConfig();
    if (!config) throw new Error('keycloak_admin_not_configured');
    const token = await this.getAccessToken(config);
    return {
      request: (path: string, init: RequestInit = {}) =>
        this.request(config, new URL(`admin/${path}`, `${config.baseUrl}/`), {
          ...init,
          headers: { ...this.authHeaders(token), ...(init.headers ?? {}) },
        }),
    };
  }

  private async deleteSession(tenantId: string, sessionId: string) {
    return this.performMutation(
      tenantId,
      `sessions/${encodeURIComponent(sessionId)}`,
      'DELETE',
      'keycloak_session_delete_failed',
      'keycloak_session_delete_error',
    );
  }

  private async performMutation(
    tenantId: string,
    path: string,
    method: 'POST' | 'DELETE',
    failedReason: string,
    errorReason: string,
  ) {
    const config = this.getConfig();
    if (!config) return this.degradedMutation('keycloak_admin_lookup_not_configured');
    try {
      const token = await this.getAccessToken(config);
      const response = await this.request(config, this.adminUrl(config, tenantId, path), {
        method,
        headers: this.authHeaders(token),
      });
      return response.ok || deleteAlreadyGone(method, response.status)
        ? { success: true as const }
        : this.degradedMutation(`${failedReason}_${response.status}`);
    } catch {
      return this.degradedMutation(errorReason);
    }
  }

  /**
   * Every account in the realm holding this exact email, whatever its enabled state.
   *
   * Split out of `findEnabledUserByEmail` rather than given an `includeDisabled` flag, because
   * `createUser` needs the DISABLED ones too: a revoked invitation leaves a disabled account
   * behind, and a lookup that could not see it would read as "no such user" and let the caller
   * silently resurrect it.
   */
  private async findUsersByEmail(
    config: KeycloakAdminConfig,
    token: string,
    tenantId: string,
    email: string,
    deadlineAt?: number,
  ) {
    const url = this.adminUrl(config, tenantId, 'users');
    url.searchParams.set('briefRepresentation', 'true');
    url.searchParams.set('email', email);
    url.searchParams.set('exact', 'true');
    url.searchParams.set('max', '2');
    const response = await this.request(config, url, {
      method: 'GET',
      headers: this.authHeaders(token),
    }, { deadlineAt });
    if (!response.ok) return 'unavailable' as const;
    const users = (await response.json()) as KeycloakUser[];
    if (!Array.isArray(users)) return deadlineAt === undefined ? [] : 'unavailable' as const;
    return users.filter((user) => user?.email?.trim().toLowerCase() === email);
  }

  private async findEnabledUserByEmail(
    config: KeycloakAdminConfig,
    token: string,
    tenantId: string,
    email: string,
    deadlineAt?: number,
  ) {
    const users = await this.findUsersByEmail(config, token, tenantId, email, deadlineAt);
    if (users === 'unavailable') return 'unavailable' as const;
    return users.find((user) => user?.enabled !== false) ?? null;
  }

  /**
   * The account's single product realm role, or undefined. Undefined when
   * Keycloak cannot answer and when the account holds more than one product
   * role: the discovery payload carries one role, so picking among several
   * would be a guess rather than a fact.
   */
  private async soleProductRealmRole(
    config: KeycloakAdminConfig,
    token: string,
    tenantId: string,
    userId?: string,
    deadlineAt?: number,
  ) {
    if (!userId?.trim()) return undefined;
    const response = await this.request(
      config,
      this.adminUrl(
        config,
        tenantId,
        `users/${encodeURIComponent(userId.trim())}/role-mappings/realm`,
      ),
      { method: 'GET', headers: this.authHeaders(token) },
      { deadlineAt },
    );
    if (!response.ok) return undefined;
    const roles = (await response.json()) as Array<{ name?: unknown }>;
    if (!Array.isArray(roles)) return undefined;
    const productRoles = [
      ...new Set(
        roles
          .map((role) => (typeof role?.name === 'string' ? role.name.trim() : ''))
          .filter(
            (name) =>
              name &&
              !name.startsWith('default-roles-') &&
              !KEYCLOAK_BUILT_IN_REALM_ROLES.has(name),
          ),
      ),
    ];
    return productRoles.length === 1 ? productRoles[0] : undefined;
  }

  private async fetchUser(
    config: KeycloakAdminConfig,
    tenantId: string,
    userId: string,
    token: string,
  ) {
    const response = await this.request(
      config,
      this.adminUrl(config, tenantId, `users/${encodeURIComponent(userId)}`),
      { method: 'GET', headers: this.authHeaders(token) },
    );
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`keycloak_user_fetch_failed_${response.status}`);
    return (await response.json()) as Record<string, unknown>;
  }

  private async getAccessToken(config: KeycloakAdminConfig, deadlineAt?: number) {
    const key = `${config.baseUrl}|${config.adminRealm}|${config.adminUser}`;
    if (this.held && this.held.key === key && this.held.expiresAt > Date.now()) {
      return this.held.token;
    }
    const url = new URL(
      `realms/${encodeURIComponent(config.adminRealm)}/protocol/openid-connect/token`,
      `${config.baseUrl}/`,
    );
    const response = await this.request(config, url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'password',
        client_id: 'admin-cli',
        username: config.adminUser,
        password: config.adminPassword,
      }).toString(),
    }, { deadlineAt });
    if (!response.ok) throw new Error(`keycloak_token_request_failed_${response.status}`);
    const body = (await response.json()) as { access_token?: string; expires_in?: unknown };
    if (!body.access_token?.trim()) throw new Error('keycloak_admin_token_missing');
    const token = body.access_token.trim();
    // NOT CACHED AT ALL UNLESS KEYCLOAK SAID HOW LONG IT LIVES. A missing or unusable `expires_in`
    // yields a non-positive hold, so the token is used once and the next call grants again — the
    // behaviour before this cache existed. Guessing a lifetime is how a cache starts presenting dead
    // tokens, and this class's whole convention is that an unanswered question is not an answer.
    const lifetime =
      typeof body.expires_in === 'number' && Number.isFinite(body.expires_in) ? body.expires_in : 0;
    const hold = Math.min(lifetime - ADMIN_TOKEN_SKEW_SECONDS, ADMIN_TOKEN_MAX_HOLD_SECONDS);
    this.held = hold > 0 ? { key, token, expiresAt: Date.now() + hold * 1000 } : undefined;
    return token;
  }

  private async request(
    config: KeycloakAdminConfig,
    url: URL,
    init: RequestInit,
    options: { retry?: boolean; deadlineAt?: number } = {},
  ) {
    this.assertSameBase(config, url);
    const method = (init.method ?? 'GET').toUpperCase();
    const retries = options.deadlineAt !== undefined || options.retry === false || !RETRYABLE_METHODS.has(method) ? 0 : config.retries;
    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      // Back off before a repeat, never before the first attempt: retrying a struggling
      // Keycloak immediately is how a blip becomes an outage.
      if (attempt > 0) await delay(RETRY_BACKOFF_BASE_MS * 2 ** (attempt - 1));
      const remaining = options.deadlineAt === undefined ? config.timeoutMs : options.deadlineAt - Date.now();
      if (remaining <= 0) throw new Error('keycloak_discovery_deadline_exceeded');
      const controller = new AbortController();
      // Armed until the BODY has been read, not until the headers arrive. Clearing it on
      // response used to mean a `200` followed by a stalled or never-finished body hung for
      // as long as the peer held the socket, with no timeout left to cut it. `unref` keeps a
      // timer that is still armed after a normal read from holding the process open.
      const timeout = setTimeout(() => controller.abort(), Math.min(config.timeoutMs, remaining));
      timeout.unref?.();
      try {
        const response = await fetch(url, {
          ...init,
          redirect: 'error',
          signal: controller.signal,
        });
        if (response.status >= 500 && attempt < retries) {
          clearTimeout(timeout);
          continue;
        }
        return response;
      } catch (error) {
        clearTimeout(timeout);
        lastError = error;
        if (attempt >= retries) throw error;
      }
    }
    throw lastError instanceof Error ? lastError : new Error('keycloak request failed');
  }

  private getConfig(): KeycloakAdminConfig | null {
    const configuredBaseUrl = (
      process.env.KEYCLOAK_BASE_URL ??
      process.env.KEYCLOAK_PUBLIC_BASE_URL ??
      ''
    ).trim();
    const adminUser = this.readCredential('KEYCLOAK_ADMIN', 'KEYCLOAK_ADMIN_FILE');
    const adminPassword = this.readCredential(
      'KEYCLOAK_ADMIN_PASSWORD',
      'KEYCLOAK_ADMIN_PASSWORD_FILE',
    );
    if (!configuredBaseUrl || !adminUser || !adminPassword) return null;

    const parsed = new URL(configuredBaseUrl);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
      throw new Error('invalid Keycloak admin base URL');
    }
    parsed.hash = '';
    parsed.search = '';
    parsed.pathname = parsed.pathname.replace(/\/+$/, '');
    return {
      baseUrl: parsed.toString().replace(/\/$/, ''),
      adminRealm: process.env.KEYCLOAK_ADMIN_REALM?.trim() || 'master',
      adminUser,
      adminPassword,
      timeoutMs: this.readNonNegativeInt(process.env.IAM_KEYCLOAK_TIMEOUT_MS, 5000, 100),
      retries: Math.min(
        MAX_KEYCLOAK_RETRIES,
        this.readNonNegativeInt(process.env.IAM_KEYCLOAK_RETRIES, 1, 0),
      ),
    };
  }

  private readCredential(directKey: string, fileKey: string) {
    return readKeycloakSecret(directKey, fileKey);
  }

  private adminUrl(config: KeycloakAdminConfig, tenantId: string, path: string) {
    return new URL(`admin/realms/${encodeURIComponent(tenantId)}/${path}`, `${config.baseUrl}/`);
  }

  private assertSameBase(config: KeycloakAdminConfig, target: URL) {
    const base = new URL(`${config.baseUrl}/`);
    if (target.origin !== base.origin || !target.pathname.startsWith(base.pathname)) {
      throw new Error('Keycloak admin target is outside the configured base URL');
    }
  }

  private authHeaders(token: string) {
    return { Authorization: `Bearer ${token}` };
  }

  /**
   * MEASURED 2026-08-17, AND IT IS NOT WHAT THE NAME PROMISES: for the Keycloak-read path this
   * returns the account's EMAIL, never the name the human typed on their own profile.
   *
   * Two independent reasons, both read rather than reasoned. `email` is tried first and a Keycloak
   * user representation always carries one for these accounts, so the name branches are unreachable
   * from `resolveUserDisplayName`'s fallback. And the keys it looks for are `givenName`/`familyName` —
   * the JWT-claim spelling that `UserDisplayNameHints` uses — while `GET /admin/realms/{r}/users/{id}`
   * answers with `firstName`/`lastName`, which appear nowhere below.
   *
   * DELIBERATELY NOT FIXED HERE. The only live consumer is the camera-registry actor label
   * (`cameras.controller.ts`), so preferring the person's name over their address is a change to what
   * an audit line SHOWS, and that is the product owner's call rather than this file's. It is recorded
   * because a previous round of this lane documented the opposite — "`KeycloakAdminService` already
   * resolves the human's own entry" — which is the comment-asserting-the-opposite-of-what-ships defect
   * this repository keeps paying for.
   */
  private selectUserDisplayName(source?: UserDisplayNameHints | Record<string, unknown> | null) {
    if (!source || typeof source !== 'object') return undefined;
    const row = source as Record<string, unknown>;
    const first = (key: string) =>
      typeof row[key] === 'string' && (row[key] as string).trim()
        ? (row[key] as string).trim()
        : undefined;
    return (
      first('email') ||
      first('preferredUsername') ||
      first('preferred_username') ||
      first('username') ||
      first('name') ||
      [first('givenName'), first('familyName')].filter(Boolean).join(' ').trim() ||
      undefined
    );
  }

  private normalizeTenantCandidates(tenants: TenantDiscoveryCandidate[]) {
    const seen = new Set<string>();
    return tenants.flatMap((tenant) => {
      const realm = tenant.realm?.trim();
      if (!realm || !/^[A-Za-z0-9._-]+$/.test(realm) || seen.has(realm)) return [];
      seen.add(realm);
      return [{ realm, displayName: tenant.displayName?.trim() || realm }];
    });
  }

  private normalizeDiscoveryEmail(email: string) {
    const normalized = email.trim().toLowerCase();
    const parts = normalized.split('@');
    if (parts.length !== 2 || !parts[0] || !parts[1].includes('.')) return '';
    if (parts[1].startsWith('.') || parts[1].endsWith('.') || /\s/.test(normalized)) return '';
    return normalized;
  }

  private readNonNegativeInt(value: string | undefined, fallback: number, minimum: number) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.max(minimum, Math.floor(parsed)) : fallback;
  }

  private degradedList(reason: string) {
    return { data: [], degraded: true, reason };
  }

  // `false as const` rather than `false`: without it the inferred `success` is `boolean` on both
  // arms and no caller can narrow the union, which is how a failure gets read as a success.
  private degradedMutation(reason: string) {
    return { success: false as const, degraded: true, reason };
  }
}
