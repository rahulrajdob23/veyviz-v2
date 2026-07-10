import { BadRequestException, Injectable } from '@nestjs/common';
import { AppService } from '../../app.service';
import { AlertIngestInput } from '../../dto/media.dto';
import {
  AlertTypeDefaultsCategory,
  AlertTypesService,
} from '../../services/alert-types.service';
import { AlertTaxonomyMaintenanceService } from '../../services/alert-taxonomy-maintenance.service';
import { NotificationRoutingService } from '../../services/notification-routing.service';
import {
  requireInternalServiceToken,
  type InternalMessage,
} from '../internal-auth';
import { sanitizeObjectKey } from '../../utils/storage';

type ListAlertsMessage = InternalMessage & {
  query: {
    page: number;
    limit: number;
    cameraId?: string;
    cameraIds?: string[];
    type?: string;
    severity?: string;
    category?: string;
    floorId?: string;
    zoneId?: string;
    query?: string;
    from?: number;
    to?: number;
  };
};

type StatsMessage = InternalMessage & {
  from?: number;
  to?: number;
  severity?: string;
  cameraIds?: string[];
  agentId?: string;
};

type CreateMessage = InternalMessage & {
  body: {
    id?: string;
    cameraId: string;
    ts: number;
    type: string;
    cameraName?: string;
    siteId?: string;
    agentId?: string;
    zoneId?: string;
    floorId?: string;
    severity?: string;
    payload?: Record<string, unknown>;
    snapshotUrl?: string;
    snapshotBucket?: string;
    snapshotObjectKey?: string;
    alertRecordingUrl?: string;
    alertRecordingBucket?: string;
    alertRecordingObjectKey?: string;
    watchlistPersonId?: string;
    category?: string;
  };
};

type NotifyMessage = InternalMessage & Record<string, unknown>;

type AlertTypePayload = InternalMessage & {
  id?: string;
  body?: Record<string, unknown>;
};

type AlertTypeDefaultsPayload = InternalMessage & {
  body?: {
    category?: AlertTypeDefaultsCategory;
  };
};

type IngestMessage<TBody> = InternalMessage & {
  body: TBody;
};

type AlertMediaMetadataMessage = InternalMessage & {
  id: string;
  kind: 'snapshot' | 'alertRecording';
  allowedCameraIds?: string[];
};

type AlertAcknowledgeMessage = InternalMessage & {
  id: string;
  body?: {
    actorId?: string;
    actorDisplayName?: string;
    note?: string;
    idempotencyKey?: string;
  };
  allowedCameraIds?: string[];
};

@Injectable()
export class AlertsDomainService {
  constructor(
    private readonly appService: AppService,
    private readonly alertTypes: AlertTypesService,
    private readonly taxonomyMaintenance: AlertTaxonomyMaintenanceService,
    private readonly notificationRouting: NotificationRoutingService,
  ) {}

  async create(payload: CreateMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.appService.create(payload.body, tenantId);
  }

  async list(payload: ListAlertsMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const query = payload.query;
    return this.appService.list(
      {
        page: Number(query?.page ?? 1),
        limit: Number(query?.limit ?? 50),
        cameraId: query?.cameraId,
        type: query?.type,
        severity: query?.severity,
        category: query?.category,
        floorId: query?.floorId,
        zoneId: query?.zoneId,
        query: query?.query,
        from: query?.from,
        to: query?.to,
        cameraIds: Array.isArray(query?.cameraIds)
          ? query.cameraIds
          : undefined,
      },
      tenantId,
    );
  }

  async stats(payload: StatsMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.appService.stats({
      tenantId,
      from: payload.from,
      to: payload.to,
      severity: payload.severity,
      agentId: payload.agentId,
      cameraIds: Array.isArray(payload.cameraIds)
        ? payload.cameraIds
        : undefined,
    });
  }

  async notify(payload: NotifyMessage) {
    requireInternalServiceToken(payload);
    return this.appService.handleAlert(payload);
  }

  async alertsIngest(payload: IngestMessage<AlertIngestInput>) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload.body) {
      throw new BadRequestException('body is required');
    }

    const body = payload.body;
    const snapshotObjectKey =
      sanitizeObjectKey(body.snapshot?.bucket, body.snapshot?.objectKey) ??
      body.snapshot?.objectKey;
    const alertRecordingObjectKey = body.alertRecording
      ? (sanitizeObjectKey(
          body.alertRecording.bucket,
          body.alertRecording.objectKey,
        ) ?? body.alertRecording.objectKey)
      : undefined;

    return this.appService.create(
      {
        id: body.alertId,
        cameraId: body.camera.id,
        cameraName: body.camera.name,
        ts: body.timestamp,
        type: body.type,
        agentId: body.floor.id,
        floorId: body.floor.id,
        zoneId: body.zone.id,
        snapshotUrl: body.snapshot.publicUrl,
        snapshotBucket: body.snapshot.bucket,
        snapshotObjectKey,
        alertRecordingUrl: body.alertRecording?.publicUrl,
        alertRecordingBucket: body.alertRecording?.bucket,
        alertRecordingObjectKey,
        watchlistPersonId: body.watchlistPerson?.id,
        payload: {
          ...(body.metadata ?? {}),
          aiReportedSeverity: body.severity,
          aiReportedCategory: body.category,
          watchlistPersonName: body.watchlistPerson?.name,
        },
      },
      tenantId,
    );
  }

  async mediaMetadata(payload: AlertMediaMetadataMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id) {
      throw new BadRequestException('id is required');
    }
    const kind =
      payload.kind === 'alertRecording' ? 'alertRecording' : 'snapshot';
    return this.appService.getMediaMetadata(
      payload.id,
      tenantId,
      kind,
      Array.isArray(payload.allowedCameraIds)
        ? payload.allowedCameraIds
        : undefined,
    );
  }

  async acknowledge(payload: AlertAcknowledgeMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id) {
      throw new BadRequestException('id is required');
    }
    return this.appService.acknowledge(
      payload.id,
      tenantId,
      payload.body ?? {},
      Array.isArray(payload.allowedCameraIds)
        ? payload.allowedCameraIds
        : undefined,
    );
  }

  async listAlertTypes(payload: AlertTypePayload) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.alertTypes.list(tenantId);
  }

  async createAlertType(payload: AlertTypePayload) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.alertTypes.create(payload.body as never, tenantId);
  }

  async updateAlertType(payload: AlertTypePayload) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id) {
      throw new BadRequestException('id is required');
    }
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.alertTypes.update(payload.id, payload.body as never, tenantId);
  }

  async deleteAlertType(payload: AlertTypePayload) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id) {
      throw new BadRequestException('id is required');
    }
    return this.alertTypes.delete(payload.id, tenantId);
  }

  async loadAlertTypeDefaults(payload: AlertTypeDefaultsPayload) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.alertTypes.loadDefaults(
      tenantId,
      payload.body?.category ?? 'all',
    );
  }

  async backfillAlertTaxonomy(payload: InternalMessage & { dryRun?: boolean }) {
    requireInternalServiceToken(payload);
    const dryRun = payload.dryRun ?? true;
    const tenantId = this.requireTenant(payload);
    return this.taxonomyMaintenance.backfillTenant(tenantId, { dryRun });
  }

  async getNotificationRouting(payload: InternalMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.notificationRouting.getSettings(tenantId);
  }

  async setNotificationRouting(
    payload: InternalMessage & { body?: Record<string, unknown> },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.notificationRouting.setSettings(tenantId, payload.body ?? {});
  }

  private requireTenant(payload: InternalMessage): string {
    const tenantId = payload?.tenantId?.trim();
    if (!tenantId) {
      throw new BadRequestException('tenantId is required');
    }
    return tenantId;
  }
}
