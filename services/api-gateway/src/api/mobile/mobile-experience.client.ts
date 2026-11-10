import type { RecordingExportSelectedInterval } from '@veyviz/contracts/dist/recording-export-interval';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import type { ClientProxy } from '@nestjs/microservices';
import {
  MOBILE_EXPERIENCE_INTERNAL_COMMANDS,
  parseApiGatewayCommandPayload,
  type InternalCommandName,
  MobileV1RawAlertAggregateSchema,
  MobileV1GroupedIncidentAggregateSchema,
  MobileV1AnalyticsQuery,
  MobileV1AnalyticsResponse,
  MobileV1AnalyticsResponseSchema,
  type MobileV1AlertAggregate,
  type MobileV1AlertQuery,
  type MobileV1AlertAggregateQuery,
  type MobileV1ListQuery,
  type MobileV1RecordingQuery,
  type MobileAlertDetail,
  type MobileAlertListItem,
  type MobileCameraSummary,
  type MobileDashboardResponse,
  type MobileRecordingSummary,
  type MobileV1LprHistoryInput,
  type MobileV1LprPlateHistoryInput,
  type MobileV1LprQuery,
  type MobileV1LprSearchInput,
  type MobileV1LprTriageInput,
  type MobileV1NotificationListQuery,
  type MobileV1NotificationResolveInput,
  type MobileV1NotificationsReadAllInput,
  type MobileV1NotificationsReadInput,
  type MobileV1PushDeviceInput,
  type MobileV1PreferencesUpdateInput,
  type MobileV1SelectedSiteUpdateInput,
} from '@veyviz/contracts';
import type { JWTPayload } from 'jose';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { firstValueFrom, timeout } from 'rxjs';
import { PermissionsResolverService } from '../../auth/permissions-resolver.service';
import type { RequestUser } from '../../auth/types';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { requireMobileUser, unique } from './mobile-api-foundation';

const MOBILE_PERMISSIONS = [
  'topology.sites.read',
  'dashboard.snapshots.read',
  'analytics.kpis.read',
  'camera.registry.read',
  'camera.streams.read',
  'alerts.alerts.read',
  'alerts.alerts.write',
  'operations.ledger.read',
  'operations.events.review',
  'recording.files.read',
  'recording.files.delete',
  'recording.signed_urls.export',
  'analytics.lnpr.read',
  'analytics.lnpr.full_plate.read',
  'lpr.plates.full_read',
  'lpr.visits.annotate',
  'watchlist.matches.read',
] as const;

type MobilePermission = (typeof MOBILE_PERMISSIONS)[number];

type MobileProjectionState = {
  availability:
    | 'available'
    | 'empty'
    | 'partial'
    | 'unavailable'
    | 'unsupported'
    | 'denied'
    | 'stale';
  completeness: 'complete' | 'partial' | 'unavailable';
  sourceCount: number;
  projectedCount: number;
  rejectedCount: number;
  reasonCode?: string;
};

type MobileListResult<TP0 = unknown> = {
  rows: Record<string, unknown>[];
  meta: {
    page: number;
    limit: number;
    total: number;
    aggregate?: unknown;
    contractVersion: 'mobile.v1.p0';
    p0: TP0[];
    p0State: MobileProjectionState;
  };
};

type MobileRecordingListResult = {
  rows: MobileRecordingSummary[];
  meta: {
    page: number;
    limit: number;
    total: number;
    contractVersion: 'mobile.v1.p0';
    p0State: MobileProjectionState;
  };
};

type MobileAlertDetailResult = Record<string, unknown> & {
  contractVersion: 'mobile.v1.p0';
  p0?: MobileAlertDetail;
  p0State?: {
    availability: 'unavailable';
    reasonCode: 'owner_contract_incomplete';
  };
};

type MobileDashboardResult = Record<string, unknown> & {
  warnings: string[];
  p0: MobileDashboardResponse;
};
@Injectable()
export class MobileExperienceClient implements OnModuleDestroy {
  private readonly client: ClientProxy;

  constructor(
    private readonly permissionsResolver: PermissionsResolverService,
  ) {
    this.client = createInternalTcpClient({
      hostEnvKeys: ['MOBILE_EXPERIENCE_SERVICE_HOST', 'MOBILE_EXPERIENCE_HOST'],
      portEnvKeys: ['MOBILE_EXPERIENCE_SERVICE_PORT', 'MOBILE_EXPERIENCE_PORT'],
      defaultHost: 'mobile-experience-service',
      defaultPort: 7001,
      tlsServername: 'mobile-experience-service',
      tlsEnabledEnvKeys: [
        'MOBILE_EXPERIENCE_SERVICE_TLS_ENABLED',
        'MOBILE_EXPERIENCE_TLS_ENABLED',
      ],
    });
  }

  async onModuleDestroy() {
    await Promise.resolve(this.client.close()).catch(() => undefined);
  }

  async me(user?: RequestUser, sourceIp?: string, requestId?: string) {
    const authenticated = requireMobileUser(user?.tenantId, user);
    const tenantId = authenticated.tenantId;
    const principalIds = unique(
      authenticated.principalIds?.length
        ? authenticated.principalIds
        : [authenticated.sub],
    );
    const [permissionSets, scopedPermissions, cameraScopeEntries] =
      await Promise.all([
        Promise.all(
          principalIds.map((principalId) =>
            this.permissionsResolver.resolvePermissions(
              tenantId,
              authenticated.principalType ?? 'user',
              principalId,
              undefined,
              requestId,
            ),
          ),
        ),
        Promise.all(
          principalIds.map((principalId) =>
            this.permissionsResolver.resolveScopedPermissionsInAnyScope(
              tenantId,
              authenticated.principalType ?? 'user',
              principalId,
              [...MOBILE_PERMISSIONS],
              sourceIp,
              requestId,
            ),
          ),
        ),
        Promise.all(
          MOBILE_PERMISSIONS.map(
            async (permission) =>
              [
                permission,
                unique(
                  await this.permissionsResolver.resolveAllowedCameraIds(
                    tenantId,
                    authenticated.principalType ?? 'user',
                    principalIds,
                    permission,
                    sourceIp,
                    requestId,
                  ),
                ).sort(),
              ] as const,
          ),
        ),
      ]);
    const permissionCameraIds = Object.fromEntries(cameraScopeEntries);
    const permissions = unique(permissionSets.flat());
    const scoped = unique(scopedPermissions.flat());
    const accessRevision = accessRevisionFor({
      tenantId,
      principalIds,
      permissions,
      scopedPermissions: scoped,
      permissionCameraIds,
    });
    const principal = this.requirePrincipal(
      tenantId,
      authenticated,
      unique(Object.values(permissionCameraIds).flat()),
      {
        permissions,
        scopedPermissions: scoped,
        permissionCameraIds,
        accessRevision,
      },
    );
    const projection = await this.send<Record<string, unknown>>(
      MOBILE_EXPERIENCE_INTERNAL_COMMANDS.me,
      {
        tenantId,
        principal,
        sourceIp,
        requestId,
      },
    );
    const displayName = tokenDisplayName(authenticated.raw);
    return { ...projection, permissionCameraIds, ...(displayName ? { displayName } : {}) };
  }

  async sites(
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.sendWithScope(
      MOBILE_EXPERIENCE_INTERNAL_COMMANDS.sites,
      'topology.sites.read',
      tenantId,
      user,
      sourceIp,
      requestId,
    );
  }

  async preferences(
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.sendAuthenticated(
      MOBILE_EXPERIENCE_INTERNAL_COMMANDS.preferencesGet,
      tenantId,
      user,
      sourceIp,
      requestId,
    );
  }

  async updatePreferences(
    tenantId: string,
    input: MobileV1PreferencesUpdateInput,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.sendAuthenticated(
      MOBILE_EXPERIENCE_INTERNAL_COMMANDS.preferencesUpdate,
      tenantId,
      user,
      sourceIp,
      requestId,
      input,
    );
  }

  async selectPreferenceSite(
    tenantId: string,
    input: MobileV1SelectedSiteUpdateInput,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.sendWithScope(
      MOBILE_EXPERIENCE_INTERNAL_COMMANDS.preferencesSelectSite,
      'topology.sites.read',
      tenantId,
      user,
      sourceIp,
      requestId,
      input,
    );
  }

  async cameras(
    tenantId: string,
    query: MobileV1ListQuery,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.sendWithScope<MobileListResult<MobileCameraSummary>>(
      MOBILE_EXPERIENCE_INTERNAL_COMMANDS.cameras,
      'camera.registry.read',
      tenantId,
      user,
      sourceIp,
      requestId,
      { query },
    );
  }

  async alerts(
    tenantId: string,
    query: MobileV1AlertQuery,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.sendWithScope<MobileListResult<MobileAlertListItem>>(
      MOBILE_EXPERIENCE_INTERNAL_COMMANDS.alerts,
      'alerts.alerts.read',
      tenantId,
      user,
      sourceIp,
      requestId,
      { query },
    );
  }

  async alertAggregate(
    tenantId: string,
    query: MobileV1AlertAggregateQuery,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ): Promise<MobileV1AlertAggregate> {
    const result = await this.sendWithScope<unknown>(
      MOBILE_EXPERIENCE_INTERNAL_COMMANDS.alertAggregate,
      'alerts.alerts.read',
      tenantId,
      user,
      sourceIp,
      requestId,
      { query },
    );
    if (query.view === 'incidents') {
      return MobileV1GroupedIncidentAggregateSchema.refine(
        (aggregate) => aggregate.from === query.from && aggregate.to === query.to,
        { message: 'grouped aggregate window must match the request' },
      ).parse(result);
    }
    return MobileV1RawAlertAggregateSchema.parse(result);
  }

  async alertDetail(
    tenantId: string,
    id: string,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.sendWithScope<MobileAlertDetailResult>(
      MOBILE_EXPERIENCE_INTERNAL_COMMANDS.alertDetail,
      'alerts.alerts.read',
      tenantId,
      user,
      sourceIp,
      requestId,
      { id },
    );
  }

  async acknowledgeAlert(
    tenantId: string,
    id: string,
    input: { idempotencyKey: string; note?: string },
    user?: RequestUser,
    context?: { sourceIp?: string; requestId?: string; userAgent?: string },
  ) {
    return this.sendWithScope(
      MOBILE_EXPERIENCE_INTERNAL_COMMANDS.alertAcknowledge,
      'alerts.alerts.write',
      tenantId,
      user,
      context?.sourceIp,
      context?.requestId,
      { id, ...input, userAgent: context?.userAgent },
    );
  }

  async recordings(
    tenantId: string,
    query: MobileV1RecordingQuery,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.sendWithScope<MobileRecordingListResult>(
      MOBILE_EXPERIENCE_INTERNAL_COMMANDS.recordings,
      'recording.files.read',
      tenantId,
      user,
      sourceIp,
      requestId,
      { query },
    );
  }

  async recordingDetail(
    tenantId: string,
    id: string,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.sendWithScope(
      MOBILE_EXPERIENCE_INTERNAL_COMMANDS.recordingDetail,
      'recording.files.read',
      tenantId,
      user,
      sourceIp,
      requestId,
      { id },
    );
  }

  async requestRecordingExport(
    tenantId: string,
    recordingId: string,
    idempotencyKey: string,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
    selectedInterval?: RecordingExportSelectedInterval,
  ) {
    return this.sendWithScope(
      MOBILE_EXPERIENCE_INTERNAL_COMMANDS.recordingExportRequest,
      'recording.signed_urls.export',
      tenantId,
      user,
      sourceIp,
      requestId,
      { recordingId, idempotencyKey, selectedInterval },
    );
  }

  async recordingExport(
    tenantId: string,
    id: string,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.sendWithScope(
      MOBILE_EXPERIENCE_INTERNAL_COMMANDS.recordingExportRead,
      'recording.signed_urls.export',
      tenantId,
      user,
      sourceIp,
      requestId,
      { id },
    );
  }

  async lprVisits(
    tenantId: string,
    query: MobileV1LprQuery | MobileV1LprSearchInput,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.sendWithPermissionScopes<MobileListResult>(
      MOBILE_EXPERIENCE_INTERNAL_COMMANDS.lprVisits,
      tenantId,
      user,
      sourceIp,
      requestId,
      { query },
    );
  }

  async lprVisit(
    tenantId: string,
    id: string,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.sendWithPermissionScopes(
      MOBILE_EXPERIENCE_INTERNAL_COMMANDS.lprVisit,
      tenantId,
      user,
      sourceIp,
      requestId,
      { id },
    );
  }

  async lprVisitHistory(
    tenantId: string,
    id: string,
    query: MobileV1LprHistoryInput,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.sendWithPermissionScopes<MobileListResult>(
      MOBILE_EXPERIENCE_INTERNAL_COMMANDS.lprVisitHistory,
      tenantId,
      user,
      sourceIp,
      requestId,
      { id, query },
    );
  }

  async lprPlateHistory(
    tenantId: string,
    query: MobileV1LprPlateHistoryInput,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.sendWithPermissionScopes<MobileListResult>(
      MOBILE_EXPERIENCE_INTERNAL_COMMANDS.lprPlateHistory,
      tenantId,
      user,
      sourceIp,
      requestId,
      { query },
    );
  }

  async lprTriage(
    tenantId: string,
    id: string,
    input: MobileV1LprTriageInput,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.sendWithPermissionScopes(
      MOBILE_EXPERIENCE_INTERNAL_COMMANDS.lprTriage,
      tenantId,
      user,
      sourceIp,
      requestId,
      { id, ...input },
    );
  }

  async dashboard(
    tenantId: string,
    query: MobileV1ListQuery,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.sendWithPermissionScopes<MobileDashboardResult>(
      MOBILE_EXPERIENCE_INTERNAL_COMMANDS.dashboard,
      tenantId,
      user,
      sourceIp,
      requestId,
      { query },
    );
  }

  async analytics(
    tenantId: string,
    query: MobileV1AnalyticsQuery,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ): Promise<MobileV1AnalyticsResponse> {
    const response = await this.sendWithPermissionScopes(
      MOBILE_EXPERIENCE_INTERNAL_COMMANDS.analytics,
      tenantId,
      user,
      sourceIp,
      requestId,
      { query },
    );
    return MobileV1AnalyticsResponseSchema.parse(response);
  }

  async listPushDevices(
    tenantId: string,
    limit: number,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.sendWithScope(
      MOBILE_EXPERIENCE_INTERNAL_COMMANDS.pushDevicesList,
      'alerts.alerts.read',
      tenantId,
      user,
      sourceIp,
      requestId,
      { limit },
    );
  }

  async notifications(
    tenantId: string,
    query: MobileV1NotificationListQuery,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.sendWithScope<{
      rows: Record<string, unknown>[];
      nextCursor: string | null;
    }>(
      MOBILE_EXPERIENCE_INTERNAL_COMMANDS.notificationsList,
      'alerts.alerts.read',
      tenantId,
      user,
      sourceIp,
      requestId,
      { query },
    );
  }

  async markNotificationsRead(
    tenantId: string,
    input: MobileV1NotificationsReadInput,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.sendWithScope(
      MOBILE_EXPERIENCE_INTERNAL_COMMANDS.notificationsRead,
      'alerts.alerts.read',
      tenantId,
      user,
      sourceIp,
      requestId,
      input,
    );
  }

  async markAllNotificationsRead(
    tenantId: string,
    input: MobileV1NotificationsReadAllInput,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.sendWithScope(
      MOBILE_EXPERIENCE_INTERNAL_COMMANDS.notificationsReadAll,
      'alerts.alerts.read',
      tenantId,
      user,
      sourceIp,
      requestId,
      input,
    );
  }

  async resolveNotification(
    tenantId: string,
    input: MobileV1NotificationResolveInput,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.sendWithScope(
      MOBILE_EXPERIENCE_INTERNAL_COMMANDS.notificationsResolve,
      'alerts.alerts.read',
      tenantId,
      user,
      sourceIp,
      requestId,
      input,
    );
  }

  async registerPushDevice(
    tenantId: string,
    device: MobileV1PushDeviceInput,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.sendWithScope(
      MOBILE_EXPERIENCE_INTERNAL_COMMANDS.pushDeviceRegister,
      'alerts.alerts.read',
      tenantId,
      user,
      sourceIp,
      requestId,
      { device },
    );
  }

  async unregisterPushDevice(
    tenantId: string,
    deviceId: string,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.sendWithScope(
      MOBILE_EXPERIENCE_INTERNAL_COMMANDS.pushDeviceUnregister,
      'alerts.alerts.read',
      tenantId,
      user,
      sourceIp,
      requestId,
      { deviceId },
    );
  }

  private async sendWithPermissionScopes<T = unknown>(
    command: InternalCommandName,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
    extra: Record<string, unknown> = {},
  ) {
    const authenticated = requireMobileUser(tenantId, user);
    const principalIds = unique(
      authenticated.principalIds?.length
        ? authenticated.principalIds
        : [authenticated.sub],
    );
    const [globalSets, scopedSets, cameraScopeEntries] = await Promise.all([
      Promise.all(
        principalIds.map((principalId) =>
          this.permissionsResolver.resolvePermissions(
            tenantId,
            authenticated.principalType ?? 'user',
            principalId,
            undefined,
            requestId,
          ),
        ),
      ),
      Promise.all(
        principalIds.map((principalId) =>
          this.permissionsResolver.resolveScopedPermissionsInAnyScope(
            tenantId,
            authenticated.principalType ?? 'user',
            principalId,
            [...MOBILE_PERMISSIONS],
            sourceIp,
            requestId,
          ),
        ),
      ),
      Promise.all(
        MOBILE_PERMISSIONS.map(
          async (permission) =>
            [
              permission,
              unique(
                await this.permissionsResolver.resolveAllowedCameraIds(
                  tenantId,
                  authenticated.principalType ?? 'user',
                  principalIds,
                  permission,
                  sourceIp,
                  requestId,
                ),
              ),
            ] as const,
        ),
      ),
    ]);
    const permissionCameraIds = Object.fromEntries(cameraScopeEntries);
    const permissions = unique(globalSets.flat());
    const scopedPermissions = unique(scopedSets.flat());
    const principal = this.requirePrincipal(
      tenantId,
      authenticated,
      unique(Object.values(permissionCameraIds).flat()),
      { permissions, scopedPermissions, permissionCameraIds },
    );
    return this.send<T>(command, {
      tenantId,
      principal,
      sourceIp,
      requestId,
      ...extra,
    });
  }

  private async sendAuthenticated<T = unknown>(
    command: InternalCommandName,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
    extra: Record<string, unknown> = {},
  ) {
    const authenticated = requireMobileUser(tenantId, user);
    const principal = this.requirePrincipal(tenantId, authenticated, []);
    return this.send<T>(command, {
      tenantId,
      principal,
      sourceIp,
      requestId,
      ...extra,
    });
  }

  private async sendWithScope<T = unknown>(
    command: InternalCommandName,
    permission: MobilePermission,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
    extra: Record<string, unknown> = {},
  ) {
    const authenticated = requireMobileUser(tenantId, user);
    const principalIds = unique(
      authenticated.principalIds?.length
        ? authenticated.principalIds
        : [authenticated.sub],
    );
    const allowedCameraIds =
      await this.permissionsResolver.resolveAllowedCameraIds(
        tenantId,
        authenticated.principalType ?? 'user',
        principalIds,
        permission,
        sourceIp,
        requestId,
      );
    const [globalSets, scopedSets] = await Promise.all([
      Promise.all(
        principalIds.map((principalId) =>
          this.permissionsResolver.resolvePermissions(
            tenantId,
            authenticated.principalType ?? 'user',
            principalId,
            undefined,
            requestId,
          ),
        ),
      ),
      Promise.all(
        principalIds.map((principalId) =>
          this.permissionsResolver.resolveScopedPermissionsInAnyScope(
            tenantId,
            authenticated.principalType ?? 'user',
            principalId,
            [permission],
            sourceIp,
            requestId,
          ),
        ),
      ),
    ]);
    const principal = this.requirePrincipal(
      tenantId,
      authenticated,
      unique(allowedCameraIds),
      {
        permissions: unique(globalSets.flat()),
        scopedPermissions: unique(scopedSets.flat()),
        permissionCameraIds: { [permission]: unique(allowedCameraIds) },
      },
    );
    return this.send<T>(command, {
      tenantId,
      principal,
      sourceIp,
      requestId,
      ...extra,
    });
  }

  private async send<T = unknown>(
    command: InternalCommandName,
    payload: Record<string, unknown>,
  ): Promise<T> {
    const message = parseApiGatewayCommandPayload(command, {
      ...payload,
      internalToken: readMobileExperienceToken(),
    });
    return firstValueFrom(
      this.client
        .send<T>({ cmd: command }, message)
        .pipe(timeout(readTimeoutMs())),
    );
  }

  private requirePrincipal(
    tenantId: string | undefined,
    user: RequestUser | undefined,
    allowedCameraIds: string[],
    authority?: {
      permissions: string[];
      scopedPermissions: string[];
      permissionCameraIds?: Record<string, string[]>;
      accessRevision?: string;
    },
  ) {
    const authenticated = requireMobileUser(tenantId, user);
    return {
      tenantId: authenticated.tenantId,
      sub: authenticated.sub,
      principalType: authenticated.principalType ?? 'user',
      principalIds: unique(
        authenticated.principalIds?.length
          ? authenticated.principalIds
          : [authenticated.sub],
      ),
      email: authenticated.email,
      roles: unique(authenticated.roles ?? []),
      permissions: unique(
        authority?.permissions ?? authenticated.permissions ?? [],
      ),
      scopedPermissions: unique(authority?.scopedPermissions ?? []),
      allowedCameraIds,
      permissionCameraIds: authority?.permissionCameraIds ?? {},
      accessRevision: authority?.accessRevision,
      sessionId: authenticated.sid,
      sessionExpiresAt:
        typeof authenticated.raw?.exp === 'number'
          ? new Date(authenticated.raw.exp * 1000).toISOString()
          : undefined,
    };
  }
}

function readMobileExperienceToken() {
  const filePath =
    process.env.MOBILE_EXPERIENCE_INTERNAL_SERVICE_TOKEN_FILE?.trim() ||
    process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
  const token = filePath
    ? existsSync(filePath)
      ? readFileSync(filePath, 'utf8').trim()
      : ''
    : process.env.MOBILE_EXPERIENCE_INTERNAL_SERVICE_TOKEN?.trim() ||
      process.env.INTERNAL_SERVICE_TOKEN?.trim();
  if (!token) {
    throw new Error(
      'INTERNAL_SERVICE_TOKEN is required for mobile-experience calls.',
    );
  }
  return token;
}

// The design greets the owner by name. Derived only from the caller's own verified
// token (auth/oidc.guard.ts attaches `raw`) - never a lookup, never another tenant's
// data. Deliberately no preferred_username/email fallback: those ARE the email address
// this field exists to stop rendering. Absent claim -> absent field -> the client keeps
// today's behaviour.
function tokenDisplayName(raw: JWTPayload | undefined): string | undefined {
  const claim = (key: string) => {
    const value = raw?.[key];
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  };
  const full = [claim('given_name'), claim('family_name')]
    .filter(Boolean)
    .join(' ')
    .trim();
  return full || claim('name') || undefined;
}

function readTimeoutMs() {
  const parsed = Number(process.env.MOBILE_EXPERIENCE_RPC_TIMEOUT_MS ?? 5_000);
  return Number.isFinite(parsed) && parsed >= 250 && parsed <= 30_000
    ? parsed
    : 5_000;
}

function accessRevisionFor(value: Record<string, unknown>) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
