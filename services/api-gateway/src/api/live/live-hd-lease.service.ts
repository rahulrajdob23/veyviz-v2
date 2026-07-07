import {
  BadGatewayException,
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
import {
  LiveHdLeaseStoreUnavailableError,
  RedisLiveHdLeaseStore,
} from '../../services/live-hd-lease-redis.store';
import { LiveService } from './live.service';
import {
  LIVE_HD_LEASE_NOW,
  LIVE_HD_LEASE_STORE,
  type LiveHdLease,
  type LiveHdLeaseAggregate,
  type LiveHdLeaseCreateInput,
  type LiveHdLeasePurpose,
  type LiveHdLeaseReleaseInput,
  type LiveHdLeaseRenewInput,
  type LiveHdLeaseResponse,
  type LiveHdLeaseStore,
  type LiveHdStatusResponse,
  type LiveHdTargetWarmLevel,
} from './live-hd-lease.types';

const DEFAULT_LEASE_TTL_SEC = 120;
const DEFAULT_RENEW_AFTER_MS = 30_000;
const RELEASE_REASONS = new Set([
  'user_selected_sd',
  'camera_changed',
  'fullscreen_closed',
  'route_changed',
  'page_unload',
  'tab_hidden_timeout',
  'playback_failed',
  'lease_owner_replaced',
]);

@Injectable()
export class LiveHdLeaseService {
  private readonly maxTtlSec = Math.max(
    1,
    Number(
      process.env.LIVE_HD_LEASE_MAX_TTL_SEC ??
        process.env.LIVE_HD_MAX_TTL_SEC ??
        600,
    ),
  );

  constructor(
    private readonly liveService: LiveService,
    @Optional()
    @Inject(LIVE_HD_LEASE_STORE)
    private readonly store: LiveHdLeaseStore = new RedisLiveHdLeaseStore(),
    @Optional()
    @Inject(LIVE_HD_LEASE_NOW)
    private readonly nowProvider: () => number = () => Date.now(),
  ) {}

  async createLease(
    input: LiveHdLeaseCreateInput,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ): Promise<LiveHdLeaseResponse> {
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
    const purpose = this.normalizePurpose(input.purpose);
    const targetWarmLevel = this.normalizeWarmLevel(input.targetWarmLevel);
    const ttlSec = this.normalizeTtl(input.ttlSec);
    const now = this.nowProvider();
    const expiresAt = now + ttlSec * 1000;
    const idempotencyKey =
      this.normalizeOptional(input.idempotencyKey) ||
      `${owner.subject}:${this.normalizeOptional(input.tabId) || 'tab'}:${this.normalizeOptional(input.surfaceId) || 'surface'}:${agentId}:${cameraId}`;
    const reason = this.normalizeOptional(input.reason) || 'user_selected_hd';

    return await this.withStoreErrors(async () => {
      await this.prune(resolvedTenantId, agentId, cameraId, now);
      const before = await this.aggregate(
        resolvedTenantId,
        agentId,
        cameraId,
        now,
      );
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
        const after = await this.aggregate(
          resolvedTenantId,
          agentId,
          cameraId,
          now,
        );
        let controlSent = false;
        if (this.shouldRefreshConnector(before, after, renewed)) {
          await this.sendControl(renewed, true, ttlSec, reason, after);
          controlSent = true;
        }
        return this.toResponse(renewed, 'active', after, controlSent);
      }

      const lease: LiveHdLease = {
        leaseId: `vhd_${randomUUID().replace(/-/g, '')}`,
        tenantId: resolvedTenantId,
        agentId,
        cameraId,
        ownerSubject: owner.subject,
        principalType: owner.principalType,
        surfaceId: this.normalizeOptional(input.surfaceId) || 'unknown-surface',
        tabId: this.normalizeOptional(input.tabId) || 'unknown-tab',
        idempotencyKey,
        purpose,
        targetWarmLevel,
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
      const after = await this.aggregate(
        resolvedTenantId,
        agentId,
        cameraId,
        now,
      );
      let controlSent = false;
      try {
        if (this.shouldRefreshConnector(before, after, lease)) {
          await this.sendControl(lease, true, ttlSec, reason, after);
          controlSent = true;
        }
      } catch (error) {
        await this.store.removeCameraLease(
          resolvedTenantId,
          agentId,
          cameraId,
          lease.leaseId,
        );
        await this.store.deleteLease(resolvedTenantId, lease.leaseId);
        throw error;
      }

      return this.toResponse(lease, 'active', after, controlSent);
    });
  }

  async renewLease(
    leaseId: string,
    input: LiveHdLeaseRenewInput,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ): Promise<LiveHdLeaseResponse> {
    const resolvedTenantId = this.requireTenant(tenantId);
    const owner = this.resolveOwner(user);
    const now = this.nowProvider();
    const ttlSec = this.normalizeTtl(input.ttlSec);
    const reason =
      this.normalizeOptional(input.reason) || 'viewer_still_active';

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
      await this.sendControl(renewed, true, ttlSec, reason, aggregate);
      return this.toResponse(renewed, 'active', aggregate, true);
    });
  }

  async releaseLease(
    leaseId: string,
    input: LiveHdLeaseReleaseInput,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ): Promise<LiveHdLeaseResponse> {
    const resolvedTenantId = this.requireTenant(tenantId);
    const owner = this.resolveOwner(user);
    const now = this.nowProvider();
    const reason = this.normalizeReleaseReason(input.reason);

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
      const before = await this.aggregate(
        resolvedTenantId,
        lease.agentId,
        lease.cameraId,
        now,
      );
      await this.store.removeCameraLease(
        resolvedTenantId,
        lease.agentId,
        lease.cameraId,
        lease.leaseId,
      );
      await this.store.deleteLease(resolvedTenantId, lease.leaseId);
      const after = await this.aggregate(
        resolvedTenantId,
        lease.agentId,
        lease.cameraId,
        now,
      );
      let controlSent = false;
      if (before.connectorDesired && !after.connectorDesired) {
        await this.sendControl(lease, false, 0, reason, after);
        controlSent = true;
      }
      return this.toResponse(lease, 'released', after, controlSent);
    });
  }

  async legacyHdControl(
    body: {
      agentId: string;
      cameraId: string;
      hdForward: boolean;
      ttlSec?: number;
      reason?: string;
    },
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ): Promise<LiveHdLeaseResponse> {
    const owner = this.resolveOwner(user);
    const agentId = this.requireNonEmpty(body.agentId, 'agentId');
    const cameraId = this.requireNonEmpty(body.cameraId, 'cameraId');
    const idempotencyKey = `legacy:${owner.subject}:${agentId}:${cameraId}`;
    if (body.hdForward) {
      return await this.createLease(
        {
          agentId,
          cameraId,
          ttlSec: body.ttlSec,
          surfaceId: `legacy:${agentId}:${cameraId}`,
          tabId: 'legacy',
          idempotencyKey,
          purpose: 'legacy',
          targetWarmLevel: 'hevc',
          reason: body.reason || 'viewer_live',
        },
        tenantId,
        user,
        sourceIp,
      );
    }

    const resolvedTenantId = this.requireTenant(tenantId);
    const leaseId = await this.withStoreErrors(() =>
      this.store.getIdempotentLeaseId(
        resolvedTenantId,
        owner.subject,
        idempotencyKey,
      ),
    );
    if (!leaseId) {
      return this.noopLegacyRelease(agentId, cameraId, resolvedTenantId);
    }
    const lease = await this.withStoreErrors(() =>
      this.store.getLease(resolvedTenantId, leaseId),
    );
    if (!lease || lease.purpose !== 'legacy') {
      return this.noopLegacyRelease(agentId, cameraId, resolvedTenantId);
    }
    return await this.releaseLease(
      lease.leaseId,
      { reason: (body.reason as string) || 'viewer_live' },
      tenantId,
      user,
      sourceIp,
    );
  }

  async status(
    tenantId: string,
    agentId: string,
    cameraId: string,
    user?: RequestUser,
    sourceIp?: string,
  ): Promise<LiveHdStatusResponse> {
    const resolvedTenantId = this.requireTenant(tenantId);
    const resolvedAgentId = this.requireNonEmpty(agentId, 'agentId');
    const resolvedCameraId = this.requireNonEmpty(cameraId, 'cameraId');
    await this.liveService.authorizeStreamAccess(
      resolvedTenantId,
      user,
      sourceIp,
      {
        agentId: resolvedAgentId,
        cameraId: resolvedCameraId,
      },
    );
    const now = this.nowProvider();
    return await this.withStoreErrors(async () => {
      await this.prune(
        resolvedTenantId,
        resolvedAgentId,
        resolvedCameraId,
        now,
      );
      const aggregate = await this.aggregate(
        resolvedTenantId,
        resolvedAgentId,
        resolvedCameraId,
        now,
      );
      const sourcePath = this.sourcePath(
        resolvedTenantId,
        resolvedAgentId,
        resolvedCameraId,
      );
      const targetPath = this.targetPath(
        resolvedTenantId,
        resolvedAgentId,
        resolvedCameraId,
      );
      return {
        viewerHd: {
          state: aggregate.connectorDesired ? 'transcoding' : 'cold',
          activeLeaseCount: aggregate.activeLeaseCount,
          warmLeaseCount: aggregate.warmLeaseCount,
          connectorDesired: aggregate.connectorDesired,
          desiredWarmLevel: aggregate.desiredWarmLevel,
          nextLeaseExpiresAt: aggregate.nextLeaseExpiresAt
            ? new Date(aggregate.nextLeaseExpiresAt).toISOString()
            : null,
          hdSource: {
            path: sourcePath,
            ready: false,
          },
          hdHevc: {
            path: targetPath,
            ready: false,
          },
          failureReason: '',
        },
      };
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
        if (
          aggregate.connectorDesired &&
          aggregate.desiredWarmLevel === 'hevc'
        ) {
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
  ): Promise<LiveHdLeaseAggregate> {
    const leaseIds = await this.store.listCameraLeaseIds(
      tenantId,
      agentId,
      cameraId,
    );
    const leases: LiveHdLease[] = [];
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

    const warmLeaseCount = leases.filter((lease) =>
      lease.purpose.startsWith('warm_'),
    ).length;
    const activeLeaseCount = leases.length - warmLeaseCount;
    const desiredWarmLevel = leases.some(
      (lease) => lease.targetWarmLevel === 'hevc',
    )
      ? 'hevc'
      : leases.some((lease) => lease.targetWarmLevel === 'source')
        ? 'source'
        : 'none';
    const nextLeaseExpiresAt = leases.length
      ? Math.min(...leases.map((lease) => lease.expiresAt))
      : null;

    return {
      activeLeaseCount,
      warmLeaseCount,
      connectorDesired: leases.length > 0,
      desiredWarmLevel,
      nextLeaseExpiresAt,
      leases,
    };
  }

  private async sendControl(
    lease: LiveHdLease,
    hdForward: boolean,
    ttlSec: number,
    reason: string,
    aggregate: LiveHdLeaseAggregate,
  ) {
    try {
      await this.liveService.requestHdForward(
        {
          agentId: lease.agentId,
          cameraId: lease.cameraId,
          hdForward,
          ttlSec: hdForward ? this.connectorTtlSec(ttlSec, aggregate) : 0,
          reason,
          leaseId: lease.leaseId,
          surfaceId: lease.surfaceId,
          tabId: lease.tabId,
          activeLeaseCount: aggregate.activeLeaseCount,
          warmLeaseCount: aggregate.warmLeaseCount,
          targetWarmLevel: this.connectorWarmLevel(lease, aggregate),
        },
        lease.tenantId,
      );
    } catch (error) {
      if (error instanceof BadGatewayException) {
        throw error;
      }
      throw new BadGatewayException('live hd request failed');
    }
  }

  private toResponse(
    lease: LiveHdLease,
    state: 'active' | 'released',
    aggregate: LiveHdLeaseAggregate,
    controlSent: boolean,
  ): LiveHdLeaseResponse {
    return {
      leaseId: lease.leaseId,
      state,
      agentId: lease.agentId,
      cameraId: lease.cameraId,
      expiresAt: new Date(lease.expiresAt).toISOString(),
      renewAfterMs: this.renewAfterMs(lease),
      activeLeaseCount: aggregate.activeLeaseCount,
      warmLeaseCount: aggregate.warmLeaseCount,
      connectorDesired: aggregate.connectorDesired,
      controlSent,
      playback: {
        sourceVariant: 'hd_source',
        targetVariant: 'hd_hevc',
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

  private missingResponse(leaseId: string): LiveHdLeaseResponse {
    return {
      leaseId,
      state: 'missing',
      agentId: '',
      cameraId: '',
      expiresAt: new Date(this.nowProvider()).toISOString(),
      renewAfterMs: DEFAULT_RENEW_AFTER_MS,
      activeLeaseCount: 0,
      warmLeaseCount: 0,
      connectorDesired: false,
      controlSent: false,
      playback: {
        sourceVariant: 'hd_source',
        targetVariant: 'hd_hevc',
        sourcePath: '',
        targetPath: '',
      },
    };
  }

  private async noopLegacyRelease(
    agentId: string,
    cameraId: string,
    tenantId: string,
  ) {
    const aggregate = await this.aggregate(
      tenantId,
      agentId,
      cameraId,
      this.nowProvider(),
    );
    return {
      ...this.missingResponse('legacy'),
      agentId,
      cameraId,
      activeLeaseCount: aggregate.activeLeaseCount,
      warmLeaseCount: aggregate.warmLeaseCount,
      connectorDesired: aggregate.connectorDesired,
      playback: {
        sourceVariant: 'hd_source' as const,
        targetVariant: 'hd_hevc' as const,
        sourcePath: this.sourcePath(tenantId, agentId, cameraId),
        targetPath: this.targetPath(tenantId, agentId, cameraId),
      },
    };
  }

  private async withStoreErrors<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof LiveHdLeaseStoreUnavailableError) {
        throw new ServiceUnavailableException(
          'live HD lease store unavailable',
        );
      }
      if (error instanceof HttpException) {
        throw error;
      }
      throw new ServiceUnavailableException('live HD lease store unavailable');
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

  private assertLeaseOwner(lease: LiveHdLease, ownerSubject: string) {
    if (lease.ownerSubject !== ownerSubject) {
      throw new ForbiddenException('lease owner mismatch');
    }
  }

  private async authorizeLeaseTarget(
    tenantId: string,
    lease: LiveHdLease,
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

  private normalizePurpose(value: unknown): LiveHdLeasePurpose {
    if (
      value === 'active_playback' ||
      value === 'warm_visible' ||
      value === 'warm_focused' ||
      value === 'warm_fullscreen' ||
      value === 'legacy'
    ) {
      return value;
    }
    return 'active_playback';
  }

  private normalizeWarmLevel(value: unknown): LiveHdTargetWarmLevel {
    return value === 'source' ? 'source' : 'hevc';
  }

  private normalizeReleaseReason(value: unknown) {
    const normalized = this.normalizeOptional(value) || 'user_selected_sd';
    if (RELEASE_REASONS.has(normalized)) {
      return normalized;
    }
    return 'user_selected_sd';
  }

  private normalizeTtl(value: unknown) {
    const parsed = Number(value ?? DEFAULT_LEASE_TTL_SEC);
    if (!Number.isFinite(parsed)) {
      return DEFAULT_LEASE_TTL_SEC;
    }
    return Math.max(1, Math.min(this.maxTtlSec, Math.floor(parsed)));
  }

  private renewAfterMs(lease: LiveHdLease) {
    const remainingMs = lease.expiresAt - this.nowProvider();
    return Math.max(10_000, Math.min(60_000, Math.floor(remainingMs / 4)));
  }

  private sourcePath(tenantId: string, agentId: string, cameraId: string) {
    return tenantId && agentId && cameraId
      ? `tenants/${tenantId}/agents/${agentId}/${cameraId}/hd_source`
      : '';
  }

  private normalizeSourcePath(value: string) {
    return typeof value === 'string' ? value.trim().replace(/^\/+/, '') : '';
  }

  private targetPath(tenantId: string, agentId: string, cameraId: string) {
    return tenantId && agentId && cameraId
      ? `tenants/${tenantId}/agents/${agentId}/${cameraId}/hd_hevc`
      : '';
  }

  private shouldRefreshConnector(
    before: LiveHdLeaseAggregate,
    after: LiveHdLeaseAggregate,
    lease: LiveHdLease,
  ) {
    if (!after.connectorDesired) {
      return false;
    }
    if (!before.connectorDesired) {
      return true;
    }
    if (lease.expiresAt > this.latestLeaseExpiresAt(before)) {
      return true;
    }
    return (
      this.warmLevelRank(after.desiredWarmLevel) >
      this.warmLevelRank(before.desiredWarmLevel)
    );
  }

  private connectorWarmLevel(
    lease: LiveHdLease,
    aggregate: LiveHdLeaseAggregate,
  ): LiveHdTargetWarmLevel {
    return aggregate.desiredWarmLevel === 'source' ||
      aggregate.desiredWarmLevel === 'hevc'
      ? aggregate.desiredWarmLevel
      : lease.targetWarmLevel;
  }

  private warmLevelRank(level: LiveHdLeaseAggregate['desiredWarmLevel']) {
    if (level === 'hevc') return 2;
    if (level === 'source') return 1;
    return 0;
  }

  private connectorTtlSec(
    requestedTtlSec: number,
    aggregate: LiveHdLeaseAggregate,
  ) {
    const latestLeaseExpiresAt = this.latestLeaseExpiresAt(aggregate);
    if (!latestLeaseExpiresAt) {
      return requestedTtlSec;
    }
    const remainingSec = Math.ceil(
      (latestLeaseExpiresAt - this.nowProvider()) / 1000,
    );
    return Math.max(1, Math.min(this.maxTtlSec, remainingSec));
  }

  private latestLeaseExpiresAt(aggregate: LiveHdLeaseAggregate) {
    return aggregate.leases.length
      ? Math.max(...aggregate.leases.map((lease) => lease.expiresAt))
      : 0;
  }
}
