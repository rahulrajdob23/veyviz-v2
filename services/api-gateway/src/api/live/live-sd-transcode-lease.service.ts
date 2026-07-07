import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { RequestUser } from '../../auth/types';
import { LiveHdLeaseStoreUnavailableError } from '../../services/live-hd-lease-redis.store';
import { RedisLiveSdTranscodeLeaseStore } from '../../services/live-sd-transcode-lease-redis.store';
import { LiveService } from './live.service';
import {
  LIVE_SD_TRANSCODE_LEASE_NOW,
  LIVE_SD_TRANSCODE_LEASE_STORE,
  type LiveSdTranscodeLease,
  type LiveSdTranscodeLeaseAggregate,
  type LiveSdTranscodeLeaseCreateInput,
  type LiveSdTranscodeLeaseReleaseInput,
  type LiveSdTranscodeLeaseRenewInput,
  type LiveSdTranscodeLeaseResponse,
  type LiveSdTranscodeLeaseStore,
} from './live-sd-transcode-lease.types';

const DEFAULT_LEASE_TTL_SEC = 90;
const DEFAULT_RENEW_AFTER_MS = 20_000;
const RELEASE_REASONS = new Set([
  'camera_changed',
  'route_changed',
  'page_unload',
  'tab_hidden_timeout',
  'playback_failed',
  'lease_owner_replaced',
]);

@Injectable()
export class LiveSdTranscodeLeaseService {
  private readonly maxTtlSec = Math.max(
    1,
    Number(process.env.LIVE_SD_H264_LEASE_MAX_TTL_SEC ?? 180),
  );

  constructor(
    private readonly liveService: LiveService,
    @Optional()
    @Inject(LIVE_SD_TRANSCODE_LEASE_STORE)
    private readonly store: LiveSdTranscodeLeaseStore = new RedisLiveSdTranscodeLeaseStore(),
    @Optional()
    @Inject(LIVE_SD_TRANSCODE_LEASE_NOW)
    private readonly nowProvider: () => number = () => Date.now(),
  ) {}

  async createLease(
    input: LiveSdTranscodeLeaseCreateInput,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ): Promise<LiveSdTranscodeLeaseResponse> {
    this.assertEnabled();
    const resolvedTenantId = this.requireTenant(tenantId);
    const owner = this.resolveOwner(user);
    const agentId = this.requireNonEmpty(input.agentId, 'agentId');
    const cameraId = this.requireNonEmpty(input.cameraId, 'cameraId');
    await this.liveService.authorizeStreamAccess(
      resolvedTenantId,
      user,
      sourceIp,
      { agentId, cameraId },
    );

    const ttlSec = this.normalizeTtl(input.ttlSec);
    const now = this.nowProvider();
    const expiresAt = now + ttlSec * 1000;
    const idempotencyKey =
      this.normalizeOptional(input.idempotencyKey) ||
      `${owner.subject}:${this.normalizeOptional(input.tabId) || 'tab'}:${this.normalizeOptional(input.surfaceId) || 'surface'}:${agentId}:${cameraId}`;

    return await this.withStoreErrors(async () => {
      await this.prune(resolvedTenantId, agentId, cameraId, now);
      const existingLeaseId = await this.store.getIdempotentLeaseId(
        resolvedTenantId,
        owner.subject,
        idempotencyKey,
      );
      const existingLease = existingLeaseId
        ? await this.store.getLease(resolvedTenantId, existingLeaseId)
        : null;

      if (
        existingLease &&
        existingLease.expiresAt > now &&
        existingLease.agentId === agentId &&
        existingLease.cameraId === cameraId &&
        existingLease.ownerSubject === owner.subject
      ) {
        const renewed = {
          ...existingLease,
          expiresAt,
          updatedAt: now,
        };
        await this.store.setLease(renewed);
        await this.store.addCameraLease(renewed);
        await this.store.setIdempotentLeaseId(
          resolvedTenantId,
          owner.subject,
          idempotencyKey,
          renewed.leaseId,
          renewed.expiresAt,
        );
        const aggregate = await this.aggregate(
          resolvedTenantId,
          agentId,
          cameraId,
          now,
        );
        return this.toResponse(renewed, 'active', aggregate);
      }

      const lease: LiveSdTranscodeLease = {
        leaseId: `sdh_${randomUUID().replace(/-/g, '')}`,
        tenantId: resolvedTenantId,
        agentId,
        cameraId,
        ownerSubject: owner.subject,
        principalType: owner.principalType,
        surfaceId: this.normalizeOptional(input.surfaceId) || 'unknown-surface',
        tabId: this.normalizeOptional(input.tabId) || 'unknown-tab',
        idempotencyKey,
        expiresAt,
        createdAt: now,
        updatedAt: now,
      };

      await this.store.setLease(lease);
      await this.store.addCameraLease(lease);
      await this.store.setIdempotentLeaseId(
        resolvedTenantId,
        owner.subject,
        idempotencyKey,
        lease.leaseId,
        lease.expiresAt,
      );
      const aggregate = await this.aggregate(
        resolvedTenantId,
        agentId,
        cameraId,
        now,
      );
      return this.toResponse(lease, 'active', aggregate);
    });
  }

  async renewLease(
    leaseId: string,
    input: LiveSdTranscodeLeaseRenewInput,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ): Promise<LiveSdTranscodeLeaseResponse> {
    this.assertEnabled();
    const resolvedTenantId = this.requireTenant(tenantId);
    const owner = this.resolveOwner(user);
    const now = this.nowProvider();
    const ttlSec = this.normalizeTtl(input.ttlSec);
    const lease = await this.withStoreErrors(() =>
      this.store.getLease(resolvedTenantId, leaseId),
    );
    if (!lease || lease.expiresAt <= now) {
      return this.missingResponse(leaseId);
    }
    this.assertLeaseOwner(lease, owner.subject);
    await this.authorizeLeaseTarget(resolvedTenantId, lease, user, sourceIp);

    return await this.withStoreErrors(async () => {
      await this.prune(resolvedTenantId, lease.agentId, lease.cameraId, now);
      const renewed = {
        ...lease,
        expiresAt: now + ttlSec * 1000,
        updatedAt: now,
      };
      await this.store.setLease(renewed);
      await this.store.addCameraLease(renewed);
      await this.store.setIdempotentLeaseId(
        resolvedTenantId,
        owner.subject,
        renewed.idempotencyKey,
        renewed.leaseId,
        renewed.expiresAt,
      );
      const aggregate = await this.aggregate(
        resolvedTenantId,
        renewed.agentId,
        renewed.cameraId,
        now,
      );
      return this.toResponse(renewed, 'active', aggregate);
    });
  }

  async releaseLease(
    leaseId: string,
    input: LiveSdTranscodeLeaseReleaseInput,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ): Promise<LiveSdTranscodeLeaseResponse> {
    const resolvedTenantId = this.requireTenant(tenantId);
    const owner = this.resolveOwner(user);
    const now = this.nowProvider();
    this.normalizeReleaseReason(input.reason);
    const lease = await this.withStoreErrors(() =>
      this.store.getLease(resolvedTenantId, leaseId),
    );
    if (!lease || lease.expiresAt <= now) {
      return this.missingResponse(leaseId);
    }
    this.assertLeaseOwner(lease, owner.subject);
    await this.authorizeLeaseTarget(resolvedTenantId, lease, user, sourceIp);

    return await this.withStoreErrors(async () => {
      await this.prune(resolvedTenantId, lease.agentId, lease.cameraId, now);
      await this.store.removeCameraLease(
        resolvedTenantId,
        lease.agentId,
        lease.cameraId,
        lease.leaseId,
      );
      await this.store.deleteLease(resolvedTenantId, lease.leaseId);
      const aggregate = await this.aggregate(
        resolvedTenantId,
        lease.agentId,
        lease.cameraId,
        now,
      );
      return this.toResponse(lease, 'released', aggregate);
    });
  }

  async transcoderDemandSourcePaths(
    entries: Array<{
      tenantId: string;
      agentId: string;
      cameraId: string;
      sourcePath: string;
    }>,
  ): Promise<Set<string>> {
    if (!this.enabled()) {
      return new Set();
    }
    const now = this.nowProvider();
    return await this.withStoreErrors(async () => {
      const demanded = new Set<string>();
      for (const entry of entries) {
        const tenantId = this.requireTenant(entry.tenantId);
        const agentId = this.requireNonEmpty(entry.agentId, 'agentId');
        const cameraId = this.requireNonEmpty(entry.cameraId, 'cameraId');
        const sourcePath = this.normalizeSourcePath(entry.sourcePath);
        if (sourcePath !== this.sourcePath(tenantId, agentId, cameraId)) {
          continue;
        }
        await this.prune(tenantId, agentId, cameraId, now);
        const aggregate = await this.aggregate(
          tenantId,
          agentId,
          cameraId,
          now,
        );
        if (aggregate.activeLeaseCount > 0) {
          demanded.add(sourcePath);
        }
      }
      return demanded;
    });
  }

  private async prune(
    tenantId: string,
    agentId: string,
    cameraId: string,
    now: number,
  ) {
    await this.store.pruneCameraLeases(tenantId, agentId, cameraId, now);
  }

  private async aggregate(
    tenantId: string,
    agentId: string,
    cameraId: string,
    now: number,
  ): Promise<LiveSdTranscodeLeaseAggregate> {
    const leaseIds = await this.store.listCameraLeaseIds(
      tenantId,
      agentId,
      cameraId,
    );
    const leases: LiveSdTranscodeLease[] = [];
    for (const leaseId of leaseIds) {
      const lease = await this.store.getLease(tenantId, leaseId);
      if (!lease || lease.expiresAt <= now) {
        await this.store.removeCameraLease(
          tenantId,
          agentId,
          cameraId,
          leaseId,
        );
        continue;
      }
      leases.push(lease);
    }
    return {
      activeLeaseCount: leases.length,
      nextLeaseExpiresAt: leases.length
        ? Math.min(...leases.map((lease) => lease.expiresAt))
        : null,
      leases,
    };
  }

  private toResponse(
    lease: LiveSdTranscodeLease,
    state: 'active' | 'released',
    aggregate: LiveSdTranscodeLeaseAggregate,
  ): LiveSdTranscodeLeaseResponse {
    return {
      leaseId: lease.leaseId,
      state,
      agentId: lease.agentId,
      cameraId: lease.cameraId,
      expiresAt: new Date(lease.expiresAt).toISOString(),
      renewAfterMs: this.renewAfterMs(lease),
      activeLeaseCount: aggregate.activeLeaseCount,
      playback: {
        sourceVariant: 'sd',
        targetVariant: 'sd_h264',
        sourcePath: this.sourcePath(
          lease.tenantId,
          lease.agentId,
          lease.cameraId,
        ),
        targetPath: this.targetPath(
          lease.tenantId,
          lease.agentId,
          lease.cameraId,
        ),
      },
    };
  }

  private missingResponse(leaseId: string): LiveSdTranscodeLeaseResponse {
    return {
      leaseId,
      state: 'missing',
      agentId: '',
      cameraId: '',
      expiresAt: new Date(this.nowProvider()).toISOString(),
      renewAfterMs: DEFAULT_RENEW_AFTER_MS,
      activeLeaseCount: 0,
      playback: {
        sourceVariant: 'sd',
        targetVariant: 'sd_h264',
        sourcePath: '',
        targetPath: '',
      },
    };
  }

  private async withStoreErrors<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof LiveHdLeaseStoreUnavailableError) {
        throw new ServiceUnavailableException(
          'live SD H264 lease store unavailable',
        );
      }
      if (error instanceof HttpException) {
        throw error;
      }
      throw new ServiceUnavailableException(
        'live SD H264 lease store unavailable',
      );
    }
  }

  private enabled() {
    return process.env.SD_H264_TRANSCODE_ENABLED !== 'false';
  }

  private assertEnabled() {
    if (!this.enabled()) {
      throw new ServiceUnavailableException('SD H264 transcode is disabled');
    }
  }

  private resolveOwner(user?: RequestUser) {
    if (!user) {
      throw new UnauthorizedException('user context is required');
    }
    const subject =
      this.normalizeOptional(user.sub) ||
      user.principalIds
        ?.map((value) => this.normalizeOptional(value))
        .find(Boolean);
    if (!subject) {
      throw new UnauthorizedException('subject is required');
    }
    return {
      subject,
      principalType: user.principalType ?? 'user',
    };
  }

  private assertLeaseOwner(lease: LiveSdTranscodeLease, ownerSubject: string) {
    if (lease.ownerSubject !== ownerSubject) {
      throw new ForbiddenException('lease owner mismatch');
    }
  }

  private async authorizeLeaseTarget(
    tenantId: string,
    lease: LiveSdTranscodeLease,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    await this.liveService.authorizeStreamAccess(tenantId, user, sourceIp, {
      agentId: lease.agentId,
      cameraId: lease.cameraId,
    });
  }

  private requireTenant(tenantId: string) {
    const resolvedTenantId = tenantId?.trim();
    if (!resolvedTenantId) {
      throw new UnauthorizedException('tenantId is required');
    }
    return resolvedTenantId;
  }

  private requireNonEmpty(value: string, field: string) {
    const trimmed = value?.trim();
    if (!trimmed) {
      throw new BadRequestException(`${field} is required`);
    }
    return trimmed;
  }

  private normalizeOptional(value: unknown) {
    return typeof value === 'string' ? value.trim() : '';
  }

  private normalizeTtl(value: unknown) {
    const parsed = Number(value ?? DEFAULT_LEASE_TTL_SEC);
    if (!Number.isFinite(parsed)) {
      return DEFAULT_LEASE_TTL_SEC;
    }
    return Math.max(1, Math.min(this.maxTtlSec, Math.floor(parsed)));
  }

  private normalizeReleaseReason(value: unknown) {
    const normalized = this.normalizeOptional(value) || 'route_changed';
    if (RELEASE_REASONS.has(normalized)) {
      return normalized;
    }
    return 'route_changed';
  }

  private renewAfterMs(lease: LiveSdTranscodeLease) {
    const remainingMs = lease.expiresAt - this.nowProvider();
    return Math.max(10_000, Math.min(30_000, Math.floor(remainingMs / 3)));
  }

  private sourcePath(tenantId: string, agentId: string, cameraId: string) {
    return tenantId && agentId && cameraId
      ? `tenants/${tenantId}/agents/${agentId}/${cameraId}/sd`
      : '';
  }

  private targetPath(tenantId: string, agentId: string, cameraId: string) {
    return tenantId && agentId && cameraId
      ? `tenants/${tenantId}/agents/${agentId}/${cameraId}/sd_h264`
      : '';
  }

  private normalizeSourcePath(value: string) {
    return typeof value === 'string' ? value.trim().replace(/^\/+/, '') : '';
  }
}
