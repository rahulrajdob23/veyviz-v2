import { Injectable, Logger } from '@nestjs/common';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import type { RequestUser } from '../../auth/types';
import { throwRpcHttpException } from '../../common/rpc-http-error';
import { fetchWithTimeoutAndRetry } from '../../common/internal-fetch';
import { readFileSync } from 'node:fs';

type InternalMessage = {
  internalToken?: string;
};

type CamerasListMessage = InternalMessage & {
  tenantId: string;
  query: Record<string, unknown>;
  authContext?: {
    principalType: 'user' | 'client' | 'device';
    principalIds: string[];
    permissionId: string;
    sourceIp?: string;
  };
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
};

type RequestAuditMetadata = {
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
};

type StreamPolicyCamera = {
  id?: string;
  cameraId?: string;
  streamPolicy?: {
    sdEnabled?: boolean;
    aiHdEnabled?: boolean;
    sdMode?: 'always' | 'on_demand';
    aiHdDelivery?: 'cloud' | 'direct';
    aiHdAllowedPeers?: string[];
    aiHdDirectAddress?: string;
    version?: number;
    updatedAt?: number;
    updatedBy?: string;
    publication?: {
      status: 'pending' | 'published';
      attempts: number;
      nextAttemptAt?: string;
      publishedAt?: string;
      failureCode?:
        | 'downstream_unavailable'
        | 'downstream_denied'
        | 'downstream_rejected'
        | 'downstream_publication_failed';
    };
  };
  [key: string]: unknown;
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

  async list(
    query: Record<string, unknown>,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const principalIds = this.getPrincipalIds(user);
    const payload: CamerasListMessage = this.withInternalToken({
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
    }) as CamerasListMessage;
    const result = await firstValueFrom(
      this.alertsClient.send({ cmd: 'cameras.list' }, payload),
    );
    return this.withAuthoritativeStreamPolicies(result, tenantId);
  }

  async registry(tenantId: string, user?: RequestUser, sourceIp?: string) {
    const principalIds = this.getPrincipalIds(user);
    const payload: CamerasListMessage = this.withInternalToken({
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
    }) as CamerasListMessage;
    const result = await firstValueFrom(
      this.alertsClient.send({ cmd: 'cameras.registry' }, payload),
    );
    return this.withAuthoritativeStreamPolicies(result, tenantId);
  }

  async upsert(
    body: Record<string, unknown>,
    tenantId: string,
    actorId?: string,
    actorDisplayName?: string,
    audit?: RequestAuditMetadata,
  ) {
    const payload: CameraCommandMessage = this.withInternalToken({
      tenantId,
      body,
      actorId: actorId?.trim() || undefined,
      actorDisplayName: actorDisplayName?.trim() || undefined,
      requestId: audit?.requestId?.trim() || undefined,
      sourceIp: audit?.sourceIp?.trim() || undefined,
      userAgent: audit?.userAgent?.trim() || undefined,
    }) as CameraCommandMessage;
    return firstValueFrom(
      this.alertsClient.send({ cmd: 'cameras.upsert' }, payload),
    );
  }

  async remove(id: string, tenantId: string) {
    const payload: CameraCommandMessage = this.withInternalToken({
      tenantId,
      id,
    }) as CameraCommandMessage;
    return firstValueFrom(
      this.alertsClient.send({ cmd: 'cameras.delete' }, payload),
    );
  }

  async setStreamPolicy(
    cameraId: string,
    body: {
      aiHdEnabled: boolean;
      sdMode?: 'always' | 'on_demand';
      aiHdDelivery?: 'cloud' | 'direct';
      aiHdAllowedPeers?: string[];
      aiHdDirectAddress?: string;
    },
    tenantId: string,
    actorId: string,
  ) {
    try {
      const baseUrl = this.runtimeConfigOwnerBaseUrl();
      const response = await fetchWithTimeoutAndRetry(
        `${baseUrl}/runtime-config/camera-stream-policies`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-veyviz-internal-token': this.runtimeConfigOwnerToken(),
          },
          body: JSON.stringify({
            tenantId,
            cameraId,
            aiHdEnabled: body.aiHdEnabled,
            actorId,
            ...(body.sdMode ? { sdMode: body.sdMode } : {}),
            ...(body.aiHdDelivery ? { aiHdDelivery: body.aiHdDelivery } : {}),
            ...(body.aiHdAllowedPeers
              ? { aiHdAllowedPeers: body.aiHdAllowedPeers }
              : {}),
            ...(body.aiHdDirectAddress
              ? { aiHdDirectAddress: body.aiHdDirectAddress }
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
    const policies = await this.listAuthoritativeStreamPolicies(tenantId);
    const policyById = new Map<string, StreamPolicyCamera>();
    for (const policy of policies) {
      for (const id of [policy.id, policy.cameraId]) {
        if (typeof id === 'string' && id.trim())
          policyById.set(id.trim(), policy);
      }
    }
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

  private async listAuthoritativeStreamPolicies(
    tenantId: string,
  ): Promise<StreamPolicyCamera[]> {
    try {
      const baseUrl = this.runtimeConfigOwnerBaseUrl();
      const response = await fetchWithTimeoutAndRetry(
        `${baseUrl}/runtime-config/camera-stream-policies/query`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-veyviz-internal-token': this.runtimeConfigOwnerToken(),
          },
          body: JSON.stringify({ tenantId }),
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
      if (!response.ok || !payload.ok || !Array.isArray(payload.result)) {
        throw { statusCode: response.status, message: payload.error };
      }
      return payload.result as StreamPolicyCamera[];
    } catch (error) {
      throwRpcHttpException(error, {
        fallbackMessage: 'camera stream policy read failed',
      });
    }
  }

  private runtimeConfigOwnerBaseUrl() {
    const value =
      process.env.RUNTIME_CONFIG_OWNER_BASE_URL?.trim() ||
      'http://runtime-config-controller:4012';
    const url = new URL(value);
    if (
      ![
        'http://runtime-config-controller:4012',
        'https://runtime-config-controller-tls:4443',
      ].includes(`${url.protocol}//${url.host}`)
    ) {
      throw new Error('runtime-config owner base is not allowlisted');
    }
    return value.replace(/\/+$/, '');
  }

  private runtimeConfigOwnerToken() {
    const direct = process.env.RUNTIME_CONFIG_INTERNAL_TOKEN?.trim();
    if (direct) return direct;
    const file = process.env.RUNTIME_CONFIG_INTERNAL_TOKEN_FILE?.trim();
    const value = file ? readFileSync(file, 'utf8').trim() : '';
    if (!value) throw new Error('runtime-config owner token is not configured');
    return value;
  }

  private getPrincipalIds(user?: RequestUser): string[] {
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
