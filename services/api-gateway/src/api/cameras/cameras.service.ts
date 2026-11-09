import { Injectable, Logger } from '@nestjs/common';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import type { RequestUser } from '../../auth/types';
import { throwRpcHttpException } from '../../common/rpc-http-error';
import { fetchWithTimeoutAndRetry } from '../../common/internal-fetch';
import {
  indexStreamPoliciesById,
  listAuthoritativeStreamPolicies,
  runtimeConfigOwnerBaseUrl,
  runtimeConfigOwnerToken,
  type StreamPolicyCamera,
} from '../../common/runtime-config-stream-policy';
import { withInternalToken } from '../../common/internal-payload';
import { getPrincipalIds } from '../../common/request-principal';
import type { InternalMessage } from '../../common/internal-payload';
import type { InternalAuthContext } from '../../common/request-principal';
import type { RequestAuditMetadata } from '../../common/request-audit';

type CamerasListMessage = InternalMessage & {
  tenantId: string;
  query: Record<string, unknown>;
  authContext?: InternalAuthContext;
};

type CameraCommandMessage = InternalMessage & {
  tenantId: string;
  body?: Record<string, unknown>;
  id?: string;
  actorId?: string;
  actorDisplayName?: string;
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
  authContext?: InternalAuthContext;
};

@Injectable()
export class CamerasService {
  private readonly alertsClient: ClientProxy;
  private readonly logger = new Logger(CamerasService.name);

  constructor() {
    this.alertsClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
    });
    this.logger.log('cameras service forwarding enabled');
  }

  async list(
    query: Record<string, unknown>,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const principalIds = getPrincipalIds(user);
    const payload: CamerasListMessage = withInternalToken({
      tenantId,
      query,
      authContext:
        principalIds.length > 0
          ? {
              principalType: user?.principalType ?? 'user',
              principalIds,
              permissionId: 'camera.registry.read',
              sourceIp: sourceIp?.trim() || undefined,
            }
          : undefined,
    });
    const result = await firstValueFrom(
      this.alertsClient.send<unknown>({ cmd: 'cameras.list' }, payload),
    );
    return this.withAuthoritativeStreamPolicies(result, tenantId);
  }

  async registry(tenantId: string, user?: RequestUser, sourceIp?: string) {
    const principalIds = getPrincipalIds(user);
    const payload: CamerasListMessage = withInternalToken({
      tenantId,
      query: {},
      authContext:
        principalIds.length > 0
          ? {
              principalType: user?.principalType ?? 'user',
              principalIds,
              permissionId: 'camera.registry.read',
              sourceIp: sourceIp?.trim() || undefined,
            }
          : undefined,
    });
    const result = await firstValueFrom(
      this.alertsClient.send<unknown>({ cmd: 'cameras.registry' }, payload),
    );
    return this.withAuthoritativeStreamPolicies(result, tenantId);
  }

  async upsert(
    body: Record<string, unknown>,
    tenantId: string,
    actorId?: string,
    actorDisplayName?: string,
    audit?: RequestAuditMetadata,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const principalIds = getPrincipalIds(user);
    const payload: CameraCommandMessage = withInternalToken({
      tenantId,
      body,
      actorId: actorId?.trim() || undefined,
      actorDisplayName: actorDisplayName?.trim() || undefined,
      requestId: audit?.requestId?.trim() || undefined,
      sourceIp: audit?.sourceIp?.trim() || undefined,
      userAgent: audit?.userAgent?.trim() || undefined,
      authContext: user && principalIds.length ? {
        principalType: user.principalType ?? 'user', principalIds,
        permissionId: 'camera.registry.write', sourceIp: sourceIp?.trim() || undefined,
      } : undefined,
    });
    return firstValueFrom(
      this.alertsClient.send<unknown>({ cmd: 'cameras.upsert' }, payload),
    );
  }

  async remove(id: string, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const principalIds=getPrincipalIds(user);
    const payload: CameraCommandMessage = withInternalToken({
      tenantId,
      id,
      actorId:user?.sub,
      authContext:user&&principalIds.length?{principalType:user.principalType ?? 'user',principalIds,permissionId:'camera.registry.delete',sourceIp:sourceIp?.trim()||undefined}:undefined,
    });
    return firstValueFrom(
      this.alertsClient.send<unknown>({ cmd: 'cameras.delete' }, payload),
    );
  }

  async setStreamPolicy(
    cameraId: string,
    body: {
      aiHdEnabled: boolean;
      expectedVersion?: number;
      sdMode?: 'always' | 'on_demand';
      aiHdDelivery?: 'cloud' | 'direct';
      aiHdAllowedClients?: string[];
    },
    tenantId: string,
    actorId: string,
  ) {
    try {
      const baseUrl = runtimeConfigOwnerBaseUrl();
      const response = await fetchWithTimeoutAndRetry(
        `${baseUrl}/runtime-config/camera-stream-policies`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-veyviz-internal-token': runtimeConfigOwnerToken(),
          },
          body: JSON.stringify({
            tenantId,
            cameraId,
            aiHdEnabled: body.aiHdEnabled,
            ...(body.expectedVersion !== undefined ? {expectedVersion:body.expectedVersion} : {}),
            actorId,
            ...(body.sdMode ? { sdMode: body.sdMode } : {}),
            ...(body.aiHdDelivery ? { aiHdDelivery: body.aiHdDelivery } : {}),
            // Forwarded on PRESENCE, not on truthiness: the authority store is the one
            // validator, and it can only reject a bad shape it actually receives.
            // Dropping a present-but-malformed list here would silently keep the
            // camera's old authorization while reporting the write as applied.
            ...('aiHdAllowedClients' in body
              ? { aiHdAllowedClients: body.aiHdAllowedClients }
              : {}),
          }),
          timeoutMs: 5000,
          retries: 1,
          policy: { label: 'runtime-config owner', allowedBaseUrls: [baseUrl] },
        },
      );
      const payload = (await response.json()) as {
        ok?: boolean;
        result?: unknown;
        error?: string;
      };
      if (!response.ok || !payload.ok) {
        throw { statusCode: response.status, message: payload.error };
      }
      return payload.result;
    } catch (error) {
      throwRpcHttpException(error, {
        fallbackMessage: 'camera stream policy update failed',
      });
    }
  }

  private async withAuthoritativeStreamPolicies(
    result: unknown,
    tenantId: string,
  ) {
    const policyById = indexStreamPoliciesById(
      await listAuthoritativeStreamPolicies(tenantId),
    );
    if (!result || typeof result !== 'object') return result;
    const response = result as { data?: unknown; items?: unknown };
    const overlay = (rows: unknown): unknown =>
      Array.isArray(rows)
        ? rows.map((row) => {
            if (!row || typeof row !== 'object') return row;
            const camera = row as StreamPolicyCamera;
            const policy = [camera.id, camera.cameraId]
              .map((id) =>
                typeof id === 'string' ? policyById.get(id.trim()) : undefined,
              )
              .find(Boolean);
            return policy?.streamPolicy
              ? { ...camera, streamPolicy: policy.streamPolicy }
              : camera;
          })
        : rows;
    return {
      ...response,
      ...(Array.isArray(response.data) ? { data: overlay(response.data) } : {}),
      ...(Array.isArray(response.items)
        ? { items: overlay(response.items) }
        : {}),
    };
  }
}
