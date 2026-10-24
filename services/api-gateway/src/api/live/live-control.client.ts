import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { RequestUser } from '../../auth/types';
import { fetchWithTimeoutAndRetry } from '../../common/internal-fetch';
import { resolveAllowlistedBaseUrl } from '../../common/outbound-target-policy';
import { requireOwnerInternalToken } from '../../common/owner-internal-token';
import type {
  LiveHdLeaseResponse,
  LiveHdStatusResponse,
} from './live-hd-lease.types';
import type { LiveSdTranscodeLeaseResponse } from './live-sd-transcode-lease.types';
import {
  LIVE_READINESS_INTERNAL_PATH,
  LiveReadinessDataSchema,
  type LiveReadinessData,
} from '@veyviz/contracts';

type LeaseKind = 'hd' | 'sd_h264' | 'sd_viewer';

export type LiveControlIdentity = {
  tenantId: string;
  ownerSubject: string;
  principalType: 'user' | 'client' | 'device';
};

export type AiLiveSession = {
  tenantId: string;
  clientId: string;
  agentId: string;
  cameraId: string;
  resourceId: string;
  sessionId: string;
  revision: number;
  issuedAt: number;
  leaseExpiresAt: number;
  appliedRevision: number;
  appliedLeaseExpiresAt: number;
  state: 'pending' | 'active' | 'closed';
};

export type LiveCameraInventoryRow = Record<string, unknown> & {
  agentId?: string;
  cameraId?: string;
};

type SdPreviewDemandEntry = {
  tenantId: string;
  agentId: string;
  cameraId: string;
};

export type LiveReaderRegistration = {
  tenantId: string;
  subjectHash: string;
  principalType: 'user' | 'client' | 'device';
  parentSidHash?: string;
  parentJtiHash?: string;
  authorizationRevision?: number;
  grantJti: string;
  expiresAt: string;
  agentId: string;
  cameraId: string;
  variant: string;
  path: string;
  protocol: 'rtsp' | 'webrtc';
  clientSurface: 'web' | 'mobile' | 'machine';
  readerQuota?: number;
  readerId: string;
};

@Injectable()
export class LiveControlClient {
  async aiSession(
    action: 'prepare' | 'get' | 'prepare-renew' | 'applied' | 'close',
    input: Record<string, unknown>,
  ) {
    return this.request<AiLiveSession>(`/ai-sessions/${action}`, 'POST', input);
  }
  async createHd(input: Record<string, unknown>) {
    return await this.request<LiveHdLeaseResponse>('/hd/leases', 'POST', input);
  }

  async renewHd(leaseId: string, input: Record<string, unknown>) {
    return await this.request<LiveHdLeaseResponse>(
      `/hd/leases/${encodeURIComponent(leaseId)}`,
      'PATCH',
      input,
    );
  }

  async releaseHd(leaseId: string, input: Record<string, unknown>) {
    return await this.request<LiveHdLeaseResponse>(
      `/hd/leases/${encodeURIComponent(leaseId)}`,
      'DELETE',
      input,
    );
  }

  async legacyHd(input: Record<string, unknown>) {
    return await this.request<LiveHdLeaseResponse>('/hd/legacy', 'POST', input);
  }

  async hdStatus(input: Record<string, unknown>) {
    return await this.request<LiveHdStatusResponse>(
      '/hd/status',
      'POST',
      input,
    );
  }

  async createSd(input: Record<string, unknown>, viewerDemand = false) {
    return await this.request<
      | LiveSdTranscodeLeaseResponse
      | Omit<LiveSdTranscodeLeaseResponse, 'playback'>
    >(viewerDemand ? '/sd-viewer/leases' : '/sd-h264/leases', 'POST', input);
  }

  async renewSd(
    leaseId: string,
    input: Record<string, unknown>,
    viewerDemand = false,
  ) {
    return await this.request<
      | LiveSdTranscodeLeaseResponse
      | Omit<LiveSdTranscodeLeaseResponse, 'playback'>
    >(
      `/${viewerDemand ? 'sd-viewer' : 'sd-h264'}/leases/${encodeURIComponent(leaseId)}`,
      'PATCH',
      input,
    );
  }

  async releaseSd(
    leaseId: string,
    input: Record<string, unknown>,
    viewerDemand = false,
  ) {
    return await this.request<
      | LiveSdTranscodeLeaseResponse
      | Omit<LiveSdTranscodeLeaseResponse, 'playback'>
    >(
      `/${viewerDemand ? 'sd-viewer' : 'sd-h264'}/leases/${encodeURIComponent(leaseId)}`,
      'DELETE',
      input,
    );
  }

  async leaseContext(
    kind: LeaseKind,
    tenantId: string,
    leaseId: string,
    ownerSubject: string,
  ) {
    return await this.request<{
      leaseId: string;
      state: 'active' | 'missing';
      agentId: string;
      cameraId: string;
    }>('/lease-context', 'POST', {
      kind,
      tenantId,
      leaseId,
      ownerSubject,
    });
  }

  async demand(kind: LeaseKind, entries: Array<Record<string, unknown>>) {
    return await this.request<{ paths: string[] }>(
      kind === 'hd' ? '/hd/demand' : '/sd-h264/demand',
      'POST',
      { entries },
    );
  }

  async sdDemand(entries: SdPreviewDemandEntry[]) {
    const data = await this.request<unknown>('/sd/demand', 'POST', { entries });
    const rows = data && typeof data === 'object'
      ? (data as { entries?: unknown }).entries
      : undefined;
    if (
      !Array.isArray(rows) || rows.length !== entries.length ||
      entries.some(entry => rows.filter(row =>
        row && typeof row === 'object' &&
        row.tenantId === entry.tenantId && row.agentId === entry.agentId && row.cameraId === entry.cameraId &&
        Number.isSafeInteger(row.fallbackClients) && row.fallbackClients >= 0,
      ).length !== 1)
    ) {
      throw new BadGatewayException('SD demand owner returned an invalid response');
    }
    return data as { entries: Array<SdPreviewDemandEntry & { fallbackClients: number }> };
  }

  async claimTranscoderTargets(input: {
    ownerId: string;
    targetPaths: string[];
    previousClaims: Array<{ targetPath: string; claimId: string }>;
    ttlMs: number;
    totalLimit: number;
    sdH264Limit: number;
  }) {
    return await this.request<{
      ownerId: string;
      ttlMs: number;
      totalLimit: number;
      sdH264Limit: number;
      claims: Array<{
        targetPath: string;
        ownerId: string;
        claimId: string;
        fence: number;
        expiresAt: number;
        acquired: boolean;
      }>;
    }>('/transcoder/claims', 'POST', input);
  }

  async assertTranscoderTargetClaim(input: {
    ownerId: string;
    targetPath: string;
    claimId: string;
    fence: number;
  }) {
    return await this.request<{
      targetPath: string;
      ownerId: string;
      claimId: string;
      fence: number;
      expiresAt: number;
    }>('/transcoder/claims/assert', 'POST', input, { retries: 0 });
  }

  async releaseTranscoderTargets(input: {
    ownerId: string;
    claims: Array<{ targetPath: string; claimId: string }>;
  }) {
    return await this.request<{ ownerId: string; released: number }>(
      '/transcoder/claims/release',
      'POST',
      input,
      { retries: 0 },
    );
  }

  async readiness(paths: string[]): Promise<LiveReadinessData> {
    const data = await this.request<unknown>(
      LIVE_READINESS_INTERNAL_PATH,
      'POST',
      { paths },
    );
    const parsed = LiveReadinessDataSchema.safeParse(data);
    if (!parsed.success) {
      throw new BadGatewayException(
        'live readiness owner returned an invalid response',
      );
    }
    return parsed.data;
  }

  async registerReader(input: LiveReaderRegistration) {
    const data = await this.request<unknown>(
      '/readers/register',
      'POST',
      input,
      {
        retries: 0,
      },
    );
    if (
      !data ||
      typeof data !== 'object' ||
      (data as Record<string, unknown>).registered !== true ||
      (data as Record<string, unknown>).readerId !== input.readerId
    ) {
      throw new BadGatewayException(
        'live control owner returned an invalid reader registration response',
      );
    }
    return data as { registered: true; readerId: string };
  }

  async project(
    identity: LiveControlIdentity,
    inventory: LiveCameraInventoryRow[],
  ): Promise<LiveCameraInventoryRow[]> {
    const data = await this.request<unknown>('/projection', 'POST', {
      identity,
      inventory,
    });
    if (
      !Array.isArray(data) ||
      data.length > 1000 ||
      data.some((row) => !row || typeof row !== 'object' || Array.isArray(row))
    ) {
      throw new BadGatewayException(
        'live projection owner returned an invalid response',
      );
    }
    return data as LiveCameraInventoryRow[];
  }

  identity(tenantId: string, user?: RequestUser): LiveControlIdentity {
    const tenant = tenantId?.trim();
    if (!tenant) {
      throw new UnauthorizedException('tenantId is required');
    }
    if (!user) {
      throw new UnauthorizedException('user context is required');
    }
    const ownerSubject =
      user.sub?.trim() ||
      user.principalIds?.map((value) => value.trim()).find(Boolean) ||
      '';
    if (!ownerSubject) {
      throw new UnauthorizedException('subject is required');
    }
    return {
      tenantId: tenant,
      ownerSubject,
      principalType: user.principalType ?? 'user',
    };
  }

  private async request<T>(
    path: string,
    method: 'POST' | 'PATCH' | 'DELETE',
    body: Record<string, unknown>,
    options?: { retries?: number },
  ): Promise<T> {
    const baseUrl = this.baseUrl();
    let token: string;
    try {
      token = requireOwnerInternalToken(
        'Signaling live control',
        'SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN',
        'SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN_FILE',
      );
    } catch {
      throw new ServiceUnavailableException(
        'live control internal authentication is unavailable',
      );
    }
    let response: Response;
    try {
      response = await fetchWithTimeoutAndRetry(`${baseUrl}${path}`, {
        method,
        headers: {
          'content-type': 'application/json',
          'x-internal-token': token,
        },
        body: JSON.stringify(body),
        cache: 'no-store',
        timeoutMs: this.positiveInt(
          process.env.LIVE_CONTROL_INTERNAL_TIMEOUT_MS,
          3_000,
        ),
        retries:
          options?.retries ??
          this.nonNegativeInt(process.env.LIVE_CONTROL_INTERNAL_RETRIES, 1),
        policy: {
          label: 'signaling live control',
          allowedBaseUrls: this.allowedBaseUrls(),
        },
      });
    } catch {
      throw new ServiceUnavailableException('live control owner unavailable');
    }

    const payload = await this.readPayload(response);
    if (!response.ok) {
      this.throwMapped(response.status, payload.error ?? payload.code);
    }
    if (!('data' in payload)) {
      throw new BadGatewayException(
        'live control owner returned an invalid response',
      );
    }
    return payload.data as T;
  }

  private baseUrl() {
    try {
      const serviceBase = resolveAllowlistedBaseUrl(
        'signaling live control',
        [
          process.env.SIGNALING_INTERNAL_BASE_URL,
          process.env.SIGNALING_API_BASE,
        ],
        'http://signaling:5000',
        this.allowedBaseUrls(),
      );
      return `${serviceBase}/internal/live-control`;
    } catch {
      throw new ServiceUnavailableException(
        'live control owner endpoint is not allowlisted',
      );
    }
  }

  private allowedBaseUrls() {
    const configured = process.env.SIGNALING_INTERNAL_ALLOWED_BASE_URLS?.split(
      ',',
    )
      .map((value) => value.trim())
      .filter(Boolean);
    return configured?.length ? configured : ['http://signaling:5000'];
  }

  private async readPayload(response: Response) {
    const text = await response.text();
    if (!text) return {} as Record<string, unknown>;
    try {
      return JSON.parse(text) as Record<string, unknown>;
    } catch {
      return {} as Record<string, unknown>;
    }
  }

  private throwMapped(status: number, error: unknown): never {
    const message =
      typeof error === 'string' && error.trim()
        ? error.trim()
        : 'live control request failed';
    if (status === 400) throw new BadRequestException(message);
    if (status === 401) throw new UnauthorizedException(message);
    if (status === 403) throw new ForbiddenException(message);
    if (status === 409) throw new ConflictException(message);
    if (status === 429) {
      throw new HttpException(
        {
          statusCode: 429,
          code: 'LIVE_READER_CAPACITY',
          message,
          retryAfterSec: 5,
        },
        429,
      );
    }
    if (status === 503) throw new ServiceUnavailableException(message);
    throw new BadGatewayException(message);
  }

  private positiveInt(value: unknown, fallback: number) {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0
      ? Math.floor(parsed)
      : fallback;
  }

  private nonNegativeInt(value: unknown, fallback: number) {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0
      ? Math.floor(parsed)
      : fallback;
  }
}
