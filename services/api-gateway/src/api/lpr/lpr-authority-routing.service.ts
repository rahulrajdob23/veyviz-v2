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
import { withInternalToken } from '../../common/internal-payload';
import { resolvePrincipalCameraScope } from '../../common/request-principal';

export const LPR_NATIVE_CLIENT = Symbol('LPR_NATIVE_CLIENT');

type NativeLprPayload = Record<string, unknown> & {
  tenantId: string;
  internalToken?: string;
};

/**
 * The visit-sessions query **after** it has been stringified for the wire.
 * Not the same type as `LprVisitSessionsQuery` in `src/dto/lpr.dto.ts`, which is
 * the Zod-parsed shape and types `from`/`to`/`page`/`limit` as numbers. The two
 * shared a name and disagreed on four field types; renamed so nobody imports
 * one believing it is the other. `stringifyLprQuery` in `lpr.controller.ts` is
 * the bridge between them.
 */
type StringifiedLprVisitSessionsQuery = {
  siteId?: string;
  cameraId?: string;
  agentId?: string;
  plateText?: string;
  from?: string;
  to?: string;
  page?: string;
  limit?: string;
};

type LprScopedReadQuery = {
  siteId?: string;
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

/**
 * Every public `/api/lpr` operation goes to the native LPR owner. There is no
 * routing choice left to make here, and two settings still claim otherwise:
 * `LPR_SERVICE_AUTHORITY_ENABLED` and `LPR_SERVICE_AUTHORITY_FALLBACK_TO_ANALYTICS`
 * are shipped to this pod (deploy/k8s/base/{platform-core/api-gateway-core,
 * alerts/api-gateway-alerts}/configmap.yaml) and are read nowhere in this
 * service. The documented emergency rollback "set LPR_SERVICE_AUTHORITY_ENABLED
 * =false" therefore changes nothing about where these calls land. Do not add a
 * branch back to satisfy the setting — delete the setting instead. The spec
 * pins this by setting both to their rollback position and asserting the native
 * owner is still called.
 */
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

  ingestLprRecognition(tenantId: string, body: Record<string, unknown>, uploader?: { principalId: string }) {
    return this.sendNative(
      API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.recognitionsIngest,
      { tenantId, body, ...(uploader ? { uploader } : {}) },
    );
  }

  issueSnapshotUpload(tenantId: string, body: Record<string, unknown>, uploader: { principalId: string }) {
    return this.sendNative(API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.snapshotUpload, { tenantId, body, uploader });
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
    query: StringifiedLprVisitSessionsQuery,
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
        withInternalToken(payload),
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

  private async resolveAllowedCameraIds(
    tenantId: string,
    permissionId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return resolvePrincipalCameraScope(
      this.permissionsResolver,
      tenantId.trim(),
      permissionId,
      user,
      sourceIp,
    );
  }
}
