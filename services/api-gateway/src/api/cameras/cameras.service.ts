import { BadGatewayException, Injectable, Logger } from '@nestjs/common';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import type { RequestUser } from '../../auth/types';
import { fetchWithTimeoutAndRetry } from '../../common/internal-fetch';
import { MQTT_BRIDGE_INTERNAL_ALLOWED_BASE_URLS } from '../../common/mqtt-bridge-target-policy';
import { resolveAllowlistedBaseUrl } from '../../common/outbound-target-policy';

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

type StreamPolicyPayload = {
  sdEnabled?: boolean;
  aiHdEnabled?: boolean;
  version?: number;
  updatedAt?: number;
};

type StreamPolicyCameraRecord = {
  id?: string;
  cameraId?: string;
  agentId?: string;
  streamPolicy?: StreamPolicyPayload;
};

type StreamPolicyPublishRequest = {
  tenantId: string;
  cameraRecordId: string;
  cameraId: string;
  agentId: string;
  sdEnabled: boolean;
  aiHdEnabled: boolean;
  version: number;
  updatedAt: number;
  reason: string;
};

type StreamPolicyPublishOptions = {
  timeoutMs: number;
  retries: number;
  retryDelayMs?: number;
};

class StreamPolicyPublishTransientError extends Error {
  constructor(message = 'stream policy publish failed') {
    super(message);
    this.name = 'StreamPolicyPublishTransientError';
  }
}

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
    return firstValueFrom(
      this.alertsClient.send({ cmd: 'cameras.list' }, payload),
    );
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
    return firstValueFrom(
      this.alertsClient.send({ cmd: 'cameras.registry' }, payload),
    );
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
    body: { aiHdEnabled: boolean },
    tenantId: string,
    actorId: string,
  ) {
    const payload = this.withInternalToken({
      tenantId,
      id: cameraId,
      body,
      actorId,
    });
    const result = (await firstValueFrom(
      this.alertsClient.send({ cmd: 'cameras.stream-policy.set' }, payload),
    )) as StreamPolicyCameraRecord;
    const publishRequest = this.buildStreamPolicyPublishRequest(
      result,
      tenantId,
    );
    try {
      await this.publishStreamPolicy(publishRequest, {
        timeoutMs: this.readPositiveIntEnv(
          process.env.CAMERA_STREAM_POLICY_PUBLISH_TIMEOUT_MS,
          3000,
        ),
        retries: this.readNonNegativeIntEnv(
          process.env.CAMERA_STREAM_POLICY_PUBLISH_RETRIES,
          1,
        ),
      });
    } catch (error) {
      if (!(error instanceof StreamPolicyPublishTransientError)) {
        throw error;
      }
      this.logger.warn(
        `Stream policy ${publishRequest.cameraId}@${publishRequest.version} persisted but MQTT bridge publish is temporarily unavailable; scheduling retry: ${this.errorMessage(
          error,
        )}`,
      );
      this.scheduleStreamPolicyPublishRetry(publishRequest);
    }
    return result;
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

  private buildStreamPolicyPublishRequest(
    camera: StreamPolicyCameraRecord,
    tenantId: string,
  ): StreamPolicyPublishRequest {
    const agentId =
      typeof camera?.agentId === 'string' ? camera.agentId.trim() : '';
    const cameraRecordId =
      typeof camera?.id === 'string' ? camera.id.trim() : '';
    const resolvedCameraId =
      typeof camera?.cameraId === 'string' && camera.cameraId.trim()
        ? camera.cameraId.trim()
        : cameraRecordId;
    const version = Number(camera?.streamPolicy?.version);
    if (
      !agentId ||
      !cameraRecordId ||
      !resolvedCameraId ||
      !Number.isFinite(version)
    ) {
      throw new BadGatewayException(
        'stream policy persisted without a publishable camera identity',
      );
    }

    return {
      tenantId,
      cameraRecordId,
      agentId,
      cameraId: resolvedCameraId,
      sdEnabled: camera.streamPolicy?.sdEnabled !== false,
      aiHdEnabled: camera.streamPolicy?.aiHdEnabled === true,
      version,
      updatedAt: Number(camera.streamPolicy?.updatedAt) || Date.now(),
      reason: 'inventory_toggle',
    };
  }

  private async publishStreamPolicy(
    request: StreamPolicyPublishRequest,
    options: StreamPolicyPublishOptions,
  ) {
    const baseUrl = resolveAllowlistedBaseUrl(
      'mqtt bridge stream policy',
      [process.env.MQTT_BRIDGE_INTERNAL_BASE, process.env.MQTT_BRIDGE_API_BASE],
      'http://mqtt-bridge:4000',
      MQTT_BRIDGE_INTERNAL_ALLOWED_BASE_URLS,
    );
    const token = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!token) {
      throw new Error(
        'INTERNAL_SERVICE_TOKEN is required for internal service calls.',
      );
    }

    let response: Response;
    try {
      response = await fetchWithTimeoutAndRetry(
        `${baseUrl}/bridge/stream-policy`,
        {
          method: 'POST',
          policy: {
            label: 'mqtt bridge stream policy',
            allowedBaseUrls: [baseUrl],
          },
          headers: {
            'content-type': 'application/json',
            'x-internal-token': token,
          },
          body: JSON.stringify(request),
          cache: 'no-store',
          timeoutMs: options.timeoutMs,
          retries: options.retries,
          retryDelayMs: options.retryDelayMs,
        },
      );
    } catch {
      throw new StreamPolicyPublishTransientError();
    }

    const text = await response.text();
    let payload: Record<string, unknown> = {};
    if (text) {
      try {
        payload = JSON.parse(text) as Record<string, unknown>;
      } catch {
        payload = {};
      }
    }
    if (!response.ok) {
      const message =
        typeof payload.error === 'string'
          ? payload.error
          : 'stream policy publish failed';
      if (response.status >= 500) {
        throw new StreamPolicyPublishTransientError(message);
      }
      throw new BadGatewayException(message);
    }
  }

  private scheduleStreamPolicyPublishRetry(request: StreamPolicyPublishRequest) {
    const maxAttempts = this.readNonNegativeIntEnv(
      process.env.CAMERA_STREAM_POLICY_BACKGROUND_RETRIES,
      12,
    );
    if (maxAttempts <= 0) {
      this.logger.warn(
        `Stream policy ${request.cameraId}@${request.version} background publish disabled after transient bridge failure`,
      );
      return;
    }

    const baseDelayMs = this.readPositiveIntEnv(
      process.env.CAMERA_STREAM_POLICY_BACKGROUND_RETRY_DELAY_MS,
      1000,
    );
    const timeoutMs = this.readPositiveIntEnv(
      process.env.CAMERA_STREAM_POLICY_BACKGROUND_TIMEOUT_MS ??
        process.env.CAMERA_STREAM_POLICY_PUBLISH_TIMEOUT_MS,
      3000,
    );

    let attempt = 0;
    const run = async () => {
      attempt += 1;
      try {
        if (!(await this.isLatestStreamPolicyRequest(request))) {
          this.logger.warn(
            `Skipping stale stream policy retry for ${request.cameraId}@${request.version}; a newer policy exists or the camera was removed`,
          );
          return;
        }
        await this.publishStreamPolicy(request, {
          timeoutMs,
          retries: 0,
        });
        this.logger.log(
          `Retried stream policy publish for ${request.cameraId}@${request.version}`,
        );
      } catch (error) {
        if (
          !(error instanceof StreamPolicyPublishTransientError) ||
          attempt >= maxAttempts
        ) {
          this.logger.error(
            `Stream policy background publish for ${request.cameraId}@${request.version} failed after ${attempt} attempt(s): ${this.errorMessage(
              error,
            )}`,
          );
          return;
        }
        this.deferStreamPolicyRetry(run, baseDelayMs * Math.min(attempt + 1, 5));
      }
    };

    this.deferStreamPolicyRetry(run, baseDelayMs);
  }

  private async isLatestStreamPolicyRequest(
    request: StreamPolicyPublishRequest,
  ): Promise<boolean> {
    let response: unknown;
    try {
      response = await firstValueFrom(
        this.alertsClient.send(
          { cmd: 'cameras.list' },
          this.withInternalToken({
            tenantId: request.tenantId,
            query: {
              cameraId: request.cameraId,
              limit: 1,
            },
          }),
        ),
      );
    } catch (error) {
      throw new StreamPolicyPublishTransientError(
        `stream policy freshness check failed: ${this.errorMessage(error)}`,
      );
    }

    const rows = this.readCameraRows(response);
    const current = rows.find((camera) => {
      const id = typeof camera.id === 'string' ? camera.id.trim() : '';
      const cameraId =
        typeof camera.cameraId === 'string' ? camera.cameraId.trim() : '';
      return id === request.cameraRecordId || cameraId === request.cameraId;
    });
    if (!current) {
      return false;
    }
    return Number(current.streamPolicy?.version) === request.version;
  }

  private readCameraRows(value: unknown): StreamPolicyCameraRecord[] {
    if (!value || typeof value !== 'object') {
      return [];
    }
    const record = value as {
      data?: unknown;
      items?: unknown;
    };
    const rows = Array.isArray(record.data)
      ? record.data
      : Array.isArray(record.items)
        ? record.items
        : [];
    return rows.filter(
      (row): row is StreamPolicyCameraRecord =>
        Boolean(row) && typeof row === 'object',
    );
  }

  private deferStreamPolicyRetry(callback: () => void, delayMs: number) {
    const timer = setTimeout(callback, Math.max(0, Math.floor(delayMs)));
    const maybeUnref = timer as NodeJS.Timeout & { unref?: () => void };
    maybeUnref.unref?.();
  }

  private readPositiveIntEnv(value: string | undefined, fallback: number) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return fallback;
    }
    return Math.floor(parsed);
  }

  private readNonNegativeIntEnv(value: string | undefined, fallback: number) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < 0) {
      return fallback;
    }
    return Math.floor(parsed);
  }

  private errorMessage(error: unknown) {
    return error instanceof Error ? error.message : 'unknown error';
  }
}
