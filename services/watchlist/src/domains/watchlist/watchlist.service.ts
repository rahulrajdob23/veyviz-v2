import { BadRequestException, ForbiddenException, Injectable, Optional, ServiceUnavailableException } from '@nestjs/common';
import type { ClientProxy } from '@nestjs/microservices';
import { defaultIfEmpty, firstValueFrom, timeout } from 'rxjs';
import { reportOwnerSummaryRequestSchema, watchlistReportSummarySchema } from '@veyviz/contracts';
import { listReportSiteCameras, resolveReportOwnerScope } from '@veyviz/shared/dist/domain/report-owner-scope';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { WatchlistAlertMatchProjectionSchema } from '../../dto/watchlist-match-projection.dto';
import {WatchlistMatchReceiptRequestSchema} from '../../dto/watchlist-match-receipt.dto';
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
import { WatchlistRecognitionSchema } from '@veyviz/contracts/dist/watchlist-recognition-v1';
import { WatchlistRecognitionsService } from '../../services/watchlist-recognitions.service';
import { z } from 'zod';

const RecognitionCameraSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1),
  siteId: z.string().min(1),
  agentId: z.string().min(1),
  name: z.string().optional(),
  permitted: z.boolean().optional(),
});

type WatchlistMessage = InternalMessage & {
  personId?: string;
  siteId?: string;
  allowedCameraIds?: string[];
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
    @Optional() topologyClient?: Pick<ClientProxy, 'send'>,
    @Optional() private readonly recognitions?: WatchlistRecognitionsService,
  ) {
    this.topologyClient = topologyClient ?? createInternalTcpClient({ hostEnvKeys: ['TOPOLOGY_SERVICE_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT'], defaultHost: 'topology-service' });
  }
  private readonly topologyClient: Pick<ClientProxy, 'send'>;

  async ingestRecognition(payload: InternalMessage & { body?: unknown }) {
    requireInternalServiceToken(payload, 'Watchlist');
    const input = WatchlistRecognitionSchema.safeParse(payload.body);
    if (!input.success) throw new BadRequestException('Invalid Watchlist recognition');
    const tenantId = this.requireTenant(payload);
    if (input.data.tenantId !== tenantId) throw new ForbiddenException('Watchlist customer mismatch');
    if (!this.recognitions) throw new ServiceUnavailableException('Watchlist recognition owner unavailable');
    const response = await firstValueFrom(this.topologyClient.send<{ data?: unknown[] }>({ cmd: 'cameras.list' }, {
      tenantId, internalToken: payload.internalToken, query: { page: 1, limit: 2, cameraRef: input.data.registryId },
    }).pipe(timeout(2_000)));
    if (!Array.isArray(response?.data)) throw new ServiceUnavailableException('Watchlist camera authority unavailable');
    const camera = RecognitionCameraSchema.safeParse(response.data[0]);
    if (response.data.length !== 1 || !camera.success) throw new ForbiddenException('Watchlist camera access denied');
    return this.recognitions.save(input.data, camera.data);
  }

  async list(payload: WatchlistMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    let cameraKeys = payload.allowedCameraIds;
    if (payload.siteId?.trim()) {
      cameraKeys = [];
      if (Array.isArray(payload.allowedCameraIds) && payload.allowedCameraIds.length > 0) {
        const { keys } = await listReportSiteCameras({ tenantId, siteId: payload.siteId.trim() }, (cmd, body) =>
          firstValueFrom(this.topologyClient.send({ cmd }, { ...body, internalToken: payload.internalToken })
            .pipe(timeout(2_000), defaultIfEmpty(undefined))));
        const allowed = new Set(payload.allowedCameraIds);
        cameraKeys = [...keys].filter(([id, aliases]) => allowed.has(id) || aliases.some((key) => allowed.has(key)))
          .flatMap(([, aliases]) => aliases);
      }
    }
    return payload.personId
      ? this.watchlist.list(tenantId, cameraKeys, payload.personId)
      : this.watchlist.list(tenantId, cameraKeys);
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
      allowedCameraIds?: string[];
      from?: number;
      to?: number;
    },
  ) {
    requireInternalServiceToken(payload);
    const request = reportOwnerSummaryRequestSchema.parse(payload);
    const resolved = await resolveReportOwnerScope(request, (cmd, body) => firstValueFrom(
      this.topologyClient.send({ cmd }, { ...body, internalToken: request.internalToken })
        .pipe(timeout(2_000), defaultIfEmpty(undefined)),
    ));
    return watchlistReportSummarySchema.parse(await this.watchlist.summarizeReportScope(request.tenantId, {
      ...resolved.scope, cameraKeys: resolved.cameraKeys,
    }));
  }

  /** Internal owner boundary; caller must hold the service token and exact tenant scope. */
  async readMatchReceipt(payload:WatchlistMessage){
    requireInternalServiceToken(payload,'watchlist service');
    return this.watchlist.readMatchReceipt(this.requireTenant(payload),WatchlistMatchReceiptRequestSchema.parse(payload.body));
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
