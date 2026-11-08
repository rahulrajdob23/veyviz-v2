import { resolveAlertDisplayLabel, withTestReplay, operatorTerm, isTestReplay } from '@veyviz/shared/dist/domain/operator-presentation';
import { selectAlertTypeForScope, type AlertTypeScopeSelector } from '@veyviz/shared/dist/domain/alert-type-scope';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import {
  MobileV1AnalyticsResponseSchema,
  MobileAlertDetailSchema,
  MobileAlertListItemSchema,
  MobileCameraSummarySchema,
  MobileDashboardResponseSchema,
  MobileRecordingDetailSchema,
  MobileRecordingSummarySchema,
  MobileV1LprAggregateSchema,
  MobileV1LprTriageReceiptSchema,
  type MobileV1AlertAggregate,
  type MobileV1RawAlertAggregate,
} from '@veyviz/contracts';
import {
  type MobileAlertAcknowledgeRequest,
  type MobileAnalyticsRequest,
  type MobileAlertsRequest,
  type MobileAlertAggregateRequest,
  type MobileBaseRequest,
  type MobileListQuery,
  type MobileListRequest,
  type MobileRecordingsRequest,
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
  type ProjectedAlert,
  type ProjectedCamera,
  type ProjectedRecording,
  OWNER_COMMANDS,
  ownerAlertAggregateResponseSchema,
  ownerGroupedIncidentAggregateResponseSchema,
  ownerObjectResponseSchema,
} from './contracts';
import { resolveTimezone, todayWindow } from './dayWindow';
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
  private readonly logger = new Logger(MobileExperienceService.name);
  private readonly pendingAlertStats = new Map<string, Promise<unknown>>();
  constructor(
    private readonly clients: MobileOwnerClients,
    private readonly policy: MobileExperiencePolicy,
    private readonly notificationInbox: MobileNotificationInboxService,
    private readonly preferencesStore: MobilePreferencesService,
    @Optional() private readonly pushDevices?: MobilePushDeviceService,
    @Optional() private readonly pushRegistrationMigration?: MobilePushRegistrationMigrationService,
  ) {}

  async me(request: MobileBaseRequest) {
    await this.policy.assertAvailable(request.tenantId, request.principal);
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
    await this.policy.assertAvailable(request.tenantId, request.principal);
    if (emptyCameraScope(request.principal)) return [];
    const response = await this.clients.send<unknown>('topology', OWNER_COMMANDS.sites, {
      tenantId: request.tenantId,
      authContext: authContext(request.principal, 'topology.sites.read', request.sourceIp),
    });
    return responseRows(response, request.tenantId).slice(0, 100).map(projectSite);
  }

  async preferences(request: MobilePreferencesGetRequest) {
    await this.policy.assertAvailable(request.tenantId, request.principal);
    return this.preferencesStore.get(preferenceScope(request));
  }

  async updatePreferences(request: MobilePreferencesUpdateRequest) {
    await this.policy.assertAvailable(request.tenantId, request.principal);
    return this.preferencesStore.update(preferenceScope(request), request);
  }

  async selectPreferenceSite(request: MobilePreferencesSelectSiteRequest) {
    await this.policy.assertAvailable(request.tenantId, request.principal);
    const sites = await this.sites(request);
    if (!sites.some((site) => site.id === request.siteId)) {
      throw new RpcException({ statusCode: 404, code: 'MOBILE_SITE_NOT_FOUND' });
    }
    return this.preferencesStore.selectSite(preferenceScope(request), request);
  }

  async cameras(request: MobileListRequest) {
    await this.policy.assertAvailable(request.tenantId, request.principal);
    const scope = await this.resolveCameraScope(request, 'camera.registry.read', true);
    const legacy = paginateProjectedCameras(scope.rows, request.query);
    const p0 = projectP0Rows(legacy.rows, (row) => p0CameraSummary(row, request.tenantId));
    return {
      ...legacy,
      meta: { ...legacy.meta, contractVersion: 'mobile.v1.p0', p0: p0.rows, p0State: p0.state },
    };
  }

  async alerts(request: MobileAlertsRequest) {
    await this.policy.assertAvailable(request.tenantId, request.principal);
    const scope = await this.resolveCameraScope(request, 'alerts.alerts.read');
    return this.alertsForCameraIds(request, scope.cameraIds, scope.rows, true);
  }

  async alertAggregate(request: MobileAlertAggregateRequest): Promise<MobileV1AlertAggregate> {
    await this.policy.assertAvailable(request.tenantId, request.principal);
    const scope = await this.resolveCameraScope(request, 'alerts.alerts.read');
    if (scope.cameraIds.length === 0) {
      if (request.query.view === 'incidents') {
        return {
          total: 0,
          metric: 'grouped_incidents',
          timeBasis: 'detection_event_time',
          from: request.query.from!,
          to: request.query.to!,
          generatedAt: new Date().toISOString(),
          completeness: 'unavailable',
        };
      }
      return emptyAlertsList(request.query).meta.aggregate;
    }
    const statsPayload = alertStatsPayload(request, scope.cameraIds, request.query.view);
    const ownerResponse = await this.alertStats(statsPayload);
    // This response is a distinct owner metric. Never synthesize its status or
    // severity facets from raw detections, and never compare it to a raw window.
    if (request.query.view === 'incidents') {
      return projectGroupedIncidentAggregate(ownerResponse, request);
    }
    const aggregate = projectAlertAggregate(ownerResponse, request.tenantId);
    // An all-time aggregate has no preceding window to compare.
    const previousWindow = aggregate.from === 0
      ? undefined
      : await this.previousWindowTotal(request.tenantId, statsPayload, aggregate);
    return previousWindow ? { ...aggregate, previousWindow } : aggregate;
  }

  /**
   * How many alerts were raised at this scope today. Deliberately a separate
   * owner call rather than a window on the dashboard's alert list request: the
   * list is the recent-incidents preview and must stay unwindowed, and the tile
   * answers a different question — "has anything happened today?" — which a
   * five-row preview cannot answer.
   *
   * Returns `undefined` only when the count could not be obtained. Zero is a
   * real answer and is returned as zero.
   */
  private async alertsRaisedInWindow(
    request: MobileListRequest,
    cameraIds: string[],
    window: { from: number; to: number },
  ): Promise<number | undefined> {
    if (cameraIds.length === 0) return 0;
    try {
      const stats = await this.clients.send<unknown>('alerts', OWNER_COMMANDS.alertStats, {
        tenantId: request.tenantId,
        cameraIds,
        severity: 'all',
        floorId: request.query.floorId,
        zoneId: request.query.zoneId,
        from: window.from,
        to: window.to,
      });
      const total = projectAlertAggregate(stats, request.tenantId).total;
      return typeof total === 'number' && Number.isFinite(total) ? total : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * The window immediately before the one the aggregate answered for, so the app
   * can say "down 18% on the previous week" without computing that comparison on
   * the phone. Derived from the *returned* `from`/`to`: the owner defaults `from`
   * to its own start-of-today, so a locally recomputed midnight would compare
   * against a window the owner never used.
   *
   * Undefined on any failure. The field is optional, and a comparison the owner
   * could not supply must not take the alerts list down with it.
   */
  private async previousWindowTotal(
    tenantId: string,
    statsPayload: Record<string, unknown>,
    aggregate: { from: number; to: number },
  ): Promise<{ from: number; to: number; total: number } | undefined> {
    const duration = aggregate.to - aggregate.from;
    if (!Number.isFinite(duration) || duration <= 0) return undefined;
    const to = aggregate.from;
    const from = Math.max(0, to - duration);
    try {
      const previous = await this.alertStats({
        ...statsPayload,
        from,
        to,
      });
      return { from, to, total: projectAlertAggregate(previous, tenantId).total };
    } catch {
      return undefined;
    }
  }

  private async alertsForCameraIds(
    request: MobileAlertsRequest,
    cameraIds: string[],
    cameraRows: Record<string, unknown>[] = [],
    // Off by default: the dashboard reads only the rows off this result and
    // throws the aggregate away, so it must not pay for a second owner round-trip.
    includePreviousWindow = false,
  ) {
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
      searchTypeAliases: request.query.searchTypeAliases,
      from: request.query.from,
      to: request.query.to,
      order: request.query.order,
    };
    const statsPayload = alertStatsPayload(request, cameraIds);
    const [listResponse, statsResponse] = await Promise.all([
      this.clients.send<unknown>('alerts', OWNER_COMMANDS.alerts, {
        tenantId: request.tenantId,
        query: ownerQuery,
      }),
      this.alertStats(statsPayload),
    ]);
    const projected = projectAlertAggregate(statsResponse, request.tenantId);
    const previousWindow = includePreviousWindow
      ? await this.previousWindowTotal(request.tenantId, statsPayload, projected)
      : undefined;
    const aggregate: MobileV1RawAlertAggregate = previousWindow
      ? { ...projected, previousWindow }
      : projected;
    const page = boundedOwnerPage(listResponse, request, projectAlert);
    page.rows = await this.withConfiguredAlertLabels(request.tenantId, page.rows);
    let presentationCameraRows = cameraRows;
    if (page.rows.length > 0 && presentationCameraRows.length === 0) {
      presentationCameraRows = await this.resolvePresentationCameraRows(
        request,
        'alerts.alerts.read',
      );
    }
    const p0 = projectP0Rows(page.rows, (row) =>
      p0AlertListItem(withAlertCamera(row, presentationCameraRows), request.tenantId),
    );
    return {
      ...page,
      meta: {
        ...page.meta,
        aggregate,
        contractVersion: 'mobile.v1.p0',
        p0: p0.rows,
        p0State: p0.state,
      },
    };
  }

  private async withConfiguredAlertLabels<T extends { typeKey?: string; typeLabel?: string; cameraId?: string | null; siteId?: string | null; floorId?: string | null; zoneId?: string | null }>(tenantId: string, rows: T[]): Promise<T[]> {
    if (!rows.some(row => row.typeKey)) return rows;
    try {
      const response = await this.clients.send<unknown>('alerts', 'alert-types.list', { tenantId });
      const definitions = responseRows(response, tenantId) as Array<Record<string, unknown> & { scope?: AlertTypeScopeSelector }>;
      return rows.map(row => {
        const definition = selectAlertTypeForScope(definitions.filter(entry => entry.key === row.typeKey), {
          cameraId: row.cameraId ?? undefined, siteId: row.siteId ?? undefined,
          floorId: row.floorId ?? undefined, zoneId: row.zoneId ?? undefined,
        });
        return { ...row, typeLabel: definition ? stringField(definition, 'label') : undefined };
      });
    } catch {
      // A failed current taxonomy read cannot turn a stored label into current truth.
      return rows.map(row => ({ ...row, typeLabel: undefined }));
    }
  }

  private async alertStats(payload: Record<string, unknown>): Promise<unknown> {
    // Pages share only an active owner read; settled results are never cached.
    const key = JSON.stringify(payload);
    const pending = this.pendingAlertStats.get(key);
    if (pending) return pending;
    const response = this.clients.send<unknown>('alerts', OWNER_COMMANDS.alertStats, payload);
    this.pendingAlertStats.set(key, response);
    try {
      return await response;
    } finally {
      this.pendingAlertStats.delete(key);
    }
  }

  async alertDetail(request: MobileObjectRequest) {
    await this.policy.assertAvailable(request.tenantId, request.principal);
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
    const presentationCameraRows = await this.resolvePresentationCameraRows(
      { ...request, query: { page: 1, limit: 100 } },
      'alerts.alerts.read',
    );
    const [labelled] = await this.withConfiguredAlertLabels(request.tenantId, [projectAlert(row)]);
    const alert = withAlertCamera(labelled, presentationCameraRows);
    const legacy = {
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
    return {
      ...legacy,
      contractVersion: 'mobile.v1.p0',
      ...p0Object(() => p0AlertDetail(alert, request.tenantId, request.id)),
    };
  }

  async acknowledgeAlert(request: MobileAlertAcknowledgeRequest) {
    await this.policy.assertAvailable(request.tenantId, request.principal);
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

  async recordings(request: MobileRecordingsRequest) {
    await this.policy.assertAvailable(request.tenantId, request.principal);
    const scope = await this.resolveCameraScope(request, 'recording.files.read');
    return this.recordingsForCameraIds(request, scope.cameraIds, true);
  }

  async recordingDetail(request: MobileObjectRequest) {
    await this.policy.assertAvailable(request.tenantId, request.principal);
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
    const legacy = projectRecording(row);
    return {
      ...legacy,
      contractVersion: 'mobile.v1.p0',
      ...p0Object(() => p0RecordingDetail(legacy, request.id)),
    };
  }

  private async recordingsForCameraIds(
    request: MobileRecordingsRequest,
    cameraIds: string[],
    typedResponse = false,
  ) {
    if (cameraIds.length === 0) return emptyList(request.query);
    const response = await this.clients.send<unknown>('recordings', OWNER_COMMANDS.recordings, {
      tenantId: request.tenantId,
      correlationId: request.requestId,
      query: {
        page: request.query.page,
        limit: request.query.limit,
        cameraIds,
        cameraResourceId: request.query.cameraResourceId ?? request.query.cameraId,
        from: request.query.from,
        to: request.query.to,
        order: request.query.order,
      },
    });
    const legacy = boundedOwnerPage(response, request, projectRecording);
    const p0 = projectP0Rows(legacy.rows, (row) => p0RecordingSummary(row));
    if (!typedResponse) {
      return {
        ...legacy,
        meta: { ...legacy.meta, contractVersion: 'mobile.v1.p0' as const, p0State: p0.state },
      };
    }
    return {
      rows: p0.rows,
      meta: { ...legacy.meta, contractVersion: 'mobile.v1.p0' as const, p0State: p0.state },
    };
  }

  async requestRecordingExport(request: MobileRecordingExportRequest) {
    await this.policy.assertCapability(request.tenantId, request.principal, 'recordingExport');
    if (emptyCameraScope(request.principal)) throw objectNotFound();
    return projectExportJob(
      await this.clients.send<unknown>('recordings', OWNER_COMMANDS.recordingExportRequest, {
        tenantId: request.tenantId,
        principalId: request.principal.sub,
        recordingId: request.recordingId,
        selectedInterval: request.selectedInterval,
        idempotencyKey: request.idempotencyKey,
        allowedCameraIds: request.principal.allowedCameraIds,
      }),
      request.tenantId,
    );
  }

  async recordingExport(request: MobileObjectRequest) {
    await this.policy.assertCapability(request.tenantId, request.principal, 'recordingExport');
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
    await this.policy.assertCapability(request.tenantId, request.principal, 'lnpr');
    // requireRows: true because LPR rows are keyed by source cameraId while
    // access scope carries the registry id. Both identities resolve to the
    // same cameras, so this is not a wider scope grant — it just matches the
    // requireRows behavior already used by lprVisit/lprVisitHistory.
    const scope = await this.resolveCameraScope(request, 'analytics.lnpr.read', true);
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
      ...lprPermissionCameraIds(request.principal, cameraIds),
    });
    return boundedOwnerPage(
      response,
      request,
      (row) => projectLprVisit(row, false, canReadFullPlate(request.principal, row)),
      true,
    );
  }

  async lprVisit(request: MobileObjectRequest) {
    await this.policy.assertCapability(request.tenantId, request.principal, 'lnpr');
    const scopedRequest = { ...request, query: { page: 1, limit: 1 } };
    const scope = await this.resolveCameraScope(scopedRequest, 'analytics.lnpr.read', true);
    if (scope.cameraIds.length === 0) return null;
    const response = ownerObjectResponseSchema.parse(
      await this.clients.send<unknown>('lpr', OWNER_COMMANDS.lprVisit, {
        tenantId: request.tenantId,
        id: request.id,
        allowedCameraIds: scope.cameraIds,
        ...lprPermissionCameraIds(request.principal),
      }),
    );
    const row = asRecord(responseData(response)) ?? asRecord(response);
    if (!row) return null;
    assertOwnerTenant([row], request.tenantId);
    return projectLprVisit(row, true, canReadFullPlate(request.principal, row));
  }

  async lprVisitHistory(request: MobileLprHistoryRequest) {
    await this.policy.assertCapability(request.tenantId, request.principal, 'lnpr');
    const scope = await this.resolveCameraScope(request, 'analytics.lnpr.read', true);
    if (scope.cameraIds.length === 0) return emptyList(request.query);
    const detailResponse = ownerObjectResponseSchema.parse(
      await this.clients.send<unknown>('lpr', OWNER_COMMANDS.lprVisit, {
        tenantId: request.tenantId,
        id: request.id,
        allowedCameraIds: scope.cameraIds,
        ...lprPermissionCameraIds(request.principal),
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
    await this.policy.assertCapability(request.tenantId, request.principal, 'lnpr');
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
      ...lprPermissionCameraIds(request.principal),
    });
    return boundedOwnerPage(response, request, (historyRow) =>
      projectLprVisit(historyRow, false, canReadFullPlate(request.principal, historyRow)),
    );
  }

  async lprTriage(request: MobileLprTriageRequest) {
    await this.policy.assertCapability(request.tenantId, request.principal, 'lnpr');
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
    await this.policy.assertAvailable(request.tenantId, request.principal);
    const scope = await this.resolveCameraScope(request, 'dashboard.snapshots.read', true);
    if (scope.cameraIds.length === 0) {
      const legacy = emptyDashboard(request.query, ['camera_scope_empty']);
      return {
        ...legacy,
        contractVersion: 'mobile.v1.p0',
        p0: p0Dashboard(legacy, request.tenantId),
      };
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
    // The site's own day is what the alert tile counts. `sites()` already exists
    // and hits topology, which this method calls anyway; a failure here degrades
    // to the device timezone rather than failing the dashboard. It must NOT be
    // caught here: swallowing it made allSettled report fulfilment, so the "today"
    // count was silently computed against the wrong day with no warning emitted.
    // Let it reject and mark it in `warnings` below.
    const sitesPromise = request.query.siteId ? this.sites(request) : Promise.resolve([]);

    const dashboardAlertsRequest = {
      ...request,
      query: { ...request.query, page: 1, limit: 20, order: 'occurredAt_desc' as const },
    };
    const dashboardRecordingsRequest = {
      ...request,
      query: { ...request.query, page: 1, limit: 5, order: 'startedAt_desc' as const },
    };
    const [snapshot, alerts, recordings, lpr, liveCameras, sites] = await Promise.allSettled([
      snapshotPromise,
      alertsAuthorized
        ? this.alertsForCameraIds(dashboardAlertsRequest, alertCameraIds)
        : Promise.resolve(emptyList(dashboardAlertsRequest.query)),
      recordingsAuthorized
        ? this.recordingsForCameraIds(dashboardRecordingsRequest, recordingCameraIds)
        : Promise.resolve(emptyList(dashboardRecordingsRequest.query)),
      lprPromise,
      liveCamerasPromise,
      sitesPromise,
    ]);

    // Owner camera predicates are authoritative, but dashboard composition also
    // filters returned rows locally. A stale or incorrectly normalized owner
    // response must never turn a selected-site dashboard into a cross-site read.
    const alertRows = settledRowsForCameraScope(alerts, alertCameraIds);
    const recordingRows = settledRowsForCameraScope(recordings, recordingCameraIds);
    const siteTimezone =
      sites.status === 'fulfilled'
        ? sites.value.find((site) => site.id === request.query.siteId)?.timezone
        : undefined;
    // "Today" belongs to the site, not to the server. Falls back to the device's
    // own timezone, then to UTC.
    const dayWindow = todayWindow(
      new Date(),
      resolveTimezone(siteTimezone, request.query.timezone),
    );
    const alertsTodayTotal = alertsAuthorized
      ? await this.alertsRaisedInWindow(request, alertCameraIds, dayWindow)
      : undefined;
    const recordingsTotal =
      recordingsAuthorized && recordings.status === 'fulfilled'
        ? ownerTotal(recordings.value)
        : undefined;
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
      settledWarning(sites, 'site_timezone_unavailable'),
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

    const legacy = {
      scope: {
        siteId: request.query.siteId ?? null,
        floorId: request.query.floorId ?? null,
        zoneId: request.query.zoneId ?? null,
      },
      activeAlerts: alertRows.filter(isActiveAlert).length,
      alertsTodayTotal,
      recordingsTotal,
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
    return {
      ...legacy,
      contractVersion: 'mobile.v1.p0',
      p0: p0Dashboard(legacy, request.tenantId),
    };
  }

  async analytics(request: MobileAnalyticsRequest) {
    await this.policy.assertAvailable(request.tenantId, request.principal);
    const scopeRequest: MobileListRequest = {
      ...request,
      query: { page: 1, limit: 100, siteId: request.query.siteId },
    };
    const scope = await this.resolveCameraScope(scopeRequest, 'analytics.kpis.read', true);
    const now = Date.now();
    const durationMs = analyticsWindowMs(request.query.window);
    const from = now - durationMs;
    const baseScope = {
      tenantId: request.tenantId,
      siteId: request.query.siteId ?? null,
      cameraIds: scope.cameraIds,
      window: request.query.window,
      from: new Date(from).toISOString(),
      to: new Date(now).toISOString(),
    };
    if (scope.cameraIds.length === 0) {
      const legacy = MobileV1AnalyticsResponseSchema.parse({
        generatedAt: new Date(now).toISOString(),
        scope: baseScope,
        sections: Object.fromEntries(
          ['overview', 'alerts', 'cameras', 'occupancy', 'lpr'].map((key) => [
            key,
            unavailableAnalyticsSection('camera_scope_empty'),
          ]),
        ),
      });
      return legacy;
    }

    const analyticsCameraIds = cameraIdsForPermissionInResolvedScope(
      request.principal,
      'analytics.kpis.read',
      scope.rows,
    );
    const alertCameraIds = cameraIdsForPermissionInResolvedScope(
      request.principal,
      'alerts.alerts.read',
      scope.rows,
    );
    const lprCameraIds = cameraIdsForPermissionInResolvedScope(
      request.principal,
      'analytics.lnpr.read',
      scope.rows,
    );
    const alertAuthorized = hasPrincipalPermission(request.principal, 'alerts.alerts.read');
    const lprAuthorized = hasPrincipalPermission(request.principal, 'analytics.lnpr.read');
    const lprEnabled = this.policy.capabilityEnabled('lnpr');
    const analyticsPayload = {
      tenantId: request.tenantId,
      siteId: request.query.siteId,
      allowedCameraIds: analyticsCameraIds,
      authContext: authContext(request.principal, 'analytics.kpis.read', request.sourceIp),
    };
    const [kpis, trends, floorTraffic, liveCameras, alertStats, lprSummary] =
      await Promise.allSettled([
        this.clients.send<unknown>('analytics', OWNER_COMMANDS.analyticsKpis, analyticsPayload),
        this.clients.send<unknown>('analytics', OWNER_COMMANDS.analyticsTrends, {
          ...analyticsPayload,
          range: analyticsOwnerRange(request.query.window),
        }),
        this.clients.send<unknown>(
          'analytics',
          OWNER_COMMANDS.analyticsFloorTraffic,
          analyticsPayload,
        ),
        this.clients.send<unknown>('analytics', OWNER_COMMANDS.liveCameras, analyticsPayload),
        alertAuthorized && alertCameraIds.length > 0
          ? this.clients.send<unknown>('alerts', OWNER_COMMANDS.alertStats, {
              tenantId: request.tenantId,
              cameraIds: alertCameraIds,
              severity: 'all',
              from,
              to: now,
            })
          : Promise.reject(new Error('alerts_forbidden')),
        lprEnabled && lprAuthorized && lprCameraIds.length > 0
          ? this.clients.send<unknown>('lpr', OWNER_COMMANDS.lprSummary, {
              tenantId: request.tenantId,
              from: new Date(from).toISOString(),
              to: new Date(now).toISOString(),
              allowedCameraIds: lprCameraIds,
            })
          : Promise.reject(new Error(lprEnabled ? 'lpr_forbidden' : 'lpr_disabled')),
      ]);

    // `analytics.kpis.currentOccupancy` has no scope or calculation meaning. It
    // can be an area reading, a crossing delta, or a site estimate depending on
    // the legacy producer. The typed operator-facts route owns people counts;
    // the mobile compatibility response must not relabel this ambiguous value
    // as a trustworthy occupancy figure.
    const kpiMetrics = settledMetrics(kpis, ['totalVisitors', 'avgDwellMinutes', 'activeZones']);
    const trendPoints = settledAnalyticsPoints(trends);
    const trafficBuckets = settledTrafficBuckets(floorTraffic);
    const cameras =
      liveCameras.status === 'fulfilled'
        ? authorizedLiveCameraRows(liveCameras.value, request.tenantId, analyticsCameraIds)
            .map(projectCamera)
            .filter((camera): camera is ProjectedCamera & { id: string } => Boolean(camera.id))
            .map((camera) => ({
              id: camera.id,
              name: camera.name,
              status: camera.status,
              siteId: camera.siteId,
              floorId: camera.floorId,
              zoneId: camera.zoneId,
              updatedAt: camera.updatedAt,
            }))
            .slice(0, 100)
        : [];
    const alertSection =
      alertStats.status === 'fulfilled'
        ? analyticsAlertSection(alertStats.value, request.tenantId)
        : unavailableAnalyticsSection(alertAuthorized ? 'owner_unavailable' : 'forbidden');
    const lprSection =
      lprSummary.status === 'fulfilled'
        ? analyticsLprSection(lprSummary.value, request.tenantId)
        : unavailableAnalyticsSection(
            !lprEnabled ? 'disabled' : lprAuthorized ? 'owner_unavailable' : 'forbidden',
          );

    const legacy = MobileV1AnalyticsResponseSchema.parse({
      generatedAt: new Date(now).toISOString(),
      scope: baseScope,
      sections: {
        overview: analyticsSectionFromSettled([kpis, trends], {
          metrics: kpiMetrics,
          points: trendPoints,
        }),
        alerts: alertSection,
        cameras: analyticsSectionFromSettled([liveCameras], { cameras }),
        occupancy: analyticsSectionFromSettled([kpis, trends, floorTraffic], {
          metrics: kpiMetrics.filter((metric) =>
            ['avgDwellMinutes', 'activeZones'].includes(metric.key),
          ),
          points: trendPoints,
          buckets: trafficBuckets,
        }),
        lpr: lprSection,
      },
    });
    return legacy;
  }

  ingestNotification(request: MobileNotificationIngestRequest) {
    return this.notificationInbox.ingest(request.tenantId, request.event);
  }

  async listNotifications(request: MobileNotificationsListRequest) {
    await this.assertNotificationAccess(request.tenantId, request.principal);
    const page = await this.notificationInbox.list(
      notificationScope(request.tenantId, request.principal),
      request.query,
    );
    const legacy = page.rows.filter(row => row.type !== 'report-delivery' && row.testReplay === undefined);
    const replayUnavailable = new Set(legacy.map(row => row.id));
    if (legacy.length) {
      try {
        const response = await this.clients.send<unknown>('alerts', OWNER_COMMANDS.alerts, {
          tenantId: request.tenantId, query: {
            alertIds: legacy.map(row => row.resource.resourceId),
            cameraIds: notificationScope(request.tenantId, request.principal).allowedCameraIds,
            page: 1, limit: 100,
          },
        });
        const current = responseRows(response, request.tenantId);
        for (const row of legacy) {
          const event = current.find(value => stringField(value, 'id', '_id', 'alertId') === row.resource.resourceId && stringField(value, 'cameraId') === row.scope.cameraId);
          if (!event) continue;
          row.testReplay = isTestReplay(event);
          row.alertType = stringField(event, 'type', 'typeKey') ?? row.alertType;
          replayUnavailable.delete(row.id);
        }
      } catch {
        // The response explicitly signals unavailable replay context for legacy rows.
      }
    }
    const labels = await this.withConfiguredAlertLabels(request.tenantId, page.rows.map(row => ({
      ...row.scope, typeKey: row.alertType, typeLabel: row.typeLabel,
    })));
    return { ...page, rows: page.rows.map((row, index) => row.type === 'report-delivery' ? row : {
      ...row, typeLabel: labels[index].typeLabel, replayContextUnavailable: replayUnavailable.has(row.id),
      title: withTestReplay(resolveAlertDisplayLabel({ key: row.alertType, configuredLabel: labels[index].typeLabel }), row.testReplay === true),
    }) };

  }

  async markNotificationsRead(request: MobileNotificationsReadRequest) {
    await this.assertNotificationAccess(request.tenantId, request.principal);
    return this.notificationInbox.markRead(
      notificationScope(request.tenantId, request.principal),
      request.notificationIds,
    );
  }

  async markAllNotificationsRead(request: MobileNotificationsReadAllRequest) {
    await this.assertNotificationAccess(request.tenantId, request.principal);
    return this.notificationInbox.markAllRead(
      notificationScope(request.tenantId, request.principal),
      request.cutoff,
    );
  }

  async resolveNotification(request: MobileNotificationResolveRequest) {
    await this.assertNotificationAccess(request.tenantId, request.principal);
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
    const [labelled] = await this.withConfiguredAlertLabels(request.tenantId, [{
      ...notification.scope, typeKey: stringField(row, 'type', 'typeKey') ?? notification.alertType, typeLabel: notification.typeLabel,
    }]);
    return {
      notification: { ...notification, typeLabel: labelled.typeLabel, testReplay: isTestReplay(row),
        title: withTestReplay(resolveAlertDisplayLabel({ key: labelled.typeKey, configuredLabel: labelled.typeLabel }), isTestReplay(row)) },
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

  private async assertNotificationAccess(tenantId: string, principal: MobilePrincipal) {
    await this.policy.assertAvailable(tenantId, principal);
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
    await this.policy.assertCapability(request.tenantId, request.principal, 'push');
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
    await this.policy.assertCapability(request.tenantId, request.principal, 'push');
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
    await this.policy.assertCapability(request.tenantId, request.principal, 'push');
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

  // Camera rows here enrich alert presentation only; a scope-resolution
  // failure degrades to id-only display instead of failing the read.
  private async resolvePresentationCameraRows(
    request: MobileListRequest | MobileLprListRequest | MobileAlertsRequest,
    permissionId: string,
  ): Promise<Record<string, unknown>[]> {
    try {
      return (await this.resolveCameraScope(request, permissionId, true)).rows;
    } catch {
      this.logger.warn(`alert camera presentation context degraded tenant=${request.tenantId}`);
      return [];
    }
  }
}

function authorizedLiveCameraRows(response: unknown, tenantId: string, allowedCameraIds: string[]) {
  const allowed = cameraSet(allowedCameraIds);
  const data = responseData(response);
  const rows = Array.isArray(data)
    ? data.map(asRecord).filter((row): row is Record<string, unknown> => Boolean(row))
    : responseRows(response, tenantId);
  // Analytics live.cameras is already tenant-bound by its internal request but
  // its canonical row shape does not repeat tenantId. Preserve fail-closed
  // behavior whenever an owner does provide an explicit tenant discriminator.
  assertOwnerTenant(
    rows.filter((row) => stringField(row, 'tenantId') !== undefined),
    tenantId,
  );
  return rows.filter((row) =>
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

/**
 * The four per-permission camera allowlists every LPR owner call must carry, so the owner
 * can decide what of a visit this principal may see. `restrictTo`, when given, narrows each
 * list to the already-resolved scope — pass it wherever the caller resolved a camera scope
 * first, omit it where the owner is given the unnarrowed permission lists.
 */
function lprPermissionCameraIds(principal: MobilePrincipal, restrictTo?: string[]) {
  const forPermission = (permissionId: string) => {
    const ids = cameraIdsForPermission(principal, permissionId);
    return restrictTo ? ids.filter((cameraId) => restrictTo.includes(cameraId)) : ids;
  };
  return {
    allowedWatchlistCameraIds: forPermission('watchlist.matches.read'),
    allowedVisitorLogCameraIds: forPermission('lpr.visits.annotate'),
    allowedAlertCameraIds: forPermission('alerts.alerts.read'),
    allowedRecordingCameraIds: forPermission('recording.files.read'),
  };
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

// Returned without asking the owner anything, so the zero is not a count.
// Unmarked, it claims "we looked and there is none" - which the phone renders
// as "no recordings for this camera yet" for a business whose camera scope
// simply failed to resolve. Same reasoning as emptyAlertsList below.
//
// The marker rides on p0State because that is one of the few meta fields the
// gateway forwards to the device (see pageMeta in mobile-read.controller.ts);
// any other key would be dropped in transit and mark nothing.
function emptyList(query: MobileListQuery) {
  return {
    rows: [],
    meta: {
      page: query.page,
      limit: query.limit,
      total: 0,
      p0State: {
        availability: 'unavailable' as const,
        completeness: 'unavailable' as const,
        sourceCount: 0,
        projectedCount: 0,
        rejectedCount: 0,
        reasonCode: 'owner_not_queried',
      },
    },
  };
}

function alertStatsPayload(request: MobileAlertsRequest, cameraIds: string[], view?: 'incidents' | 'detections') {
  return {
    tenantId: request.tenantId,
    cameraIds,
    ...(view ? { view } : {}),
    // Severity cards describe the scope while the list applies the selected severity.
    severity: view ? request.query.severity : 'all',
    status: request.query.status,
    type: request.query.type,
    category: request.query.category,
    floorId: request.query.floorId,
    zoneId: request.query.zoneId,
    query: request.query.search,
    searchTypeAliases: request.query.searchTypeAliases,
    from: request.query.from,
    to: request.query.to,
  };
}

function emptyAlertsList(query: MobileAlertsRequest['query']) {
  const now = Date.now();
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const aggregate: MobileV1RawAlertAggregate = {
    total: 0,
    byStatus: [],
    bySeverity: [],
    byCategory: [],
    from: query.from ?? startOfToday.getTime(),
    to: query.to ?? now,
    generatedAt: new Date(now).toISOString(),
    // No camera scope resolved, so nothing was counted. 'complete' here would
    // claim "we counted everything and the answer is none" - the client must be
    // able to tell an empty world from an unmeasured one.
    completeness: 'unavailable',
  };
  return {
    rows: [],
    meta: { page: query.page, limit: query.limit, total: 0, aggregate },
  };
}

// Grouped incident totals must arrive certified by the Alerts owner. A raw
// aggregate lacks these literals and is rejected, even if its numeric total is
// plausible. In particular, openTotal is the owner's grouped incident count.
function projectGroupedIncidentAggregate(value: unknown, request: MobileAlertAggregateRequest): MobileV1AlertAggregate {
  const row = asRecord(responseData(value)) ?? asRecord(value) ?? {};
  assertOwnerTenant([row], request.tenantId);
  const parsed = ownerGroupedIncidentAggregateResponseSchema.parse(row);
  if (parsed.from !== request.query.from || parsed.to !== request.query.to) {
    throw new RpcException({ statusCode: 502, message: 'mobile_owner_aggregate_window_mismatch' });
  }
  return {
    total: parsed.total,
    metric: parsed.metric,
    timeBasis: parsed.timeBasis,
    ...(parsed.detectionTotal === undefined ? {} : { detectionTotal: parsed.detectionTotal }),
    ...(parsed.openTotal === undefined ? {} : { openTotal: parsed.openTotal }),
    from: parsed.from,
    to: parsed.to,
    generatedAt: parsed.generatedAt,
    completeness: parsed.completeness,
  };
}

// Typed against the wire contract the gateway strict-parses, so a producer-side
// field the contract does not carry fails here rather than at the gateway.
function projectAlertAggregate(value: unknown, tenantId: string): MobileV1RawAlertAggregate {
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
    // Absent when the owner does not emit the facet. Stays absent rather than
    // becoming an empty array, so the client can tell "no breakdown available"
    // from "the breakdown is empty".
    ...(parsed.byType
      ? {
          byType: parsed.byType.map((bucket) => ({
            type: stringField(bucket, 'type') ?? 'unknown',
            count: bucket.count,
          })),
        }
      : {}),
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

function withAlertCamera(
  row: ProjectedAlert,
  cameraRows: Record<string, unknown>[],
): ProjectedAlert {
  if (!row.cameraId) return row;
  const normalized = row.cameraId.toLowerCase();
  const camera = cameraRows
    .map(projectCamera)
    .find((candidate) =>
      [candidate.id, candidate.cameraId].some((identity) => identity?.toLowerCase() === normalized),
    );
  if (!camera?.id) return row;
  return {
    ...row,
    cameraResourceId: camera.id,
    cameraName: row.cameraName ?? camera.name,
    siteId: row.siteId ?? camera.siteId,
    siteName: row.siteName ?? camera.siteName,
    floorId: row.floorId ?? camera.floorId,
    floorName: row.floorName ?? camera.floorName,
    zoneId: row.zoneId ?? camera.zoneId,
    zoneName: row.zoneName ?? camera.zoneName,
  };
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

// The owner's own count for the page it just returned. Absent or non-numeric
// means the owner did not state a total — which is not the same as zero.
function ownerTotal(value: unknown): number | undefined {
  const total = asRecord(asRecord(value)?.meta)?.total;
  return typeof total === 'number' && Number.isFinite(total) ? total : undefined;
}

function unique(values: string[]) {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

function analyticsWindowMs(window: MobileAnalyticsRequest['query']['window']) {
  return window === '24h' ? 86_400_000 : window === '7d' ? 604_800_000 : 2_592_000_000;
}

function analyticsOwnerRange(window: MobileAnalyticsRequest['query']['window']) {
  return window === '24h' ? 'day' : window === '7d' ? 'week' : 'month';
}

function unavailableAnalyticsSection(reason: string) {
  return {
    status: 'unavailable' as const,
    reason,
    metrics: [],
    points: [],
    buckets: [],
    cameras: [],
  };
}

function analyticsSectionFromSettled(
  results: PromiseSettledResult<unknown>[],
  data: {
    metrics?: Array<{ key: string; value: number | string; unit?: string }>;
    points?: Array<{ key: string | number; values: Record<string, number> }>;
    buckets?: Array<{ key: string; value: number; category?: string }>;
    cameras?: Array<ReturnType<typeof projectCamera> & { id: string }>;
  },
) {
  const available = results.filter((result) => result.status === 'fulfilled').length;
  return {
    status:
      available === results.length
        ? ('available' as const)
        : available > 0
          ? ('partial' as const)
          : ('unavailable' as const),
    ...(available < results.length ? { reason: 'owner_unavailable' } : {}),
    metrics: data.metrics ?? [],
    points: data.points ?? [],
    buckets: data.buckets ?? [],
    cameras: data.cameras ?? [],
  };
}

function settledMetrics(
  result: PromiseSettledResult<unknown>,
  keys: string[],
): Array<{ key: string; value: number | string }> {
  if (result.status !== 'fulfilled') return [];
  const row = asRecord(responseData(result.value)) ?? asRecord(result.value);
  if (!row) return [];
  const metrics: Array<{ key: string; value: number | string }> = [];
  for (const key of keys) {
    const value = row[key];
    if (typeof value === 'number' && Number.isFinite(value)) metrics.push({ key, value });
    if (typeof value === 'string' && value.trim()) {
      metrics.push({ key, value: value.trim().slice(0, 160) });
    }
  }
  return metrics;
}

function settledAnalyticsPoints(result: PromiseSettledResult<unknown>) {
  if (result.status !== 'fulfilled') return [];
  const rows = Array.isArray(responseData(result.value)) ? responseData(result.value) : [];
  return (rows as unknown[])
    .map(asRecord)
    .filter((row): row is Record<string, unknown> => Boolean(row))
    .slice(0, 366)
    .flatMap((row, index) => {
      const rawKey = row._id;
      const key =
        typeof rawKey === 'string' || (typeof rawKey === 'number' && Number.isFinite(rawKey))
          ? rawKey
          : index;
      const values = Object.fromEntries(
        Object.entries(row)
          .filter(
            ([field, value]) =>
              field !== '_id' && typeof value === 'number' && Number.isFinite(value),
          )
          .slice(0, 8) as Array<[string, number]>,
      );
      return Object.keys(values).length > 0 ? [{ key, values }] : [];
    });
}

function settledTrafficBuckets(result: PromiseSettledResult<unknown>) {
  if (result.status !== 'fulfilled') return [];
  const rows = Array.isArray(responseData(result.value)) ? responseData(result.value) : [];
  return (rows as unknown[])
    .map(asRecord)
    .filter((row): row is Record<string, unknown> => Boolean(row))
    .slice(0, 100)
    .flatMap((row) => {
      const key = stringField(row, '_id', 'agentId', 'floorId');
      const value = row.totalIn;
      return key && typeof value === 'number' && Number.isFinite(value)
        ? [{ key, value, category: 'floor' }]
        : [];
    });
}

function analyticsAlertSection(value: unknown, tenantId: string) {
  const row = asRecord(responseData(value)) ?? asRecord(value) ?? {};
  assertOwnerTenant([row], tenantId);
  const parsed = ownerAlertAggregateResponseSchema.parse(row);
  return {
    status: 'available' as const,
    metrics: [{ key: 'total', value: parsed.total }],
    points: [],
    buckets: [
      ...parsed.byStatus.map((item) => ({
        key: item.status,
        value: item.count,
        category: 'status',
      })),
      ...parsed.bySeverity.map((item) => ({
        key: item.severity,
        value: item.count,
        category: 'severity',
      })),
      ...parsed.byCategory.map((item) => ({
        key: item.category,
        value: item.count,
        category: 'category',
      })),
    ].slice(0, 100),
    cameras: [],
  };
}

function analyticsLprSection(value: unknown, tenantId: string) {
  const row = asRecord(responseData(value)) ?? asRecord(value) ?? {};
  assertOwnerTenant([row], tenantId);
  return {
    status: 'available' as const,
    metrics: numericMetrics(row, [
      'totalVisits',
      'uniqueVehicles',
      'monitoredHits',
      'restrictedHits',
      'averageDwellMinutes',
    ]),
    points: [],
    buckets: [],
    cameras: [],
  };
}

function numericMetrics(row: Record<string, unknown>, keys: string[]) {
  const metrics: Array<{ key: string; value: number }> = [];
  for (const key of keys) {
    const value = row[key];
    if (typeof value === 'number' && Number.isFinite(value)) metrics.push({ key, value });
  }
  return metrics;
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

function projectP0Rows<TInput, TOutput>(rows: TInput[], project: (row: TInput) => TOutput) {
  const projected: TOutput[] = [];
  let rejectedCount = 0;
  for (const row of rows) {
    try {
      projected.push(project(row));
    } catch {
      rejectedCount += 1;
    }
  }
  const completeness =
    rejectedCount === 0 ? 'complete' : projected.length === 0 ? 'unavailable' : 'partial';
  const availability =
    rejectedCount === 0
      ? projected.length === 0
        ? 'empty'
        : 'available'
      : projected.length === 0
        ? 'unavailable'
        : 'partial';
  return {
    rows: projected,
    state: {
      availability,
      completeness,
      sourceCount: rows.length,
      projectedCount: projected.length,
      rejectedCount,
      ...(rejectedCount > 0 ? { reasonCode: 'owner_contract_incomplete' } : {}),
    },
  };
}
function p0Object<T>(
  project: () => T,
):
  | { p0: T }
  | { p0State: { availability: 'unavailable'; reasonCode: 'owner_contract_incomplete' } } {
  try {
    return { p0: project() };
  } catch {
    return { p0State: { availability: 'unavailable', reasonCode: 'owner_contract_incomplete' } };
  }
}
type P0DashboardSource = {
  scope: { siteId: string | null };
  activeAlerts: number;
  // Everything raised at this scope since local midnight, handled or not.
  // Undefined only when the count could not be obtained; zero is an answer.
  alertsTodayTotal?: number;
  // The recordings owner's own total for the current scope.
  recordingsTotal?: number;
  health: { complete: boolean };
  sections: { alerts: string; recordings: string };
  cameras: { total: number; online: number; needsAttention: number };
  recentIncidents: unknown[];
  recentRecordings: unknown[];
};

function p0Dashboard(legacy: P0DashboardSource, tenantId: string) {
  const totalCameras = legacy.cameras.total;
  const onlineCameras = legacy.cameras.online;
  const needsAttention = legacy.cameras.needsAttention;
  const alertsAvailable = legacy.sections.alerts === 'available';
  // A domain the account may not read has no total to report, and saying "0"
  // would claim there is nothing rather than that it may not be seen.
  const alertsDenied = legacy.sections.alerts === 'forbidden';
  const recordingsDenied = legacy.sections.recordings === 'forbidden';
  const activeIncidents = alertsAvailable ? legacy.activeAlerts : undefined;
  const complete = legacy.health.complete;
  const generatedAt = new Date().toISOString();
  const section = (
    availability:
      | 'available'
      | 'empty'
      | 'partial'
      | 'unavailable'
      | 'unsupported'
      | 'denied'
      | 'stale',
    returned: number,
    total?: number,
    reasonCode?: string,
    completeness: 'complete' | 'partial' | 'unavailable' = total === undefined
      ? 'partial'
      : 'complete',
  ) => ({
    availability,
    completeness,
    returned,
    displayed: returned,
    ...(total !== undefined ? { total } : {}),
    freshness: p0Freshness(completeness, reasonCode, generatedAt),
  });
  return MobileDashboardResponseSchema.parse({
    contractVersion: 'mobile.v1.p0',
    generatedAt,
    scope: { tenantId, siteId: legacy.scope.siteId ?? undefined },
    cameras: section(
      complete ? (totalCameras === 0 ? 'empty' : 'available') : 'unavailable',
      totalCameras,
      totalCameras,
      complete ? undefined : 'owner_unavailable',
      complete ? 'complete' : 'unavailable',
    ),
    // `returned` is clamped to `total`: the recent-incidents preview is
    // unwindowed, so on a quiet day it can hold yesterday's rows while today's
    // total is legitimately zero, and a section claiming `returned: 5, total: 0`
    // would fail the contract's own arithmetic.
    alerts: section(
      alertsDenied
        ? 'denied'
        : legacy.alertsTodayTotal === undefined
          ? 'unavailable'
          : legacy.alertsTodayTotal === 0
            ? 'empty'
            : 'available',
      legacy.alertsTodayTotal === undefined
        ? legacy.recentIncidents.length
        : Math.min(legacy.recentIncidents.length, legacy.alertsTodayTotal),
      legacy.alertsTodayTotal,
      legacy.alertsTodayTotal === undefined
        ? alertsDenied
          ? 'permission_denied'
          : 'owner_unavailable'
        : undefined,
      legacy.alertsTodayTotal === undefined ? 'unavailable' : 'complete',
    ),
    recordings: section(
      recordingsDenied
        ? 'denied'
        : legacy.recordingsTotal === undefined
          ? 'unavailable'
          : legacy.recordingsTotal === 0
            ? 'empty'
            : 'available',
      legacy.recordingsTotal === undefined
        ? legacy.recentRecordings.length
        : Math.min(legacy.recentRecordings.length, legacy.recordingsTotal),
      legacy.recordingsTotal,
      legacy.recordingsTotal === undefined
        ? recordingsDenied
          ? 'permission_denied'
          : 'owner_unavailable'
        : undefined,
      legacy.recordingsTotal === undefined ? 'unavailable' : 'complete',
    ),
    onlineCameras: section(
      complete && onlineCameras === 0 ? 'empty' : complete ? 'available' : 'unavailable',
      0,
      complete ? onlineCameras : undefined,
      complete ? undefined : 'owner_unavailable',
      complete ? 'complete' : 'unavailable',
    ),
    needsAttention: section(
      complete && needsAttention === 0 ? 'empty' : complete ? 'available' : 'unavailable',
      0,
      complete ? needsAttention : undefined,
      complete ? undefined : 'owner_unavailable',
      complete ? 'complete' : 'unavailable',
    ),
    incidents: section(
      activeIncidents === 0 ? 'empty' : activeIncidents !== undefined ? 'available' : 'unavailable',
      activeIncidents === undefined ? 0 : Math.min(legacy.recentIncidents.length, activeIncidents),
      activeIncidents,
      activeIncidents === undefined ? 'owner_unavailable' : undefined,
      activeIncidents === undefined ? 'unavailable' : 'complete',
    ),
  });
}
function p0Freshness(
  completeness: 'complete' | 'partial' | 'unavailable',
  reasonCode?: string,
  generatedAt = new Date().toISOString(),
) {
  return {
    generatedAt,
    completeness,
    ...(reasonCode ? { reasonCode } : {}),
  };
}

function p0Identity(row: ProjectedCamera) {
  if (!row.id) throw invalidP0OwnerContract();
  if (row.cameraId === row.id) throw invalidP0OwnerContract();
  return {
    resourceId: row.id,
    cameraId: row.cameraId,
    siteId: row.siteId,
    floorId: row.floorId,
    zoneId: row.zoneId,
    agentId: row.agentId,
  };
}

type P0LocationSource = {
  name?: string;
  cameraName?: string;
  siteName?: string;
  floorName?: string;
  zoneName?: string;
};

function p0Location(row: P0LocationSource) {
  const cameraName = row.cameraName ?? row.name;
  if (!cameraName) throw invalidP0OwnerContract();
  return {
    cameraName,
    siteName: row.siteName,
    floorName: row.floorName,
    zoneName: row.zoneName,
  };
}

function p0Capabilities(row: ProjectedCamera) {
  const live = row.capabilities?.live ?? row.status === 'online';
  return {
    live,
    qualitySelection: row.capabilities?.qualitySelection ?? live,
    snapshot: row.capabilities?.snapshot ?? false,
    recordings: row.capabilities?.recordings ?? false,
    audio: row.capabilities?.audio ?? false,
    diagnostics: row.capabilities?.diagnostics ?? false,
    reboot: row.capabilities?.reboot ?? false,
  };
}

function p0CameraSummary(row: ProjectedCamera, tenantId: string) {
  if (row.tenantId && row.tenantId !== tenantId) throw invalidP0OwnerContract();
  const registrationStatus =
    row.registrationStatus === 'registered' || row.registrationStatus === 'unregistered'
      ? row.registrationStatus
      : 'unknown';
  const healthAvailability =
    row.healthAvailability === 'available' || row.healthAvailability === 'partial'
      ? row.healthAvailability
      : 'unavailable';
  const storageHealth =
    row.storageHealth === 'healthy' ||
    row.storageHealth === 'warning' ||
    row.storageHealth === 'failed'
      ? row.storageHealth
      : 'unknown';
  return MobileCameraSummarySchema.parse({
    identity: p0Identity(row),
    location: p0Location(row),
    state: {
      registrationStatus,
      agentConnection:
        row.status === 'online' ? 'online' : row.status === 'offline' ? 'offline' : 'unknown',
      sourceAvailability:
        row.status === 'online'
          ? 'available'
          : row.status === 'offline'
            ? 'unavailable'
            : 'unknown',
      currentPlayback:
        row.status === 'online' ? 'idle' : row.status === 'offline' ? 'offline' : 'unavailable',
      healthAvailability,
      storageHealth,
      firmwareVersion: row.firmwareVersion,
    },
    capabilities: p0Capabilities(row),
    freshness: p0Freshness('complete'),
  });
}

function p0AlertListItem(row: ProjectedAlert, tenantId: string) {
  if (row.tenantId && row.tenantId !== tenantId) throw invalidP0OwnerContract();
  if (!row.id || !row.cameraResourceId || !row.occurredAt) throw invalidP0OwnerContract();
  const severity = ['info', 'low', 'medium', 'high', 'critical'].includes(row.severity)
    ? row.severity
    : 'info';
  const status = ['ack', 'acknowledged'].includes(row.status)
    ? 'acknowledged'
    : ['resolved', 'closed'].includes(row.status)
      ? 'resolved'
      : 'open';
  const category = row.category ?? row.title ?? 'operational';
  const title = withTestReplay(resolveAlertDisplayLabel({ key: row.typeKey, configuredLabel: row.typeLabel }), row.testReplay === true);
  return MobileAlertListItemSchema.parse({
    alertId: row.id,
    camera: {
      resourceId: row.cameraResourceId,
      ...(row.cameraId && row.cameraId !== row.cameraResourceId ? { cameraId: row.cameraId } : {}),
      siteId: row.siteId,
      floorId: row.floorId,
      zoneId: row.zoneId,
    },
    location: p0Location(row),
    title,
    typeLabel: row.typeLabel,
    testReplay: row.testReplay,
    severity,
    status,
    category: operatorTerm(category),
    occurredAt: row.occurredAt,
    evidence: {
      state: row.hasPreview || row.hasClip ? 'available' : 'missing',
      availability: row.hasPreview || row.hasClip ? 'available' : 'empty',
      hasStill: row.hasPreview,
      hasClip: row.hasClip,
      ...(row.hasPreview
        ? { previewPath: `/api/mobile/v1/alerts/${encodeURIComponent(row.id)}/preview` }
        : {}),
      ...(row.hasClip
        ? { clipPath: `/api/mobile/v1/alerts/${encodeURIComponent(row.id)}/clip` }
        : {}),
    },
  });
}

function p0AlertDetail(row: ProjectedAlert, tenantId: string, alertId: string) {
  const identified = row.id ? row : { ...row, id: alertId };
  return MobileAlertDetailSchema.parse({
    ...p0AlertListItem(identified, tenantId),
    description: row.description,
    recordingId: row.recordingId,
  });
}

function p0RecordingSummary(row: ProjectedRecording) {
  const recordingId = row.id;
  const cameraId = row.cameraId;
  const cameraResourceId = row.cameraResourceId;
  const startedAt = row.startedAt;
  if (!recordingId || !cameraResourceId || !startedAt || !row.cameraName) {
    throw invalidP0OwnerContract();
  }
  return MobileRecordingSummarySchema.parse({
    recordingId,
    camera: {
      resourceId: cameraResourceId,
      ...(cameraId && cameraId !== cameraResourceId ? { cameraId } : {}),
      siteId: row.siteId,
      floorId: row.floorId,
      zoneId: row.zoneId,
    },
    location: {
      cameraName: row.cameraName,
      siteName: row.siteName,
      floorName: row.floorName,
      zoneName: row.zoneName,
    },
    startedAt,
    endedAt: row.endedAt,
    availability: row.hasClip ? 'available' : 'empty',
    freshness: p0Freshness('complete'),
    ...(row.hasClip
      ? { thumbnailPath: `/api/mobile/v1/recordings/${encodeURIComponent(recordingId)}/thumbnail` }
      : {}),
  });
}
function p0RecordingDetail(row: ProjectedRecording, recordingId: string) {
  const summary = p0RecordingSummary({ ...row, id: row.id ?? recordingId });
  return MobileRecordingDetailSchema.parse({
    ...summary,
    ...(row.hasClip
      ? { clipPath: `/api/mobile/v1/recordings/${encodeURIComponent(recordingId)}/clip` }
      : {}),
    relationship: {
      cameraResourceId: summary.camera.resourceId,
      relation: row.alertId ? 'alert_evidence' : 'none',
      ...(row.alertId ? { alertId: row.alertId } : {}),
    },
  });
}

function invalidP0OwnerContract() {
  return new RpcException({ statusCode: 502, message: 'mobile_p0_owner_contract_invalid' });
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
