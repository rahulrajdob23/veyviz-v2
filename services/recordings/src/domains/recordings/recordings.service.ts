import { RecordingThumbnailService } from '../../thumbnails/recording-thumbnail.service';
import { BadRequestException, Injectable, Logger, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import type { ClientProxy } from '@nestjs/microservices';
import { defaultIfEmpty, firstValueFrom, timeout } from 'rxjs';
import { parseApiGatewayCommandPayload, reportOwnerSummaryRequestSchema, type ReportOwnerSummaryRequest,
  RecordingsSiteArchiveRequestSchema, RecordingsSiteArchiveReplySchema } from '@veyviz/contracts';
import { resolveReportOwnerScope } from '@veyviz/shared/dist/domain/report-owner-scope';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { RpcException } from '@nestjs/microservices';
import type { TenantPurgeResult } from '@veyviz/contracts';
import { RecordingIngestInput } from '../../dto/media.dto';
import type { RecordingManualActionActor } from '../../retention/recording-cleanup-authorizer.service';
import { RecordingsService } from '../../services/recordings.service';
import { resolveRecordingWriteCamera } from '../../services/recording-write-scope';
import { RecordingSiteWriteBarrierService } from '../../services/recording-site-write-barrier.service';
import { HistoricalSessionService } from '../../historical/historical-session.service';
import { RecordingExportJobsService } from '../../services/recording-export-jobs.service';
import { RecordingUploadGrantService, RecordingSourceDeletePendingError } from '../../uploads/recording-upload-grant.service';
import { requireInternalServiceToken, type InternalMessage } from '../internal-auth';

type RecordingsListMessage = InternalMessage & {
  query: {
    page: number;
    limit: number;
    camera?: string;
    cameraId?: string;
    cameraResourceId?: string;
    siteId?: string;
    floorId?: string;
    zoneId?: string;
    order?: 'startedAt_desc' | 'startedAt_asc';
    cameraIds?: string[];
    from?: number;
    to?: number;
  };
};

type RecordingsSignedUrlMessage = InternalMessage & {
  id: string;
  ttl?: number;
  allowedCameraIds?: string[];
};

type RecordingsGetMessage = InternalMessage & {
  id: string;
  allowedCameraIds?: string[];
};

type RecordingsMediaMetadataMessage = InternalMessage & {
  id: string;
  allowedCameraIds?: string[];
  includeAvailability?: boolean;
};

type RecordingsDeleteMessage = InternalMessage & {
  id: string;
  actor?: RecordingManualActionActor;
  allowedCameraIds?: string[];
};

type IngestMessage<TBody> = InternalMessage & {
  body: TBody;
};

type RecordingsTenantPurgeMessage = InternalMessage & {
  purgeId?: string;
};

@Injectable()
export class RecordingsDomainService {
  private readonly logger = new Logger(RecordingsDomainService.name);

  constructor(private readonly recordings: RecordingsService, @Optional() topologyClient?: Pick<ClientProxy, 'send'>,
    @Optional() private readonly siteWrites?: RecordingSiteWriteBarrierService,
    @Optional() private readonly historical?: HistoricalSessionService,
    @Optional() private readonly exports?: RecordingExportJobsService,
    @Optional() private readonly uploadGrants?: RecordingUploadGrantService,
    @Optional() private readonly thumbnails?: RecordingThumbnailService) {
    this.topologyClient = topologyClient ?? createInternalTcpClient({ hostEnvKeys: ['TOPOLOGY_SERVICE_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT'], defaultHost: 'topology-service' });
  }
  private readonly topologyClient: Pick<ClientProxy, 'send'>;

  async reportSummary(payload: ReportOwnerSummaryRequest) {
    requireInternalServiceToken(payload);
    const request = reportOwnerSummaryRequestSchema.parse(payload);
    const resolved = await resolveReportOwnerScope(request, (cmd, body) => firstValueFrom(
      this.topologyClient.send({ cmd }, { ...body, internalToken: request.internalToken })
        .pipe(timeout(2_000), defaultIfEmpty(undefined)),
    ));
    return this.recordings.summarizeReportScope(resolved.scope, resolved.cameraKeys, resolved.canonicalByKey, resolved.siteCameraKeys);
  }

  async list(payload: RecordingsListMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const parsed = parseApiGatewayCommandPayload('recordings.list', {
      ...payload,
      tenantId,
      query: { ...payload.query, page: Number(payload.query?.page ?? 1), limit: Math.min(Number(payload.query?.limit ?? 50), 100) },
    }) as RecordingsListMessage;
    return this.recordings.list(
      parsed.query,
      tenantId,
      payload.correlationId,
    );
  }

  async signedUrl(payload: RecordingsSignedUrlMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id) {
      throw new BadRequestException('id is required');
    }
    return this.recordings.getSignedUrl(
      payload.id,
      payload.ttl,
      tenantId,
      Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds : undefined,
    );
  }

  async get(payload: RecordingsGetMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id) {
      throw new BadRequestException('id is required');
    }
    return this.recordings.get(
      payload.id,
      tenantId,
      Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds : undefined,
    );
  }

  async mediaMetadata(payload: RecordingsMediaMetadataMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id) {
      throw new BadRequestException('id is required');
    }
    return this.recordings.getMediaMetadata(
      payload.id,
      tenantId,
      Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds : undefined,
      payload.includeAvailability === true,
    );
  }

  async thumbnailMetadata(payload: RecordingsMediaMetadataMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id) {
      throw new BadRequestException('id is required');
    }
    try {
      return await this.recordings.getThumbnailMetadata(
        payload.id,
        tenantId,
        Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds : undefined,
      );
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw new RpcException({
          statusCode: 404,
          message: error.message || `Recording ${payload.id} thumbnail unavailable`,
        });
      }
      throw error;
    }
  }
  async delete(payload: RecordingsDeleteMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id) {
      throw new BadRequestException('id is required');
    }
    return this.recordings.delete(
      payload.id,
      tenantId,
      Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds : undefined,
      payload.actor,
    );
  }

  async ingest(payload: IngestMessage<RecordingIngestInput>) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload.body) {
      throw new BadRequestException('body is required');
    }
    const { cameraId, siteId } = await resolveRecordingWriteCamera(tenantId, payload.body.camera?.id, payload.body.site?.id, (cmd, body) => firstValueFrom(
        this.topologyClient.send({ cmd }, { ...body, internalToken: payload.internalToken })
          .pipe(timeout(2_000), defaultIfEmpty(undefined)),
    ));
    payload = { ...payload, body: { ...payload.body, camera: { ...payload.body.camera, id: cameraId }, site: { ...payload.body.site, id: siteId } } };
    return this.recordings.ingest(payload.body, tenantId);
  }

  async archiveSite(payload: InternalMessage & { siteId: string }) {
    requireInternalServiceToken(payload);
    const { tenantId, siteId } = RecordingsSiteArchiveRequestSchema.parse(payload);
    if (!this.siteWrites) throw new ServiceUnavailableException('Recording site archive authority is unavailable');
    return RecordingsSiteArchiveReplySchema.parse(await this.siteWrites.archive(tenantId, siteId));
  }

  // `recordings.tenant.purge`. Auth/tenant validation throws like every other handler here — only
  // the actual purge attempt reports through the typed TenantPurgeResult, because that reply is
  // what `services/tenancy`'s readPurgeResult parses. The single owned collection is `recordings`
  // (libs/contracts/src/tenancy-commands.ts TENANT_PURGE_OWNED_COLLECTIONS) and the reply always
  // names it, zero included, so a re-drive after a full purge answers ok with a legitimate zero.
  //
  // `complete: false` IS NOT `ok`. This owner pages its work (every row points at a GCS object, so
  // a large tenant does not fit in the driver's 30 s), and a run that stops on its soft deadline
  // has rows left. `ok` means "nothing of this tenant's remains here" and the driver advances the
  // whole fan-out on it, so answering ok mid-way is a customer's video surviving a deletion the
  // console called complete. Retryable is honest AND cheap: the rows the run did delete are gone
  // and stay gone, so the next attempt starts against a strictly smaller set.
  async purgeTenant(payload: RecordingsTenantPurgeMessage): Promise<TenantPurgeResult> {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    try {
      const deadline = Date.now() + 20_000;
      if (!this.siteWrites || !this.historical || !this.exports || !this.uploadGrants || !this.thumbnails) throw new ServiceUnavailableException('Recording purge owners unavailable');
      await this.siteWrites.beginTenantPurge(tenantId, payload.purgeId);
      await this.thumbnails.prepareTenantPurge(tenantId, payload.purgeId);
      const historical = await this.historical.purgeTenant(tenantId, payload.purgeId);
      const exports = await this.exports.purgeTenant(tenantId, payload.purgeId);
      if (!exports.complete) return { ok: false, reason: 'recordings_export_purge_incomplete', retryable: true };
      if (Date.now() >= deadline) return { ok: false, reason: 'recordings_purge_incomplete', retryable: true };
      const { deleted, complete, deletedIntents = 0, deletedPolicies = 0 } = await this.recordings.purgeTenant(tenantId, payload.purgeId, deadline - Date.now());
      if (!complete) {
        this.logger.warn(
          `recordings.tenant.purge removed ${deleted} rows for tenant ${tenantId} and has more to do; answering retryable`,
        );
        return { ok: false, reason: 'recordings_purge_incomplete', retryable: true };
      }
      const uploadGrants = await this.uploadGrants.purgeTenant(tenantId, payload.purgeId);
      const thumbnailJobs = await this.thumbnails.finishTenantPurge(tenantId, payload.purgeId);
      const barriers = await this.siteWrites.finishTenantPurge(tenantId, payload.purgeId);
      return { ok: true, deleted: { recordings: deleted, recording_deletion_intents: deletedIntents, recording_retention_policies: deletedPolicies,
        recording_historical_sessions: historical.sessions, recording_historical_sources: historical.sources,
        recording_export_jobs: exports.deleted, recording_thumbnail_jobs: thumbnailJobs, recording_site_write_barriers: barriers, recording_upload_grants: uploadGrants } };
    } catch (error) {
      if (error instanceof RecordingSourceDeletePendingError) return { ok: false, reason: 'recordings_upload_disposition_pending', retryable: true };
      this.logger.error(
        'recordings.tenant.purge incomplete; owner bindings preserved',
      );
      return { ok: false, reason: 'recordings_purge_store_unavailable', retryable: true };
    }
  }

  private requireTenant(payload: InternalMessage): string {
    const tenantId = payload?.tenantId?.trim();
    if (!tenantId) {
      throw new BadRequestException('tenantId is required');
    }
    return tenantId;
  }
}
