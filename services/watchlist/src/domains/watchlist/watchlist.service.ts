import { BadRequestException, Injectable } from '@nestjs/common';
import { WatchlistAlertMatchProjectionSchema } from '../../dto/watchlist-match-projection.dto';
import {
  WatchlistAlertPolicyUpdateSchema,
  WatchlistChangesQuerySchema,
  WatchlistCreateSchema,
  WatchlistUpdateSchema,
} from '../../dto/watchlist.dto';
import { WatchlistService } from '../../services/watchlist.service';
import { WatchlistAlertPolicyService } from '../../services/watchlist-alert-policy.service';
import { requireInternalServiceToken, type InternalMessage } from '../internal-auth';
import { WatchlistTenantPurgeService } from './tenant-purge.service';
import type { TenantPurgeRequest, TenantPurgeResult } from '@veyviz/contracts';

type WatchlistMessage = InternalMessage & {
  id?: string;
  clientId?: string;
  after?: string;
  limit?: number;
  body?: Record<string, unknown>;
};

type IngestAlertMatchMessage = InternalMessage & {
  body?: {
    alertId?: string;
    payload?: Record<string, unknown>;
    cameraId?: string;
    ts?: number;
  };
};

@Injectable()
export class WatchlistDomainService {
  constructor(
    private readonly watchlist: WatchlistService,
    private readonly alertPolicy: WatchlistAlertPolicyService,
    private readonly tenantPurge: WatchlistTenantPurgeService,
  ) {}

  async list(payload: WatchlistMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.watchlist.list(tenantId);
  }

  async get(payload: WatchlistMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id) {
      throw new BadRequestException('id is required');
    }
    return this.watchlist.getById(tenantId, payload.id);
  }

  async create(payload: WatchlistMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.watchlist.create(tenantId, WatchlistCreateSchema.parse(payload.body));
  }

  async update(payload: WatchlistMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id) {
      throw new BadRequestException('id is required');
    }
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.watchlist.update(tenantId, payload.id, WatchlistUpdateSchema.parse(payload.body));
  }

  async delete(payload: WatchlistMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id) {
      throw new BadRequestException('id is required');
    }
    return this.watchlist.delete(tenantId, payload.id);
  }

  async snapshot(payload: WatchlistMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.watchlist.getSnapshot(tenantId);
  }

  async changes(payload: WatchlistMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const parsed = WatchlistChangesQuerySchema.parse({
      after: payload.after,
      limit: payload.limit,
    });
    return this.watchlist.listChanges(tenantId, parsed.after, parsed.limit);
  }

  async getSyncConfig(payload: WatchlistMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const clientId = payload.clientId?.trim();
    if (!clientId) {
      throw new BadRequestException('clientId is required');
    }
    return this.watchlist.getSyncConfig(tenantId, clientId);
  }

  async upsertSyncConfig(payload: WatchlistMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const clientId = payload.clientId?.trim();
    if (!clientId) {
      throw new BadRequestException('clientId is required');
    }
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.watchlist.upsertSyncConfig(tenantId, clientId, payload.body);
  }

  async resolveAlertMatchThreshold(payload: WatchlistMessage) {
    requireInternalServiceToken(payload);
    const personId = payload.id?.trim();
    if (!personId) throw new BadRequestException('id is required');
    return this.watchlist.resolveAlertMatchThreshold(this.requireTenant(payload), personId);
  }

  async listAlertMatchIds(payload: WatchlistMessage) {
    requireInternalServiceToken(payload);
    return this.watchlist.listAlertMatchIds(this.requireTenant(payload), payload.limit);
  }

  async reportSummary(
    payload: InternalMessage & {
      siteId?: string;
      cameraIds?: string[];
      from?: number;
      to?: number;
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (
      !payload.siteId?.trim() ||
      !Array.isArray(payload.cameraIds) ||
      payload.cameraIds.length > 10_000 ||
      payload.cameraIds.some((cameraId) => typeof cameraId !== 'string' || !cameraId.trim()) ||
      !Number.isSafeInteger(payload.from) ||
      !Number.isSafeInteger(payload.to) ||
      Number(payload.from) >= Number(payload.to)
    ) {
      throw new BadRequestException(
        'A valid site, camera scope, and [from, to) window are required',
      );
    }
    return this.watchlist.summarizeReportScope(tenantId, {
      siteId: payload.siteId.trim(),
      cameraIds: [...new Set(payload.cameraIds.map((cameraId) => cameraId.trim()))].sort(),
      from: Number(payload.from),
      to: Number(payload.to),
    });
  }

  async ingestAlertMatch(payload: IngestAlertMatchMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const body = WatchlistAlertMatchProjectionSchema.parse(payload?.body);
    return this.watchlist.ingestAlertMatch(tenantId, body);
  }
  async getAlertPolicy(payload: WatchlistMessage) {
    requireInternalServiceToken(payload);
    return this.alertPolicy.get(this.requireTenant(payload));
  }

  async updateAlertPolicy(payload: WatchlistMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    const policy = WatchlistAlertPolicyUpdateSchema.parse(payload.body);
    return this.alertPolicy.update(tenantId, policy);
  }

  /**
   * `watchlist.tenant.purge` — `TenantPurgeRequest` is flat `{tenantId, purgeId}` on the wire, not
   * this domain's `{tenantId, body}` convention, because it is a cross-service contract every
   * owner answers the same way. `purgeId` is advisory for the owner's own idempotency and this
   * handler does not need it, so it is read off the envelope and otherwise ignored.
   */
  async purgeTenant(payload: InternalMessage & TenantPurgeRequest): Promise<TenantPurgeResult> {
    requireInternalServiceToken(payload, 'watchlist service');
    const tenantId = this.requireTenant(payload);
    return this.tenantPurge.purgeTenant(tenantId);
  }

  /** No tenant in the payload and none in the answer: counts and an age only. */
  async projectionHealth(payload: InternalMessage) {
    requireInternalServiceToken(payload);
    return this.alertPolicy.projectionHealth();
  }

  private requireTenant(payload: InternalMessage): string {
    const tenantId = payload?.tenantId?.trim();
    if (!tenantId) {
      throw new BadRequestException('tenantId is required');
    }
    return tenantId;
  }
}
