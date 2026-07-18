import { Inject, Injectable, Optional } from '@nestjs/common';
import type { ClientProxy } from '@nestjs/microservices';
import {
  API_GATEWAY_INTERNAL_COMMANDS,
  type CriticalApiGatewayCommandName,
  parseApiGatewayCommandPayload,
} from '@veyviz/contracts';
import { PermissionsResolverService } from '../../auth/permissions-resolver.service';
import type { RequestUser } from '../../auth/types';
import {
  sendNestTcpInternalRpc,
  SINGLE_TRANSIENT_TCP_RETRY,
} from '../../common/internal-rpc-client';
import { throwRpcHttpException } from '../../common/rpc-http-error';
import { createInternalTcpClient } from '../../common/internal-tcp-client';

export const LPR_NATIVE_CLIENT = Symbol('LPR_NATIVE_CLIENT');

type NativeLprPayload = Record<string, unknown> & {
  tenantId: string;
  internalToken?: string;
};

type LprVisitSessionsQuery = {
  cameraId?: string;
  agentId?: string;
  plateText?: string;
  from?: string;
  to?: string;
  page?: string;
  limit?: string;
};

type LprScopedReadQuery = {
  cameraId?: string;
  agentId?: string;
  from?: string;
  to?: string;
  page?: string;
  limit?: string;
};

type NativeLprCommandName = Extract<
  CriticalApiGatewayCommandName,
  `lpr.${string}`
>;

@Injectable()
export class LprAuthorityRoutingService {
  private readonly nativeClient: Pick<ClientProxy, 'send'>;

  constructor(
    private readonly permissionsResolver: PermissionsResolverService,
    @Optional()
    @Inject(LPR_NATIVE_CLIENT)
    nativeClient?: Pick<ClientProxy, 'send'>,
  ) {
    this.nativeClient =
      nativeClient ??
      createInternalTcpClient({
        hostEnvKeys: ['LPR_SERVICE_HOST', 'LPR_HOST'],
        portEnvKeys: ['LPR_SERVICE_PORT', 'LPR_PORT'],
        defaultHost: 'lpr-service',
      });
  }

  ingestLprRecognition(tenantId: string, body: Record<string, unknown>) {
    return this.sendNative(
      API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.recognitionsIngest,
      { tenantId, body },
    );
  }

  async getLnprEvents(
    tenantId: string,
    query: LprScopedReadQuery,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.sendSensitiveReadNative(
      API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.lnprEvents,
      'analytics.lnpr.read',
      { tenantId, ...query },
      user,
      sourceIp,
    );
  }

  async getLnprStats(
    tenantId: string,
    query: LprScopedReadQuery,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.sendScopedNative(
      API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.lnprStats,
      'analytics.lnpr.read',
      { tenantId, ...query },
      user,
      sourceIp,
    );
  }

  async getLprVisitSessions(
    tenantId: string,
    query: LprVisitSessionsQuery,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.sendSensitiveReadNative(
      API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.visitSessions,
      'analytics.lnpr.read',
      { tenantId, ...query },
      user,
      sourceIp,
    );
  }

  async getLprVisitSession(
    tenantId: string,
    id: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.sendSensitiveReadNative(
      API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.visitSession,
      'analytics.lnpr.read',
      { tenantId, id },
      user,
      sourceIp,
    );
  }

  async getLprVisitSummary(
    tenantId: string,
    query: LprScopedReadQuery,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.sendScopedNative(
      API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.visitSummary,
      'analytics.lnpr.read',
      { tenantId, ...query },
      user,
      sourceIp,
    );
  }

  listLprVehiclePolicies(
    tenantId: string,
    query: { q?: string; mode?: string; enabled?: string },
  ) {
    return this.sendNative(
      API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.vehiclePolicies.list,
      { tenantId, query },
    );
  }

  upsertLprVehiclePolicy(tenantId: string, body: Record<string, unknown>) {
    return this.sendNative(
      API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.vehiclePolicies.upsert,
      { tenantId, body },
    );
  }

  deleteLprVehiclePolicy(tenantId: string, id: string) {
    return this.sendNative(
      API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.vehiclePolicies.delete,
      { tenantId, id },
    );
  }

  listLprPurposes(tenantId: string) {
    return this.sendNative(
      API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.purposes.list,
      { tenantId },
    );
  }

  replaceLprPurposes(tenantId: string, items: Array<Record<string, unknown>>) {
    return this.sendNative(
      API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.purposes.replace,
      { tenantId, items },
    );
  }

  rebuildLprVisitSessions(tenantId: string, body: Record<string, unknown>) {
    return this.sendNative(API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.rebuild, {
      tenantId,
      body,
    });
  }

  async appendLprVisitorLog(
    tenantId: string,
    id: string,
    body: Record<string, unknown>,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.sendScopedNative(
      API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.visitorLog,
      'lpr.visits.annotate',
      { tenantId, id, body },
      user,
      sourceIp,
    );
  }

  async flagLprVisitToAuthorities(
    tenantId: string,
    id: string,
    body: Record<string, unknown>,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.sendScopedNative(
      API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.authorityFlag,
      'lpr.authorities.notify',
      { tenantId, id, body },
      user,
      sourceIp,
    );
  }

  async recordLprVisitDecision(
    tenantId: string,
    id: string,
    body: Record<string, unknown>,
    user?: RequestUser,
    sourceIp?: string,
    idempotencyKey?: string,
  ) {
    const principalId = user?.sub?.trim();
    return this.sendScopedNative(
      API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.decision,
      'lpr.visits.annotate',
      {
        tenantId,
        id,
        body,
        ...(idempotencyKey ? { idempotencyKey } : {}),
        ...(principalId ? { principalId } : {}),
      },
      user,
      sourceIp,
    );
  }

  private async sendScopedNative<T>(
    command: NativeLprCommandName,
    permissionId: string,
    payload: NativeLprPayload,
    user: RequestUser | undefined,
    sourceIp: string | undefined,
  ): Promise<T> {
    const allowedCameraIds = await this.resolveAllowedCameraIds(
      payload.tenantId,
      permissionId,
      user,
      sourceIp,
    );
    return this.sendNative(command, { ...payload, allowedCameraIds });
  }

  private async sendSensitiveReadNative<T>(
    command: NativeLprCommandName,
    permissionId: string,
    payload: NativeLprPayload,
    user: RequestUser | undefined,
    sourceIp: string | undefined,
  ): Promise<T> {
    const [
      allowedCameraIds,
      allowedWatchlistCameraIds,
      allowedVisitorLogCameraIds,
      allowedAlertCameraIds,
      allowedRecordingCameraIds,
    ] = await Promise.all([
      this.resolveAllowedCameraIds(
        payload.tenantId,
        permissionId,
        user,
        sourceIp,
      ),
      this.resolveAllowedCameraIds(
        payload.tenantId,
        'watchlist.matches.read',
        user,
        sourceIp,
      ),
      this.resolveAllowedCameraIds(
        payload.tenantId,
        'lpr.visits.annotate',
        user,
        sourceIp,
      ),
      this.resolveAllowedCameraIds(
        payload.tenantId,
        'alerts.alerts.read',
        user,
        sourceIp,
      ),
      this.resolveAllowedCameraIds(
        payload.tenantId,
        'recording.files.read',
        user,
        sourceIp,
      ),
    ]);
    return this.sendNative(command, {
      ...payload,
      allowedCameraIds,
      allowedWatchlistCameraIds,
      allowedVisitorLogCameraIds,
      allowedAlertCameraIds,
      allowedRecordingCameraIds,
    });
  }

  private async sendNative<T>(
    command: NativeLprCommandName,
    payload: NativeLprPayload,
  ): Promise<T> {
    try {
      const parsedPayload = parseApiGatewayCommandPayload(
        command,
        this.withInternalToken(payload),
      );
      return await sendNestTcpInternalRpc<T>(
        this.nativeClient as ClientProxy,
        {
          tenantId: payload.tenantId,
          command,
          payload: parsedPayload,
        },
        SINGLE_TRANSIENT_TCP_RETRY,
      );
    } catch (error) {
      throwRpcHttpException(error, {
        fallbackMessage: 'LPR service call failed',
      });
    }
  }

  private withInternalToken<T extends NativeLprPayload>(payload: T) {
    const token = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!token) {
      throw new Error(
        'INTERNAL_SERVICE_TOKEN is required for internal service calls.',
      );
    }
    return {
      ...payload,
      internalToken: token,
    };
  }

  private async resolveAllowedCameraIds(
    tenantId: string,
    permissionId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const principalIds = this.getPrincipalIds(user);
    if (!user || principalIds.length === 0) {
      return undefined;
    }
    return this.permissionsResolver.resolveAllowedCameraIds(
      tenantId.trim(),
      user.principalType ?? 'user',
      principalIds,
      permissionId,
      sourceIp?.trim() || undefined,
    );
  }

  private getPrincipalIds(user?: RequestUser) {
    if (!user) return [];
    return Array.from(
      new Set(
        [user.sub, ...(user.principalIds ?? [])]
          .map((value) => value?.trim())
          .filter((value): value is string => Boolean(value)),
      ),
    );
  }
}
