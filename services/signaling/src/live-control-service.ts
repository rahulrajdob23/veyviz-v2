import { randomUUID } from 'node:crypto';
import type {
  LiveControlIdentity,
  LiveControlLease,
  LiveControlStore,
  LiveHdLeaseResponse,
  LiveHdPurpose,
  LiveHdWarmLevel,
  LiveLeaseKind,
  LivePrincipalType,
  LiveSdLeaseResponse,
} from './live-control-types.js';

export class LiveControlError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, message: string, code: string) {
    super(message);
    this.name = 'LiveControlError';
    this.status = status;
    this.code = code;
  }
}

const HD_DEFAULT_TTL_SEC = 120;
const SD_DEFAULT_TTL_SEC = 90;
const HD_RENEW_AFTER_MS = 30_000;
const SD_RENEW_AFTER_MS = 20_000;
const TRANSCODER_TARGET_PATH =
  /^tenants\/[A-Za-z0-9._-]{1,180}\/agents\/[A-Za-z0-9._-]{1,180}\/[A-Za-z0-9._-]{1,180}\/(?:sd_h264|hd_hevc)$/;
const SAFE_KEY_PART = /^[A-Za-z0-9._-]{1,180}$/;
const HD_RELEASE_REASONS = new Set([
  'user_selected_sd',
  'camera_changed',
  'fullscreen_closed',
  'route_changed',
  'page_unload',
  'tab_hidden_timeout',
  'playback_failed',
  'lease_owner_replaced',
]);
const SD_RELEASE_REASONS = new Set([
  'camera_changed',
  'route_changed',
  'page_unload',
  'tab_hidden_timeout',
  'playback_failed',
  'lease_owner_replaced',
]);

type HdAggregate = {
  activeLeaseCount: number;
  warmLeaseCount: number;
  connectorDesired: boolean;
  desiredWarmLevel: LiveHdWarmLevel | 'none';
  nextLeaseExpiresAt: number | null;
  leases: LiveControlLease[];
};

type SdAggregate = {
  activeLeaseCount: number;
  nextLeaseExpiresAt: number | null;
  leases: LiveControlLease[];
};

export type HdControlPublish = {
  tenantId: string;
  topic: string;
  payload: {
    hd_forward: boolean;
    reason: string;
    ts: number;
    ttl_sec: number;
    lease_id: string;
    active_lease_count: number;
    warm_lease_count: number;
    target_warm_level: LiveHdWarmLevel;
  };
};

export type LiveControlPublisher = (message: HdControlPublish) => Promise<void>;

export class LiveControlService {
  private readonly store: LiveControlStore;
  private readonly publishHdControl: LiveControlPublisher;
  private readonly now: () => number;
  private readonly hdMaxTtlSec: number;
  private readonly sdMaxTtlSec: number;
  private readonly sdEnabled: boolean;

  constructor(
    store: LiveControlStore,
    publishHdControl: LiveControlPublisher,
    now: () => number = () => Date.now(),
    config: {
      hdMaxTtlSec?: number;
      sdMaxTtlSec?: number;
      sdEnabled?: boolean;
    } = {},
  ) {
    this.store = store;
    this.publishHdControl = publishHdControl;
    this.now = now;
    this.hdMaxTtlSec = this.positiveInt(config.hdMaxTtlSec, 600);
    this.sdMaxTtlSec = this.positiveInt(config.sdMaxTtlSec, 180);
    this.sdEnabled = config.sdEnabled !== false;
  }

  async leaseContext(kind: LiveLeaseKind, tenantId: string, leaseId: string, ownerSubject: string) {
    const tenant = this.keyPart(tenantId, 'tenantId', 401);
    const owner = this.keyPart(ownerSubject, 'ownerSubject', 401);
    const id = this.keyPart(leaseId, 'leaseId');
    const lease = await this.storeCall(() => this.store.getLease(kind, tenant, id));
    if (!lease || lease.expiresAt <= this.now()) {
      return { leaseId: id, state: 'missing' as const, agentId: '', cameraId: '' };
    }
    this.assertOwner(lease, owner);
    return {
      leaseId: lease.leaseId,
      state: 'active' as const,
      agentId: lease.agentId,
      cameraId: lease.cameraId,
    };
  }

  async createHd(
    input: Record<string, unknown>,
    identityInput: LiveControlIdentity,
  ): Promise<LiveHdLeaseResponse> {
    const identity = this.identity(identityInput);
    const agentId = this.keyPart(input.agentId, 'agentId');
    const cameraId = this.keyPart(input.cameraId, 'cameraId');
    const purpose = this.hdPurpose(input.purpose);
    const targetWarmLevel = this.hdWarmLevel(input.targetWarmLevel);
    const ttlSec = this.ttl(input.ttlSec, HD_DEFAULT_TTL_SEC, this.hdMaxTtlSec);
    const idempotencyKey =
      this.optional(input.idempotencyKey) ||
      `${identity.ownerSubject}:${this.optional(input.tabId) || 'tab'}:${
        this.optional(input.surfaceId) || 'surface'
      }:${agentId}:${cameraId}`;
    const reason = this.optional(input.reason) || 'user_selected_hd';
    const now = this.now();

    return await this.storeCall(async () => {
      await this.store.pruneCameraLeases('hd', identity.tenantId, agentId, cameraId, now);
      const existing = await this.idempotentLease('hd', identity, idempotencyKey);
      if (existing && existing.expiresAt > now) {
        this.assertSameTarget(existing, agentId, cameraId);
        const before = await this.hdAggregate(identity.tenantId, agentId, cameraId, now);
        const renewed = {
          ...existing,
          expiresAt: now + ttlSec * 1000,
          updatedAt: now,
        };
        await this.persistRenewed(renewed);
        const after = await this.hdAggregate(identity.tenantId, agentId, cameraId, now);
        const shouldPublish = this.shouldRefreshConnector(before, after, renewed);
        if (shouldPublish) {
          await this.publishControl(renewed, true, ttlSec, reason, after);
        }
        return this.hdResponse(renewed, 'active', after, shouldPublish);
      }

      const lease = this.newLease({
        kind: 'hd',
        identity,
        agentId,
        cameraId,
        idempotencyKey,
        ttlSec,
        surfaceId: this.optional(input.surfaceId) || 'unknown-surface',
        tabId: this.optional(input.tabId) || 'unknown-tab',
        purpose,
        targetWarmLevel,
      });
      await this.store.setLease(lease);
      let winner = await this.store.claimIdempotentLeaseId(
        'hd',
        identity.tenantId,
        identity.ownerSubject,
        idempotencyKey,
        lease.leaseId,
        lease.expiresAt,
      );
      if (winner !== lease.leaseId) {
        const wonLease = await this.waitForLease('hd', identity.tenantId, winner);
        if (wonLease) {
          await this.store.deleteLease('hd', identity.tenantId, lease.leaseId);
          this.assertOwner(wonLease, identity.ownerSubject);
          this.assertSameTarget(wonLease, agentId, cameraId);
          const aggregate = await this.hdAggregate(identity.tenantId, agentId, cameraId, now);
          return this.hdResponse(wonLease, 'active', aggregate, false);
        }
        winner = await this.store.claimIdempotentLeaseId(
          'hd',
          identity.tenantId,
          identity.ownerSubject,
          idempotencyKey,
          lease.leaseId,
          lease.expiresAt,
        );
        if (winner !== lease.leaseId) {
          await this.store.deleteLease('hd', identity.tenantId, lease.leaseId);
          throw new LiveControlError(
            503,
            'live HD lease idempotency state unavailable',
            'lease_store_unavailable',
          );
        }
      }

      const before = await this.hdAggregate(identity.tenantId, agentId, cameraId, now);
      await this.store.addCameraLease(lease);
      const after = await this.hdAggregate(identity.tenantId, agentId, cameraId, now);
      try {
        await this.publishControl(lease, true, ttlSec, reason, after);
      } catch (error) {
        await this.store.removeCameraLease(lease);
        await this.store.deleteLease('hd', identity.tenantId, lease.leaseId);
        throw error;
      }
      return this.hdResponse(
        lease,
        'active',
        after,
        !before.connectorDesired || after.connectorDesired,
      );
    });
  }

  async renewHd(
    leaseId: string,
    input: Record<string, unknown>,
    identityInput: LiveControlIdentity,
  ) {
    const identity = this.identity(identityInput);
    const lease = await this.ownedLease('hd', identity, leaseId);
    if (!lease) return this.missingHd(this.keyPart(leaseId, 'leaseId'));
    const now = this.now();
    const ttlSec = this.ttl(input.ttlSec, HD_DEFAULT_TTL_SEC, this.hdMaxTtlSec);
    const renewed = { ...lease, expiresAt: now + ttlSec * 1000, updatedAt: now };
    await this.storeCall(() => this.persistRenewed(renewed));
    const aggregate = await this.hdAggregate(
      identity.tenantId,
      renewed.agentId,
      renewed.cameraId,
      now,
    );
    await this.publishControl(
      renewed,
      true,
      ttlSec,
      this.optional(input.reason) || 'viewer_still_active',
      aggregate,
    );
    return this.hdResponse(renewed, 'active', aggregate, true);
  }

  async releaseHd(
    leaseId: string,
    input: Record<string, unknown>,
    identityInput: LiveControlIdentity,
  ) {
    const identity = this.identity(identityInput);
    const lease = await this.ownedLease('hd', identity, leaseId);
    if (!lease) return this.missingHd(this.keyPart(leaseId, 'leaseId'));
    const now = this.now();
    const before = await this.hdAggregate(identity.tenantId, lease.agentId, lease.cameraId, now);
    await this.storeCall(async () => {
      await this.store.removeCameraLease(lease);
      await this.store.deleteLease('hd', identity.tenantId, lease.leaseId);
    });
    const after = await this.hdAggregate(identity.tenantId, lease.agentId, lease.cameraId, now);
    const controlSent = before.connectorDesired && !after.connectorDesired;
    if (controlSent) {
      await this.publishControl(
        lease,
        false,
        0,
        this.releaseReason(input.reason, HD_RELEASE_REASONS, 'user_selected_sd'),
        after,
      );
    }
    return this.hdResponse(lease, 'released', after, controlSent);
  }

  async legacyHd(input: Record<string, unknown>, identityInput: LiveControlIdentity) {
    const identity = this.identity(identityInput);
    const agentId = this.keyPart(input.agentId, 'agentId');
    const cameraId = this.keyPart(input.cameraId, 'cameraId');
    const enabled = input.hdForward === true;
    const idempotencyKey = `legacy:${identity.ownerSubject}:${agentId}:${cameraId}`;
    if (enabled) {
      return await this.createHd(
        {
          ...input,
          agentId,
          cameraId,
          purpose: 'legacy',
          targetWarmLevel: 'hevc',
          surfaceId: `legacy:${agentId}:${cameraId}`,
          tabId: 'legacy',
          idempotencyKey,
          reason: this.optional(input.reason) || 'viewer_live',
        },
        identity,
      );
    }
    const leaseId = await this.storeCall(() =>
      this.store.getIdempotentLeaseId(
        'hd',
        identity.tenantId,
        identity.ownerSubject,
        idempotencyKey,
      ),
    );
    if (!leaseId) {
      return await this.noopLegacyRelease(identity.tenantId, agentId, cameraId);
    }
    const lease = await this.storeCall(() => this.store.getLease('hd', identity.tenantId, leaseId));
    if (!lease || lease.purpose !== 'legacy') {
      return await this.noopLegacyRelease(identity.tenantId, agentId, cameraId);
    }
    return await this.releaseHd(
      leaseId,
      { reason: this.optional(input.reason) || 'user_selected_sd' },
      identity,
    );
  }

  async hdStatus(tenantId: string, agentId: string, cameraId: string) {
    const tenant = this.keyPart(tenantId, 'tenantId', 401);
    const agent = this.keyPart(agentId, 'agentId');
    const camera = this.keyPart(cameraId, 'cameraId');
    const aggregate = await this.hdAggregate(tenant, agent, camera, this.now());
    return {
      viewerHd: {
        state: aggregate.connectorDesired ? ('transcoding' as const) : ('cold' as const),
        activeLeaseCount: aggregate.activeLeaseCount,
        warmLeaseCount: aggregate.warmLeaseCount,
        connectorDesired: aggregate.connectorDesired,
        desiredWarmLevel: aggregate.desiredWarmLevel,
        nextLeaseExpiresAt: aggregate.nextLeaseExpiresAt
          ? new Date(aggregate.nextLeaseExpiresAt).toISOString()
          : null,
        hdSource: { path: this.path(tenant, agent, camera, 'hd_source'), ready: false },
        hdHevc: { path: this.path(tenant, agent, camera, 'hd_hevc'), ready: false },
        failureReason: '',
      },
    };
  }

  async createSd(
    input: Record<string, unknown>,
    identityInput: LiveControlIdentity,
    kind: 'sd_h264' | 'sd_viewer' = 'sd_h264',
  ): Promise<LiveSdLeaseResponse> {
    if (kind === 'sd_h264') this.assertSdEnabled();
    const identity = this.identity(identityInput);
    if (kind === 'sd_viewer' && identity.principalType !== 'user')
      throw new LiveControlError(403, 'human viewer required', 'viewer_required');
    if (kind === 'sd_viewer' && input.cloudActive !== undefined && typeof input.cloudActive !== 'boolean')
      throw new LiveControlError(400, 'invalid cloudActive', 'invalid_cloud_active');
    const agentId = this.keyPart(input.agentId, 'agentId');
    const cameraId = this.keyPart(input.cameraId, 'cameraId');
    const ttlSec =
      kind === 'sd_viewer' ? 30 : this.ttl(input.ttlSec, SD_DEFAULT_TTL_SEC, this.sdMaxTtlSec);
    const idempotencyKey =
      this.optional(input.idempotencyKey) ||
      `${identity.ownerSubject}:${this.optional(input.tabId) || 'tab'}:${
        this.optional(input.surfaceId) || 'surface'
      }:${agentId}:${cameraId}`;
    const now = this.now();

    return await this.storeCall(async () => {
      await this.store.pruneCameraLeases(kind, identity.tenantId, agentId, cameraId, now);
      const existing = await this.idempotentLease(kind, identity, idempotencyKey);
      if (existing && existing.expiresAt > now) {
        this.assertSameTarget(existing, agentId, cameraId);
        const renewed = {
          ...existing,
          ...(kind === 'sd_viewer' && typeof input.cloudActive === 'boolean' ? { cloudActive: input.cloudActive } : {}),
          expiresAt: now + ttlSec * 1000,
          updatedAt: now,
        };
        await this.persistRenewed(renewed);
        return this.sdResponse(
          renewed,
          'active',
          await this.sdAggregate(identity.tenantId, agentId, cameraId, now, kind),
        );
      }
      const lease = this.newLease({
        kind,
        identity,
        agentId,
        cameraId,
        idempotencyKey,
        ttlSec,
        surfaceId: this.optional(input.surfaceId) || 'unknown-surface',
        tabId: this.optional(input.tabId) || 'unknown-tab',
      });
      if (kind === 'sd_viewer') lease.cloudActive = input.cloudActive === true;
      await this.store.setLease(lease);
      let winner = await this.store.claimIdempotentLeaseId(
        kind,
        identity.tenantId,
        identity.ownerSubject,
        idempotencyKey,
        lease.leaseId,
        lease.expiresAt,
      );
      if (winner !== lease.leaseId) {
        const wonLease = await this.waitForLease(kind, identity.tenantId, winner);
        if (wonLease) {
          await this.store.deleteLease(kind, identity.tenantId, lease.leaseId);
          this.assertOwner(wonLease, identity.ownerSubject);
          this.assertSameTarget(wonLease, agentId, cameraId);
          return this.sdResponse(
            wonLease,
            'active',
            await this.sdAggregate(identity.tenantId, agentId, cameraId, now, kind),
          );
        }
        winner = await this.store.claimIdempotentLeaseId(
          kind,
          identity.tenantId,
          identity.ownerSubject,
          idempotencyKey,
          lease.leaseId,
          lease.expiresAt,
        );
        if (winner !== lease.leaseId) {
          await this.store.deleteLease(kind, identity.tenantId, lease.leaseId);
          throw new LiveControlError(
            503,
            'live SD H264 lease idempotency state unavailable',
            'lease_store_unavailable',
          );
        }
      }
      await this.store.addCameraLease(lease);
      return this.sdResponse(
        lease,
        'active',
        await this.sdAggregate(identity.tenantId, agentId, cameraId, now, kind),
      );
    });
  }

  async renewSd(
    leaseId: string,
    input: Record<string, unknown>,
    identityInput: LiveControlIdentity,
    kind: 'sd_h264' | 'sd_viewer' = 'sd_h264',
  ) {
    if (kind === 'sd_h264') this.assertSdEnabled();
    const identity = this.identity(identityInput);
    if (kind === 'sd_viewer' && identity.principalType !== 'user')
      throw new LiveControlError(403, 'human viewer required', 'viewer_required');
    const lease = await this.ownedLease(kind, identity, leaseId);
    if (!lease) return this.missingSd(this.keyPart(leaseId, 'leaseId'));
    const now = this.now();
    const ttlSec =
      kind === 'sd_viewer' ? 30 : this.ttl(input.ttlSec, SD_DEFAULT_TTL_SEC, this.sdMaxTtlSec);
    if (
      kind === 'sd_viewer' &&
      input.cloudActive !== undefined &&
      typeof input.cloudActive !== 'boolean'
    )
      throw new LiveControlError(400, 'invalid cloudActive', 'invalid_cloud_active');
    const renewed = {
      ...lease,
      ...(kind === 'sd_viewer' && typeof input.cloudActive === 'boolean'
        ? { cloudActive: input.cloudActive }
        : {}),
      expiresAt: now + ttlSec * 1000,
      updatedAt: now,
    };
    await this.storeCall(() => this.persistRenewed(renewed));
    return this.sdResponse(
      renewed,
      'active',
      await this.sdAggregate(identity.tenantId, renewed.agentId, renewed.cameraId, now, kind),
    );
  }

  async releaseSd(
    leaseId: string,
    input: Record<string, unknown>,
    identityInput: LiveControlIdentity,
    kind: 'sd_h264' | 'sd_viewer' = 'sd_h264',
  ) {
    const identity = this.identity(identityInput);
    if (kind === 'sd_viewer' && identity.principalType !== 'user')
      throw new LiveControlError(403, 'human viewer required', 'viewer_required');
    const lease = await this.ownedLease(kind, identity, leaseId);
    if (!lease) return this.missingSd(this.keyPart(leaseId, 'leaseId'));
    this.releaseReason(input.reason, SD_RELEASE_REASONS, 'camera_changed');
    await this.storeCall(async () => {
      await this.store.removeCameraLease(lease);
      await this.store.deleteLease(kind, identity.tenantId, lease.leaseId);
    });
    return this.sdResponse(
      lease,
      'released',
      await this.sdAggregate(identity.tenantId, lease.agentId, lease.cameraId, this.now(), kind),
    );
  }

  async demandSourcePaths(kind: LiveLeaseKind, entries: Array<Record<string, unknown>>) {
    if (kind === 'sd_h264' && !this.sdEnabled) return [];
    const now = this.now();
    const demanded: string[] = [];
    for (const entry of entries) {
      const tenantId = this.keyPart(entry.tenantId, 'tenantId', 401);
      const agentId = this.keyPart(entry.agentId, 'agentId');
      const cameraId = this.keyPart(entry.cameraId, 'cameraId');
      const sourceVariant = kind === 'hd' ? 'hd_source' : 'sd';
      const sourcePath = this.path(tenantId, agentId, cameraId, sourceVariant);
      if (this.optional(entry.sourcePath).replace(/^\/+/, '') !== sourcePath) continue;
      if (kind === 'hd') {
        const aggregate = await this.hdAggregate(tenantId, agentId, cameraId, now);
        if (aggregate.connectorDesired && aggregate.desiredWarmLevel === 'hevc') {
          demanded.push(sourcePath);
        }
      } else {
        const aggregate = await this.sdAggregate(tenantId, agentId, cameraId, now);
        if (aggregate.activeLeaseCount > 0) demanded.push(sourcePath);
      }
    }
    return [...new Set(demanded)];
  }

  async claimTranscoderTargets(input: Record<string, unknown>) {
    const ownerId = this.keyPart(input.ownerId, 'ownerId', 401);
    const ttlMs = this.transcoderTtl(input.ttlMs);
    const totalLimit = this.transcoderLimit(input.totalLimit, 'totalLimit');
    const sdH264Limit = Math.min(
      totalLimit,
      this.transcoderLimit(input.sdH264Limit, 'sdH264Limit'),
    );
    const targetPaths = this.transcoderTargetPaths(input.targetPaths);
    const previousClaims = this.transcoderPreviousClaims(input.previousClaims);
    const previousByPath = new Map(previousClaims.map((claim) => [claim.targetPath, claim]));
    const orderedPaths = [
      ...previousClaims
        .map((claim) => claim.targetPath)
        .filter((path) => targetPaths.includes(path)),
      ...targetPaths.filter((path) => !previousByPath.has(path)),
    ];
    const claims: Array<{
      targetPath: string;
      ownerId: string;
      claimId: string;
      fence: number;
      expiresAt: number;
      acquired: boolean;
    }> = [];
    let sdH264Count = 0;

    await this.storeCall(async () => {
      for (const targetPath of orderedPaths) {
        if (claims.length >= totalLimit) break;
        const isSdH264 = targetPath.endsWith('/sd_h264');
        if (isSdH264 && sdH264Count >= sdH264Limit) continue;
        const prior = previousByPath.get(targetPath);
        const claim = await this.store.claimTranscoderTarget(
          targetPath,
          ownerId,
          prior?.claimId ?? randomUUID(),
          ttlMs,
          this.now(),
        );
        if (!claim) continue;
        claims.push(claim);
        if (isSdH264) sdH264Count += 1;
      }

      const retained = new Set(claims.map((claim) => claim.targetPath));
      for (const previous of previousClaims) {
        if (retained.has(previous.targetPath)) continue;
        await this.store.releaseTranscoderTarget(previous.targetPath, ownerId, previous.claimId);
      }
    });

    return {
      ownerId,
      ttlMs,
      totalLimit,
      sdH264Limit,
      claims,
    };
  }

  async assertTranscoderTargetClaim(input: Record<string, unknown>) {
    const ownerId = this.keyPart(input.ownerId, 'ownerId', 401);
    const claimId = this.keyPart(input.claimId, 'claimId', 401);
    const targetPath = this.transcoderTargetPath(input.targetPath);
    const requestedFence = Number(input.fence);
    if (!Number.isSafeInteger(requestedFence) || requestedFence < 1) {
      throw new LiveControlError(400, 'fence is invalid', 'fence_invalid');
    }
    const claim = await this.storeCall(() => this.store.getTranscoderTargetClaim(targetPath));
    if (
      !claim ||
      claim.ownerId !== ownerId ||
      claim.claimId !== claimId ||
      claim.fence !== requestedFence ||
      claim.expiresAt <= this.now()
    ) {
      throw new LiveControlError(
        403,
        'transcoder target claim is not current',
        'transcoder_claim_stale',
      );
    }
    return { ...claim, acquired: false };
  }

  async releaseTranscoderTargets(input: Record<string, unknown>) {
    const ownerId = this.keyPart(input.ownerId, 'ownerId', 401);
    const previousClaims = this.transcoderPreviousClaims(input.claims);
    let released = 0;
    await this.storeCall(async () => {
      for (const claim of previousClaims) {
        if (await this.store.releaseTranscoderTarget(claim.targetPath, ownerId, claim.claimId)) {
          released += 1;
        }
      }
    });
    return { ownerId, released };
  }

  private transcoderTtl(value: unknown) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.max(5_000, Math.min(60_000, Math.floor(parsed))) : 15_000;
  }

  private transcoderLimit(value: unknown, field: string) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) {
      throw new LiveControlError(400, `${field} is invalid`, `${field}_invalid`);
    }
    return Math.max(1, Math.min(100, Math.floor(parsed)));
  }

  private transcoderTargetPath(value: unknown) {
    const path = String(value || '')
      .trim()
      .replace(/^\/+/, '');
    if (!TRANSCODER_TARGET_PATH.test(path)) {
      throw new LiveControlError(400, 'targetPath is invalid', 'target_path_invalid');
    }
    return path;
  }

  private transcoderTargetPaths(value: unknown) {
    if (!Array.isArray(value) || value.length > 1_000) {
      throw new LiveControlError(400, 'targetPaths is invalid', 'target_paths_invalid');
    }
    return [...new Set(value.map((path) => this.transcoderTargetPath(path)))];
  }

  private transcoderPreviousClaims(value: unknown) {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > 100) {
      throw new LiveControlError(400, 'previousClaims is invalid', 'previous_claims_invalid');
    }
    const claims = value.map((raw) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new LiveControlError(400, 'previousClaims is invalid', 'previous_claims_invalid');
      }
      const record = raw as Record<string, unknown>;
      return {
        targetPath: this.transcoderTargetPath(record.targetPath),
        claimId: this.keyPart(record.claimId, 'claimId', 400),
      };
    });
    if (new Set(claims.map((claim) => claim.targetPath)).size !== claims.length) {
      throw new LiveControlError(
        400,
        'previousClaims contains duplicates',
        'previous_claims_invalid',
      );
    }
    return claims;
  }

  private async ownedLease(kind: LiveLeaseKind, identity: LiveControlIdentity, leaseId: string) {
    const id = this.keyPart(leaseId, 'leaseId');
    const lease = await this.storeCall(() => this.store.getLease(kind, identity.tenantId, id));
    if (!lease || lease.expiresAt <= this.now()) return null;
    this.assertOwner(lease, identity.ownerSubject);
    return lease;
  }

  private async idempotentLease(kind: LiveLeaseKind, identity: LiveControlIdentity, key: string) {
    const existingId = await this.store.getIdempotentLeaseId(
      kind,
      identity.tenantId,
      identity.ownerSubject,
      key,
    );
    if (!existingId) return null;
    const existing = await this.store.getLease(kind, identity.tenantId, existingId);
    if (existing) this.assertOwner(existing, identity.ownerSubject);
    return existing;
  }

  private async waitForLease(kind: LiveLeaseKind, tenantId: string, leaseId: string) {
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const lease = await this.store.getLease(kind, tenantId, leaseId);
      if (lease) return lease;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return null;
  }

  private newLease(input: {
    kind: LiveLeaseKind;
    identity: LiveControlIdentity;
    agentId: string;
    cameraId: string;
    idempotencyKey: string;
    ttlSec: number;
    surfaceId: string;
    tabId: string;
    purpose?: LiveHdPurpose;
    targetWarmLevel?: LiveHdWarmLevel;
  }): LiveControlLease {
    const now = this.now();
    return {
      leaseId: `${input.kind === 'hd' ? 'vhd' : 'sdh'}_${randomUUID().replace(/-/g, '')}`,
      kind: input.kind,
      tenantId: input.identity.tenantId,
      agentId: input.agentId,
      cameraId: input.cameraId,
      ownerSubject: input.identity.ownerSubject,
      principalType: input.identity.principalType,
      surfaceId: input.surfaceId,
      tabId: input.tabId,
      idempotencyKey: input.idempotencyKey,
      purpose: input.purpose,
      targetWarmLevel: input.targetWarmLevel,
      expiresAt: now + input.ttlSec * 1000,
      createdAt: now,
      updatedAt: now,
    };
  }

  private async persistRenewed(lease: LiveControlLease) {
    await this.store.setLease(lease);
    await this.store.addCameraLease(lease);
    await this.store.setIdempotentLeaseId(
      lease.kind,
      lease.tenantId,
      lease.ownerSubject,
      lease.idempotencyKey,
      lease.leaseId,
      lease.expiresAt,
    );
  }

  private async hdAggregate(
    tenantId: string,
    agentId: string,
    cameraId: string,
    now: number,
  ): Promise<HdAggregate> {
    const leases = await this.activeLeases('hd', tenantId, agentId, cameraId, now);
    const warmLeaseCount = leases.filter((lease) => lease.purpose?.startsWith('warm_')).length;
    const activeLeaseCount = leases.length - warmLeaseCount;
    const desiredWarmLevel = leases.some((lease) => lease.targetWarmLevel === 'hevc')
      ? 'hevc'
      : leases.some((lease) => lease.targetWarmLevel === 'source')
        ? 'source'
        : 'none';
    return {
      activeLeaseCount,
      warmLeaseCount,
      connectorDesired: leases.length > 0,
      desiredWarmLevel,
      nextLeaseExpiresAt: leases.length
        ? Math.min(...leases.map((lease) => lease.expiresAt))
        : null,
      leases,
    };
  }

  private async sdAggregate(
    tenantId: string,
    agentId: string,
    cameraId: string,
    now: number,
    kind: 'sd_h264' | 'sd_viewer' = 'sd_h264',
  ): Promise<SdAggregate> {
    const leases = await this.activeLeases(kind, tenantId, agentId, cameraId, now);
    return {
      activeLeaseCount: leases.length,
      nextLeaseExpiresAt: leases.length
        ? Math.min(...leases.map((lease) => lease.expiresAt))
        : null,
      leases,
    };
  }

  private async activeLeases(
    kind: LiveLeaseKind,
    tenantId: string,
    agentId: string,
    cameraId: string,
    now: number,
  ) {
    return await this.storeCall(async () => {
      await this.store.pruneCameraLeases(kind, tenantId, agentId, cameraId, now);
      const ids = await this.store.listCameraLeaseIds(kind, tenantId, agentId, cameraId, now);
      const leases: LiveControlLease[] = [];
      for (const id of ids) {
        const lease = await this.store.getLease(kind, tenantId, id);
        if (!lease || lease.expiresAt <= now) continue;
        if (
          lease.tenantId !== tenantId ||
          lease.agentId !== agentId ||
          lease.cameraId !== cameraId
        ) {
          continue;
        }
        leases.push(lease);
      }
      return leases;
    });
  }

  private async publishControl(
    lease: LiveControlLease,
    enabled: boolean,
    requestedTtlSec: number,
    reason: string,
    aggregate: HdAggregate,
  ) {
    const latestExpiry = aggregate.leases.length
      ? Math.max(...aggregate.leases.map((entry) => entry.expiresAt))
      : 0;
    const ttlSec = enabled
      ? Math.max(
          1,
          Math.min(
            this.hdMaxTtlSec,
            latestExpiry ? Math.ceil((latestExpiry - this.now()) / 1000) : requestedTtlSec,
          ),
        )
      : 0;
    const warmLevel =
      aggregate.desiredWarmLevel === 'none'
        ? lease.targetWarmLevel || 'hevc'
        : aggregate.desiredWarmLevel;
    try {
      await this.publishHdControl({
        tenantId: lease.tenantId,
        topic: `tenants/${lease.tenantId}/agents/${lease.agentId}/cameras/${lease.cameraId}/control`,
        payload: {
          hd_forward: enabled,
          reason,
          ts: this.now(),
          ttl_sec: ttlSec,
          lease_id: lease.leaseId,
          active_lease_count: aggregate.activeLeaseCount,
          warm_lease_count: aggregate.warmLeaseCount,
          target_warm_level: warmLevel,
        },
      });
    } catch {
      throw new LiveControlError(
        502,
        'live HD connector control failed',
        'connector_control_failed',
      );
    }
  }

  private shouldRefreshConnector(before: HdAggregate, after: HdAggregate, lease: LiveControlLease) {
    if (!after.connectorDesired) return false;
    if (!before.connectorDesired) return true;
    const latestBefore = before.leases.length
      ? Math.max(...before.leases.map((entry) => entry.expiresAt))
      : 0;
    if (lease.expiresAt > latestBefore) return true;
    return this.warmRank(after.desiredWarmLevel) > this.warmRank(before.desiredWarmLevel);
  }

  private hdResponse(
    lease: LiveControlLease,
    state: 'active' | 'released',
    aggregate: HdAggregate,
    controlSent: boolean,
  ): LiveHdLeaseResponse {
    return {
      leaseId: lease.leaseId,
      state,
      agentId: lease.agentId,
      cameraId: lease.cameraId,
      expiresAt: new Date(lease.expiresAt).toISOString(),
      renewAfterMs: this.renewAfter(lease, HD_RENEW_AFTER_MS),
      activeLeaseCount: aggregate.activeLeaseCount,
      warmLeaseCount: aggregate.warmLeaseCount,
      connectorDesired: aggregate.connectorDesired,
      controlSent,
      playback: {
        sourceVariant: 'hd_source',
        targetVariant: 'hd_hevc',
        sourcePath: this.path(lease.tenantId, lease.agentId, lease.cameraId, 'hd_source'),
        targetPath: this.path(lease.tenantId, lease.agentId, lease.cameraId, 'hd_hevc'),
      },
    };
  }

  private sdResponse(
    lease: LiveControlLease,
    state: 'active' | 'released',
    aggregate: SdAggregate,
  ): LiveSdLeaseResponse {
    return {
      leaseId: lease.leaseId,
      state,
      agentId: lease.agentId,
      cameraId: lease.cameraId,
      expiresAt: new Date(lease.expiresAt).toISOString(),
      renewAfterMs: this.renewAfter(lease, lease.kind === 'sd_viewer' ? 10_000 : SD_RENEW_AFTER_MS),
      activeLeaseCount: aggregate.activeLeaseCount,
      playback: {
        sourceVariant: 'sd',
        targetVariant: 'sd_h264',
        sourcePath: this.path(lease.tenantId, lease.agentId, lease.cameraId, 'sd'),
        targetPath: this.path(lease.tenantId, lease.agentId, lease.cameraId, 'sd_h264'),
      },
    };
  }

  private missingHd(leaseId: string): LiveHdLeaseResponse {
    return {
      leaseId,
      state: 'missing',
      agentId: '',
      cameraId: '',
      expiresAt: new Date(this.now()).toISOString(),
      renewAfterMs: HD_RENEW_AFTER_MS,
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

  private missingSd(leaseId: string): LiveSdLeaseResponse {
    return {
      leaseId,
      state: 'missing',
      agentId: '',
      cameraId: '',
      expiresAt: new Date(this.now()).toISOString(),
      renewAfterMs: SD_RENEW_AFTER_MS,
      activeLeaseCount: 0,
      playback: {
        sourceVariant: 'sd',
        targetVariant: 'sd_h264',
        sourcePath: '',
        targetPath: '',
      },
    };
  }

  private async noopLegacyRelease(tenantId: string, agentId: string, cameraId: string) {
    const aggregate = await this.hdAggregate(tenantId, agentId, cameraId, this.now());
    return {
      ...this.missingHd('legacy'),
      agentId,
      cameraId,
      activeLeaseCount: aggregate.activeLeaseCount,
      warmLeaseCount: aggregate.warmLeaseCount,
      connectorDesired: aggregate.connectorDesired,
      playback: {
        sourceVariant: 'hd_source' as const,
        targetVariant: 'hd_hevc' as const,
        sourcePath: this.path(tenantId, agentId, cameraId, 'hd_source'),
        targetPath: this.path(tenantId, agentId, cameraId, 'hd_hevc'),
      },
    };
  }

  private identity(input: LiveControlIdentity): LiveControlIdentity {
    return {
      tenantId: this.keyPart(input.tenantId, 'tenantId', 401),
      ownerSubject: this.keyPart(input.ownerSubject, 'ownerSubject', 401),
      principalType: this.principalType(input.principalType),
    };
  }

  private principalType(value: unknown): LivePrincipalType {
    return value === 'client' || value === 'device' ? value : 'user';
  }

  private assertOwner(lease: LiveControlLease, ownerSubject: string) {
    if (lease.ownerSubject !== ownerSubject) {
      throw new LiveControlError(403, 'lease owner mismatch', 'lease_owner_mismatch');
    }
  }

  private assertSameTarget(lease: LiveControlLease, agentId: string, cameraId: string) {
    if (lease.agentId !== agentId || lease.cameraId !== cameraId) {
      throw new LiveControlError(
        409,
        'idempotency key already belongs to another camera',
        'idempotency_target_mismatch',
      );
    }
  }

  private keyPart(value: unknown, field: string, status = 400) {
    const normalized = this.optional(value);
    if (!SAFE_KEY_PART.test(normalized)) {
      throw new LiveControlError(status, `${field} is invalid`, `${field}_invalid`);
    }
    return normalized;
  }

  private optional(value: unknown) {
    return typeof value === 'string' ? value.trim() : '';
  }

  private hdPurpose(value: unknown): LiveHdPurpose {
    if (
      value === 'warm_visible' ||
      value === 'warm_focused' ||
      value === 'warm_fullscreen' ||
      value === 'legacy'
    ) {
      return value;
    }
    return 'active_playback';
  }

  private hdWarmLevel(value: unknown): LiveHdWarmLevel {
    return value === 'source' ? 'source' : 'hevc';
  }

  private ttl(value: unknown, fallback: number, maximum: number) {
    const parsed = Number(value ?? fallback);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.max(1, Math.min(maximum, Math.floor(parsed)));
  }

  private positiveInt(value: unknown, fallback: number) {
    const parsed = Number(value ?? fallback);
    return Number.isFinite(parsed) ? Math.max(1, Math.floor(parsed)) : fallback;
  }

  private assertSdEnabled() {
    if (!this.sdEnabled) {
      throw new LiveControlError(
        503,
        'SD H264 transcode is disabled',
        'sd_h264_transcode_disabled',
      );
    }
  }

  private releaseReason(value: unknown, allowed: Set<string>, fallback: string) {
    const normalized = this.optional(value) || fallback;
    return allowed.has(normalized) ? normalized : fallback;
  }

  private renewAfter(lease: LiveControlLease, fallback: number) {
    const remaining = lease.expiresAt - this.now();
    if (!Number.isFinite(remaining)) return fallback;
    return Math.max(10_000, Math.min(60_000, Math.floor(remaining / 4)));
  }

  private path(
    tenantId: string,
    agentId: string,
    cameraId: string,
    variant: 'sd' | 'sd_h264' | 'hd_source' | 'hd_hevc',
  ) {
    return `tenants/${tenantId}/agents/${agentId}/${cameraId}/${variant}`;
  }

  private warmRank(level: LiveHdWarmLevel | 'none') {
    if (level === 'hevc') return 2;
    if (level === 'source') return 1;
    return 0;
  }

  private async storeCall<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof LiveControlError) throw error;
      throw new LiveControlError(
        503,
        'live control lease store unavailable',
        'lease_store_unavailable',
      );
    }
  }
}
