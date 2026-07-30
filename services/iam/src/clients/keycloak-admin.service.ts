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

export type TenantDiscoveryMatch = TenantDiscoveryCandidate & { role?: string };

/** Realm roles Keycloak creates itself; they are not the account's product role. */
const KEYCLOAK_BUILT_IN_REALM_ROLES = new Set(['offline_access', 'uma_authorization']);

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

  async discoverTenantsByUserEmail(email: string, tenants: TenantDiscoveryCandidate[]) {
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
      const token = await this.getAccessToken(config);
      const matches: TenantDiscoveryMatch[] = [];
      // A realm Keycloak refused to answer for is unknown, not a non-match. Saying
      // "none" there would cache a wrong answer, so the whole result is degraded.
      let unanswered = false;
      for (const tenant of candidates) {
        const user = await this.findEnabledUserByEmail(
          config,
          token,
          tenant.realm,
          normalizedEmail,
        );
        if (user === 'unavailable') {
          unanswered = true;
          continue;
        }
        if (!user) continue;
        const role = await this.soleProductRealmRole(config, token, tenant.realm, user.id);
        matches.push({ ...tenant, ...(role ? { role } : {}) });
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
    if (!targetIds.length) return { success: true, deletedSessionCount: 0 };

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
      success: true,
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
          body: JSON.stringify({ ...current, enabled: false }),
        },
      );
      if (!response.ok) {
        return this.degradedMutation(`keycloak_user_disable_failed_${response.status}`);
      }
      return { success: true };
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
      if (!response.ok) {
        return this.degradedMutation(`keycloak_user_delete_failed_${response.status}`);
      }
      return { success: true };
    } catch {
      return this.degradedMutation('keycloak_user_delete_error');
    }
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
      return response.ok
        ? { success: true }
        : this.degradedMutation(`${failedReason}_${response.status}`);
    } catch {
      return this.degradedMutation(errorReason);
    }
  }

  private async findEnabledUserByEmail(
    config: KeycloakAdminConfig,
    token: string,
    tenantId: string,
    email: string,
  ) {
    const url = this.adminUrl(config, tenantId, 'users');
    url.searchParams.set('briefRepresentation', 'true');
    url.searchParams.set('email', email);
    url.searchParams.set('exact', 'true');
    url.searchParams.set('max', '2');
    const response = await this.request(config, url, {
      method: 'GET',
      headers: this.authHeaders(token),
    });
    if (!response.ok) return 'unavailable' as const;
    const users = (await response.json()) as KeycloakUser[];
    if (!Array.isArray(users)) return null;
    return (
      users.find((user) => user?.enabled !== false && user.email?.trim().toLowerCase() === email) ??
      null
    );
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

  private async getAccessToken(config: KeycloakAdminConfig) {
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
    });
    if (!response.ok) throw new Error(`keycloak_token_request_failed_${response.status}`);
    const body = (await response.json()) as { access_token?: string };
    if (!body.access_token?.trim()) throw new Error('keycloak_admin_token_missing');
    return body.access_token.trim();
  }

  private async request(config: KeycloakAdminConfig, url: URL, init: RequestInit) {
    this.assertSameBase(config, url);
    let lastError: unknown;
    for (let attempt = 0; attempt <= config.retries; attempt += 1) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), config.timeoutMs);
      try {
        const response = await fetch(url, {
          ...init,
          redirect: 'error',
          signal: controller.signal,
        });
        if (response.status >= 500 && attempt < config.retries) continue;
        return response;
      } catch (error) {
        lastError = error;
        if (attempt >= config.retries) throw error;
      } finally {
        clearTimeout(timeout);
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
      retries: this.readNonNegativeInt(process.env.IAM_KEYCLOAK_RETRIES, 1, 0),
    };
  }

  private readCredential(directKey: string, fileKey: string) {
    const direct = process.env[directKey]?.trim();
    if (direct) return direct;

    const filePath = process.env[fileKey]?.trim();
    if (!filePath || !existsSync(filePath)) return '';
    return readFileSync(filePath, 'utf8').trim();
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

  private degradedMutation(reason: string) {
    return { success: false, degraded: true, reason };
  }
}
