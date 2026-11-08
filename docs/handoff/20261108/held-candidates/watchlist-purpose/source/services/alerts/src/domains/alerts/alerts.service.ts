import { AlertMediaV2Owner } from '../../services/alert-media-v2.owner';
import type { AlertMediaIssuance } from '../../models/alert-media-issuance.model';
import {AlertIngestCameraPreflightRequestSchema,AlertIngestRequestSchema} from '@veyviz/contracts/dist/alert-ingest-camera-admission-v1';
import {ruleEpisodeHash} from '../../dto/rule-episode.dto';
import { ManualIncidentService } from '../../manual-incident/manual-incident.service';
import {ConfiguredActionCommandSchema} from '@veyviz/contracts/dist/measurement-configured-action-v1';
import {ConfiguredActionIntake} from '../../notification-decisions/configured-action-intake';
import {PreparedPolicyOperation} from '../../notification-decisions/prepared-policy-operation';
import {RuleActionableStatusV1Schema} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import { AlertsLedgerFactsService } from '../../services/alerts-ledger-facts.service';
import {AlertsWorkCurrentProjection} from '../../notification-decisions/alerts-work-current-projection';
import {RuntimeConfigInstallSchema} from '@veyviz/contracts/dist/runtime-config-projection-intent-v1';
import { MeasurementRuleCountsService } from '../../measurement-rule-counts/measurement-rule-counts.service';
import { RuleMilestoneV1Schema } from '@veyviz/contracts/dist/rule-milestone-v1';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { z } from 'zod';
import {
  RuleEpisodeOpenSchema,
  RuleEpisodeObserveSchema,
  RuleEpisodeCloseSchema,
} from '../../dto/rule-episode.dto';
import type { TenantPurgeRequest, TenantPurgeResult } from '@veyviz/contracts';
import type { AlertsDailyHistoryRequest } from '@veyviz/contracts/dist/alerts-incident-history';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules â€” roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { normalizeRecipientContact } from '@veyviz/shared/dist/domain/notification-recipient';
import { AppService, type IncidentAnalyticsQuery } from '../../app.service';
import { AlertIngestInput } from '../../dto/media.dto';
import { AlertEntity } from '../../models/alert.model';
import { AlertTypeEntity } from '../../models/alert-type.model';
import {
  AlertTypeDefaultsCategory,
  AlertTypesService,
} from '../../services/alert-types.service';
import { AlertTaxonomyMaintenanceService } from '../../services/alert-taxonomy-maintenance.service';
import { NotificationRoutingService } from '../../services/notification-routing.service';
import { DeliveryOutboxService } from '../../services/delivery-outbox.service';
import { verifyProviderDeliveryCallbackV1 } from '../../services/provider-delivery-callback-v1';
import { AlertsMediaOwnerService } from '../../services/media-owner.service';
import {
  requireInternalServiceToken,
  requireMobileNotificationSubscriber,
  type InternalMessage,
} from '../internal-auth';
import { sanitizeObjectKey } from '../../utils/storage';
import { AlertsOutboxStore } from '../../workflow/alerts-outbox.store';
import { AlertsIncidentChangesService } from '../../services/alerts-incident-changes.service';
import { AlertsTriageService } from '../../services/alerts-triage.service';
import { AlertsPreferencesService } from '../../services/alerts-preferences.service';
import { AlertsWorkspaceStore } from '../../services/alerts-workspace.store';
import { RESPONSE_POLICY_MODEL } from '../../response-policy/response-policy.store';
import {
  AlertWorkspaceQueryFields, AlertTriageRequestSchema, AlertPreferencesPatchSchema,
  type AlertPreferencesPatch, type AlertTriageRequest,
} from '@veyviz/contracts/dist/alerts-workspace';

type ListAlertsMessage = InternalMessage & {
  requestId?: string;
  query: {
    page: number;
    limit: number;
    alertId?: string;
    alertIds?: string[];
    cameraId?: string;
    cameraIds?: string[];
    type?: string;
    severity?: string;
    tag?: string;
    status?: string;
    category?: string;
    floorId?: string;
    zoneId?: string;
    query?: string;
    searchTypeAliases?: string[];
    order?: 'occurredAt_desc' | 'occurredAt_asc';
    from?: number;
    to?: number;
    view?: 'events' | 'incidents';
    projection?: 'summary';
    timeBasis?: 'last_seen' | 'detection_event_time';
    siteId?: string;
    pagination?: 'cursor';
    cursor?: string;
    triageStatus?: 'new' | 'acknowledged' | 'resolved';
    topologyKind?: 'site' | 'floor' | 'zone' | 'camera';
    topologyId?: string;
    topologyUnassigned?: boolean;
    olderCritical?: boolean;
    windowMs?: number;
  };
};

type IncidentDetailMessage = InternalMessage & {
  id: string;
  permissionId: string;
  allowedCameraIds: string[];
};

type CameraIncidentCountsMessage = InternalMessage & {
  cameraDays: Array<{ cameraId: string; dayStart: number }>;
};

type StatsMessage = InternalMessage & {
  view?: 'events' | 'detections' | 'incidents';
  includeBuckets?: boolean;
  siteId?: string;
  cameraId?: string;
  ruleIntent?: string;
  ruleId?: string;
  geometryId?: string;
  calibrationVersion?: string;
  from?: number;
  to?: number;
  severity?: string;
  status?: string;
  type?: string;
  category?: string;
  floorId?: string;
  zoneId?: string;
  query?: string;
  searchTypeAliases?: string[];
  cameraIds?: string[];
  agentId?: string;
};

type IncidentJournalPageMessage = InternalMessage & {
  afterRevision?: number;
  limit?: number;
  throughRevision?: number;
};

type IncidentChangePageMessage = InternalMessage & {
  afterRevision?: number;
  limit?: number;
  throughRevision?: number;
};

type IncidentChangeSnapshotMessage = InternalMessage;
type IncidentChangeSnapshotPageMessage = InternalMessage & {
  afterId?: string;
  throughRevision?: number;
  capturedAt?: string;
  limit?: number;
};

type AlertObjectScopeMessage = InternalMessage & {
  id: string;
  permissionId: string;
  allowedCameraIds: string[];
};

type AlertAcknowledgeMessage = AlertObjectScopeMessage & {
  idempotencyKey: string;
  actorId: string;
  actorType?: 'user' | 'client' | 'device';
  actorRole?: string;
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
  note?: string;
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

type RuleEpisodeMessage = InternalMessage & Record<string, unknown>;

type NotifyMessage = InternalMessage & Record<string, unknown>;

type AlertTypePayload = InternalMessage & {
  id?: string;
  owner?: string;
  revision?: number;
  idempotencyKey?: string;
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

@Injectable()
export class AlertsDomainService {
  constructor(
    private readonly appService: AppService,
    private readonly alertTypes: AlertTypesService,
    private readonly taxonomyMaintenance: AlertTaxonomyMaintenanceService,
    private readonly notificationRouting: NotificationRoutingService,
    private readonly deliveryOutbox: DeliveryOutboxService,
    private readonly mediaOwner?: AlertsMediaOwnerService,
    @Optional() private readonly alertsOutbox?: AlertsOutboxStore,
    @Optional()
    @InjectModel(AlertEntity.name)
    private readonly alertModel?: Model<AlertEntity>,
    @Optional()
    @InjectModel(AlertTypeEntity.name)
    private readonly alertTypeModel?: Model<AlertTypeEntity>,
    @Optional()
    private readonly incidentChanges?: AlertsIncidentChangesService,
    @Optional() private readonly triage?: AlertsTriageService,
    @Optional() private readonly preferences?: AlertsPreferencesService,
    @Optional() private readonly workspace?: AlertsWorkspaceStore,
    @Optional() private readonly ledgerFacts?: AlertsLedgerFactsService,
    @Optional() private readonly measurementCounts?: MeasurementRuleCountsService,
    @Optional() private readonly workProjection?: AlertsWorkCurrentProjection,
    @Optional() private readonly configuredActionIntake?:ConfiguredActionIntake,
    @Optional() private readonly preparedPolicyOperation?:PreparedPolicyOperation,
    @Optional() private readonly mediaV2?: AlertMediaV2Owner,
  ) {}

  createManualIncident(payload: unknown) {
    return new ManualIncidentService({ commit: input => this.appService.commitManualIncident(input) }).create(payload);
  }
  async create(payload: CreateMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.appService.create(payload.body, tenantId);
  }

  private parseRuleEpisode<TSchema extends z.ZodTypeAny>(
    schema: TSchema,
    payload: RuleEpisodeMessage,
  ): z.infer<TSchema> {
    requireInternalServiceToken(payload);
    const facts = { ...payload };
    delete facts.internalToken;
    const parsed = schema.safeParse(facts);
    if (!parsed.success)
      throw new BadRequestException('Invalid canonical rule episode request');
    return parsed.data;
  }

  acceptLedgerFact(payload: InternalMessage & { body?: unknown }) {
    const tenantId = this.requireTenant(payload);
    if (!this.ledgerFacts) throw new BadRequestException('Ledger fact receiver unavailable');
    this.ledgerFacts.authorizeLedgerFact(payload.internalToken);
    if (!payload.body || typeof payload.body !== 'object' ||
        (payload.body as Record<string, unknown>).tenantId !== tenantId)
      throw new BadRequestException('Invalid Ledger fact envelope');
    return this.ledgerFacts.accept(payload.body);
  }

  async ruleActionableOperationStatus(payload:unknown){
    const parsed=RuleActionableStatusV1Schema.safeParse(payload);
    if(!parsed.success)throw new BadRequestException('Invalid actionable operation status request');
    requireInternalServiceToken(parsed.data);
    if(!this.preparedPolicyOperation)throw new ServiceUnavailableException('Actionable operation owner unavailable');
    const {internalToken:_token,...request}=parsed.data;
    return this.preparedPolicyOperation.status(request);
  }
  async acceptConfiguredAction(payload:unknown){
    const parsed=ConfiguredActionCommandSchema.safeParse(payload);
    if(!parsed.success)throw new BadRequestException('Invalid configured action envelope');
    requireInternalServiceToken(parsed.data);
    if(!this.configuredActionIntake)throw new ServiceUnavailableException('Configured action owner unavailable');
    return this.configuredActionIntake.accept(parsed.data.body);
  }

  async installRuntimeConfig(payload:InternalMessage & Record<string,unknown>){
    requireInternalServiceToken(payload);
    const {internalToken:_token,...raw}=payload,parsed=RuntimeConfigInstallSchema.safeParse(raw);
    if(!parsed.success)throw new BadRequestException('Invalid configuration fence request');
    if(!this.workProjection)throw new ServiceUnavailableException('Configuration fence owner unavailable');
    return this.workProjection.installConfig(parsed.data);
  }

  async acceptRuleMilestone(payload: InternalMessage & Record<string, unknown>) {
    requireInternalServiceToken(payload);
    const {internalToken: _token, ...raw} = payload;
    const parsed = RuleMilestoneV1Schema.safeParse(raw);
    if (!parsed.success) throw new BadRequestException('Invalid rule milestone request');
    if (!this.measurementCounts) throw new ServiceUnavailableException('Rule milestone owner unavailable');
    return this.measurementCounts.accept(parsed.data, {tenantId: parsed.data.tenantId});
  }

  openRuleEpisode(payload: RuleEpisodeMessage) {
    return this.appService.openRuleEpisode(
      this.parseRuleEpisode(RuleEpisodeOpenSchema, payload),
    );
  }

  observeRuleEpisode(payload: RuleEpisodeMessage) {
    return this.appService.observeRuleEpisode(
      this.parseRuleEpisode(RuleEpisodeObserveSchema, payload),
    );
  }

  closeRuleEpisode(payload: RuleEpisodeMessage) {
    return this.appService.closeRuleEpisode(
      this.parseRuleEpisode(RuleEpisodeCloseSchema, payload),
    );
  }

  async list(payload: ListAlertsMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const query = payload.query;
    const workspace = AlertWorkspaceQueryFields.safeParse(query ?? {});
    if (!workspace.success) throw new BadRequestException('Invalid Alerts workspace query');
    if ((query?.pagination || query?.cursor || query?.triageStatus || query?.topologyKind || query?.olderCritical) && query.view !== 'incidents') {
      throw new BadRequestException('Workspace filters require the incidents view');
    }
    if (query?.pagination === 'cursor' && !Array.isArray(query.cameraIds)) {
      throw new BadRequestException('Camera authority is required');
    }
    if (
      query?.projection !== undefined &&
      (query.projection !== 'summary' || query.view !== 'incidents')
    ) {
      throw new BadRequestException(
        'summary projection requires the incidents view',
      );
    }
    return this.appService.list(
      {
        page: Number(query?.page ?? 1),
        limit: Number(query?.limit ?? 50),
        alertId: query?.alertId,
        alertIds: query?.alertIds,
        cameraId: query?.cameraId,
        type: query?.type,
        severity: query?.severity,
        tag: query?.tag,
        status: query?.status,
        category: query?.category,
        floorId: query?.floorId,
        zoneId: query?.zoneId,
        query: query?.query,
        searchTypeAliases: query?.searchTypeAliases,
        order: query?.order,
        from: query?.from,
        to: query?.to,
        view: query?.view,
        projection: query?.projection,
        timeBasis: query?.timeBasis,
        ...workspace.data,
        siteId: query?.siteId,
        cameraIds: Array.isArray(query?.cameraIds)
          ? query.cameraIds
          : undefined,
      },
      tenantId,
      this.optionalString(payload.requestId, 'requestId', 200),
    );
  }

  async incidentDetail(payload: IncidentDetailMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const id = this.requireString(payload.id, 'id', 200);
    this.requirePermission(payload.permissionId, 'alerts.alerts.read');
    const allowedCameraIds = this.requireCameraScope(payload.allowedCameraIds);
    const detail = await this.appService.getIncidentDetail(id, tenantId, allowedCameraIds);
    if (!this.triage) return detail;
    return { ...detail, triageHistory: await this.triage.history({ tenantId, incidentId: id, allowedCameraIds }) };
  }

  async incidentFacets(payload: ListAlertsMessage & { permissionId: string }) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    this.requirePermission(payload.permissionId, 'alerts.alerts.read');
    const cameraIds = this.requireCameraScope(payload.query?.cameraIds!);
    const workspace = AlertWorkspaceQueryFields.safeParse(payload.query);
    if (!workspace.success) throw new BadRequestException('Invalid Alerts facet query');
    return this.appService.incidentFacets({ ...payload.query, ...workspace.data, cameraIds }, tenantId);
  }

  transitionIncident(payload: InternalMessage & { id: string; actorId: string; actorType: string; permissionId: string; allowedCameraIds: string[]; body: AlertTriageRequest }) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    this.requirePermission(payload.permissionId, 'alerts.alerts.write');
    if (payload.actorType !== 'user') throw new ForbiddenException('Incident triage requires a user');
    const command = AlertTriageRequestSchema.safeParse(payload.body);
    if (!command.success) throw new BadRequestException('Invalid incident triage command');
    if (!this.triage) throw new ServiceUnavailableException('Incident triage is unavailable');
    return this.triage.transition({ ...command.data, tenantId,
      incidentId: this.requireString(payload.id, 'id', 200),
      actorId: this.requireString(payload.actorId, 'actorId', 200),
      allowedCameraIds: this.requireCameraScope(payload.allowedCameraIds) });
  }

  getPreferences(payload: InternalMessage & { principalId: string; permissionId: string }) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    this.requirePermission(payload.permissionId, 'alerts.alerts.read');
    if (!this.preferences) throw new ServiceUnavailableException('Alerts preferences are unavailable');
    return this.preferences.get({ tenantId, principalId: this.requireString(payload.principalId, 'principalId', 200) });
  }

  patchPreferences(payload: InternalMessage & { principalId: string; permissionId: string; body: AlertPreferencesPatch }) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    this.requirePermission(payload.permissionId, 'alerts.alerts.read');
    const command = AlertPreferencesPatchSchema.safeParse(payload.body);
    if (!command.success) throw new BadRequestException('Invalid Alerts preference command');
    if (!this.preferences) throw new ServiceUnavailableException('Alerts preferences are unavailable');
    return this.preferences.patch({ tenantId, principalId: this.requireString(payload.principalId, 'principalId', 200) }, command.data);
  }

  async incidentCameraCounts(payload: CameraIncidentCountsMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (
      !Array.isArray(payload.cameraDays) ||
      payload.cameraDays.length > 1000
    ) {
      throw new BadRequestException(
        'cameraDays must be an array of at most 1000 items',
      );
    }
    const cameraDays = payload.cameraDays.map((item) => ({
      cameraId: this.requireString(item?.cameraId, 'cameraId', 200),
      dayStart: this.requireFiniteNumber(item?.dayStart, 'dayStart'),
    }));
    return this.appService.incidentCountsByCamera(tenantId, cameraDays);
  }

  async detail(payload: AlertObjectScopeMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const id = this.requireString(payload.id, 'id', 200);
    this.requirePermission(payload.permissionId, 'alerts.alerts.read');
    const allowedCameraIds = this.requireCameraScope(payload.allowedCameraIds);
    return this.appService.getAlertDetail(id, tenantId, allowedCameraIds);
  }

  async acknowledge(payload: AlertAcknowledgeMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const id = this.requireString(payload.id, 'id', 200);
    this.requirePermission(payload.permissionId, 'alerts.alerts.write');
    const allowedCameraIds = this.requireCameraScope(payload.allowedCameraIds);
    return this.appService.acknowledgeAlert(id, tenantId, allowedCameraIds, {
      idempotencyKey: this.requireString(
        payload.idempotencyKey,
        'idempotencyKey',
        200,
      ),
      actorId: this.requireString(payload.actorId, 'actorId', 200),
      actorType: this.optionalActorType(payload.actorType),
      actorRole: this.optionalString(payload.actorRole, 'actorRole', 160),
      permissionId: 'alerts.alerts.write',
      requestId: this.optionalString(payload.requestId, 'requestId', 200),
      sourceIp: this.optionalString(payload.sourceIp, 'sourceIp', 160),
      userAgent: this.optionalString(payload.userAgent, 'userAgent', 500),
      note: this.optionalString(payload.note, 'note', 1000),
    });
  }

  async stats(payload: StatsMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (payload.view === 'incidents') {
      if (payload.searchTypeAliases) throw new BadRequestException('Incident analytics does not support classification search aliases');
      const query: IncidentAnalyticsQuery = {
        tenantId,
        cameraIds: this.requireCameraScope(payload.cameraIds!),
        from: this.requireFiniteNumber(payload.from, 'from'),
        to: this.requireFiniteNumber(payload.to, 'to'),
        severity: this.optionalString(payload.severity, 'severity', 500),
      };
      for (const key of [
        'siteId',
        'floorId',
        'agentId',
        'zoneId',
        'cameraId',
        'ruleIntent',
        'ruleId',
        'geometryId',
        'calibrationVersion',
        'type',
      ] as const) {
        query[key] = this.optionalString(payload[key], key, 500);
      }
      query.includeBuckets = payload.includeBuckets === true;
      return this.appService.incidentAnalytics(query);
    }
    return this.appService.stats({
      tenantId,
      from: payload.from,
      to: payload.to,
      siteId: payload.siteId,
      severity: payload.severity,
      status: payload.status,
      type: payload.type,
      category: payload.category,
      floorId: payload.floorId,
      zoneId: payload.zoneId,
      query: payload.query,
      searchTypeAliases: payload.searchTypeAliases,
      agentId: payload.agentId,
      cameraIds: Array.isArray(payload.cameraIds)
        ? payload.cameraIds
        : undefined,
    });
  }

  async incidentJournalPage(payload: IncidentJournalPageMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const afterRevision =
      payload.afterRevision === undefined
        ? 0
        : this.requireFiniteNumber(payload.afterRevision, 'afterRevision');
    const limit =
      payload.limit === undefined
        ? 100
        : this.requireFiniteNumber(payload.limit, 'limit');
    const throughRevision =
      payload.throughRevision === undefined
        ? undefined
        : this.requireFiniteNumber(payload.throughRevision, 'throughRevision');
    const page = await this.appService.readIncidentJournalPage(
      tenantId,
      afterRevision,
      limit,
      throughRevision,
    );
    return {
      ...page,
      sourceContractVersion: 'alerts.incidents.journal.page.v1',
    };
  }

  async incidentChangePage(payload: IncidentChangePageMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!this.incidentChanges) {
      throw new ServiceUnavailableException(
        'Alerts incident change journal is unavailable',
      );
    }
    const afterRevision = payload.afterRevision ?? 0;
    const limit = payload.limit ?? 100;
    const throughRevision = payload.throughRevision;
    return this.incidentChanges.readPage(
      tenantId,
      afterRevision,
      limit,
      throughRevision,
    );
  }

  async incidentChangeSnapshot(payload: IncidentChangeSnapshotMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!this.incidentChanges) {
      throw new ServiceUnavailableException(
        'Alerts incident change journal is unavailable',
      );
    }
    return this.incidentChanges.readSnapshot(tenantId);
  }

  async incidentChangeSnapshotPage(payload: IncidentChangeSnapshotPageMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!this.incidentChanges)
      throw new ServiceUnavailableException(
        'Alerts incident change journal is unavailable',
      );
    return this.incidentChanges.readSnapshotPage(tenantId, payload);
  }

  async incidentDailyHistory(payload: InternalMessage & AlertsDailyHistoryRequest) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!this.incidentChanges) throw new ServiceUnavailableException('Alerts incident history is unavailable');
    return this.incidentChanges.readDailyHistory({ tenantId, siteId: payload.siteId, cameraIds: payload.cameraIds,
      timezone: payload.timezone, from: payload.from, to: payload.to, expectedRevision: payload.expectedRevision });
  }

  async notify(payload: NotifyMessage) {
    requireInternalServiceToken(payload);
    return this.appService.handleAlert(payload);
  }

  private alertIngestInput(body: AlertIngestInput, refs?: AlertMediaIssuance[]) {
    const metadata = body.metadata ?? {};
    const metadataWatchlist =
      metadata.watchlist &&
      typeof metadata.watchlist === 'object' &&
      !Array.isArray(metadata.watchlist)
        ? (metadata.watchlist as Record<string, unknown>)
        : undefined;
    const metadataWatchlistPerson =
      metadata.watchlistPerson &&
      typeof metadata.watchlistPerson === 'object' &&
      !Array.isArray(metadata.watchlistPerson)
        ? (metadata.watchlistPerson as Record<string, unknown>)
        : undefined;
    const metadataMatchedPerson =
      metadata.matchedPerson &&
      typeof metadata.matchedPerson === 'object' &&
      !Array.isArray(metadata.matchedPerson)
        ? (metadata.matchedPerson as Record<string, unknown>)
        : undefined;
    const metadataWatchlistPersonId =
      stringValue(metadata.watchlistPersonId) ??
      stringValue(metadata.personId) ??
      stringValue(metadata.matchedPersonId) ??
      stringValue(metadataWatchlist?.personId) ??
      stringValue(metadataWatchlist?.id) ??
      stringValue(metadataWatchlistPerson?.id) ??
      stringValue(metadataMatchedPerson?.id);
    const watchlistPersonId =
      body.watchlistPerson?.id ?? metadataWatchlistPersonId;
    const watchlistPersonName =
      body.watchlistPerson?.name ??
      stringValue(metadataWatchlistPerson?.name) ??
      stringValue(metadataMatchedPerson?.name);
    const isV2 = body.version === 2;
    const snapshotRef = refs?.find(row => row.kind === 'snapshot');
    const recordingRef = refs?.find(row => row.kind === 'alertRecording');
    if (isV2 && !snapshotRef) throw new ForbiddenException('alert_media_issuance_unavailable');
    const snapshot = isV2 ? undefined : body.snapshot;
    const recording = isV2 ? undefined : body.alertRecording;
    const snapshotObjectKey = isV2 ? snapshotRef?.objectKey :
      sanitizeObjectKey(snapshot?.bucket, snapshot?.objectKey) ?? snapshot?.objectKey;
    const alertRecordingObjectKey = isV2 ? recordingRef?.objectKey : recording
      ? (sanitizeObjectKey(recording.bucket, recording.objectKey) ?? recording.objectKey) : undefined;

    return {
        id: body.alertId,
        cameraId: body.camera.id,
        cameraName: body.camera.name,
        ts: body.timestamp,
        type: body.type,
        agentId: body.floor.id,
        floorId: body.floor.id,
        zoneId: body.zone.id,
        ...(isV2 ? { mediaVersion: 2 as const,
          snapshotOwnedMedia: snapshotRef ? { receiptId:snapshotRef.issuanceId,bucket:snapshotRef.bucket,objectKey:snapshotRef.objectKey,
            generation:snapshotRef.generation!,contentType:snapshotRef.contentType } : undefined,
          ...(recordingRef ? { alertRecordingOwnedMedia: { receiptId:recordingRef.issuanceId,bucket:recordingRef.bucket,
            objectKey:recordingRef.objectKey,generation:recordingRef.generation!,contentType:recordingRef.contentType } } : {})
        } : { snapshotUrl:snapshot?.publicUrl, snapshotBucket:snapshot?.bucket, snapshotObjectKey,
          alertRecordingUrl:recording?.publicUrl,alertRecordingBucket:recording?.bucket,alertRecordingObjectKey }),
        watchlistPersonId,
        payload: {
          ...metadata,
          aiReportedSeverity: body.severity,
          aiReportedCategory: body.category,
          watchlistPersonId,
          watchlistPersonName,
        },
    };
  }

  private assertReferenceOnlyMachineMedia(body:AlertIngestInput):void {
    if (body.version === 2) {
      const metadata = body.metadata ?? {};
      for (const key of ['snapshotUrl','snapshotBucket','snapshotObjectKey','alertRecordingUrl','alertRecordingBucket','alertRecordingObjectKey'])
        if (Object.prototype.hasOwnProperty.call(metadata, key)) throw new BadRequestException('alert_ingest_media_alias_unavailable');
      return;
    }
    const values=[body.snapshot.publicUrl,body.alertRecording?.publicUrl,body.metadata?.snapshotUrl];
    if(values.some(value=>typeof value==='string'&&value.trim().toLowerCase().startsWith('data:')))throw new BadRequestException('alert_ingest_inline_media_unavailable');
  }

  async alertIngestCameraPreflight(raw: unknown) {
    const request=AlertIngestCameraPreflightRequestSchema.parse(raw);requireInternalServiceToken(request);
    const tenantId=this.requireTenant(request);if(!this.mediaOwner)throw new ServiceUnavailableException('alert media owner policy is unavailable');
    this.assertReferenceOnlyMachineMedia(request.body);
    const inputHash = ruleEpisodeHash(['alert-ingest-camera.v1',tenantId,request.body]);
    if (request.body.version === 2) {
      const proof = await this.appService.preflightAlertMediaScope(tenantId, request.body, inputHash);
      return { ...proof, version: 1 as const };
    }
    this.mediaOwner.assertIngestAllowed(request.body);
    return this.appService.preflightAlertIngestCamera(tenantId,this.alertIngestInput(request.body),inputHash);
  }

  async alertsIngest(raw: IngestMessage<AlertIngestInput>) {
    requireInternalServiceToken(raw);const tenantId=this.requireTenant(raw);if(!raw.body)throw new BadRequestException('body is required');
    if(!this.mediaOwner)throw new ServiceUnavailableException('alert media owner policy is unavailable');
    const admissionRaw=Reflect.get(raw,'cameraAdmission');
    if (admissionRaw === undefined) {
      if (raw.body.version === 2) throw new ForbiddenException('alert_ingest_camera_admission_unavailable');
      this.mediaOwner.assertIngestAllowed(raw.body);
      return this.appService.create(this.alertIngestInput(raw.body),tenantId,undefined,'external');
    }
    const request = AlertIngestRequestSchema.parse(raw);
    this.assertReferenceOnlyMachineMedia(request.body);
    const inputHash = ruleEpisodeHash(['alert-ingest-camera.v1',tenantId,request.body]);
    if (!request.cameraAdmission || request.cameraAdmission.inputHash !== inputHash)
      throw new ForbiddenException('alert_ingest_camera_admission_unavailable');
    if (request.body.version !== 2 || !this.mediaV2)
      throw new ForbiddenException('alert_media_issuance_unavailable');
    const refs = await this.mediaV2.prepareReferences({tenantId,principalId:request.cameraAdmission.principalId,
      canonicalRegistryId:request.cameraAdmission.canonicalRegistryId,
      resolutionIdentityHash:request.cameraAdmission.resolutionIdentityHash,alertId:request.body.alertId}, request.body.media);
    return this.appService.create(this.alertIngestInput(request.body,refs),tenantId,undefined,'external',undefined,
      request.cameraAdmission,session => this.mediaV2!.bindReferencesInSession(session,refs));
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
    await this.assertRecipientsFromAddressBook(tenantId, payload.body);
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
    await this.assertRecipientsFromAddressBook(tenantId, payload.body);
    return this.alertTypes.update(payload.id, payload.body as never, tenantId);
  }

  async taxonomyMutationStatus(
    payload: InternalMessage & { operationId?: string },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const operationId = this.requireString(
      payload.operationId,
      'operationId',
      200,
    );
    return this.alertTypes.taxonomyOperationStatus(tenantId, operationId);
  }

  /**
   * E3: the Settings recipient address book is the tenant recipient authority, and
   * alert-type recipient config selects from it. A free-typed contact is rejected at
   * write time instead of silently never delivering. The owned-policy projection path
   * (`alert-types.upsert-owned-policy`) is deliberately exempt: the owning service
   * validates at its own write boundary and a projection replay must never be refused.
   */
  private async assertRecipientsFromAddressBook(
    tenantId: string,
    body: Record<string, unknown>,
  ) {
    const notifications = (
      body as { notifications?: { whatsapp?: unknown; email?: unknown } }
    ).notifications;
    const whatsapp = Array.isArray(notifications?.whatsapp)
      ? notifications.whatsapp
      : [];
    const email = Array.isArray(notifications?.email)
      ? notifications.email
      : [];
    if (whatsapp.length === 0 && email.length === 0) {
      return;
    }
    // getSettings imports legacy free-typed contacts on first read, so pre-book
    // configurations keep saving.
    const book = await this.notificationRouting.getSettings(tenantId);
    const known = new Set(
      book.recipients.map(
        (recipient) =>
          `${recipient.channel}:${normalizeRecipientContact(recipient.channel, recipient.contact)}`,
      ),
    );
    for (const entry of whatsapp) {
      const key = `whatsapp:${normalizeRecipientContact('whatsapp', String(entry ?? ''))}`;
      if (!known.has(key)) {
        throw new BadRequestException(
          'WhatsApp recipients must be selected from the Settings recipient list',
        );
      }
    }
    for (const entry of email) {
      const key = `email:${normalizeRecipientContact('email', String(entry ?? ''))}`;
      if (!known.has(key)) {
        throw new BadRequestException(
          'Email recipients must be selected from the Settings recipient list',
        );
      }
    }
  }

  async upsertOwnedAlertType(payload: AlertTypePayload) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (
      !payload.body ||
      typeof payload.body !== 'object' ||
      !payload.owner?.trim() ||
      !payload.idempotencyKey?.trim() ||
      !Number.isInteger(payload.revision)
    ) {
      throw new BadRequestException(
        'body, owner, positive revision, and idempotencyKey are required',
      );
    }
    return this.alertTypes.upsertOwnedPolicy({
      tenantId,
      owner: payload.owner,
      revision: Number(payload.revision),
      idempotencyKey: payload.idempotencyKey,
      policy: payload.body as never,
    });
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
    if ((payload as InternalMessage & { operation?: string }).operation === 'i4-binding-v1') {
      const version = await this.notificationRouting.readVersioned(tenantId);
      return version ? { revision: version.routingRevision, recipients: version.recipients.map(({ id, i4Binding }) => ({ id, i4Binding })) } : { revision: null, recipients: [] };
    }
    return this.notificationRouting.getSettings(tenantId);
  }

  async setNotificationRouting(
    payload: InternalMessage & { body?: Record<string, unknown> },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if ((payload as InternalMessage & { operation?: string }).operation === 'i4-binding-v1') {
      const request = payload as InternalMessage & { actorId?: string; body?: Record<string, unknown> };
      return this.notificationRouting.setI4Binding(tenantId, request.body as Parameters<NotificationRoutingService['setI4Binding']>[1], request.actorId ?? '');
    }
    return this.notificationRouting.setSettings(tenantId, payload.body ?? {});
  }

  async claimNotificationFacts(
    payload: InternalMessage & {
      consumer?: string;
      limit?: number;
      now?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    requireMobileNotificationSubscriber(payload);
    this.requireMobileExperienceConsumer(payload.consumer);
    const now = payload.now ? new Date(payload.now) : new Date();
    if (!Number.isFinite(now.getTime()))
      throw new BadRequestException('now is invalid');
    await this.requireAlertsOutbox().recoverStaleAlertCreatedClaims(now);
    const rows = await this.requireAlertsOutbox().claimDueAlertCreated(
      payload.limit,
      now,
    );
    return rows.map((row) => ({
      claimId: String(row._id),
      claimToken: this.requireString(row.claimToken, 'claimToken', 200),
      tenantId: row.tenantId,
      eventType: row.eventType,
      aggregateId: row.aggregateId,
      attemptCount: row.attemptCount,
      maxAttempts: row.maxAttempts,
      payload: row.payload,
    }));
  }

  async acknowledgeNotificationFact(
    payload: InternalMessage & {
      consumer?: string;
      claimId?: string;
      claimToken?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    requireMobileNotificationSubscriber(payload);
    this.requireMobileExperienceConsumer(payload.consumer);
    const tenantId = this.requireTenant(payload);
    const result = await this.requireAlertsOutbox().markPublished({
      _id: this.requireString(payload.claimId, 'claimId', 200),
      tenantId,
      claimToken: this.requireString(payload.claimToken, 'claimToken', 200),
    });
    return { acknowledged: Number(result.modifiedCount ?? 0) === 1 };
  }

  async failNotificationFact(
    payload: InternalMessage & {
      consumer?: string;
      claimId?: string;
      claimToken?: string;
      attemptCount?: number;
      maxAttempts?: number;
      reason?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    requireMobileNotificationSubscriber(payload);
    this.requireMobileExperienceConsumer(payload.consumer);
    const tenantId = this.requireTenant(payload);
    const result = await this.requireAlertsOutbox().markFailed(
      {
        _id: this.requireString(payload.claimId, 'claimId', 200),
        tenantId,
        claimToken: this.requireString(payload.claimToken, 'claimToken', 200),
        attemptCount: Math.max(
          1,
          Math.floor(Number(payload.attemptCount ?? 1)),
        ),
        maxAttempts: Math.max(1, Math.floor(Number(payload.maxAttempts ?? 8))),
      },
      new Error('mobile notification projection failed'),
    );
    return { failed: Number(result.modifiedCount ?? 0) === 1 };
  }

  async listNotificationDeliveries(
    payload: InternalMessage & {
      sourceDomain?: 'alerts' | 'reports';
      sourceId?: string;
      sourceIds?: string[];
      deliveryJobId?: string;
      channel?: 'email' | 'whatsapp';
      provider?: 'smtp' | 'twilio' | 'aisensy' | 'meta';
      status?:
        | 'queued'
        | 'sending'
        | 'sent'
        | 'failed'
        | 'retry_scheduled'
        | 'retry_dead';
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const sourceIds = z.array(z.string().min(1).max(200).regex(/^[A-Za-z0-9_.:-]+$/))
      .min(1).max(500).optional().safeParse(payload.sourceIds);
    if (!sourceIds.success || (payload.sourceIds !== undefined &&
        (payload.sourceId !== undefined || (payload.sourceDomain !== undefined && payload.sourceDomain !== 'alerts')))) {
      throw new BadRequestException('Invalid delivery source IDs');
    }
    return {
      data: await this.deliveryOutbox.listForTenant({
        tenantId,
        sourceDomain: payload.sourceDomain ?? 'alerts',
        sourceId: payload.sourceId,
        ...(sourceIds.data ? { sourceIds: sourceIds.data } : {}),
        deliveryJobId: payload.deliveryJobId,
        channel: payload.channel,
        provider: payload.provider,
        status: payload.status,
      }),
    };
  }

  async summarizeNotificationDeliveries(
    payload: InternalMessage & {
      siteId?: string;
      cameraIds?: string[];
      from?: number;
      to?: number;
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const siteId = this.requireString(payload.siteId, 'siteId', 200);
    if (
      !Array.isArray(payload.cameraIds) ||
      payload.cameraIds.length > 10_000
    ) {
      throw new BadRequestException(
        'cameraIds must be an array of at most 10000 items',
      );
    }
    const cameraIds = [
      ...new Set(this.requireCameraScope(payload.cameraIds)),
    ].sort();
    const from = this.requireFiniteNumber(payload.from, 'from');
    const to = this.requireFiniteNumber(payload.to, 'to');
    if (from >= to)
      throw new BadRequestException('Report window must use from < to');
    const scope = { tenantId, siteId, cameraIds, from, to };
    if (cameraIds.length === 0) {
      return {
        scope,
        coverage: 'retained_owner_records' as const,
        sourceAlertCount: 0,
        unlinkedSourceAlerts: 0,
        ...(await this.deliveryOutbox.summarizeForSources({
          tenantId,
          sourceDomain: 'alerts',
          sourceIds: [],
        })),
      };
    }
    if (!this.alertModel) {
      throw new ServiceUnavailableException(
        'Alert owner storage is unavailable',
      );
    }
    const alertRows = await this.alertModel
      .find({
        tenantId,
        cameraId: { $in: cameraIds },
        ts: { $gte: from, $lt: to },
      })
      .select({ id: 1, _id: 1 })
      .lean()
      .exec();
    const sourceIds = new Set<string>();
    let unlinkedSourceAlerts = 0;
    for (const row of alertRows) {
      const record = row as unknown as Record<string, unknown>;
      const sourceId = String(record.id ?? record._id ?? '').trim();
      if (!sourceId) {
        unlinkedSourceAlerts++;
      } else {
        sourceIds.add(sourceId);
      }
    }
    return {
      scope,
      coverage: 'retained_owner_records' as const,
      sourceAlertCount: alertRows.length,
      unlinkedSourceAlerts,
      ...(await this.deliveryOutbox.summarizeForSources({
        tenantId,
        sourceDomain: 'alerts',
        sourceIds: [...sourceIds],
      })),
    };
  }

  async retryNotificationDeliveries(
    payload: InternalMessage & {
      sourceDomain?: 'alerts' | 'reports';
      sourceId?: string;
      deliveryJobId?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.deliveryOutbox.retryForTenant({
      tenantId,
      sourceDomain: payload.sourceDomain ?? 'alerts',
      sourceId: payload.sourceId,
      deliveryJobId: payload.deliveryJobId,
      retryAfter: new Date(),
    });
  }

  async resendNotificationDeliveries(
    payload: InternalMessage & {
      sourceDomain?: 'alerts' | 'reports';
      sourceId?: string;
      deliveryJobId?: string;
    },
  ) {
    return this.retryNotificationDeliveries(payload);
  }

  async recordNotificationDeliveryCallback(
    payload: InternalMessage & {
      providerMessageId?: string;
      state?: 'delivered' | 'read';
      occurredAt?: string;
      callbackKeyId?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const state = payload.state;
    if (state !== 'delivered' && state !== 'read') {
      throw new BadRequestException('state must be delivered or read');
    }
    return this.deliveryOutbox.recordAuthenticatedProviderCallback({
      tenantId,
      providerMessageId: this.requireString(
        payload.providerMessageId,
        'providerMessageId',
        512,
      ),
      state,
      occurredAt: new Date(
        this.requireString(payload.occurredAt, 'occurredAt', 80),
      ),
      callbackKeyId: this.requireString(
        payload.callbackKeyId,
        'callbackKeyId',
        200,
      ),
    });
  }

  async ingestNotificationDeliveryCallbackV1(
    payload: InternalMessage & {
      rawBody?: string;
      signature?: string;
      timestamp?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    const callback = verifyProviderDeliveryCallbackV1(payload, 'ALERTS');
    return this.deliveryOutbox.recordAuthenticatedProviderCallback(callback);
  }

  async outboxHealth(payload: InternalMessage) {
    requireInternalServiceToken(payload);
    return this.requireAlertsOutbox().readDispatcherHealth();
  }

  async outboxFailed(payload: InternalMessage & { limit?: number }) {
    requireInternalServiceToken(payload);
    const limit = Math.max(1, Math.min(Number(payload.limit ?? 50), 200));
    return this.requireAlertsOutbox().listFailed(limit);
  }

  /**
   * `alerts.tenant.purge` â€” deletes tenant alerts, taxonomy, workspace state and workflow events.
   *
   * `alertTypes.tenantId` is OPTIONAL on the model: global (non-tenant) alert type rows carry no
   * `tenantId` at all. `deleteMany({tenantId})` on an exact string only ever matches documents whose
   * field equals that string, so a global row (missing the field) can never be swept by this filter â€”
   * confirmed by the scoping test below rather than assumed from the schema.
   */
  async purgeTenant(
    payload: InternalMessage & TenantPurgeRequest,
  ): Promise<TenantPurgeResult> {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!this.alertModel || !this.alertTypeModel) {
      return { ok: false, reason: 'alerts_purge_service_not_wired' };
    }
    if (!this.incidentChanges) {
      return { ok: false, reason: 'alerts_purge_change_journal_not_wired' };
    }
    if (!this.triage || !this.preferences || !this.alertsOutbox || !this.workspace) {
      return { ok: false, reason: 'alerts_purge_workspace_owners_not_wired' };
    }
    const responsePolicyRecords=this.alertModel.db?.models?.[RESPONSE_POLICY_MODEL];
    if(!responsePolicyRecords)return {ok:false,reason:'alerts_purge_response_policy_owner_not_wired'};
    if(!this.preparedPolicyOperation)return {ok:false,reason:'alerts_purge_actionable_operation_owner_not_wired'};
    if (!this.mediaV2) return { ok: false, reason: 'alerts_media_owner_not_wired' };
    let pendingMedia = 0;
    const workspace = await this.workspace.purgeTenant(tenantId, async session => {
      await this.preparedPolicyOperation!.requireDrained(session,tenantId);
      pendingMedia = await this.mediaV2!.markTenantForDeletionInSession(tenantId, session);
    });
    if (pendingMedia) {
      // Empty storage markers remain as security fences, separate from deleted issuance rows.
      const cleanup = await this.mediaV2.reconcileTenantDeletion(tenantId);
      Logger.log({ event: 'alerts_media_security_fence_reconciliation', retainedSecurityFences: cleanup.retainedMarkers,
        customerGenerationsDeletedThisRunForCompletedRows: cleanup.customerGenerationsDeletedThisRunForCompletedRows,
        pendingIssuances: cleanup.pending }, 'AlertsMediaCleanup');
      if (cleanup.pending) return { ok: false, reason: 'alerts_media_cleanup_pending' };
    }
    const alertMediaIssuances = await this.mediaV2.deleteCompletedForTenant(tenantId);
    const [alerts, alertTypes, taxonomyOperations, , workflowOutbox, policyRecords] = await Promise.all([
      this.alertModel.deleteMany({ tenantId }).exec(),
      this.alertTypeModel.deleteMany({ tenantId }).exec(),
      this.alertTypes.purgeTaxonomyOperations(tenantId),
      this.incidentChanges.purgeTenant(tenantId),
      this.alertsOutbox.purgeTenant(tenantId),
      responsePolicyRecords.deleteMany({tenantId}).exec(),
    ]);
    return {
      ok: true,
      deleted: {
        alertMediaIssuances,
        alerts: alerts.deletedCount ?? 0,
        alertTypes: alertTypes.deletedCount ?? 0,
        taxonomyOperations: taxonomyOperations.deletedCount ?? 0,
        alertTriageReceipts: workspace.alertTriageReceipts,
        alertPreferences: workspace.alertPreferences,
        alertPreferenceReceipts: workspace.alertPreferenceReceipts,
        alertsWorkflowOutbox: workspace.triageWorkflowOutboxDeleted + (workflowOutbox.deletedCount ?? 0),
        alertsResponsePolicyRecords: policyRecords.deletedCount ?? 0,
      },
    };
  }

  private requireAlertsOutbox() {
    if (!this.alertsOutbox) {
      throw new ServiceUnavailableException(
        'alerts notification fact outbox unavailable',
      );
    }
    return this.alertsOutbox;
  }

  private requireMobileExperienceConsumer(value: unknown) {
    if (value !== 'mobile-experience') {
      throw new ForbiddenException(
        'notification fact consumer is not authorized',
      );
    }
  }

  private requireTenant(payload: InternalMessage): string {
    const tenantId = payload?.tenantId?.trim();
    if (!tenantId) {
      throw new BadRequestException('tenantId is required');
    }
    return tenantId;
  }

  private requirePermission(permissionId: string, expected: string) {
    if (permissionId?.trim().toLowerCase() !== expected) {
      throw new ForbiddenException(`permissionId must authorize ${expected}`);
    }
  }

  private requireCameraScope(value: string[]) {
    if (!Array.isArray(value)) {
      throw new BadRequestException('allowedCameraIds is required');
    }
    return Array.from(
      new Set(
        value
          .map((cameraId) =>
            typeof cameraId === 'string' ? cameraId.trim() : '',
          )
          .filter(Boolean),
      ),
    );
  }

  private requireString(value: unknown, field: string, maxLength: number) {
    const resolved = typeof value === 'string' ? value.trim() : '';
    if (!resolved) {
      throw new BadRequestException(`${field} is required`);
    }
    if (resolved.length > maxLength) {
      throw new BadRequestException(`${field} is too long`);
    }
    return resolved;
  }

  private requireFiniteNumber(value: unknown, field: string) {
    const resolved = Number(value);
    if (!Number.isFinite(resolved)) {
      throw new BadRequestException(`${field} must be a finite number`);
    }
    return resolved;
  }

  private optionalString(value: unknown, field: string, maxLength: number) {
    if (value === undefined || value === null) {
      return undefined;
    }
    const resolved = typeof value === 'string' ? value.trim() : '';
    if (!resolved) {
      throw new BadRequestException(`${field} must be a non-empty string`);
    }
    if (resolved.length > maxLength) {
      throw new BadRequestException(`${field} is too long`);
    }
    return resolved;
  }

  private optionalActorType(value: unknown) {
    if (value === undefined || value === null) {
      return undefined;
    }
    if (value === 'user' || value === 'client' || value === 'device') {
      return value;
    }
    throw new BadRequestException('actorType must be user, client, or device');
  }
}

function stringValue(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}
