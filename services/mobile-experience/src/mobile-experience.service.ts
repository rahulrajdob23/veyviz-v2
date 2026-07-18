import { Injectable, Optional } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { MobileV1LprAggregateSchema, MobileV1LprTriageReceiptSchema } from '@veyviz/contracts';
import {
  type MobileAlertAcknowledgeRequest,
  type MobileAlertsRequest,
  type MobileBaseRequest,
  type MobileListQuery,
  type MobileListRequest,
  type MobileLprListRequest,
  type MobileLprHistoryRequest,
  type MobileLprPlateHistoryRequest,
  type MobileLprTriageRequest,
  type MobileObjectRequest,
  type MobilePrincipal,
  type MobilePushDeviceRegisterRequest,
  type MobilePushDevicesListRequest,
  type MobilePushDeviceUnregisterRequest,
  type MobileNotificationIngestRequest,
  type MobileNotificationsListRequest,
  type MobileNotificationsReadAllRequest,
  type MobileNotificationsReadRequest,
  type MobileNotificationResolveRequest,
  type MobilePreferencesGetRequest,
  type MobilePreferencesUpdateRequest,
  type MobilePreferencesSelectSiteRequest,
  type MobileRecordingExportRequest,
  OWNER_COMMANDS,
  ownerAlertAggregateResponseSchema,
  ownerObjectResponseSchema,
} from './contracts';
import { MobileOwnerClients } from './internal-tcp-client';
import { MobileExperiencePolicy } from './policy.service';
import { MobileNotificationInboxService } from './services/mobile-notification-inbox.service';
import { MobilePreferencesService } from './services/mobile-preferences.service';
import { MobilePushDeviceService } from './services/mobile-push-device.service';
import { MobilePushRegistrationMigrationService } from './services/mobile-push-registration-migration.service';
import {
  asRecord,
  assertOwnerTenant,
  projectAlert,
  projectCamera,
  projectExportJob,
  projectLprSummary,
  projectLprVisit,
  projectRecording,
  projectSite,
  responseData,
  responseMeta,
  responseRows,
  stringField,
  timestampField,
} from './projection';

const MAX_AUTHORIZED_CAMERAS = 2_000;

@Injectable()
export class MobileExperienceService {
  constructor(
    private readonly clients: MobileOwnerClients,
    private readonly policy: MobileExperiencePolicy,
    private readonly notificationInbox: MobileNotificationInboxService,
    private readonly preferencesStore: MobilePreferencesService,
    @Optional() private readonly pushDevices?: MobilePushDeviceService,
    @Optional() private readonly pushRegistrationMigration?: MobilePushRegistrationMigrationService,
  ) {}

  me(request: MobileBaseRequest) {
    this.policy.assertAvailable(request.tenantId, request.principal);
    const principal = request.principal;
    return {
      id: principal.sub,
      principalType: principal.principalType,
      principalIds: unique(principal.principalIds),
      email: principal.email,
      tenantId: request.tenantId,
      roles: unique(principal.roles),
      permissions: unique(principal.permissions),
      scopedPermissions: unique(principal.scopedPermissions),
      accessRevision: principal.accessRevision,
    };
  }

  private async assertPushRegistrationTargetAuthority() {
    if (!this.pushRegistrationMigration) {
      throw new RpcException({
        statusCode: 503,
        message: 'mobile_push_registration_authority_unavailable',
      });
    }
    try {
      await this.pushRegistrationMigration.assertTargetAuthorityReady();
    } catch {
      throw new RpcException({
        statusCode: 503,
        message: 'mobile_push_registration_authority_not_switched',
      });
    }
  }

  async sites(request: MobileBaseRequest) {
    this.policy.assertAvailable(request.tenantId, request.principal);
    if (emptyCameraScope(request.principal)) return [];
    const response = await this.clients.send<unknown>('topology', OWNER_COMMANDS.sites, {
      tenantId: request.tenantId,
      authContext: authContext(request.principal, 'topology.sites.read', request.sourceIp),
    });
    return responseRows(response, request.tenantId).slice(0, 100).map(projectSite);
  }

  preferences(request: MobilePreferencesGetRequest) {
    this.policy.assertAvailable(request.tenantId, request.principal);
    return this.preferencesStore.get(preferenceScope(request));
  }

  updatePreferences(request: MobilePreferencesUpdateRequest) {
    this.policy.assertAvailable(request.tenantId, request.principal);
    return this.preferencesStore.update(preferenceScope(request), request);
  }

  async selectPreferenceSite(request: MobilePreferencesSelectSiteRequest) {
    this.policy.assertAvailable(request.tenantId, request.principal);
    const sites = await this.sites(request);
    if (!sites.some((site) => site.id === request.siteId)) {
      throw new RpcException({ statusCode: 404, code: 'MOBILE_SITE_NOT_FOUND' });
    }
    return this.preferencesStore.selectSite(preferenceScope(request), request);
  }

  async cameras(request: MobileListRequest) {
    this.policy.assertAvailable(request.tenantId, request.principal);
    const scope = await this.resolveCameraScope(request, 'camera.registry.read', true);
    return paginateProjectedCameras(scope.rows, request.query);
  }

  async alerts(request: MobileAlertsRequest) {
    this.policy.assertAvailable(request.tenantId, request.principal);
    const scope = await this.resolveCameraScope(request, 'alerts.alerts.read');
    return this.alertsForCameraIds(request, scope.cameraIds);
  }

  private async alertsForCameraIds(request: MobileAlertsRequest, cameraIds: string[]) {
    if (cameraIds.length === 0) return emptyAlertsList(request.query);
    const ownerQuery = {
      page: request.query.page,
      limit: request.query.limit,
      cameraIds,
      severity: request.query.severity,
      status: request.query.status,
      type: request.query.type,
      category: request.query.category,
      floorId: request.query.floorId,
      zoneId: request.query.zoneId,
      query: request.query.search,
      from: request.query.from,
      to: request.query.to,
      order: request.query.order,
    };
    const [listResponse, statsResponse] = await Promise.all([
      this.clients.send<unknown>('alerts', OWNER_COMMANDS.alerts, {
        tenantId: request.tenantId,
        query: ownerQuery,
      }),
      this.clients.send<unknown>('alerts', OWNER_COMMANDS.alertStats, {
        tenantId: request.tenantId,
        cameraIds,
        severity: request.query.severity ?? 'all',
        status: request.query.status,
        type: request.query.type,
        category: request.query.category,
        floorId: request.query.floorId,
        zoneId: request.query.zoneId,
        query: request.query.search,
        from: request.query.from,
        to: request.query.to,
      }),
    ]);
    const aggregate = projectAlertAggregate(statsResponse, request.tenantId);
    const page = boundedOwnerPage(listResponse, request, projectAlert);
    return { ...page, meta: { ...page.meta, aggregate } };
  }

  async alertDetail(request: MobileObjectRequest) {
    this.policy.assertAvailable(request.tenantId, request.principal);
    if (emptyCameraScope(request.principal)) return null;
    const response = ownerObjectResponseSchema.parse(
      await this.clients.send<unknown>('alerts', OWNER_COMMANDS.alertDetail, {
        tenantId: request.tenantId,
        id: request.id,
        permissionId: 'alerts.alerts.read',
        allowedCameraIds: request.principal.allowedCameraIds,
      }),
    );
    const row = asRecord(responseData(response)) ?? asRecord(response);
    if (!row) return null;
    assertOwnerTenant([row], request.tenantId);
    const alert = projectAlert(row);
    return {
      id: alert.id ?? request.id,
      alert,
      evidence: {
        previewPath: alert.hasPreview
          ? `/api/mobile/v1/alerts/${encodeURIComponent(request.id)}/preview`
          : '',
        clipPath: alert.hasClip
          ? `/api/mobile/v1/alerts/${encodeURIComponent(request.id)}/clip`
          : '',
        downloadPath: alert.hasClip
          ? `/api/mobile/v1/alerts/${encodeURIComponent(request.id)}/download`
          : '',
      },
    };
  }

  async acknowledgeAlert(request: MobileAlertAcknowledgeRequest) {
    this.policy.assertAvailable(request.tenantId, request.principal);
    if (emptyCameraScope(request.principal)) throw objectNotFound();
    const response = ownerObjectResponseSchema.parse(
      await this.clients.send<unknown>('alerts', OWNER_COMMANDS.alertAcknowledge, {
        tenantId: request.tenantId,
        id: request.id,
        permissionId: 'alerts.alerts.write',
        allowedCameraIds: request.principal.allowedCameraIds,
        idempotencyKey: request.idempotencyKey,
        note: request.note,
        actorId: request.principal.sub,
        actorType: request.principal.principalType,
        actorRole: request.principal.roles[0],
        requestId: request.requestId,
        sourceIp: request.sourceIp,
        userAgent: request.userAgent,
      }),
    );
    const row = asRecord(responseData(response)) ?? asRecord(response) ?? {};
    assertOwnerTenant([row], request.tenantId);
    const acknowledgement = asRecord(row.acknowledgement) ?? {};
    return {
      id: stringField(row, 'id') ?? request.id,
      status: stringField(row, 'status'),
      acknowledgedAt: timestampField(acknowledgement, 'acknowledgedAt'),
    };
  }

  async recordings(request: MobileListRequest) {
    this.policy.assertAvailable(request.tenantId, request.principal);
    const scope = await this.resolveCameraScope(request, 'recording.files.read');
    return this.recordingsForCameraIds(request, scope.cameraIds);
  }

  async recordingDetail(request: MobileObjectRequest) {
    this.policy.assertAvailable(request.tenantId, request.principal);
    if (emptyCameraScope(request.principal)) return null;
    const response = ownerObjectResponseSchema.parse(
      await this.clients.send<unknown>('recordings', OWNER_COMMANDS.recordingDetail, {
        tenantId: request.tenantId,
        id: request.id,
        allowedCameraIds: request.principal.allowedCameraIds,
      }),
    );
    const row = asRecord(responseData(response)) ?? asRecord(response);
    if (!row) return null;
    assertOwnerTenant([row], request.tenantId);
    return projectRecording(row);
  }

  private async recordingsForCameraIds(request: MobileListRequest, cameraIds: string[]) {
    if (cameraIds.length === 0) return emptyList(request.query);
    const response = await this.clients.send<unknown>('recordings', OWNER_COMMANDS.recordings, {
      tenantId: request.tenantId,
      query: {
        page: request.query.page,
        limit: request.query.limit,
        cameraIds,
        from: request.query.from,
        to: request.query.to,
      },
    });
    return boundedOwnerPage(response, request, projectRecording);
  }

  async requestRecordingExport(request: MobileRecordingExportRequest) {
    this.policy.assertCapability(request.tenantId, request.principal, 'recordingExport');
    if (emptyCameraScope(request.principal)) throw objectNotFound();
    return projectExportJob(
      await this.clients.send<unknown>('recordings', OWNER_COMMANDS.recordingExportRequest, {
        tenantId: request.tenantId,
        principalId: request.principal.sub,
        recordingId: request.recordingId,
        idempotencyKey: request.idempotencyKey,
        allowedCameraIds: request.principal.allowedCameraIds,
      }),
      request.tenantId,
    );
  }

  async recordingExport(request: MobileObjectRequest) {
    this.policy.assertCapability(request.tenantId, request.principal, 'recordingExport');
    if (emptyCameraScope(request.principal)) throw objectNotFound();
    return projectExportJob(
      await this.clients.send<unknown>('recordings', OWNER_COMMANDS.recordingExportRead, {
        tenantId: request.tenantId,
        principalId: request.principal.sub,
        jobId: request.id,
        allowedCameraIds: request.principal.allowedCameraIds,
      }),
      request.tenantId,
    );
  }

  async lprVisits(request: MobileLprListRequest) {
    this.policy.assertCapability(request.tenantId, request.principal, 'lnpr');
    const scope = await this.resolveCameraScope(request, 'analytics.lnpr.read');
    return this.lprVisitsForCameraIds(request, scope.cameraIds);
  }

  private async lprVisitsForCameraIds(request: MobileLprListRequest, cameraIds: string[]) {
    if (cameraIds.length === 0) return emptyList(request.query);
    const response = await this.clients.send<unknown>('lpr', OWNER_COMMANDS.lprVisits, {
      tenantId: request.tenantId,
      page: String(request.query.page),
      limit: String(request.query.limit),
      plateText: request.query.plateText,
      search: request.query.search,
      siteId: request.query.siteId,
      floorId: request.query.floorId,
      zoneId: request.query.zoneId,
      cameraId: request.query.cameraId,
      disposition: request.query.disposition,
      order: request.query.order,
      from: request.query.from === undefined ? undefined : String(request.query.from),
      to: request.query.to === undefined ? undefined : String(request.query.to),
      allowedCameraIds: cameraIds,
      allowedWatchlistCameraIds: cameraIdsForPermission(
        request.principal,
        'watchlist.matches.read',
      ).filter((cameraId) => cameraIds.includes(cameraId)),
      allowedVisitorLogCameraIds: cameraIdsForPermission(
        request.principal,
        'lpr.visits.annotate',
      ).filter((cameraId) => cameraIds.includes(cameraId)),
      allowedAlertCameraIds: cameraIdsForPermission(request.principal, 'alerts.alerts.read').filter(
        (cameraId) => cameraIds.includes(cameraId),
      ),
      allowedRecordingCameraIds: cameraIdsForPermission(
        request.principal,
        'recording.files.read',
      ).filter((cameraId) => cameraIds.includes(cameraId)),
    });
    return boundedOwnerPage(
      response,
      request,
      (row) => projectLprVisit(row, false, canReadFullPlate(request.principal, row)),
      true,
    );
  }

  async lprVisit(request: MobileObjectRequest) {
    this.policy.assertCapability(request.tenantId, request.principal, 'lnpr');
    const scopedRequest = { ...request, query: { page: 1, limit: 1 } };
    const scope = await this.resolveCameraScope(scopedRequest, 'analytics.lnpr.read', true);
    if (scope.cameraIds.length === 0) return null;
    const response = ownerObjectResponseSchema.parse(
      await this.clients.send<unknown>('lpr', OWNER_COMMANDS.lprVisit, {
        tenantId: request.tenantId,
        id: request.id,
        allowedCameraIds: scope.cameraIds,
        allowedWatchlistCameraIds: cameraIdsForPermission(
          request.principal,
          'watchlist.matches.read',
        ),
        allowedVisitorLogCameraIds: cameraIdsForPermission(
          request.principal,
          'lpr.visits.annotate',
        ),
        allowedAlertCameraIds: cameraIdsForPermission(request.principal, 'alerts.alerts.read'),
        allowedRecordingCameraIds: cameraIdsForPermission(
          request.principal,
          'recording.files.read',
        ),
      }),
    );
    const row = asRecord(responseData(response)) ?? asRecord(response);
    if (!row) return null;
    assertOwnerTenant([row], request.tenantId);
    return projectLprVisit(row, true, canReadFullPlate(request.principal, row));
  }

  async lprVisitHistory(request: MobileLprHistoryRequest) {
    this.policy.assertCapability(request.tenantId, request.principal, 'lnpr');
    const scope = await this.resolveCameraScope(request, 'analytics.lnpr.read', true);
    if (scope.cameraIds.length === 0) return emptyList(request.query);
    const detailResponse = ownerObjectResponseSchema.parse(
      await this.clients.send<unknown>('lpr', OWNER_COMMANDS.lprVisit, {
        tenantId: request.tenantId,
        id: request.id,
        allowedCameraIds: scope.cameraIds,
        allowedWatchlistCameraIds: cameraIdsForPermission(
          request.principal,
          'watchlist.matches.read',
        ),
        allowedVisitorLogCameraIds: cameraIdsForPermission(
          request.principal,
          'lpr.visits.annotate',
        ),
        allowedAlertCameraIds: cameraIdsForPermission(request.principal, 'alerts.alerts.read'),
        allowedRecordingCameraIds: cameraIdsForPermission(
          request.principal,
          'recording.files.read',
        ),
      }),
    );
    const row = asRecord(responseData(detailResponse)) ?? asRecord(detailResponse);
    if (!row) return emptyList(request.query);
    assertOwnerTenant([row], request.tenantId);
    const plateText = stringField(row, 'plateText', 'plate', 'licensePlate');
    if (!plateText) return emptyList(request.query);
    return this.lprHistoryForPlate(request, plateText, scope.cameraIds);
  }

  async lprPlateHistory(request: MobileLprPlateHistoryRequest) {
    this.policy.assertCapability(request.tenantId, request.principal, 'lnpr');
    const scope = await this.resolveCameraScope(request, 'analytics.lnpr.read', true);
    if (scope.cameraIds.length === 0) return emptyList(request.query);
    return this.lprHistoryForPlate(request, request.query.plateText, scope.cameraIds);
  }

  private async lprHistoryForPlate(
    request: MobileLprHistoryRequest | MobileLprPlateHistoryRequest,
    plateText: string,
    allowedCameraIds: string[],
  ) {
    const response = await this.clients.send<unknown>('lpr', OWNER_COMMANDS.lprVisitHistory, {
      tenantId: request.tenantId,
      page: String(request.query.page),
      limit: String(request.query.limit),
      plateText,
      siteId: request.query.siteId,
      floorId: request.query.floorId,
      zoneId: request.query.zoneId,
      cameraId: request.query.cameraId,
      from: request.query.from === undefined ? undefined : String(request.query.from),
      to: request.query.to === undefined ? undefined : String(request.query.to),
      order: request.query.order,
      allowedCameraIds,
      allowedWatchlistCameraIds: cameraIdsForPermission(
        request.principal,
        'watchlist.matches.read',
      ),
      allowedVisitorLogCameraIds: cameraIdsForPermission(request.principal, 'lpr.visits.annotate'),
      allowedAlertCameraIds: cameraIdsForPermission(request.principal, 'alerts.alerts.read'),
      allowedRecordingCameraIds: cameraIdsForPermission(request.principal, 'recording.files.read'),
    });
    return boundedOwnerPage(response, request, (historyRow) =>
      projectLprVisit(historyRow, false, canReadFullPlate(request.principal, historyRow)),
    );
  }

  async lprTriage(request: MobileLprTriageRequest) {
    this.policy.assertCapability(request.tenantId, request.principal, 'lnpr');
    if (!hasPrincipalPermission(request.principal, 'lpr.visits.annotate')) {
      throw new RpcException({ statusCode: 403, message: 'mobile_lpr_triage_forbidden' });
    }
    const scopedRequest = { ...request, query: { page: 1, limit: 1 } };
    const scope = await this.resolveCameraScope(scopedRequest, 'lpr.visits.annotate', true);
    if (scope.cameraIds.length === 0) throw objectNotFound();
    const receipt = asRecord(
      responseData(
        await this.clients.send<unknown>('lpr', OWNER_COMMANDS.lprTriage, {
          tenantId: request.tenantId,
          principalId: request.principal.sub,
          visitId: request.id,
          id: request.id,
          decision: request.decision,
          note: request.note,
          idempotencyKey: request.idempotencyKey,
          allowedCameraIds: scope.cameraIds,
        }),
      ),
    );
    if (!receipt)
      throw new RpcException({ statusCode: 502, message: 'mobile_lpr_triage_receipt_invalid' });
    assertOwnerTenant([receipt], request.tenantId);
    return MobileV1LprTriageReceiptSchema.parse({
      visitId: stringField(receipt, 'visitId'),
      status: stringField(receipt, 'status'),
      replayed: receipt.replayed,
      occurredAt: timestampField(receipt, 'occurredAt'),
    });
  }

  async dashboard(request: MobileListRequest) {
    this.policy.assertAvailable(request.tenantId, request.principal);
    const scope = await this.resolveCameraScope(request, 'dashboard.snapshots.read', true);
    if (scope.cameraIds.length === 0) {
      return emptyDashboard(request.query, ['camera_scope_empty']);
    }

    const snapshotPromise = this.clients.send<unknown>('analytics', OWNER_COMMANDS.dashboard, {
      tenantId: request.tenantId,
      siteId: request.query.siteId,
      floorId: request.query.floorId,
      zoneId: request.query.zoneId,
      allowedCameraIds: scope.cameraIds,
      authContext: authContext(request.principal, 'dashboard.snapshots.read', request.sourceIp),
    });
    const alertCameraIds = cameraIdsForPermissionInResolvedScope(
      request.principal,
      'alerts.alerts.read',
      scope.rows,
    );
    const recordingCameraIds = cameraIdsForPermissionInResolvedScope(
      request.principal,
      'recording.files.read',
      scope.rows,
    );
    const lprCameraIds = cameraIdsForPermissionInResolvedScope(
      request.principal,
      'analytics.lnpr.read',
      scope.rows,
    );
    const alertsAuthorized = hasPrincipalPermission(request.principal, 'alerts.alerts.read');
    const recordingsAuthorized = hasPrincipalPermission(request.principal, 'recording.files.read');
    const lprAuthorized = hasPrincipalPermission(request.principal, 'analytics.lnpr.read');
    const lprEnabled = this.policy.capabilityEnabled('lnpr');
    const liveCamerasPromise = this.clients.send<unknown>('analytics', OWNER_COMMANDS.liveCameras, {
      tenantId: request.tenantId,
      siteId: request.query.siteId,
      floorId: request.query.floorId,
      zoneId: request.query.zoneId,
      allowedCameraIds: scope.cameraIds,
      authContext: authContext(request.principal, 'dashboard.snapshots.read', request.sourceIp),
    });
    const lprPromise =
      lprEnabled && lprAuthorized
        ? this.clients.send<unknown>('lpr', OWNER_COMMANDS.lprSummary, {
            tenantId: request.tenantId,
            from: request.query.from === undefined ? undefined : String(request.query.from),
            to: request.query.to === undefined ? undefined : String(request.query.to),
            allowedCameraIds: lprCameraIds,
          })
        : Promise.resolve(null);

    const dashboardAlertsRequest = {
      ...request,
      query: { ...request.query, page: 1, limit: 20, order: 'occurredAt_desc' as const },
    };
    const dashboardRecordingsRequest = {
      ...request,
      query: { ...request.query, page: 1, limit: 5 },
    };
    const [snapshot, alerts, recordings, lpr, liveCameras] = await Promise.allSettled([
      snapshotPromise,
      alertsAuthorized
        ? this.alertsForCameraIds(dashboardAlertsRequest, alertCameraIds)
        : Promise.resolve(emptyList(dashboardAlertsRequest.query)),
      recordingsAuthorized
        ? this.recordingsForCameraIds(dashboardRecordingsRequest, recordingCameraIds)
        : Promise.resolve(emptyList(dashboardRecordingsRequest.query)),
      lprPromise,
      liveCamerasPromise,
    ]);

    // Owner camera predicates are authoritative, but dashboard composition also
    // filters returned rows locally. A stale or incorrectly normalized owner
    // response must never turn a selected-site dashboard into a cross-site read.
    const alertRows = settledRowsForCameraScope(alerts, alertCameraIds);
    const recordingRows = settledRowsForCameraScope(recordings, recordingCameraIds);
    const topologyCameraRows = scope.rows.map(projectCamera).sort(cameraPriority);
    const liveCameraRows =
      liveCameras.status === 'fulfilled'
        ? authorizedLiveCameraRows(liveCameras.value, request.tenantId, scope.cameraIds)
            .map(projectCamera)
            .sort(cameraPriority)
        : [];
    const cameraRows = liveCameraRows.length ? liveCameraRows : topologyCameraRows;
    const warnings = [
      settledWarning(snapshot, 'dashboard_snapshot_unavailable'),
      settledWarning(alerts, 'alerts_unavailable'),
      settledWarning(recordings, 'recordings_unavailable'),
      settledWarning(lpr, 'lpr_summary_unavailable'),
      settledWarning(liveCameras, 'live_camera_status_unavailable'),
      !alertsAuthorized ? 'alerts_forbidden' : undefined,
      !recordingsAuthorized ? 'recordings_forbidden' : undefined,
      lprEnabled && !lprAuthorized ? 'lpr_forbidden' : undefined,
      !lprEnabled ? 'lpr_disabled' : undefined,
    ].filter((value): value is string => Boolean(value));
    const cameraHealthComplete = liveCameras.status === 'fulfilled';
    const cameraHealthStatus =
      !cameraHealthComplete || cameraRows.length === 0
        ? 'unknown'
        : cameraRows.some((row) => row.status !== 'online')
          ? 'degraded'
          : 'healthy';

    return {
      scope: {
        siteId: request.query.siteId ?? null,
        floorId: request.query.floorId ?? null,
        zoneId: request.query.zoneId ?? null,
      },
      activeAlerts: alertRows.filter(isActiveAlert).length,
      health: { status: cameraHealthStatus, complete: cameraHealthComplete },
      sections: {
        snapshot: snapshot.status === 'fulfilled' ? 'available' : 'unavailable',
        cameras: cameraHealthComplete ? 'available' : 'unavailable',
        alerts: !alertsAuthorized
          ? 'forbidden'
          : alerts.status === 'fulfilled'
            ? 'available'
            : 'unavailable',
        recordings: !recordingsAuthorized
          ? 'forbidden'
          : recordings.status === 'fulfilled'
            ? 'available'
            : 'unavailable',
        lpr: !lprEnabled
          ? 'disabled'
          : !lprAuthorized
            ? 'forbidden'
            : lpr.status === 'fulfilled'
              ? 'available'
              : 'unavailable',
      },
      cameras: {
        total: cameraRows.length,
        online: cameraRows.filter((row) => row.status === 'online').length,
        offline: cameraRows.filter((row) => row.status === 'offline').length,
        needsAttention: cameraRows.filter((row) => row.status !== 'online').length,
      },
      criticalEvents: alertRows.filter(isCriticalAlert).slice(0, 5),
      quickLive: cameraRows.slice(0, 4),
      recentIncidents: alertRows.slice(0, 5),
      recentRecordings: recordingRows.slice(0, 5),
      lprSummary:
        lpr.status === 'fulfilled' && lpr.value !== null
          ? projectLprSummary(lpr.value, request.tenantId)
          : null,
      ownerSnapshot:
        snapshot.status === 'fulfilled' ? safeSnapshot(snapshot.value, request.tenantId) : null,
      warnings,
    };
  }

  ingestNotification(request: MobileNotificationIngestRequest) {
    return this.notificationInbox.ingest(request.tenantId, request.event);
  }

  listNotifications(request: MobileNotificationsListRequest) {
    this.assertNotificationAccess(request.tenantId, request.principal);
    return this.notificationInbox.list(
      notificationScope(request.tenantId, request.principal),
      request.query,
    );
  }

  markNotificationsRead(request: MobileNotificationsReadRequest) {
    this.assertNotificationAccess(request.tenantId, request.principal);
    return this.notificationInbox.markRead(
      notificationScope(request.tenantId, request.principal),
      request.notificationIds,
    );
  }

  markAllNotificationsRead(request: MobileNotificationsReadAllRequest) {
    this.assertNotificationAccess(request.tenantId, request.principal);
    return this.notificationInbox.markAllRead(
      notificationScope(request.tenantId, request.principal),
      request.cutoff,
    );
  }

  async resolveNotification(request: MobileNotificationResolveRequest) {
    this.assertNotificationAccess(request.tenantId, request.principal);
    const scope = notificationScope(request.tenantId, request.principal);
    const notification = await this.notificationInbox.authorizedNotification(
      scope,
      request.notificationId,
    );
    if (notification.resource.resourceType === 'report-delivery') {
      // Delivery lifecycle is already represented by the requester-scoped
      // inbox row. There is no camera/alert lookup and no recipient/provider
      // data to disclose through this resolver.
      return {
        notification,
        target: {
          resourceType: 'report-delivery' as const,
          resourceId: notification.resource.resourceId,
        },
      };
    }
    const response = ownerObjectResponseSchema.parse(
      await this.clients.send<unknown>('alerts', OWNER_COMMANDS.alertDetail, {
        tenantId: request.tenantId,
        id: notification.resource.resourceId,
        permissionId: 'alerts.alerts.read',
        allowedCameraIds: scope.allowedCameraIds,
      }),
    );
    const row = asRecord(responseData(response)) ?? asRecord(response);
    if (!row) throw objectNotFound();
    assertOwnerTenant([row], request.tenantId);
    const ownerCameraId = stringField(row, 'cameraId');
    const notificationCameraId = notification.scope.cameraId;
    if (
      !ownerCameraId ||
      !notificationCameraId ||
      ownerCameraId.trim().toLowerCase() !== notificationCameraId.trim().toLowerCase()
    ) {
      throw objectNotFound();
    }
    return {
      notification,
      target: {
        resourceType: 'alert' as const,
        resourceId: notification.resource.resourceId,
      },
    };
  }

  private requirePushDevices() {
    if (!this.pushDevices) {
      throw new RpcException({ statusCode: 503, message: 'mobile_push_store_unavailable' });
    }
    return this.pushDevices;
  }

  private assertNotificationAccess(tenantId: string, principal: MobilePrincipal) {
    this.policy.assertAvailable(tenantId, principal);
    if (
      principal.principalType !== 'user' ||
      !hasPrincipalPermission(principal, 'alerts.alerts.read')
    ) {
      throw new RpcException({
        statusCode: 403,
        message: 'mobile_notification_permission_required',
      });
    }
  }

  async listPushDevices(request: MobilePushDevicesListRequest) {
    this.policy.assertCapability(request.tenantId, request.principal, 'push');
    await this.assertPushRegistrationTargetAuthority();
    return {
      data: await this.requirePushDevices().list(
        request.tenantId,
        request.principal.sub,
        request.limit,
      ),
    };
  }

  async registerPushDevice(request: MobilePushDeviceRegisterRequest) {
    this.policy.assertCapability(request.tenantId, request.principal, 'push');
    await this.assertPushRegistrationTargetAuthority();
    if (!request.principal.permissions.includes('alerts.alerts.read')) {
      throw new RpcException({ statusCode: 403, message: 'mobile_push_permission_required' });
    }
    if (!request.principal.sessionId || !request.principal.sessionExpiresAt) {
      throw new RpcException({ statusCode: 401, message: 'mobile_push_session_required' });
    }
    return this.requirePushDevices().register({
      tenantId: request.tenantId,
      principalId: request.principal.sub,
      allowedCameraIds: request.principal.allowedCameraIds,
      sessionId: request.principal.sessionId,
      sessionExpiresAt: request.principal.sessionExpiresAt,
      ...request.device,
    });
  }

  async unregisterPushDevice(request: MobilePushDeviceUnregisterRequest) {
    this.policy.assertCapability(request.tenantId, request.principal, 'push');
    await this.assertPushRegistrationTargetAuthority();
    return this.requirePushDevices().unregister({
      tenantId: request.tenantId,
      principalId: request.principal.sub,
      deviceId: request.deviceId,
    });
  }

  private async resolveCameraScope(
    request: MobileListRequest | MobileLprListRequest | MobileAlertsRequest,
    permissionId: string,
    requireRows = false,
  ) {
    if (emptyCameraScope(request.principal)) return { cameraIds: [], rows: [] };
    if (!queryWithinCameraScope(request.query, request.principal)) {
      return { cameraIds: [], rows: [] };
    }

    if (
      !requireRows &&
      !request.query.siteId &&
      !request.query.floorId &&
      !request.query.zoneId &&
      !request.query.cameraId
    ) {
      return {
        cameraIds: request.query.cameraId
          ? [request.query.cameraId]
          : unique(request.principal.allowedCameraIds),
        rows: [],
      };
    }

    const response = await this.clients.send<unknown>('topology', OWNER_COMMANDS.cameraRegistry, {
      tenantId: request.tenantId,
      authContext: authContext(request.principal, permissionId, request.sourceIp),
    });
    const registryRows = responseRows(response, request.tenantId);
    if (registryRows.length > MAX_AUTHORIZED_CAMERAS) throw cameraScopeTooLarge();

    const allowed = cameraSet(request.principal.allowedCameraIds);
    const rows = registryRows.filter((row) => {
      const identities = cameraIdentities(row);
      return (
        identities.some((identity) => allowed.has(identity.toLowerCase())) &&
        cameraMatchesQuery(row, request.query)
      );
    });
    // Preserve both canonical registry and source camera identities. LPR rows
    // are keyed by source cameraId for some tenants while access scope may carry
    // the registry id. Sending both avoids tenant-specific empty result sets.
    const cameraIds = unique(rows.flatMap(cameraIdentities));
    if (cameraIds.length > MAX_AUTHORIZED_CAMERAS) throw cameraScopeTooLarge();
    return { cameraIds, rows };
  }
}

function authorizedLiveCameraRows(response: unknown, tenantId: string, allowedCameraIds: string[]) {
  const allowed = cameraSet(allowedCameraIds);
  return responseRows(response, tenantId).filter((row) =>
    cameraIdentities(row).some((identity) => allowed.has(identity.toLowerCase())),
  );
}

function authContext(principal: MobilePrincipal, permissionId: string, sourceIp?: string) {
  return {
    principalType: principal.principalType,
    principalIds: unique(principal.principalIds),
    permissionId,
    sourceIp,
  };
}

function cameraIdsForPermission(principal: MobilePrincipal, permissionId: string) {
  return unique(principal.permissionCameraIds?.[permissionId] ?? principal.allowedCameraIds);
}

function cameraIdsForPermissionInResolvedScope(
  principal: MobilePrincipal,
  permissionId: string,
  resolvedRows: Record<string, unknown>[],
) {
  const permitted = cameraSet(cameraIdsForPermission(principal, permissionId));
  return unique(
    resolvedRows
      .filter((row) =>
        cameraIdentities(row).some((identity) => permitted.has(identity.toLowerCase())),
      )
      .flatMap(cameraIdentities),
  );
}

function notificationScope(tenantId: string, principal: MobilePrincipal) {
  return {
    tenantId,
    principalId: principal.sub,
    allowedCameraIds: cameraIdsForPermission(principal, 'alerts.alerts.read'),
  };
}

function emptyCameraScope(principal: MobilePrincipal) {
  return principal.allowedCameraIds.length === 0;
}

function queryWithinCameraScope(_query: MobileListQuery, principal: MobilePrincipal) {
  if (emptyCameraScope(principal)) return false;
  return true;
}

function cameraSet(cameraIds: string[]) {
  return new Set(cameraIds.map((value) => value.trim().toLowerCase()).filter(Boolean));
}

function emptyList(query: MobileListQuery) {
  return { rows: [], meta: { page: query.page, limit: query.limit, total: 0 } };
}

function emptyAlertsList(query: MobileAlertsRequest['query']) {
  const now = Date.now();
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  return {
    rows: [],
    meta: {
      page: query.page,
      limit: query.limit,
      total: 0,
      aggregate: {
        total: 0,
        byStatus: [],
        bySeverity: [],
        byCategory: [],
        from: query.from ?? startOfToday.getTime(),
        to: query.to ?? now,
        generatedAt: new Date(now).toISOString(),
        completeness: 'complete' as const,
      },
    },
  };
}

function projectAlertAggregate(value: unknown, tenantId: string) {
  const row = asRecord(responseData(value)) ?? asRecord(value) ?? {};
  assertOwnerTenant([row], tenantId);
  const parsed = ownerAlertAggregateResponseSchema.parse(row);
  return {
    total: parsed.total,
    byStatus: parsed.byStatus.map((bucket) => ({
      status: stringField(bucket, 'status') ?? 'open',
      count: bucket.count,
    })),
    bySeverity: parsed.bySeverity.map((bucket) => ({
      severity: stringField(bucket, 'severity') ?? 'unknown',
      count: bucket.count,
    })),
    byCategory: parsed.byCategory.map((bucket) => ({
      category: stringField(bucket, 'category') ?? 'operational',
      count: bucket.count,
    })),
    from: parsed.from,
    to: parsed.to,
    generatedAt: parsed.generatedAt,
    completeness: parsed.completeness,
  };
}

function boundedOwnerPage<T extends Record<string, unknown>>(
  response: unknown,
  request: { tenantId: string; query: { page: number; limit: number } },
  project: (row: Record<string, unknown>) => T,
  includeLprAggregate = false,
) {
  const ownerRows = responseRows(response, request.tenantId);
  const meta = responseMeta(response);
  const page = finiteInteger(meta.page);
  const limit = finiteInteger(meta.limit);
  const total = finiteInteger(meta.total);
  if (
    ownerRows.length > request.query.limit ||
    page !== request.query.page ||
    limit !== request.query.limit ||
    total === undefined ||
    total < 0
  ) {
    throw invalidOwnerPage();
  }
  const rows = ownerRows.map(project);
  const aggregate = includeLprAggregate
    ? MobileV1LprAggregateSchema.parse(meta.aggregate)
    : undefined;
  return { rows, meta: { page, limit, total, ...(aggregate ? { aggregate } : {}) } };
}

function paginateProjectedCameras(rows: Record<string, unknown>[], query: MobileListQuery) {
  const projected = rows.map(projectCamera).sort(cameraPriority);
  const start = (query.page - 1) * query.limit;
  return {
    rows: projected.slice(start, start + query.limit),
    meta: { page: query.page, limit: query.limit, total: projected.length },
  };
}

function cameraMatchesQuery(row: Record<string, unknown>, query: MobileListQuery) {
  return (
    matchesOptionalIdentity(query.cameraId, cameraIdentities(row)) &&
    matchesOptionalIdentity(query.siteId, [stringField(row, 'siteId', 'site')]) &&
    matchesOptionalIdentity(query.floorId, [stringField(row, 'floorId', 'agentId')]) &&
    matchesOptionalIdentity(query.zoneId, [stringField(row, 'zoneId')])
  );
}

function cameraIdentities(row: Record<string, unknown>) {
  return [stringField(row, 'id', '_id', 'registryId'), stringField(row, 'cameraId')].filter(
    (value): value is string => Boolean(value),
  );
}

function matchesOptionalIdentity(
  expected: string | undefined,
  candidates: Array<string | undefined>,
) {
  if (!expected) return true;
  const normalized = expected.trim().toLowerCase();
  return candidates.some((candidate) => candidate?.trim().toLowerCase() === normalized);
}

function finiteInteger(value: unknown) {
  return typeof value === 'number' && Number.isInteger(value) ? value : undefined;
}

function emptyDashboard(query: MobileListQuery, warnings: string[]) {
  return {
    scope: {
      siteId: query.siteId ?? null,
      floorId: query.floorId ?? null,
      zoneId: query.zoneId ?? null,
    },
    activeAlerts: 0,
    health: { status: 'unknown', complete: false },
    sections: {
      snapshot: 'unavailable',
      cameras: 'unavailable',
      alerts: 'unavailable',
      recordings: 'unavailable',
      lpr: 'unavailable',
    },
    cameras: { total: 0, online: 0, offline: 0, needsAttention: 0 },
    criticalEvents: [],
    quickLive: [],
    recentIncidents: [],
    recentRecordings: [],
    lprSummary: null,
    ownerSnapshot: null,
    warnings,
  };
}

function unique(values: string[]) {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

function preferenceScope(request: MobileBaseRequest) {
  return {
    tenantId: request.tenantId,
    principalId: request.principal.sub,
  };
}

function cameraPriority(
  left: ReturnType<typeof projectCamera>,
  right: ReturnType<typeof projectCamera>,
) {
  const rank = (status: string) => (status === 'offline' ? 3 : status === 'degraded' ? 2 : 1);
  return (
    rank(right.status) - rank(left.status) || (left.name ?? '').localeCompare(right.name ?? '')
  );
}

function settledRows(result: PromiseSettledResult<{ rows: Record<string, unknown>[] }>) {
  return result.status === 'fulfilled' ? result.value.rows : [];
}

function settledRowsForCameraScope(
  result: PromiseSettledResult<{ rows: Record<string, unknown>[] }>,
  allowedCameraIds: string[],
) {
  const allowed = cameraSet(allowedCameraIds);
  return settledRows(result).filter((row) => {
    const cameraId = stringField(row, 'cameraId');
    return Boolean(cameraId && allowed.has(cameraId.toLowerCase()));
  });
}

function settledWarning(result: PromiseSettledResult<unknown>, warning: string) {
  return result.status === 'rejected' ? warning : undefined;
}

function isCriticalAlert(row: Record<string, unknown>) {
  return row.severity === 'critical' || row.severity === 'high';
}

function isActiveAlert(row: Record<string, unknown>) {
  return !['closed', 'resolved', 'dismissed'].includes(String(row.status));
}

function safeSnapshot(value: unknown, tenantId: string) {
  const response = ownerObjectResponseSchema.parse(value);
  const data = asRecord(responseData(response));
  if (!data) return null;
  assertOwnerTenant([data], tenantId);
  return {
    generatedAt: stringField(data, 'generatedAt', 'updatedAt', 'timestamp'),
    status: stringField(data, 'status'),
  };
}

function objectNotFound() {
  return new RpcException({ statusCode: 404, message: 'mobile_object_not_found' });
}

function invalidOwnerPage() {
  return new RpcException({ statusCode: 502, message: 'mobile_owner_page_contract_invalid' });
}

function cameraScopeTooLarge() {
  return new RpcException({ statusCode: 503, message: 'mobile_camera_scope_too_large' });
}

function canReadFullPlate(principal: MobilePrincipal, row: Record<string, unknown>) {
  const permissions = ['analytics.lnpr.full_plate.read', 'lpr.plates.full_read'];
  if (
    principal.permissions.some(
      (permission) => permissions.includes(permission) || permission === '*',
    )
  ) {
    return true;
  }
  const identities = cameraIdentities(row).map((identity) => identity.toLowerCase());
  return permissions.some(
    (permission) =>
      principal.scopedPermissions.includes(permission) &&
      cameraIdsForPermission(principal, permission).some((cameraId) =>
        identities.includes(cameraId.toLowerCase()),
      ),
  );
}

function hasPrincipalPermission(principal: MobilePrincipal, permissionId: string) {
  return [...principal.permissions, ...principal.scopedPermissions].some(
    (permission) => permission === permissionId || permission === '*',
  );
}
