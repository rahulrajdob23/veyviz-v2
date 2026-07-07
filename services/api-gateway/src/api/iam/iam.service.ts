import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { fetchWithTimeoutAndRetry } from '../../common/internal-fetch';
import { resolveAllowlistedBaseUrl } from '../../common/outbound-target-policy';

type InternalMessage = {
  internalToken?: string;
};

type IamCommandMessage = InternalMessage & {
  tenantId?: string;
  actorId?: string;
  id?: string;
  requestId?: string;
  query?: Record<string, unknown>;
  body?: Record<string, unknown>;
};

type KeycloakAdminConfig = {
  keycloakBaseUrl: string;
  adminRealm: string;
  adminUser: string;
  adminPassword: string;
  timeoutMs: number;
  retries: number;
};

type UserDisplayNameHints = {
  email?: string;
  preferredUsername?: string;
  username?: string;
  name?: string;
  givenName?: string;
  familyName?: string;
};

type TenantDiscoveryCandidate = {
  realm: string;
  displayName: string;
};

@Injectable()
export class IamService {
  private readonly topologyClient: ClientProxy;

  constructor() {
    this.topologyClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
    });
  }

  private withInternalToken<T extends Record<string, unknown>>(payload: T) {
    const token = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!token) {
      throw new Error(
        'INTERNAL_SERVICE_TOKEN is required for internal service calls.',
      );
    }
    return {
      ...payload,
      internalToken: token,
    } as T;
  }

  private extractRpcErrorMessage(error: unknown): string | undefined {
    if (!error || typeof error !== 'object') return undefined;
    const directMessage = (error as { message?: unknown }).message;
    if (typeof directMessage === 'string' && directMessage.trim()) {
      return directMessage.trim();
    }
    if (Array.isArray(directMessage) && directMessage.length) {
      const joined = directMessage
        .map((item) => (typeof item === 'string' ? item : ''))
        .filter(Boolean)
        .join(', ');
      if (joined) return joined;
    }
    if (directMessage && typeof directMessage === 'object') {
      const nestedMessage = (directMessage as { message?: unknown }).message;
      if (typeof nestedMessage === 'string' && nestedMessage.trim()) {
        return nestedMessage.trim();
      }
    }
    const response = (error as { response?: unknown }).response;
    if (response && typeof response === 'object') {
      const responseMessage = (response as { message?: unknown }).message;
      if (typeof responseMessage === 'string' && responseMessage.trim()) {
        return responseMessage.trim();
      }
      if (Array.isArray(responseMessage) && responseMessage.length) {
        return responseMessage
          .map((item) => (typeof item === 'string' ? item : ''))
          .filter(Boolean)
          .join(', ');
      }
      const responseError = (response as { error?: unknown }).error;
      if (typeof responseError === 'string' && responseError.trim()) {
        return responseError.trim();
      }
    }
    try {
      const serialized = JSON.stringify(error);
      return serialized && serialized !== '{}' ? serialized : undefined;
    } catch {
      return undefined;
    }
  }

  private extractRpcStatusCode(error: unknown): number | undefined {
    if (!error || typeof error !== 'object') return undefined;
    const directStatus = (error as { status?: unknown }).status;
    if (typeof directStatus === 'number') return directStatus;
    const directStatusCode = (error as { statusCode?: unknown }).statusCode;
    if (typeof directStatusCode === 'number') return directStatusCode;
    const response = (error as { response?: unknown }).response;
    if (response && typeof response === 'object') {
      const responseStatus = (response as { statusCode?: unknown }).statusCode;
      if (typeof responseStatus === 'number') return responseStatus;
    }
    return undefined;
  }

  private mapRpcError(error: unknown): never {
    const statusCode = this.extractRpcStatusCode(error);
    const message = this.extractRpcErrorMessage(error);
    if (statusCode === 400) {
      throw new BadRequestException(message ?? 'invalid request');
    }
    if (statusCode === 401) {
      throw new UnauthorizedException(message ?? 'unauthorized');
    }
    if (statusCode === 403) {
      throw new ForbiddenException(message ?? 'forbidden');
    }
    if (statusCode === 404) {
      throw new NotFoundException(message ?? 'not found');
    }
    if (
      message &&
      /(unknown canonical permission|unknown permission|invalid|required|unsupported|must be|not found)/i.test(
        message,
      )
    ) {
      throw new BadRequestException(message);
    }
    if (error instanceof Error) {
      throw error;
    }
    throw new Error(message ?? 'internal service call failed');
  }

  private async sendTopology<TResponse>(
    cmd: string,
    payload: IamCommandMessage,
  ): Promise<TResponse> {
    try {
      return await firstValueFrom(this.topologyClient.send({ cmd }, payload));
    } catch (error) {
      this.mapRpcError(error);
    }
  }

  private getCatalogGovernanceTenant(): string {
    return (
      process.env.IAM_CATALOG_GOVERNANCE_TENANT?.trim().toLowerCase() ||
      'platform'
    );
  }

  private catalogMutationEnabled(): boolean {
    return process.env.IAM_CATALOG_MUTATION_ENABLED === 'true';
  }

  isCatalogGovernanceTenant(tenantId: string): boolean {
    const resolvedTenant = tenantId?.trim().toLowerCase();
    return Boolean(
      resolvedTenant && resolvedTenant === this.getCatalogGovernanceTenant(),
    );
  }

  assertCatalogMutationAllowed(tenantId: string, actorId: string) {
    const resolvedTenant = tenantId?.trim().toLowerCase();
    const resolvedActorId = actorId?.trim();
    if (!this.catalogMutationEnabled()) {
      throw new ForbiddenException('permission catalog mutation is disabled');
    }
    if (!resolvedTenant || !this.isCatalogGovernanceTenant(resolvedTenant)) {
      throw new ForbiddenException(
        'permission catalog mutation is limited to governance tenant',
      );
    }
    if (!resolvedActorId) {
      throw new ForbiddenException('actorId is required');
    }
  }

  async listRoles(tenantId: string) {
    const payload: IamCommandMessage = this.withInternalToken({
      tenantId,
    }) as IamCommandMessage;
    return this.sendTopology('iam.roles.list', payload);
  }

  async upsertRole(
    tenantId: string,
    body: Record<string, unknown>,
    actorId?: string,
    roleId?: string,
  ) {
    const permissionIds = Array.isArray(body.permissionIds)
      ? body.permissionIds
          .map((item) => (typeof item === 'string' ? item.trim() : ''))
          .filter(Boolean)
      : [];
    if (permissionIds.length) {
      const permissionRows = (await this.listPermissions(tenantId)) as
        | { data?: Array<{ key?: string }> }
        | undefined;
      const existingPermissions = new Set(
        (permissionRows?.data ?? [])
          .map((entry) => entry.key?.trim())
          .filter((entry): entry is string => Boolean(entry)),
      );
      const unknownPermissions = permissionIds.filter(
        (permissionId) => !existingPermissions.has(permissionId),
      );
      if (unknownPermissions.length) {
        throw new BadRequestException(
          `unknown permission IDs: ${unknownPermissions.join(', ')}`,
        );
      }
    }

    const payload: IamCommandMessage = this.withInternalToken({
      tenantId,
      actorId,
      id: roleId,
      body,
    }) as IamCommandMessage;
    return this.sendTopology('iam.roles.upsert', payload);
  }

  async deleteRole(tenantId: string, roleId: string, actorId?: string) {
    const payload: IamCommandMessage = this.withInternalToken({
      tenantId,
      actorId,
      id: roleId,
    }) as IamCommandMessage;
    return this.sendTopology('iam.roles.delete', payload);
  }

  async migrateLegacyRolePermissions(tenantId: string, actorId?: string) {
    const payload: IamCommandMessage = this.withInternalToken({
      tenantId,
      actorId,
    }) as IamCommandMessage;
    return this.sendTopology('iam.roles.migrate-legacy-permissions', payload);
  }

  async seedBuiltInRoles(
    tenantId: string,
    actorId?: string,
    requestId?: string,
  ) {
    const payload: IamCommandMessage = this.withInternalToken({
      tenantId,
      actorId,
      requestId,
    }) as IamCommandMessage;
    return this.sendTopology('iam.roles.seed-built-in', payload);
  }

  async listPermissions(tenantId?: string) {
    const payload: IamCommandMessage = this.withInternalToken({
      tenantId,
    }) as IamCommandMessage;
    return this.sendTopology('iam.permissions.list', payload);
  }

  async upsertPermission(
    tenantId: string,
    actorId: string,
    body: Record<string, unknown>,
  ) {
    this.assertCatalogMutationAllowed(tenantId, actorId);
    const payload: IamCommandMessage = this.withInternalToken({
      tenantId,
      actorId,
      body,
    }) as IamCommandMessage;
    return this.sendTopology('iam.permissions.upsert', payload);
  }

  async deletePermission(
    tenantId: string,
    actorId: string,
    permissionId: string,
  ) {
    this.assertCatalogMutationAllowed(tenantId, actorId);
    const payload: IamCommandMessage = this.withInternalToken({
      tenantId,
      actorId,
      id: permissionId,
    }) as IamCommandMessage;
    const response = await this.sendTopology<unknown>(
      'iam.permissions.delete',
      payload,
    );
    const normalized = response as
      | {
          key?: string;
          deleted?: boolean;
          detachedRoleMappings?: number;
          notFound?: boolean;
        }
      | undefined;
    if (normalized?.notFound || normalized?.deleted === false) {
      throw new NotFoundException(
        `permission ${normalized?.key ?? permissionId} not found`,
      );
    }
    return response;
  }

  async listBindings(tenantId: string) {
    const payload: IamCommandMessage = this.withInternalToken({
      tenantId,
    }) as IamCommandMessage;
    return this.sendTopology('iam.bindings.list', payload);
  }

  async upsertBinding(
    tenantId: string,
    body: Record<string, unknown>,
    actorId?: string,
    bindingId?: string,
  ) {
    const payload: IamCommandMessage = this.withInternalToken({
      tenantId,
      actorId,
      id: bindingId,
      body,
    }) as IamCommandMessage;
    return this.sendTopology('iam.bindings.upsert', payload);
  }

  async deleteBinding(tenantId: string, bindingId: string, actorId?: string) {
    const payload: IamCommandMessage = this.withInternalToken({
      tenantId,
      actorId,
      id: bindingId,
    }) as IamCommandMessage;
    return this.sendTopology('iam.bindings.delete', payload);
  }

  async listRevocations(tenantId: string) {
    const payload: IamCommandMessage = this.withInternalToken({
      tenantId,
    }) as IamCommandMessage;
    return this.sendTopology('iam.revocations.list', payload);
  }

  async createRevocation(
    tenantId: string,
    body: Record<string, unknown>,
    actorId?: string,
  ) {
    const payload: IamCommandMessage = this.withInternalToken({
      tenantId,
      actorId,
      body,
    }) as IamCommandMessage;
    return this.sendTopology('iam.revocations.create', payload);
  }

  async listAudit(tenantId: string, limit?: number) {
    const payload: IamCommandMessage = this.withInternalToken({
      tenantId,
      query: {
        limit,
      },
    }) as IamCommandMessage;
    return this.sendTopology('iam.audit.list', payload);
  }

  async listSessionHistory(tenantId: string, actorId?: string, limit?: number) {
    const payload: IamCommandMessage = this.withInternalToken({
      tenantId,
      query: {
        actorId,
        limit,
      },
    }) as IamCommandMessage;
    return this.sendTopology('iam.session-history.list', payload);
  }

  async listUserPrincipals(tenantId: string, query?: string, limit?: number) {
    const resolvedLimit =
      Number.isFinite(limit) && typeof limit === 'number'
        ? Math.max(1, Math.min(50, Math.floor(limit)))
        : 20;
    const config = this.getKeycloakAdminConfig();
    if (!config) {
      return {
        data: [],
        degraded: true,
        reason: 'keycloak_admin_lookup_not_configured',
      };
    }

    try {
      const accessToken = await this.getKeycloakAdminAccessToken(config);

      const usersUrl = new URL(
        `${config.keycloakBaseUrl.replace(/\/$/, '')}/admin/realms/${encodeURIComponent(tenantId)}/users`,
      );
      usersUrl.searchParams.set('briefRepresentation', 'true');
      usersUrl.searchParams.set('max', String(resolvedLimit));
      if (typeof query === 'string' && query.trim()) {
        usersUrl.searchParams.set('search', query.trim());
      }

      const usersResponse = await fetchWithTimeoutAndRetry(
        usersUrl.toString(),
        {
          method: 'GET',
          policy: {
            label: 'keycloak admin lookup',
            allowedBaseUrls: [config.keycloakBaseUrl],
          },
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
          cache: 'no-store',
          timeoutMs: config.timeoutMs,
          retries: config.retries,
        },
      );
      if (!usersResponse.ok) {
        return {
          data: [],
          degraded: true,
          reason: `keycloak_user_lookup_failed_${usersResponse.status}`,
        };
      }

      const users = (await usersResponse.json()) as Array<{
        id?: string;
        username?: string;
        email?: string;
        firstName?: string;
        lastName?: string;
        enabled?: boolean;
      }>;
      const normalizedQuery = query?.trim().toLowerCase();
      const filtered = Array.isArray(users)
        ? users.filter((user) => {
            if (!user?.id) return false;
            if (!normalizedQuery) return true;
            const email = user.email?.toLowerCase() ?? '';
            const username = user.username?.toLowerCase() ?? '';
            const fullName = `${user.firstName ?? ''} ${user.lastName ?? ''}`
              .trim()
              .toLowerCase();
            return (
              email.includes(normalizedQuery) ||
              username.includes(normalizedQuery) ||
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
      return {
        data: [],
        degraded: true,
        reason: 'keycloak_user_lookup_error',
      };
    }
  }

  async discoverTenantsByUserEmail(
    email: string,
    tenants: TenantDiscoveryCandidate[],
  ) {
    const normalizedEmail = this.normalizeDiscoveryEmail(email);
    const candidates = this.normalizeTenantDiscoveryCandidates(tenants);
    if (!normalizedEmail || candidates.length === 0) {
      return { status: 'none' as const };
    }

    const config = this.getKeycloakAdminConfig();
    if (!config) {
      return {
        status: 'none' as const,
        degraded: true,
        reason: 'keycloak_admin_lookup_not_configured',
      };
    }

    try {
      const accessToken = await this.getKeycloakAdminAccessToken(config);
      const matches: TenantDiscoveryCandidate[] = [];
      for (const tenant of candidates) {
        if (
          await this.keycloakRealmHasEnabledUserEmail(
            config,
            accessToken,
            tenant.realm,
            normalizedEmail,
          )
        ) {
          matches.push(tenant);
        }
      }

      if (matches.length === 0) {
        return { status: 'none' as const };
      }
      if (matches.length === 1) {
        return { status: 'single' as const, tenant: matches[0] };
      }
      return { status: 'multiple' as const, tenants: matches };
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
    userId?: string,
    hints: UserDisplayNameHints = {},
  ): Promise<string | undefined> {
    const hintedDisplayName = this.selectUserDisplayName(hints);
    if (hintedDisplayName) {
      return hintedDisplayName;
    }

    const resolvedUserId = userId?.trim();
    if (!resolvedUserId) {
      return undefined;
    }

    const config = this.getKeycloakAdminConfig();
    if (!config) {
      return undefined;
    }

    try {
      const accessToken = await this.getKeycloakAdminAccessToken(config);
      const user = await this.fetchUserRepresentation(
        config,
        tenantId,
        resolvedUserId,
        accessToken,
      );
      return this.selectUserDisplayName(user);
    } catch {
      return undefined;
    }
  }

  async listUserSessions(tenantId: string, userId: string) {
    const config = this.getKeycloakAdminConfig();
    if (!config) {
      return {
        data: [],
        degraded: true,
        reason: 'keycloak_admin_lookup_not_configured',
      };
    }

    try {
      const accessToken = await this.getKeycloakAdminAccessToken(config);
      const response = await fetchWithTimeoutAndRetry(
        `${config.keycloakBaseUrl.replace(/\/$/, '')}/admin/realms/${encodeURIComponent(tenantId)}/users/${encodeURIComponent(userId)}/sessions`,
        {
          method: 'GET',
          policy: {
            label: 'keycloak admin session management',
            allowedBaseUrls: [config.keycloakBaseUrl],
          },
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
          cache: 'no-store',
          timeoutMs: config.timeoutMs,
          retries: config.retries,
        },
      );
      if (!response.ok) {
        return {
          data: [],
          degraded: true,
          reason: `keycloak_user_sessions_failed_${response.status}`,
        };
      }

      const rows = (await response.json()) as Array<{
        id?: string;
        ipAddress?: string;
        start?: number | string;
        lastAccess?: number | string;
        clients?: Record<string, string>;
      }>;
      return {
        data: Array.isArray(rows)
          ? rows
              .filter((row) => typeof row?.id === 'string' && row.id.trim())
              .map((row) => ({
                id: row.id as string,
                ipAddress:
                  typeof row.ipAddress === 'string' ? row.ipAddress : undefined,
                start:
                  typeof row.start === 'number'
                    ? new Date(row.start).toISOString()
                    : typeof row.start === 'string'
                      ? row.start
                      : undefined,
                lastAccess:
                  typeof row.lastAccess === 'number'
                    ? new Date(row.lastAccess).toISOString()
                    : typeof row.lastAccess === 'string'
                      ? row.lastAccess
                      : undefined,
                clients: row.clients ? Object.keys(row.clients).sort() : [],
              }))
          : [],
      };
    } catch {
      return {
        data: [],
        degraded: true,
        reason: 'keycloak_user_sessions_error',
      };
    }
  }

  async logoutOwnSessions(
    tenantId: string,
    userId: string,
    mode: 'session' | 'others' | 'all',
    sessionId?: string,
  ) {
    if (mode === 'all') {
      return this.logoutUserSessions(tenantId, userId);
    }

    const resolvedSessionId = sessionId?.trim();
    if (mode === 'session' && !resolvedSessionId) {
      return {
        success: false,
        degraded: true,
        reason: 'session_id_required',
      };
    }

    const sessions = await this.listUserSessions(tenantId, userId);
    const rows = Array.isArray((sessions as { data?: unknown[] })?.data)
      ? ((sessions as { data?: Array<{ id?: string }> }).data ?? [])
      : [];
    const targetSessionIds =
      mode === 'session'
        ? [resolvedSessionId as string]
        : rows
            .map((row) => row.id?.trim())
            .filter(
              (candidate): candidate is string =>
                Boolean(candidate) && candidate !== resolvedSessionId,
            );

    if (!targetSessionIds.length) {
      return {
        success: true,
        deletedSessionCount: 0,
      };
    }

    for (const targetSessionId of targetSessionIds) {
      const deletion = await this.deleteSessionById(tenantId, targetSessionId);
      if (deletion.success === false) {
        return deletion;
      }
    }
    return {
      success: true,
      deletedSessionCount: targetSessionIds.length,
    };
  }

  async logoutUserSessions(tenantId: string, userId: string) {
    const config = this.getKeycloakAdminConfig();
    if (!config) {
      return {
        success: false,
        degraded: true,
        reason: 'keycloak_admin_lookup_not_configured',
      };
    }

    try {
      const accessToken = await this.getKeycloakAdminAccessToken(config);
      const response = await fetchWithTimeoutAndRetry(
        `${config.keycloakBaseUrl.replace(/\/$/, '')}/admin/realms/${encodeURIComponent(tenantId)}/users/${encodeURIComponent(userId)}/logout`,
        {
          method: 'POST',
          policy: {
            label: 'keycloak admin session management',
            allowedBaseUrls: [config.keycloakBaseUrl],
          },
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
          cache: 'no-store',
          timeoutMs: config.timeoutMs,
          retries: config.retries,
        },
      );
      if (!response.ok) {
        return {
          success: false,
          degraded: true,
          reason: `keycloak_user_logout_failed_${response.status}`,
        };
      }
      return { success: true };
    } catch {
      return {
        success: false,
        degraded: true,
        reason: 'keycloak_user_logout_error',
      };
    }
  }

  async logoutAllSessions(tenantId: string) {
    const config = this.getKeycloakAdminConfig();
    if (!config) {
      return {
        success: false,
        degraded: true,
        reason: 'keycloak_admin_lookup_not_configured',
      };
    }

    try {
      const accessToken = await this.getKeycloakAdminAccessToken(config);
      const response = await fetchWithTimeoutAndRetry(
        `${config.keycloakBaseUrl.replace(/\/$/, '')}/admin/realms/${encodeURIComponent(tenantId)}/logout-all`,
        {
          method: 'POST',
          policy: {
            label: 'keycloak admin session management',
            allowedBaseUrls: [config.keycloakBaseUrl],
          },
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
          cache: 'no-store',
          timeoutMs: config.timeoutMs,
          retries: config.retries,
        },
      );
      if (!response.ok) {
        return {
          success: false,
          degraded: true,
          reason: `keycloak_logout_all_failed_${response.status}`,
        };
      }
      return { success: true };
    } catch {
      return {
        success: false,
        degraded: true,
        reason: 'keycloak_logout_all_error',
      };
    }
  }

  async disableUser(tenantId: string, userId: string) {
    const config = this.getKeycloakAdminConfig();
    if (!config) {
      return {
        success: false,
        degraded: true,
        reason: 'keycloak_admin_lookup_not_configured',
      };
    }

    try {
      await this.logoutUserSessions(tenantId, userId);
      const accessToken = await this.getKeycloakAdminAccessToken(config);
      const current = await this.fetchUserRepresentation(
        config,
        tenantId,
        userId,
        accessToken,
      );
      if (!current) {
        return {
          success: false,
          degraded: true,
          reason: 'keycloak_user_not_found',
        };
      }

      const response = await fetchWithTimeoutAndRetry(
        `${config.keycloakBaseUrl.replace(/\/$/, '')}/admin/realms/${encodeURIComponent(tenantId)}/users/${encodeURIComponent(userId)}`,
        {
          method: 'PUT',
          policy: {
            label: 'keycloak admin session management',
            allowedBaseUrls: [config.keycloakBaseUrl],
          },
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            ...current,
            enabled: false,
          }),
          cache: 'no-store',
          timeoutMs: config.timeoutMs,
          retries: config.retries,
        },
      );
      if (!response.ok) {
        return {
          success: false,
          degraded: true,
          reason: `keycloak_user_disable_failed_${response.status}`,
        };
      }
      return { success: true };
    } catch {
      return {
        success: false,
        degraded: true,
        reason: 'keycloak_user_disable_error',
      };
    }
  }

  async deleteUser(tenantId: string, userId: string) {
    const config = this.getKeycloakAdminConfig();
    if (!config) {
      return {
        success: false,
        degraded: true,
        reason: 'keycloak_admin_lookup_not_configured',
      };
    }

    try {
      await this.logoutUserSessions(tenantId, userId);
      const accessToken = await this.getKeycloakAdminAccessToken(config);
      const response = await fetchWithTimeoutAndRetry(
        `${config.keycloakBaseUrl.replace(/\/$/, '')}/admin/realms/${encodeURIComponent(tenantId)}/users/${encodeURIComponent(userId)}`,
        {
          method: 'DELETE',
          policy: {
            label: 'keycloak admin session management',
            allowedBaseUrls: [config.keycloakBaseUrl],
          },
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
          cache: 'no-store',
          timeoutMs: config.timeoutMs,
          retries: config.retries,
        },
      );
      if (!response.ok) {
        return {
          success: false,
          degraded: true,
          reason: `keycloak_user_delete_failed_${response.status}`,
        };
      }
      return { success: true };
    } catch {
      return {
        success: false,
        degraded: true,
        reason: 'keycloak_user_delete_error',
      };
    }
  }

  private async keycloakRealmHasEnabledUserEmail(
    config: KeycloakAdminConfig,
    accessToken: string,
    tenantId: string,
    email: string,
  ) {
    const usersUrl = new URL(
      `${config.keycloakBaseUrl.replace(/\/$/, '')}/admin/realms/${encodeURIComponent(tenantId)}/users`,
    );
    usersUrl.searchParams.set('briefRepresentation', 'true');
    usersUrl.searchParams.set('email', email);
    usersUrl.searchParams.set('exact', 'true');
    usersUrl.searchParams.set('max', '2');

    const usersResponse = await fetchWithTimeoutAndRetry(usersUrl.toString(), {
      method: 'GET',
      policy: {
        label: 'keycloak tenant discovery lookup',
        allowedBaseUrls: [config.keycloakBaseUrl],
      },
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      cache: 'no-store',
      timeoutMs: config.timeoutMs,
      retries: config.retries,
    });
    if (!usersResponse.ok) {
      return false;
    }
    const users = (await usersResponse.json()) as Array<{
      email?: string;
      enabled?: boolean;
    }>;
    return Array.isArray(users)
      ? users.some(
          (user) =>
            user?.enabled !== false &&
            typeof user.email === 'string' &&
            user.email.trim().toLowerCase() === email,
        )
      : false;
  }

  private normalizeTenantDiscoveryCandidates(
    tenants: TenantDiscoveryCandidate[],
  ): TenantDiscoveryCandidate[] {
    const seen = new Set<string>();
    const candidates: TenantDiscoveryCandidate[] = [];
    for (const tenant of tenants) {
      const realm = tenant.realm?.trim();
      if (!realm || !/^[A-Za-z0-9._-]+$/.test(realm) || seen.has(realm)) {
        continue;
      }
      seen.add(realm);
      candidates.push({
        realm,
        displayName: tenant.displayName?.trim() || realm,
      });
    }
    return candidates;
  }

  private normalizeDiscoveryEmail(email: string) {
    const normalized = email.trim().toLowerCase();
    if (!normalized || /\s/.test(normalized)) {
      return '';
    }
    const atIndex = normalized.indexOf('@');
    if (atIndex <= 0 || atIndex !== normalized.lastIndexOf('@')) {
      return '';
    }
    const domain = normalized.slice(atIndex + 1);
    if (
      !domain ||
      domain.startsWith('.') ||
      domain.endsWith('.') ||
      !domain.includes('.')
    ) {
      return '';
    }
    return normalized;
  }

  private getKeycloakAdminConfig(): KeycloakAdminConfig | null {
    const configuredKeycloakBaseUrl = (
      process.env.KEYCLOAK_BASE_URL ??
      process.env.KEYCLOAK_PUBLIC_BASE_URL ??
      ''
    ).trim();
    const adminUser = (process.env.KEYCLOAK_ADMIN ?? '').trim();
    const adminPassword = (process.env.KEYCLOAK_ADMIN_PASSWORD ?? '').trim();
    const adminRealm = (process.env.KEYCLOAK_ADMIN_REALM ?? 'master').trim();

    if (!configuredKeycloakBaseUrl || !adminUser || !adminPassword) {
      return null;
    }

    const keycloakBaseUrl = resolveAllowlistedBaseUrl(
      'keycloak admin lookup',
      [configuredKeycloakBaseUrl],
      configuredKeycloakBaseUrl,
      [configuredKeycloakBaseUrl],
    );

    return {
      keycloakBaseUrl,
      adminRealm,
      adminUser,
      adminPassword,
      timeoutMs: Number(process.env.IAM_KEYCLOAK_TIMEOUT_MS ?? 5000),
      retries: Number(process.env.IAM_KEYCLOAK_RETRIES ?? 1),
    };
  }

  private selectUserDisplayName(
    source?: UserDisplayNameHints | Record<string, unknown> | null,
  ): string | undefined {
    if (!source || typeof source !== 'object') {
      return undefined;
    }

    const rawSource = source as Record<string, unknown>;
    const typedHints = source as UserDisplayNameHints;

    const email = this.readString(typedHints.email ?? rawSource.email);
    if (email) {
      return email;
    }

    const preferredUsername = this.readString(
      typedHints.preferredUsername ?? rawSource.preferred_username,
    );
    if (preferredUsername) {
      return preferredUsername;
    }

    const username = this.readString(typedHints.username ?? rawSource.username);
    if (username) {
      return username;
    }

    const name = this.readString(typedHints.name ?? rawSource.name);
    if (name) {
      return name;
    }

    const givenName = this.readString(
      typedHints.givenName ?? rawSource.givenName,
    );
    const familyName = this.readString(
      typedHints.familyName ?? rawSource.familyName,
    );
    const fullName = [givenName, familyName].filter(Boolean).join(' ').trim();
    return fullName || undefined;
  }

  private readString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  }

  private async deleteSessionById(tenantId: string, sessionId: string) {
    const config = this.getKeycloakAdminConfig();
    if (!config) {
      return {
        success: false,
        degraded: true,
        reason: 'keycloak_admin_lookup_not_configured',
      };
    }

    try {
      const accessToken = await this.getKeycloakAdminAccessToken(config);
      const response = await fetchWithTimeoutAndRetry(
        `${config.keycloakBaseUrl.replace(/\/$/, '')}/admin/realms/${encodeURIComponent(tenantId)}/sessions/${encodeURIComponent(sessionId)}`,
        {
          method: 'DELETE',
          policy: {
            label: 'keycloak admin session management',
            allowedBaseUrls: [config.keycloakBaseUrl],
          },
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
          cache: 'no-store',
          timeoutMs: config.timeoutMs,
          retries: config.retries,
        },
      );
      if (!response.ok) {
        return {
          success: false,
          degraded: true,
          reason: `keycloak_session_delete_failed_${response.status}`,
        };
      }
      return { success: true };
    } catch {
      return {
        success: false,
        degraded: true,
        reason: 'keycloak_session_delete_error',
      };
    }
  }

  private async fetchUserRepresentation(
    config: KeycloakAdminConfig,
    tenantId: string,
    userId: string,
    accessToken: string,
  ) {
    const response = await fetchWithTimeoutAndRetry(
      `${config.keycloakBaseUrl.replace(/\/$/, '')}/admin/realms/${encodeURIComponent(tenantId)}/users/${encodeURIComponent(userId)}`,
      {
        method: 'GET',
        policy: {
          label: 'keycloak admin lookup',
          allowedBaseUrls: [config.keycloakBaseUrl],
        },
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
        cache: 'no-store',
        timeoutMs: config.timeoutMs,
        retries: config.retries,
      },
    );
    if (response.status === 404) {
      return null;
    }
    if (!response.ok) {
      throw new Error(`keycloak_user_fetch_failed_${response.status}`);
    }
    return (await response.json()) as Record<string, unknown>;
  }

  private async getKeycloakAdminAccessToken(config: KeycloakAdminConfig) {
    const tokenUrl = `${config.keycloakBaseUrl.replace(/\/$/, '')}/realms/${encodeURIComponent(
      config.adminRealm,
    )}/protocol/openid-connect/token`;
    const tokenForm = new URLSearchParams({
      grant_type: 'password',
      client_id: 'admin-cli',
      username: config.adminUser,
      password: config.adminPassword,
    });

    const tokenResponse = await fetchWithTimeoutAndRetry(tokenUrl, {
      method: 'POST',
      policy: {
        label: 'keycloak admin lookup',
        allowedBaseUrls: [config.keycloakBaseUrl],
      },
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: tokenForm.toString(),
      cache: 'no-store',
      timeoutMs: config.timeoutMs,
      retries: config.retries,
    });
    if (!tokenResponse.ok) {
      throw new Error(`keycloak_token_request_failed_${tokenResponse.status}`);
    }

    const tokenBody = (await tokenResponse.json()) as {
      access_token?: string;
    };
    const accessToken = tokenBody.access_token?.trim();
    if (!accessToken) {
      throw new Error('keycloak_admin_token_missing');
    }
    return accessToken;
  }
}
