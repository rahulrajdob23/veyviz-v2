import { reportGenerationScopeSchema, type ReportGenerationScope } from '@veyviz/contracts/dist/report-generation-scope';
import { reportFixedCutSchema, type ReportFixedCutInput, type GenerationRequest } from './report-generation-requests.service';
import { BadRequestException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, OnModuleDestroy, Optional, ServiceUnavailableException } from '@nestjs/common';
import { ClientProxy, ClientProxyFactory, RpcException, Transport } from '@nestjs/microservices';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { createHash, randomUUID } from 'node:crypto';
import { REPORT_CAMERA_STATUS_PATH, ReportCameraStatusResponseSchema } from '@veyviz/contracts/dist/report-camera-status';
import { hashDeliveryRecipient } from '@veyviz/shared/dist/domain/delivery-outbox-hash';
import { displayResourceName, isTestReplay, resolveAlertDisplayLabel, withTestReplay } from '@veyviz/shared/dist/domain/operator-presentation';
import { existsSync, readFileSync } from 'node:fs';
import type { ConnectionOptions } from 'node:tls';
import { firstValueFrom, timeout } from 'rxjs';
// nodemailer costs roughly 13 MB of resident memory to load and is only reached
// when a report is actually emailed, so it is loaded on the send path instead of
// at boot. Every reports pod used to carry it whether or not it ever sent mail.
import type { SendMailOptions } from 'nodemailer';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  buildDeliveryIdempotencyKey,
  DeliveryProviderError,
  maskDeliveryRecipient,
  type DeliveryMessagePayload,
  type DeliveryProviderAdapter,
} from '@veyviz/shared/dist/domain/delivery-outbox';
import { renderReportAttachmentEmail, renderReportDeliveryEmail } from './report-email-renderer';
import { buildReportCharts } from './report-charts';
import { renderEnterpriseReportHtml } from './report-html.renderer';
import { renderReportPdf, resolveReportRendererMode } from './report-pdf.renderer';
import { buildReportEvidence } from './report-evidence';
import { reportArtifactBinding, reportArtifactObjectKey, reportArtifactSchema, REPORT_ARTIFACT_RENDERER_VERSION } from './report-artifact';
import { ReportArtifactWork } from './report-artifact-work';
import { authorizeReportArtifact, reportArtifactMetadata } from './report-artifact-access';
import { MAX_REPORT_ARTIFACT_BYTES, reportArtifactAccessScopeSchema, reportArtifactReadResponseSchema } from '@veyviz/contracts/dist/report-artifact-access';
import { listReportSiteCameras, listReportTenantCameras } from '@veyviz/shared/dist/domain/report-owner-scope';
import { buildReportTemplateData } from './report-template.builder';
import { stabilizeReportPdfData, type ReportLocaleInput } from './report-pdf';
import {
  buildWindowScopedAnalyticsMetrics,
  buildWindowScopedOccupancyMetrics,
  normalizeReportOperatorFacts,
  operatorFactsForReportWindow,
  type ReportOperatorFacts,
} from './report-metrics';
import { StorageService } from './storage.service';
import { ReportSettingsService, normalizeReportRecipientEmails, type ReportRecipientSites, type ReportSettingsValue } from './report-settings.service';
import { boundedBrowserSummaryCatalogue, interpretReportSummary, selectReportSummary, ReportSummaryLlmService, type GenerateSummaryInput } from './report-summary-llm.service';
import type { ReportBrowserSummaryRequest } from '@veyviz/contracts/dist/report-browser-summary';
import { ReportSnapshotsService } from './report-snapshots.service';
import {
  deriveReportIncidentFacts,
  materializeReportIncidentFacts,
  reportIncidentIdentityEvidence,
  ReportIncidentJournalPageSchema,
  type ReportIncidentFactsWithSnapshot,
} from './report-incident-facts';
import {
  readSiteReportFacts,
  type ReportOwnerRead,
  type SiteCameraHealthSnapshot,
  type SiteReportFacts,
} from './report-site-facts';
import type { ReportRunEntity } from '../models/report-run.model';
import { CameraEntity } from '../models/camera.model';
import { OccupancyEventEntity } from '../models/occupancy-event.model';
import { AlertEntity } from '../models/alert.model';
import { LiveStateEntity } from '../models/livestate.model';
import { RecordingEntity } from '../models/recording.model';
import { AgentEntity } from '../models/agent.model';
import { PerimeterEntity } from '../models/perimeter.model';
import { PerimeterEventEntity } from '../models/perimeter-event.model';
import { ScheduledReportTickEntity } from '../models/scheduled-report-tick.model';
import { createReportI18n } from '../i18n/report-i18n';
import type { ReportTemplateData } from './report-contract';
import {
  normalizeReportRunContext,
  toReportLocaleContext,
  type ReportRunContext,
} from './report-run-context';
import {
  ReportsNatsPublisher,
  type ReportsNatsTenantContext,
} from '../events/reports-nats-publisher';
import { DeliveryOutboxService, type ReportDeliveryDispatchContext } from './delivery-outbox.service';
import {
  REPORT_TENANT_CATALOG_ENV,
  TENANT_REPORT_CATALOG_READER,
  type TenantReportCatalogReader,
} from './tenant-report-catalog.reader';
import { createReportDeliveryFailureMetric } from '../observability/report-delivery-observability';
import { ReportIncidentProjectionService, type ReportIncidentOwnerReader } from './report-incident-projection.service';
import {readReportIncidentSourceMode,buildIncidentSourceAudit} from './report-source-reconciliation';
import {adaptDailyDetectionForecast,forecastHistoryWindow,REPORT_FORECAST_HISTORY_READER,type ReportForecastHistoryReader} from './report-forecast-owner-adapter';
import type {DailyDetectionForecast} from './report-forecast';
import { buildReportCameraHistory, type ReportCameraHistory } from './report-camera-history';
import { readReportCameraHistory } from './report-camera-history-owner';
import { readReportBusinessAnalysis } from './report-business-analysis';
import { ReportBusinessAnalysisSchema } from '@veyviz/shared/dist/domain/report-business';
import { buildReportEvidencePackage, validateReportModelReceipt, type ReportDataCoverage } from './report-evidence-package';

type SiteScope = {
  agents: AgentEntity[];
  agentIds: string[];
  cameras: Array<Pick<CameraEntity, 'cameraId' | 'agentId' | 'siteId'> & {name?: string}>;
  cameraIds: string[];
  perimeters: PerimeterEntity[];
  perimeterIds: string[];
  footfallPerimeterIds: string[];
  perimeterCameraIds: string[];
};

const CAMERA_HEALTH_ONLINE_STATUSES = new Set(['online', 'up', 'healthy']);
const REPORT_IDENTITY_FIELD_MAX_LENGTH = 160;
const MINUTE_MS = 60 * 1000;
// Long enough for a full generate-render-store-enqueue pass on a slow tenant.
// Expired incomplete firings are resumed independently of the current cron minute.
const SCHEDULED_TICK_LEASE_MS = 5 * MINUTE_MS;
const SCHEDULED_TICK_RECOVERY_LIMIT = 10;
// The tick rows are a lock, not a record; Mongo's TTL monitor clears them. Kept long
// enough that the collection is still readable when someone asks why a report ran twice.
const SCHEDULED_TICK_RETENTION_MS = 7 * 24 * 60 * MINUTE_MS;
const MONGO_DUPLICATE_KEY_CODE = 11000;
const OPERATOR_FACT_READ_TIMEOUT_MS = 5_000;

type LiveStateSnapshot = { cameraId: string; status: string; updatedAt?: number };
type OfflineCameraEntry = NonNullable<TemplateData['analytics']['offlineCameras']>[number];
type ReportLiveStateSummary = {
  observedFrom: string | null;
  dataThrough: string | null;
  cameraTotal: number;
  cameraOnline: number;
  cameraDegraded: number;
  cameraOffline: number;
  cameraUnknown: number;
  cameraHealth?: number;
  systemUptimePct?: number;
  offlineCameras: OfflineCameraEntry[];
};

type QueueBreachReportEntry = {
  alertType?: string;
  alertLabel?: string;
  cameraName?: string;
  testReplay?: boolean;
  category?: string;
  severity?: string;
  cameraId?: string;
  zoneName?: string;
  occurredAt: string;
  ruleId?: string;
  ruleName?: string;
  intent?: string;
  geometryId?: string;
  calibrationVersion?: number | string;
  criteriaHash?: string;
  criteriaSummary?: string;
  queueDepth?: number;
  occupancy?: number;
  subjectCount?: number;
};

type ScheduledTickDecision =
  | { due: false; legacyFallback: boolean }
  | { due: true; legacyFallback: boolean; timezone: string; tickKey: string };

type TenantReportIdentity = {
  siteName?: string;
  siteLocation?: string;
  preparedFor?: string;
  siteScope?: string;
};

function normalizeReportIdentityField(value: unknown) {
  if (typeof value !== 'string') return undefined;
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (!normalized) return undefined;
  return normalized.slice(0, REPORT_IDENTITY_FIELD_MAX_LENGTH);
}

/**
 * The one place a tenant report catalog is turned into report identities, whichever source it came
 * from.
 *
 * It is shared by the deploy-time `REPORT_TENANT_CATALOG_JSON` and by the runtime catalog on
 * purpose: both are untrusted wire shapes, and normalising one and not the other would let a padded
 * or over-long site name reach a customer's PDF header from one source and not from the other —
 * which is precisely the kind of difference a source migration must not introduce.
 */
function normalizeTenantReportCatalog(parsed: Record<string, unknown>) {
  const catalog: Record<string, TenantReportIdentity> = {};
  for (const [tenantId, entry] of Object.entries(parsed)) {
    const normalizedTenant = normalizeReportIdentityField(tenantId);
    if (!normalizedTenant || !entry || typeof entry !== 'object' || Array.isArray(entry)) {
      continue;
    }
    const value = entry as Record<string, unknown>;
    catalog[normalizedTenant] = {
      siteName: normalizeReportIdentityField(value.siteName),
      siteLocation: normalizeReportIdentityField(value.siteLocation),
      preparedFor: normalizeReportIdentityField(value.preparedFor),
      siteScope: normalizeReportIdentityField(value.siteScope),
    };
  }

  return catalog;
}

/**
 * The report template payload is defined once, by the shared report contract. This used to be a
 * ~150-line hand-written copy of that contract reconciled with an `as TemplateData` cast, and the
 * copy had already drifted: it declared `analytics.hourlyFootfallHasData`,
 * `occupancyCurveHasData`, `anomaliesHasData` and `offlineCamerasHasData` as required booleans
 * while the contract has always had them optional, so the cast was quietly asserting a guarantee
 * the contract does not make.
 */
type TemplateData = ReportTemplateData;
type TemplateDataWithOperatorFacts = TemplateData & {
  operatorFacts: ReportOperatorFacts;
  siteFacts?: SiteReportFacts;
  forecast?:DailyDetectionForecast;
  reportPresentationVersion?: 'plain-v1';
  reportCoverage?: ReportDataCoverage;
  cameraHistory?: ReportCameraHistory;
  cameraLabels?: Record<string, string>;
  modelContext?: ReturnType<typeof buildReportEvidencePackage>['modelContext'];
  reportFactCatalogue?: Record<string, string>;
};

function normalizeReportTimezone(value?: string) {
  return new Intl.DateTimeFormat('en-US', { timeZone: value?.trim() || 'UTC' }).resolvedOptions()
    .timeZone;
}

function reportOwnerPort(value: string | undefined) {
  const port = Number(value?.trim());
  // Kubernetes service links also populate *_SERVICE_PORT with tcp:// host URIs.
  return Number.isInteger(port) && port > 0 && port <= 65_535 ? port : 7001;
}

@Injectable()
export class ReportsService implements OnModuleDestroy {
  private readonly logger = new Logger(ReportsService.name);
  private readonly artifactWork = new ReportArtifactWork();
  // Identifies this replica in a claim token, so a pod whose lease has already been
  // taken from it cannot release or complete the tick the new holder is running.
  private readonly workerId = randomUUID();
  private scheduledTickIndexesReady?: Promise<unknown>;
  private analyticsFactsClient?: ClientProxy;
  private alertsFactsClient?: ClientProxy;
  private readonly siteFactsClients = new Map<string, ClientProxy>();

  constructor(
    @InjectModel(OccupancyEventEntity.name)
    private readonly occupancyModel: Model<OccupancyEventEntity>,
    @InjectModel(AlertEntity.name)
    private readonly alertModel: Model<AlertEntity>,
    @InjectModel(LiveStateEntity.name)
    private readonly liveStateModel: Model<LiveStateEntity>,
    @InjectModel(RecordingEntity.name)
    private readonly recordingModel: Model<RecordingEntity>,
    @InjectModel(AgentEntity.name)
    private readonly agentModel: Model<AgentEntity>,
    @InjectModel(CameraEntity.name)
    private readonly cameraModel: Model<CameraEntity>,
    @InjectModel(PerimeterEntity.name)
    private readonly perimeterModel: Model<PerimeterEntity>,
    @InjectModel(PerimeterEventEntity.name)
    private readonly perimeterEventModel: Model<PerimeterEventEntity>,
    @InjectModel(ScheduledReportTickEntity.name)
    private readonly scheduledTickModel: Model<ScheduledReportTickEntity>,
    private readonly storage: StorageService,
    private readonly reportSettings: ReportSettingsService,
    private readonly reportSummaryLlm: ReportSummaryLlmService,
    private readonly reportSnapshots: ReportSnapshotsService,
    @Optional()
    private readonly reportsNatsPublisher?: ReportsNatsPublisher,
    @Optional()
    private readonly deliveryOutbox?: DeliveryOutboxService,
    /**
     * Absent on every cell that has not set `REPORT_TENANT_CATALOG_SOURCE=catalog`, which is every
     * cell today. Absent means "the deployed `REPORT_TENANT_CATALOG_JSON` is the tenant list",
     * exactly as before this parameter existed.
     */
    @Optional()
    @Inject(TENANT_REPORT_CATALOG_READER)
    private readonly tenantCatalog?: TenantReportCatalogReader,
    @Optional()
    private readonly incidentProjection?: ReportIncidentProjectionService,
    @Optional()
    @Inject(REPORT_FORECAST_HISTORY_READER)
    private readonly forecastHistoryReader?:ReportForecastHistoryReader,
  ) {
    if (this.deliveryOutbox) {
      this.deliveryOutbox.registerAdapter(
        this.createReportEmailAdapter({
          host: process.env.SMTP_HOST,
          user: this.resolveSecretEnv(['SMTP_USER'], ['SMTP_USER_FILE']),
          pass: this.resolveSecretEnv(['SMTP_PASS'], ['SMTP_PASS_FILE']),
          from: process.env.SMTP_FROM,
        }),
      );
    }
  }

  onModuleDestroy(): void {
    void this.analyticsFactsClient?.close();
    void this.alertsFactsClient?.close();
    for (const client of this.siteFactsClients.values()) void client.close();
  }

  private async readGatewayReport(path: string, payload: unknown): Promise<unknown> {
    const configuredBase = process.env.REPORTS_GATEWAY_BASE_URL?.trim();
    if (!configuredBase) throw new Error('REPORTS_GATEWAY_BASE_URL is required for report owner reads.');
    const base = new URL(configuredBase);
    if (base.protocol !== 'https:' || base.username || base.password || base.pathname !== '/' || base.search || base.hash) {
      throw new Error('REPORTS_GATEWAY_BASE_URL must be an HTTPS origin.');
    }
    const internalToken = this.resolveSecretEnv(['INTERNAL_SERVICE_TOKEN'], ['INTERNAL_SERVICE_TOKEN_FILE']);
    if (!internalToken) throw new Error('INTERNAL_SERVICE_TOKEN is required for report owner reads.');
    const response = await fetch(new URL(path, base), { method: 'POST', redirect: 'error',
      signal: AbortSignal.timeout(OPERATOR_FACT_READ_TIMEOUT_MS),
      headers: { 'content-type': 'application/json', 'x-internal-token': internalToken },
      body: JSON.stringify(payload) });
    if (!response.ok) throw new Error(`Report owner gateway returned HTTP ${response.status}.`);
    return response.json();
  }

  private readSiteOwner: ReportOwnerRead = async (owner, command, payload) => {
    if (owner === 'forensics') {
      if (command !== 'forensics.report.site-summary') {
        throw new Error(`Unsupported Forensics report command: ${command}`);
      }
      return this.readGatewayReport('/api/internal/reports/forensics/site-summary', payload);
    }

    let client = owner === 'alerts' ? this.alertsFactsClient : this.siteFactsClients.get(owner);
    if (!client) {
      const prefix = owner.toUpperCase();
      const host = process.env[`${prefix}_SERVICE_HOST`]?.trim() || `${owner}-service`;
      client = ClientProxyFactory.create({
        transport: Transport.TCP,
        options: {
          host,
          port: reportOwnerPort(process.env[`${prefix}_SERVICE_PORT`]),
          tlsOptions: this.internalTlsOptions(host, [`${prefix}_SERVICE_TLS_ENABLED`]),
        },
      });
      if (owner === 'alerts') this.alertsFactsClient = client;
      else this.siteFactsClients.set(owner, client);
    }
    return firstValueFrom(
      client
        .send(
          { cmd: command },
          {
            ...payload,
            internalToken: this.resolveSecretEnv(
              ['INTERNAL_SERVICE_TOKEN'],
              ['INTERNAL_SERVICE_TOKEN_FILE'],
            ),
          },
        )
        .pipe(timeout(OPERATOR_FACT_READ_TIMEOUT_MS)),
    );
  };

  private async readIncidentFacts(
    tenantId:string,site:string,cameraIds:string[],from:number,to:number,timezone:string,
    restrictCameraScope = false,
    preview = false,
  ):Promise<ReportIncidentFactsWithSnapshot>{
    const mode=readReportIncidentSourceMode(process.env.REPORTS_INCIDENT_SOURCE_MODE);
    const selected=mode==='owner'?'owner':'legacy';
    const [legacy,owner]=await Promise.all([
      mode==='owner'?Promise.resolve(undefined):this.readIncidentFactsSource(tenantId,site,cameraIds,from,to,timezone,'legacy',restrictCameraScope),
      mode==='legacy'?Promise.resolve(undefined):this.readIncidentFactsSource(tenantId,site,cameraIds,from,to,timezone,'owner',restrictCameraScope,preview),
    ]);
    const facts=selected==='owner'?owner:legacy;
    if(!facts)throw new Error('Selected incident source is unavailable');
    return {...facts,sourceAudit:buildIncidentSourceAudit(mode,selected,new Date().toISOString(),legacy,owner)};
  }
  private async readIncidentFactsSource(
    tenantId: string,
    site: string,
    cameraIds: string[],
    from: number,
    to: number,
    timezone: string,
    source:'legacy'|'owner',
    restrictCameraScope = false,
    preview = false,
  ): Promise<ReportIncidentFactsWithSnapshot> {
    if (to <= from) {
      throw new Error('Incident facts require a non-empty report time range');
    }
    this.ensureAlertsFactsClient();
    if (source==='owner') {
      if(!this.incidentProjection)throw new Error('Owner incident projection is unavailable; source fallback is disabled');
      const readMode = process.env.REPORTS_INCIDENT_READ_MODE;
      const cachedPreview = preview && readMode === 'cached-preview';
      if (cachedPreview || readMode === 'cached') {
        try {
          await this.incidentProjection.requestRefresh(tenantId);
          return await this.incidentProjection.readCachedFacts(
            { tenantId, siteId: site, cameraIds, from, to, timezone }, new Date().toISOString(), restrictCameraScope,
          );
        } catch (error) {
          if (!cachedPreview) throw error;
          throw new RpcException({ statusCode: 503, code: 'REPORT_PREVIEW_HISTORY_UNAVAILABLE',
            message: 'Report preview incident history is unavailable' });
        }
      }
      return this.incidentProjection.readFacts(
        { tenantId, siteId: site, cameraIds, from, to, timezone },
        new Date().toISOString(),
        this.incidentOwnerReader(),
        restrictCameraScope,
      );
    }
    // ponytail: replay the full tenant journal per run; persist a Reports cursor and
    // bucket projection if repeated scans become too costly.
    const readAll = async () => {
      const events: Array<{
        tenantId: string;
        revision: number;
        sourceEventId: string;
        incidentId: string;
        occurredAt: number;
        cameraId: string;
        siteId?: string;
        floorId?: string;
        floorName?: string;
        zoneId?: string;
        zoneName?: string;
        type: string;
        category?: string;
        severity: string;
        testReplay?: boolean;
      }> = [];
      let afterRevision = 0;
      let throughRevision: number | undefined;
      let baselineComplete: boolean | undefined;
      for (;;) {
        const raw = await firstValueFrom(
          this.alertsFactsClient!.send(
            { cmd: 'alerts.incidents.journal.page.v1' },
            {
              internalToken: this.resolveSecretEnv(
                ['INTERNAL_SERVICE_TOKEN'],
                ['INTERNAL_SERVICE_TOKEN_FILE'],
              ),
              tenantId,
              afterRevision,
              limit: 250,
              ...(throughRevision === undefined ? {} : { throughRevision }),
            },
          ).pipe(timeout(OPERATOR_FACT_READ_TIMEOUT_MS)),
        );
        const page = ReportIncidentJournalPageSchema.parse(raw);
        if (page.resetRequired) return undefined;
        if (page.afterRevision !== afterRevision) {
          throw new Error('Alerts journal page does not match the requested cursor');
        }
        if (page.events.some((event) => event.tenantId !== tenantId)) {
          throw new Error('Alerts journal returned an event from a different tenant');
        }
        if (
          page.events.some((event, index) => event.revision !== afterRevision + index + 1) ||
          page.nextCursor !== (page.events.at(-1)?.revision ?? afterRevision)
        ) {
          return undefined;
        }
        if (throughRevision === undefined) {
          throughRevision = page.highWatermark;
          baselineComplete = page.baselineComplete;
          if (baselineComplete === undefined) {
            throw new Error('Alerts journal omitted legacy coverage status');
          }
        } else if (page.highWatermark !== throughRevision) {
          throw new Error('Alerts journal watermark changed during report read');
        }
        if (page.nextCursor > throughRevision) {
          throw new Error('Alerts journal cursor exceeded its fixed watermark');
        }
        events.push(...page.events);
        if (!page.hasMore) {
          if (page.nextCursor < throughRevision) return undefined;
          return { events, throughRevision, baselineComplete };
        }
        if (page.nextCursor <= afterRevision) {
          throw new Error('Alerts journal page did not advance its cursor');
        }
        afterRevision = page.nextCursor;
      }
    };

    let journal: Awaited<ReturnType<typeof readAll>>;
    for (let replay = 0; replay < 2; replay += 1) {
      journal = await readAll();
      if (journal) break;
    }
    if (!journal) {
      throw new Error('Alerts journal cursor gap persisted after full replay');
    }
    // Downloadable aggregates use current owner cameras; internal historical reads retain removed-camera facts.
    const events = restrictCameraScope ? journal.events.filter(event => cameraIds.includes(event.cameraId)) : journal.events;
    const facts = deriveReportIncidentFacts({
      events,
      generatedAt: new Date().toISOString(),
      journalCursor: {
        fromRevision: 0,
        throughRevision: journal.throughRevision,
        baselineComplete: journal.baselineComplete ?? false,
      },
      scope: {
        tenantId,
        siteId: site,
        cameraIds,
        from,
        to,
        timezone,
      },
    });
    const scope={
      tenantId,
      siteId: site,
      cameraIds,
      from,
      to,
      timezone,
    };
    return materializeReportIncidentFacts(facts,scope,{identityEvidence:reportIncidentIdentityEvidence(events,scope,'alerts.incidents.journal.page.v1',facts.journalCursor)});
  }

  incidentProjectionReader(): ReportIncidentOwnerReader {
    return this.incidentOwnerReader();
  }

  private ensureAlertsFactsClient() {
    const host = process.env.ALERTS_SERVICE_HOST?.trim() || 'alerts-service';
    this.alertsFactsClient ??= ClientProxyFactory.create({
      transport: Transport.TCP,
      options: {
        host,
        port: reportOwnerPort(process.env.ALERTS_SERVICE_PORT),
        tlsOptions: this.internalTlsOptions(host, ['ALERTS_SERVICE_TLS_ENABLED']),
      },
    });
  }

  private incidentOwnerReader(): ReportIncidentOwnerReader {
    this.ensureAlertsFactsClient();
    const read = (cmd: string, input: Record<string, unknown>) => firstValueFrom(
      this.alertsFactsClient!.send({ cmd }, { ...input,
        internalToken: this.resolveSecretEnv(['INTERNAL_SERVICE_TOKEN'], ['INTERNAL_SERVICE_TOKEN_FILE']),
      }).pipe(timeout(OPERATOR_FACT_READ_TIMEOUT_MS)));
    return { readPage: input => read('alerts.incidents.changes.page.v2', input),
      readSnapshot: tenantId => read('alerts.incidents.changes.snapshot.v2', { tenantId }),
      readDailyHistory: input => read('alerts.incidents.history.daily.v1', input),
      readSnapshotPage: input => read('alerts.incidents.changes.snapshot.page.v2', input) };
  }

  private async readDetectionForecast(input:{tenantId:string;siteId:string;cameraIds:string[];timezone:string;capturedAt:string;incidentFacts:ReportIncidentFactsWithSnapshot}):Promise<DailyDetectionForecast>{
    if(input.siteId==='all')return {...adaptDailyDetectionForecast(input),reason:'aggregate_forecast_not_supported'};
    if(input.incidentFacts.completeness==='partial'||input.incidentFacts.reportSnapshot?.completeness==='partial')return {...adaptDailyDetectionForecast(input),reason:'history_incomplete'};
    const incidentSnapshot=input.incidentFacts.reportSnapshot;
    if(incidentSnapshot?.source==='alerts.incidents.journal.page.v1'||incidentSnapshot?.sourceContractVersion==='alerts.incidents.journal.page.v1')return {...adaptDailyDetectionForecast(input),reason:'history_incident_cut_unavailable'};
    if(!this.forecastHistoryReader)return adaptDailyDetectionForecast(input);
    const window=forecastHistoryWindow(input.capturedAt,input.timezone);
    let history:Awaited<ReturnType<ReportForecastHistoryReader>>;
    try{history=await this.forecastHistoryReader({tenantId:input.tenantId,siteId:input.siteId,cameraIds:[...input.cameraIds],timezone:input.timezone,...window,expectedRevision:input.incidentFacts.journalCursor.throughRevision},this.incidentOwnerReader());}
    catch{return {...adaptDailyDetectionForecast(input),reason:'history_owner_read_failed'};}
    const historyRevision='facts' in history?history.facts.journalCursor.throughRevision:history.throughRevision;
    if(input.incidentFacts.sourceAudit?.selected==='owner'&&historyRevision!==input.incidentFacts.journalCursor.throughRevision)return {...adaptDailyDetectionForecast(input),reason:'history_revision_changed'};
    return adaptDailyDetectionForecast({...input,history});
  }

  private analyticsOwnerClient(): ClientProxy {
    const host = process.env.ANALYTICS_SERVICE_HOST?.trim() || 'analytics-service';
    this.analyticsFactsClient ??= ClientProxyFactory.create({
      transport: Transport.TCP,
      options: {
        host,
        port: reportOwnerPort(process.env.ANALYTICS_SERVICE_PORT),
        tlsOptions: this.internalTlsOptions(host, ['ANALYTICS_SERVICE_TLS_ENABLED']),
      },
    });
    return this.analyticsFactsClient;
  }

  private internalTlsOptions(
    servername: string,
    tlsEnabledEnvKeys: string[] = [],
  ): ConnectionOptions | undefined {
    const enabled =
      [...tlsEnabledEnvKeys, 'INTERNAL_SERVICE_TLS_ENABLED']
        .map((key) => process.env[key]?.trim().toLowerCase())
        .find((value) => Boolean(value)) ?? 'true';
    if (['false', '0', 'off'].includes(enabled)) return undefined;
    const caPath =
      process.env.INTERNAL_SERVICE_CA_CERT_FILE?.trim() ||
      '/run/internal-http-pki/internal-http-ca.crt';
    if (!existsSync(caPath)) {
      throw new Error(`internal CA certificate is missing or unreadable: ${caPath}`);
    }
    return {
      ca: [readFileSync(caPath)],
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
      servername,
    };
  }

  private async readOperatorFacts(tenantId: string, siteId: string): Promise<ReportOperatorFacts> {
    if (siteId === 'all') {
      return { ...normalizeReportOperatorFacts(undefined, { tenantId, siteId }), reason: 'aggregate_operator_facts_not_supported' };
    }
    try {
      const internalToken = this.resolveSecretEnv(
        ['INTERNAL_SERVICE_TOKEN'],
        ['INTERNAL_SERVICE_TOKEN_FILE'],
      );
      if (!internalToken) throw new Error('INTERNAL_SERVICE_TOKEN is required');
      const response = await firstValueFrom(
        this.analyticsOwnerClient()
          .send({ cmd: 'analytics.operator_facts.current' }, { internalToken, tenantId, siteId })
          .pipe(timeout(OPERATOR_FACT_READ_TIMEOUT_MS)),
      );
      return normalizeReportOperatorFacts(response, { tenantId, siteId });
    } catch (error) {
      this.logger.warn(
        `Analytics owner facts are unavailable for this report: ${error instanceof Error ? error.message : 'unknown read failure'}`,
      );
      return normalizeReportOperatorFacts(undefined, { tenantId, siteId });
    }
  }

  private async readCameraStates(tenantId: string, siteId: string): Promise<{ states: LiveStateSnapshot[]; capturedAt: string } | null> {
    try {
      const response = ReportCameraStatusResponseSchema.parse(await this.readGatewayReport(REPORT_CAMERA_STATUS_PATH, { tenantId, siteId }));
      if (response.tenantId !== tenantId || response.siteId !== siteId) throw new Error('Camera status scope mismatch');
      return { capturedAt: response.capturedAt, states: response.cameras.map(camera => ({
        cameraId: camera.id, status: camera.status === 'error' ? 'degraded' : camera.status,
      })) };
    } catch {
      this.logger.warn('Current projected camera status is unavailable for this report');
      return null;
    }
  }

  private uniqueIds(values: Array<string | undefined | null>) {
    return Array.from(
      new Set(
        values.map((value) => (typeof value === 'string' ? value.trim() : '')).filter(Boolean),
      ),
    );
  }

  private buildFallbackSummaryText(input: {
    i18n: ReturnType<typeof createReportI18n>;
    siteName: string;
    totalEntries?: number;
    alertCount: number;
  }) {
    if (input.totalEntries === undefined) {
      const alertCount = input.i18n.formatCount(input.alertCount, '0');
      return input.i18n.locale === 'ar'
        ? `يغطي هذا التقرير ${input.siteName}. إجمالي الدخول ليوم التقرير غير متاح. يتضمن التقرير ${alertCount} تنبيهات خلال الفترة المحددة.`
        : `This report covers ${input.siteName}. Reporting-day entry totals are unavailable. It includes ${alertCount} incidents in the selected window.`;
    }
    return input.i18n.formatMessage(input.i18n.strings.summary.text, {
      siteName: input.siteName,
      entries: input.i18n.formatCount(input.totalEntries, '0'),
      alerts: input.i18n.formatCount(input.alertCount, '0'),
    });
  }

  private summarizeReportLink(link: string | null) {
    if (!link) {
      return 'inline';
    }

    try {
      const parsed = new URL(link);
      if (
        parsed.hostname === 'storage.googleapis.com' ||
        parsed.hostname.endsWith('.storage.googleapis.com')
      ) {
        return '[stored-report-link]';
      }
      return `${parsed.origin}${parsed.pathname}`;
    } catch {
      return '[redacted-link]';
    }
  }

  private parseTenantReportCatalog() {
    const raw = process.env[REPORT_TENANT_CATALOG_ENV]?.trim();
    if (!raw) return {};

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      this.logger.warn(
        `${REPORT_TENANT_CATALOG_ENV} is invalid JSON; falling back to legacy report identity envs. ${(error as Error).message}`,
      );
      return {};
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      this.logger.warn(
        `${REPORT_TENANT_CATALOG_ENV} must be a JSON object; falling back to legacy report identity envs.`,
      );
      return {};
    }

    return normalizeTenantReportCatalog(parsed as Record<string, unknown>);
  }

  /**
   * THE ONE SEAM THE `REPORT_TENANT_CATALOG_SOURCE` FLAG MOVES (loose end T1-1, pack 03 WI-4).
   *
   * Every rule about what a report identity IS lives below this line and is untouched: the flag
   * changes only where the tenant map comes from, and therefore whether a customer the provisioning
   * saga created ten minutes ago is enumerated without a redeploy.
   *
   * `?? this.parseTenantReportCatalog()` is pack 03 D2's bootstrap discipline: the deploy-time JSON
   * is used while the runtime read has never succeeded since this pod started, and never after. A
   * FAILED refresh does not land here at all — the reader keeps serving its last good revision, so
   * a stale deploy value can never shadow a tenant the catalog already knows about.
   */
  private tenantReportCatalog(): Record<string, TenantReportIdentity> {
    const live = this.tenantCatalog?.current();
    return live ? normalizeTenantReportCatalog(live) : this.parseTenantReportCatalog();
  }

  private resolveTenantIdsFromReportCatalog() {
    return Object.keys(this.tenantReportCatalog());
  }

  private resolveTenantReportIdentity(input: {
    tenantId: string;
    agents: AgentEntity[];
    preparedForFallback: string;
    locale?: string;
  }): Required<Pick<TenantReportIdentity, 'siteName' | 'preparedFor'>> &
    Pick<TenantReportIdentity, 'siteLocation' | 'siteScope'> {
    const tenantConfig = this.tenantReportCatalog()[input.tenantId.trim()];
    const legacySiteName = normalizeReportIdentityField(process.env.REPORT_SITE_NAME);
    const derivedSiteName = displayResourceName(undefined, 'site', input.locale);
    return {
      siteName: tenantConfig?.siteName ?? legacySiteName ?? derivedSiteName,
      siteLocation:
        tenantConfig?.siteLocation ??
        normalizeReportIdentityField(process.env.REPORT_SITE_LOCATION),
      preparedFor:
        tenantConfig?.preparedFor ??
        normalizeReportIdentityField(process.env.REPORT_PREPARED_FOR) ??
        input.preparedForFallback,
      siteScope: tenantConfig?.siteScope,
    };
  }

  private resolveTenantReportSiteScope(tenantId: string, fallback: string) {
    return this.tenantReportCatalog()[tenantId.trim()]?.siteScope ?? fallback;
  }

  private buildExecutionContext(input: {
    windowMs: number;
    site: string;
    tenantId: string;
    localeInput?: ReportLocaleInput;
    now?: number;
    reportRunId?: string;
  }): ReportRunContext {
    const now = input.now ?? Date.now();
    const generatedAt = new Date(now).toISOString();
    const from = new Date(now - input.windowMs).toISOString();
    const localeContext = toReportLocaleContext(input.localeInput);
    const normalizedContext = normalizeReportRunContext(input.localeInput);
    const timezone =
      normalizedContext.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC';

    return normalizeReportRunContext({
      reportRunId: input.reportRunId ?? this.createReportId(input.tenantId, now),
      tenantId: input.tenantId,
      site: input.site,
      locale: createReportI18n(input.localeInput).locale,
      timezone,
      from,
      to: generatedAt,
      generatedAt,
      user: localeContext.user,
      tenant: localeContext.tenant,
    });
  }

  private isLegacyScheduledFallback(settings: ReportSettingsValue) {
    return (
      settings.emails.length === 0 &&
      settings.delivery.email.enabled === false &&
      settings.delivery.email.useConfiguredRecipients === true &&
      settings.delivery.email.recipients.length === 0 &&
      settings.locale === undefined &&
      settings.timezone === undefined &&
      settings.schedule === undefined &&
      settings.templateMetadata === undefined
    );
  }

  private resolveScheduledCron(settings: ReportSettingsValue, legacyFallback: boolean) {
    const cron = settings.schedule?.cron?.trim();
    if (cron) {
      return cron;
    }
    return legacyFallback ? '0 2 * * *' : undefined;
  }

  private resolveScheduledTimezone(settings: ReportSettingsValue, legacyFallback: boolean) {
    const timezone =
      settings.schedule?.timezone?.trim() ||
      settings.timezone?.trim() ||
      (legacyFallback ? Intl.DateTimeFormat().resolvedOptions().timeZone : undefined) ||
      'UTC';
    return timezone;
  }

  private getScheduleTimeParts(now: number, timezone: string) {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
      hourCycle: 'h23',
    });
    const parts = formatter.formatToParts(new Date(now));
    const byType = new Map(parts.map((part) => [part.type, part.value]));
    const weekdayMap: Record<string, number> = {
      Sun: 0,
      Mon: 1,
      Tue: 2,
      Wed: 3,
      Thu: 4,
      Fri: 5,
      Sat: 6,
    };

    return {
      year: Number(byType.get('year') ?? 0),
      month: Number(byType.get('month') ?? 0),
      dayOfMonth: Number(byType.get('day') ?? 0),
      hour: Number(byType.get('hour') ?? 0),
      minute: Number(byType.get('minute') ?? 0),
      dayOfWeek: weekdayMap[byType.get('weekday') ?? 'Sun'] ?? 0,
    };
  }

  private isWildcardCronField(field: string) {
    return field.trim() === '*';
  }

  private normalizeCronValue(value: string, min: number, max: number, allowSundaySeven = false) {
    const parsed = Number(value);
    if (!Number.isInteger(parsed)) {
      return undefined;
    }
    if (allowSundaySeven && parsed === 7) {
      return 0;
    }
    if (parsed < min || parsed > max) {
      return undefined;
    }
    return parsed;
  }

  private matchesCronToken(
    token: string,
    value: number,
    min: number,
    max: number,
    allowSundaySeven = false,
  ) {
    const normalizedToken = token.trim();
    if (!normalizedToken) {
      return false;
    }
    if (normalizedToken === '*') {
      return true;
    }

    const [base, stepText] = normalizedToken.split('/');
    const step =
      stepText === undefined
        ? undefined
        : Number.isInteger(Number(stepText)) && Number(stepText) > 0
          ? Number(stepText)
          : undefined;
    if (stepText !== undefined && step === undefined) {
      return false;
    }

    if (base === '*') {
      return step === undefined ? true : (value - min) % step === 0;
    }

    if (base.includes('-')) {
      const [startText, endText] = base.split('-');
      const start = this.normalizeCronValue(startText, min, max, allowSundaySeven);
      const end = this.normalizeCronValue(endText, min, max, allowSundaySeven);
      if (start === undefined || end === undefined || end < start || value < start || value > end) {
        return false;
      }
      return step === undefined ? true : (value - start) % step === 0;
    }

    const exact = this.normalizeCronValue(base, min, max, allowSundaySeven);
    if (exact === undefined) {
      return false;
    }
    if (step === undefined) {
      return value === exact;
    }
    return value >= exact && (value - exact) % step === 0;
  }

  private matchesCronField(
    field: string,
    value: number,
    min: number,
    max: number,
    allowSundaySeven = false,
  ) {
    return field
      .split(',')
      .some((token) => this.matchesCronToken(token, value, min, max, allowSundaySeven));
  }

  private matchesCronExpression(
    cronExpression: string,
    time: {
      month: number;
      dayOfMonth: number;
      hour: number;
      minute: number;
      dayOfWeek: number;
    },
  ) {
    const fields = cronExpression.trim().split(/\s+/);
    if (fields.length !== 5) {
      return false;
    }

    const [minuteField, hourField, dayOfMonthField, monthField, dayOfWeekField] = fields;
    const minuteMatch = this.matchesCronField(minuteField, time.minute, 0, 59);
    const hourMatch = this.matchesCronField(hourField, time.hour, 0, 23);
    const monthMatch = this.matchesCronField(monthField, time.month, 1, 12);
    const dayOfMonthMatch = this.matchesCronField(dayOfMonthField, time.dayOfMonth, 1, 31);
    const dayOfWeekMatch = this.matchesCronField(dayOfWeekField, time.dayOfWeek, 0, 6, true);

    const dayMatch =
      this.isWildcardCronField(dayOfMonthField) && this.isWildcardCronField(dayOfWeekField)
        ? true
        : this.isWildcardCronField(dayOfMonthField)
          ? dayOfWeekMatch
          : this.isWildcardCronField(dayOfWeekField)
            ? dayOfMonthMatch
            : dayOfMonthMatch || dayOfWeekMatch;

    return minuteMatch && hourMatch && monthMatch && dayMatch;
  }

  private shouldRunScheduledReport(
    tenantId: string,
    settings: ReportSettingsValue,
    now: number,
  ): ScheduledTickDecision {
    const legacyFallback = this.isLegacyScheduledFallback(settings);
    if (!legacyFallback && settings.schedule?.enabled === false) {
      return { due: false, legacyFallback };
    }
    if (!legacyFallback && settings.delivery.email.enabled === false) {
      return { due: false, legacyFallback };
    }

    const cronExpression = this.resolveScheduledCron(settings, legacyFallback);
    if (!cronExpression) {
      return { due: false, legacyFallback };
    }

    const timezone = this.resolveScheduledTimezone(settings, legacyFallback);

    try {
      const localTime = this.getScheduleTimeParts(now, timezone);
      if (!this.matchesCronExpression(cronExpression, localTime)) {
        return { due: false, legacyFallback };
      }

      // The identity of this firing. It used to be de-duplicated in a per-process Map,
      // which only excluded a second run inside one pod; it is now the key of a durable
      // lease (claimScheduledTick), so a second replica reaching the same minute loses.
      const tickKey = `${cronExpression}|${timezone}|${localTime.year}-${String(
        localTime.month,
      ).padStart(2, '0')}-${String(localTime.dayOfMonth).padStart(2, '0')}T${String(
        localTime.hour,
      ).padStart(2, '0')}:${String(localTime.minute).padStart(2, '0')}`;

      return { due: true, legacyFallback, timezone, tickKey };
    } catch (error) {
      this.logger.warn(
        `Scheduled report skipped for tenant ${tenantId}: invalid timezone or cron (${timezone}, ${cronExpression}) - ${(error as Error).message}`,
      );
      return { due: false, legacyFallback };
    }
  }

  private async timeFactStage<T>(stage: 'scope-directory' | 'window-observations' | 'analytics-observations' | 'incidents' | 'operator-facts' | 'site-facts' | 'forecast' | 'camera-history' | 'business-analysis', read: () => Promise<T>): Promise<T> {
    const started = Date.now();
    let outcome = 'failed';
    try {
      const result = await read();
      outcome = 'completed';
      return result;
    } finally {
      this.logger.log(`Report fact stage=${stage} outcome=${outcome} elapsedMs=${Math.max(0, Date.now() - started)}`);
    }
  }

  private async resolveSiteScope(site: string, tenantId: string): Promise<SiteScope> {
    const tenantFilter = { tenantId };
    const agentFilter = site === 'all' ? tenantFilter : { ...tenantFilter, siteId: site };
    const cameraFilter = site === 'all' ? tenantFilter : { ...tenantFilter, siteId: site };

    const [agents, cameras] = await this.timeFactStage('scope-directory', () => Promise.all([
      this.agentModel.find(agentFilter).lean().exec(),
      this.cameraModel
      .find(cameraFilter, { cameraId: 1, agentId: 1, siteId: 1, name: 1 })
      .lean()
      .exec(),
    ]));
    const agentIds = this.uniqueIds(agents.map((agent) => agent.id));
    const cameraIdsFromCameras = this.uniqueIds(cameras.map((camera) => camera.cameraId));
    const perimeters = await this.perimeterModel
      .find(
        site === 'all'
          ? tenantFilter
          : {
              ...tenantFilter,
              $or: [{ agentId: { $in: agentIds } }, { cameraId: { $in: cameraIdsFromCameras } }],
            },
      )
      .lean()
      .exec();

    const cameraIds = this.uniqueIds([
      ...cameraIdsFromCameras,
      ...perimeters.map((perimeter) => perimeter.cameraId),
    ]);
    const perimeterIds = this.uniqueIds(perimeters.map((perimeter) => perimeter.id));
    const footfallPerimeterIds = this.uniqueIds(
      perimeters
        .filter((perimeter) => perimeter.type === 'footfall')
        .map((perimeter) => perimeter.id),
    );
    const perimeterCameraIds = this.uniqueIds(perimeters.map((perimeter) => perimeter.cameraId));

    return {
      agents,
      agentIds,
      cameras,
      cameraIds,
      perimeters,
      perimeterIds,
      footfallPerimeterIds,
      perimeterCameraIds,
    };
  }

  async resolveGenerationCameras(site: string, tenantId: string, generationScope: ReportGenerationScope, allowArchived = false) {
    const inventory = await this.resolveAuthoritativeCameras(site, tenantId, generationScope);
    if (!allowArchived && inventory.siteStatus === 'archived') throw new ForbiddenException('Archived sites cannot create new reports');
    return { cameraIds: [...inventory.keys.keys()].sort(), cameraAliases: [...inventory.keys.entries()]
      .map(([registryId, aliases]) => ({ registryId, aliases: [...aliases].sort() }))
      .sort((a, b) => a.registryId.localeCompare(b.registryId)) };
  }

  async authorizeGenerationRequest(request: GenerationRequest) {
    const current = reportGenerationScopeSchema.parse(await this.readGatewayReport(
      '/api/internal/reports/generation-authority', { tenantId: request.tenantId, principalId: request.actorId },
    ));
    if (current.tenantId !== request.tenantId || current.principalId !== request.actorId ||
        (request.scope.tenantWideAuthority && !current.tenantWideAuthority)) {
      throw new ForbiddenException('Report generation authority is unavailable');
    }
    const inventory = await this.resolveGenerationCameras(request.scope.siteId, request.tenantId, current, true);
    if (!request.scope.cameraIds.length || request.scope.cameraIds.some(id => !inventory.cameraIds.includes(id))) {
      throw new ForbiddenException('Report generation cameras are no longer authorized');
    }
    const wanted = new Set(request.scope.cameraIds);
    return { generationScope: { ...current, allowedCameraIds: [...request.scope.cameraIds],
      tenantWideAuthority: request.scope.tenantWideAuthority },
      cameraAliases: inventory.cameraAliases.filter(row => wanted.has(row.registryId)) };
  }

  private async resolveAuthoritativeCameras(site: string, tenantId: string, generationScope?: ReportGenerationScope, allowEmptySummary = false) {
    const allowEmpty = allowEmptySummary && generationScope?.tenantWideAuthority === true;
    const restrict = <T extends {keys: Map<string, string[]>; aliases: Map<string, string>; siteIds?: string[];
      cameraSites?: Map<string,string>; cameras?: Map<string, {name?: string; agentId?: string; zoneId?: string}>}>(inventory: T): T => {
      if (!generationScope) return inventory;
      const authority = reportGenerationScopeSchema.parse(generationScope);
      if (authority.tenantId !== tenantId) throw new ForbiddenException('Report camera scope mismatch');
      const allowed = new Set(authority.allowedCameraIds);
      const keys = new Map([...inventory.keys].filter(([id]) => allowed.has(id)));
      if (!keys.size && !(allowEmpty && !inventory.keys.size))
        throw new ForbiddenException('No current authorized report cameras');
      const aliases = new Map([...inventory.aliases].filter(([, id]) => keys.has(id)));
      const cameraSites = inventory.cameraSites && new Map([...inventory.cameraSites].filter(([id]) => keys.has(id)));
      return {...inventory, keys, aliases,
        ...(cameraSites ? {cameraSites, siteIds: [...new Set(cameraSites.values())]} : {}),
        ...(inventory.cameras ? {cameras: new Map([...inventory.cameras].filter(([id]) => keys.has(id)))} : {})};
    };
    if (site === 'all') {
      const inventory = await listReportTenantCameras(tenantId,
        (command, payload) => this.readSiteOwner('topology', command, payload), allowEmpty);
      return restrict({...inventory, siteName: undefined, siteStatus: undefined});
    }
    let siteName: string | undefined;
    let siteStatus: unknown;
    const cameras = new Map<string, { name?: string; agentId?: string; zoneId?: string }>();
    const inventory = await listReportSiteCameras({tenantId,siteId:site},
      async (command,payload) => {
        const reply = await this.readSiteOwner('topology',command,payload);
        if (command === 'sites.list') {
          const rows = (reply as {data?: {id?: string; tenantId?: string; name?: unknown; status?: unknown}[]})?.data;
          if (Array.isArray(rows)) {
            const selected = rows.find(row => row.id === site && row.tenantId === tenantId);
            siteName = typeof selected?.name === 'string' && selected.name.trim() ? selected.name : undefined;
            siteStatus = selected?.status;
          }
        }
        if (command === 'cameras.list') {
          const rows = (reply as {data?: Array<{id: string; name?: string; agentId?: string; zoneId?: string}>})?.data;
          for (const row of rows ?? []) cameras.set(row.id, row);
        }
        return reply;
      });
    if (inventory.keys.size > 500) throw new Error('Whole-site reports support at most 500 cameras');
    if (siteStatus !== undefined && siteStatus !== 'active' && siteStatus !== 'archived') {
      throw new ServiceUnavailableException('Report site activity status is unavailable');
    }
    return restrict({...inventory, siteName, siteStatus, siteIds: [site],
      cameraSites: new Map([...inventory.keys.keys()].map(id => [id, site])),
      cameras: new Map([...cameras].filter(([id]) => inventory.keys.has(id)))});
  }

  async resolveSummaryCameraAuthority(site: string, tenantId: string, generationScope: ReportGenerationScope) {
    try {
      return await this.resolveAuthoritativeCameras(site, tenantId, generationScope, true);
    } catch (error) {
      if (error instanceof ForbiddenException) throw error;
      throw new ServiceUnavailableException('Report camera authority is unavailable');
    }
  }

  private async readReportLocationNames(tenantId: string, authority: {
    siteIds: string[]; cameraSites: Map<string, string>;
    cameras?: Map<string, {agentId?: string; zoneId?: string}>;
  }) {
    const floors = new Map<string, string>();
    const zones = new Map<string, string>();
    try {
      const sites = new Set(authority.siteIds);
      const admittedFloors = new Map<string, string>();
      const admittedZones = new Map<string, string>();
      for (const [id, camera] of authority.cameras ?? []) {
        const siteId = authority.cameraSites.get(id);
        if (!siteId || !sites.has(siteId) || !camera.agentId) continue;
        if (admittedFloors.has(camera.agentId) && admittedFloors.get(camera.agentId) !== siteId) throw new Error('Ambiguous report floor');
        admittedFloors.set(camera.agentId, siteId);
        if (camera.zoneId) {
          if (admittedZones.has(camera.zoneId) && admittedZones.get(camera.zoneId) !== camera.agentId) throw new Error('Ambiguous report zone');
          admittedZones.set(camera.zoneId, camera.agentId);
        }
      }
      if (!admittedFloors.size) return { floors, zones };
      const verifiedFloors = new Set<string>();
      const seen = new Set<string>();
      let exhausted = false;
      for (let page = 1; page <= 50; page++) {
        const reply = await this.readSiteOwner('topology', 'agents.list', {
          tenantId, query: { ...(sites.size === 1 ? {siteId: authority.siteIds[0]} : {}), page, limit: 200 },
        }) as { data?: Array<{id: string; tenantId: string; siteId: string; name?: string}>; meta?: {page: number; limit: number} };
        if (!Array.isArray(reply?.data) || reply.data.length > 200 || reply.meta?.page !== page || reply.meta.limit !== 200) throw new Error('Invalid floor inventory');
        for (const row of reply.data) {
          if (row.tenantId !== tenantId || typeof row.siteId !== 'string' || !row.siteId.trim() || row.siteId !== row.siteId.trim() || typeof row.id !== 'string' || !row.id.trim() || row.id !== row.id.trim() || seen.has(row.id)) throw new Error('Foreign/duplicate floor');
          seen.add(row.id);
          if (!admittedFloors.has(row.id)) continue;
          if (admittedFloors.get(row.id) !== row.siteId) throw new Error('Foreign report floor');
          verifiedFloors.add(row.id);
          if (typeof row.name === 'string' && row.name.trim()) floors.set(row.id, row.name);
        }
        if (reply.data.length < 200) { exhausted = true; break; }
      }
      if (!exhausted) throw new Error('Truncated floor inventory');
      const rows = await this.readSiteOwner('topology', 'zones.list', { tenantId }) as Array<{id: string; tenantId?: string; floorId: string; name?: string}>;
      if (!Array.isArray(rows) || rows.length > 10_000) throw new Error('Invalid zone inventory');
      const zoneIds = new Set<string>();
      for (const row of rows) {
        if ((row?.tenantId !== undefined && row.tenantId !== tenantId) || typeof row?.id !== 'string' || !row.id.trim() || row.id !== row.id.trim() || typeof row.floorId !== 'string' || zoneIds.has(row.id)) throw new Error('Invalid/duplicate zone');
        zoneIds.add(row.id);
        if (admittedZones.has(row.id) && admittedZones.get(row.id) !== row.floorId) throw new Error('Foreign report zone');
        if (verifiedFloors.has(row.floorId) && typeof row.name === 'string' && row.name.trim()) zones.set(row.id, row.name);
      }
      return { floors, zones };
    } catch {
      return { floors: new Map<string, string>(), zones: new Map<string, string>() };
    }
  }

  private async readReportAlertLabels(tenantId: string) {
    try {
      const rows = await this.readSiteOwner('alerts', 'alert-types.list', { tenantId }) as Array<{key: string; label?: string; tenantId?: string}>;
      if (!Array.isArray(rows) || rows.length > 10_000) throw new Error('Invalid alert taxonomy');
      const labels = new Map<string, string>();
      const keys = new Set<string>();
      for (const row of rows) {
        if (typeof row?.key !== 'string' || !row.key.trim() || row.key !== row.key.trim() || keys.has(row.key) || (row.tenantId !== undefined && row.tenantId !== tenantId)) throw new Error('Foreign/duplicate alert taxonomy');
        keys.add(row.key);
        if (typeof row.label === 'string' && row.label.trim()) labels.set(row.key, row.label);
      }
      return labels;
    } catch {
      return new Map<string, string>();
    }
  }

  async validateReportRecipientSites(tenantId: string, assignments: ReportRecipientSites[]) {
    const selected = new Set(assignments.flatMap(row => row.siteIds));
    if (!selected.size) return;
    let reply: unknown;
    try { reply = await this.readSiteOwner('topology', 'sites.list', { tenantId }); }
    catch { throw new ServiceUnavailableException('Report recipient site inventory is unavailable'); }
    const rows = (reply as { data?: unknown })?.data;
    if (!Array.isArray(rows) || rows.length > 10_000 || rows.some(row => !row ||
      row.tenantId !== tenantId || typeof row.id !== 'string' || !row.id || row.id !== row.id.trim()) ||
      new Set(rows.map(row => row.id)).size !== rows.length) {
      throw new ServiceUnavailableException('Report recipient site inventory is unavailable');
    }
    const sites = new Set(rows.map(row => row.id));
    if ([...selected].some(site => !sites.has(site))) {
      throw new BadRequestException('Report recipient sites must belong to this tenant');
    }
  }

  private summarizeLiveStates(
    states: LiveStateSnapshot[],
    cameras: SiteScope['cameras'],
  ): ReportLiveStateSummary {
    const cameraNamesById = new Map(
      cameras.map((camera) => [camera.cameraId, camera.name] as const),
    );
    const configuredCameraIds = [...new Set(cameras.map((camera) => camera.cameraId))];
    const configuredCameraIdSet = new Set(configuredCameraIds);
    const latestStateByCamera = new Map<string, LiveStateSnapshot>();
    for (const state of states) {
      if (!configuredCameraIdSet.has(state.cameraId)) continue;
      const previous = latestStateByCamera.get(state.cameraId);
      if (!previous || (state.updatedAt ?? 0) >= (previous.updatedAt ?? 0)) {
        latestStateByCamera.set(state.cameraId, state);
      }
    }
    let cameraOnline = 0;
    let cameraDegraded = 0;
    let cameraOffline = 0;
    let cameraUnknown = 0;
    let earliestObservedAt: number | undefined;
    let latestObservedAt: number | undefined;
    const offlineCameras: OfflineCameraEntry[] = [];
    for (const cameraId of configuredCameraIds) {
      const state = latestStateByCamera.get(cameraId);
      const observedAt = typeof state?.updatedAt === 'number'
        ? new Date(state.updatedAt).getTime()
        : Number.NaN;
      if (Number.isFinite(observedAt)) {
        earliestObservedAt = Math.min(earliestObservedAt ?? observedAt, observedAt);
        latestObservedAt = Math.max(latestObservedAt ?? observedAt, observedAt);
      }
      const normalizedStatus =
        typeof state?.status === 'string' ? state.status.trim().toLowerCase() : '';
      if (CAMERA_HEALTH_ONLINE_STATUSES.has(normalizedStatus)) {
        cameraOnline += 1;
      } else if (normalizedStatus === 'degraded') {
        cameraDegraded += 1;
      } else if (normalizedStatus === 'offline') {
        cameraOffline += 1;
        offlineCameras.push({
          cameraId,
          location: cameraNamesById.get(cameraId) ?? '',
          lastHeartbeat: state?.updatedAt && Number.isFinite(observedAt)
            ? new Date(observedAt).toISOString().replace('T', ' ').slice(0, 19)
            : 'Unknown',
        });
      } else {
        cameraUnknown += 1;
      }
    }
    offlineCameras.sort(
      (left, right) =>
        left.location.localeCompare(right.location) || left.cameraId.localeCompare(right.cameraId),
    );

    const template = {
      observedFrom: earliestObservedAt === undefined ? null : new Date(earliestObservedAt).toISOString(),
      dataThrough: latestObservedAt === undefined ? null : new Date(latestObservedAt).toISOString(),
      cameraTotal: configuredCameraIds.length,
      cameraOnline,
      cameraDegraded,
      cameraOffline,
      cameraUnknown,
      cameraHealth:
        configuredCameraIds.length > 0 && cameraUnknown === 0
          ? Number(((cameraOnline / configuredCameraIds.length) * 100).toFixed(1))
          : undefined,
      systemUptimePct: undefined,
      offlineCameras,
    };
    return template;
  }

  private toReportRecord(value: unknown): Record<string, unknown> | undefined {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  }

  private toReportString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  }

  private toReportFiniteNumber(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  }

  private buildQueueBreachReportEntries(
    alerts: Array<{
      category?: string;
      type?: string;
      cameraId?: string;
      alertLabel?: string;
      cameraName?: string;
      testReplay?: boolean;
      zoneName?: string;
      zoneId?: string;
      ts: number;
      severity?: string;
      payload?: unknown;
    }>,
  ): QueueBreachReportEntry[] {
    return alerts.flatMap((alert) => {
      const payload = this.toReportRecord(alert.payload);
      const aiRule = this.toReportRecord(payload?.aiRule);
      if (!aiRule || this.toReportString(aiRule.intent) !== 'queue_zone') {
        return [];
      }

      const metrics = this.toReportRecord(aiRule.metrics) ?? {};
      return [
        {
          alertType: this.toReportString(alert.type),
          alertLabel: alert.alertLabel,
          cameraName: alert.cameraName,
          testReplay: alert.testReplay,
          category: this.toReportString(alert.category),
          severity: this.toReportString(alert.severity),
          cameraId: this.toReportString(alert.cameraId),
          zoneName: this.toReportString(alert.zoneName),
          occurredAt: new Date(alert.ts).toISOString(),
          ruleId: this.toReportString(aiRule.ruleId),
          ruleName: this.toReportString(aiRule.ruleName),
          intent: 'queue_zone',
          geometryId: this.toReportString(aiRule.geometryId),
          calibrationVersion:
            this.toReportFiniteNumber(aiRule.calibrationVersion) ??
            this.toReportString(aiRule.calibrationVersion),
          criteriaHash: this.toReportString(aiRule.criteriaHash),
          criteriaSummary: this.toReportString(aiRule.criteriaSummary),
          queueDepth: this.toReportFiniteNumber(metrics.queueDepth),
          occupancy: this.toReportFiniteNumber(metrics.occupancy),
          subjectCount: this.toReportFiniteNumber(metrics.subjectCount),
        },
      ];
    });
  }

  /**
   * The unique index is the lock, so a tick must not run before it exists. On a fresh
   * collection two replicas would otherwise both insert and both send. Awaited once per
   * process; a failed build is not cached, or one blip would leave the lock unbuilt for
   * the life of the pod.
   */
  private ensureScheduledTickIndexes() {
    if (!this.scheduledTickIndexesReady) {
      this.scheduledTickIndexesReady = this.scheduledTickModel.createIndexes().catch((error) => {
        this.scheduledTickIndexesReady = undefined;
        throw error;
      });
    }
    return this.scheduledTickIndexesReady;
  }

  /**
   * Only recovery can reclaim an existing firing, after validating its saved scope.
   * The unique index arbitrates fresh claims, and an atomic update arbitrates recovery.
   */
  private async claimScheduledTick(
    tenantId: string, tickKey: string, now: number, executionContext?: ReportRunContext,
  ) {
    const claimToken = `${this.workerId}:${randomUUID()}`;
    const claimedAt = new Date(now);
    const claim = { claimToken, claimedAt, claimExpiresAt: new Date(now + SCHEDULED_TICK_LEASE_MS) };
    try {
      await this.ensureScheduledTickIndexes();
      if (executionContext) {
        await this.scheduledTickModel.create({
          tenantId,
          tickKey,
          scheduledAt: new Date(Math.floor(now / MINUTE_MS) * MINUTE_MS),
          executionContext,
          expiresAt: new Date(now + SCHEDULED_TICK_RETENTION_MS),
          ...claim,
        });
        return claimToken;
      }
      const claimed = await this.scheduledTickModel
        .findOneAndUpdate(
          {
            tenantId,
            tickKey,
            completedAt: { $exists: false },
            expiresAt: { $gt: claimedAt },
            $or: [{ claimExpiresAt: { $exists: false } }, { claimExpiresAt: { $lte: claimedAt } }],
          },
          {
            $set: claim,
            $unset: { lastError: '' },
          },
          { new: true },
        )
        .lean()
        .exec();
      return claimed ? claimToken : undefined;
    } catch (error) {
      if ((error as { code?: number }).code === MONGO_DUPLICATE_KEY_CODE) {
        return undefined;
      }
      // An unreadable lock is not permission to run: a scheduling tick that cannot prove
      // it is alone must not send. The caller logs it as a failed tick.
      throw error;
    }
  }

  private async completeScheduledTick(tenantId: string, tickKey: string, claimToken: string) {
    await this.scheduledTickModel
      .updateOne(
        { tenantId, tickKey, claimToken },
        {
          $set: { completedAt: new Date() },
          $unset: { claimToken: '', claimExpiresAt: '' },
        },
      )
      .exec();
  }

  private async releaseScheduledTick(
    tenantId: string, tickKey: string, claimToken: string, lastError?: string,
  ) {
    // `claimToken` in the filter is what stops a replica whose lease already expired from
    // releasing the claim a second replica now holds.
    await this.scheduledTickModel
      .updateOne(
        { tenantId, tickKey, claimToken },
        { ...(lastError ? { $set: { lastError } } : {}), $unset: { claimToken: '', claimExpiresAt: '' } },
      )
      .exec();
  }

  private async recoverScheduledTicks(
    tenantId: string, settings: ReportSettingsValue, site: string, windowMs: number,
    recipients: string[] | null, now: number,
  ) {
    const available = {
      tenantId, completedAt: { $exists: false }, expiresAt: { $gt: new Date(now) },
      $or: [{ claimExpiresAt: { $exists: false } }, { claimExpiresAt: { $lte: new Date(now) } }],
    };
    const ticks = await this.scheduledTickModel.find(available)
      .sort({ updatedAt: 1, _id: 1 }).limit(SCHEDULED_TICK_RECOVERY_LIMIT).lean().exec();
    for (const tick of ticks) {
      let claimToken: string | undefined;
      let failure = 'scheduled_tick_time_unverified';
      try {
        // Legacy expiry is insert-only and was written from the first claim clock.
        // Its UTC minute must reproduce the exact key; a local wall time is never guessed.
        const initialTime = tick.scheduledAt?.getTime() ??
          new Date(tick.expiresAt).getTime() - SCHEDULED_TICK_RETENTION_MS;
        const scheduledAt = Math.floor(initialTime / MINUTE_MS) * MINUTE_MS;
        if (!Number.isSafeInteger(scheduledAt) || scheduledAt > now) throw new Error(failure);
        const original = this.shouldRunScheduledReport(tenantId, settings, scheduledAt);
        failure = 'scheduled_tick_schedule_withdrawn_or_mismatched';
        if (!original.due || original.tickKey !== tick.tickKey) throw new Error(failure);
        const context = tick.executionContext
          ? normalizeReportRunContext(tick.executionContext)
          : this.buildExecutionContext({ tenantId, site, windowMs, now: scheduledAt,
              localeInput: { locale: settings.locale, timezone: original.timezone } });
        failure = 'scheduled_tick_scope_changed';
        if (context.site !== site) throw new Error(failure);
        failure = 'scheduled_tick_recipients_unavailable';
        if (!recipients?.length) throw new Error(failure);
        const from = Date.parse(context.from ?? ''), to = Date.parse(context.to ?? '');
        failure = 'scheduled_tick_context_invalid';
        if (context.tenantId !== tenantId || context.reportRunId !== this.createReportId(tenantId, scheduledAt) ||
            !Number.isSafeInteger(from) || !Number.isSafeInteger(to - from) || to !== scheduledAt || from >= to ||
            context.generatedAt !== context.to || !context.timezone || !['en', 'ar'].includes(context.locale ?? '') ||
            normalizeReportTimezone(context.timezone) !== normalizeReportTimezone(original.timezone)) throw new Error(failure);
        claimToken = await this.claimScheduledTick(tenantId, tick.tickKey, now);
        if (!claimToken) continue;
        failure = 'scheduled_tick_generation_failed';
        // Frozen facts/artifact and the outbox's natural source key win on replay.
        // A legacy row whose saved scope disagrees fails instead of generating new facts.
        const result = await this.run(to - from, site, true, tenantId, recipients,
          { locale: context.locale, timezone: context.timezone }, context, undefined, 'configured');
        if (result.delivery?.email?.retryable) {
          failure = 'scheduled_tick_delivery_unavailable';
          throw new DeliveryProviderError(failure, { retryable: true });
        }
        await this.completeScheduledTick(tenantId, tick.tickKey, claimToken);
      } catch (error) {
        if (claimToken) await this.releaseScheduledTick(tenantId, tick.tickKey, claimToken, failure);
        else await this.scheduledTickModel.updateOne({ ...available, tickKey: tick.tickKey }, { $set: { lastError: failure } }).exec();
        this.logger.error(`Scheduled report recovery failed for tenant ${tenantId}: ${failure}`);
      }
    }
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async runScheduled() {
    const windowMs = Number(process.env.REPORT_WINDOW_MS ?? 24 * 60 * 60 * 1000);
    const site = process.env.REPORT_SITE ?? 'all';
    const now = Date.now();
    // Bring the runtime catalog up to date before enumerating, when this cell reads one at all.
    // Cache-windowed and it never throws, so a control-plane outage costs a tick its freshness and
    // not its run — the reader keeps serving the last catalog it successfully read.
    await this.tenantCatalog?.refresh();
    // Tenant enumeration comes from the runtime catalog when `REPORT_TENANT_CATALOG_SOURCE=catalog`
    // and from REPORT_TENANT_CATALOG_JSON (Helm-supplied, deploy-validated) otherwise. Never from a
    // per-minute distinct() sweep of the agent collection.
    const tenants = this.resolveTenantIdsFromReportCatalog();
    if (!tenants.length) {
      this.logger.warn('Scheduled report skipped: no tenants found');
      return;
    }
    for (const tenantId of tenants) {
      const currentTenantId = String(tenantId);
      try {
        const settings = await this.reportSettings.getSettings(currentTenantId);
        const schedule = this.shouldRunScheduledReport(currentTenantId, settings, now);

        const legacyFallback = schedule.legacyFallback;
        const tenantSite = this.resolveTenantReportSiteScope(currentTenantId, site);
        const email = settings.delivery.email;
        const recipients = email.useConfiguredRecipients === false
          ? null
          : normalizeReportRecipientEmails(settings.emails).filter(recipient =>
              email.recipientSites?.some(assignment =>
                assignment.email === recipient && assignment.siteIds.includes(tenantSite)));
        const sendEmail = legacyFallback ? true : settings.delivery.email.enabled;

        await this.recoverScheduledTicks(currentTenantId, settings, tenantSite, windowMs, recipients, now);

        if (!schedule.due) continue;
        const localeInput: ReportLocaleInput = {
          ...(settings.locale ? { locale: settings.locale } : {}),
          ...(schedule.timezone ? { timezone: schedule.timezone } : {}),
        };

        if (!sendEmail) {
          continue;
        }

        if (recipients === null) {
          this.logger.warn(
            `Scheduled report skipped for tenant ${currentTenantId}: configured recipients disabled`,
          );
          continue;
        }

        if (recipients.length === 0) {
          this.logger.warn(
            `Scheduled report skipped for tenant ${currentTenantId}: no configured recipients assigned to the selected site`,
          );
          continue;
        }

        // Everything above is a pure decision. The lease is taken here, immediately
        // before the only side effect, so a replica that loses the race has done no work.
        // The run identity is derived from the tick, not from Date.now(), so the delivery
        // job's natural key (tenant + sourceId + channel + recipient) is the same value for
        // every replica that runs this firing. The unique index on that key is what makes a
        // duplicated tick collapse into one job instead of a second email.
        const executionContext = this.buildExecutionContext({
          windowMs,
          site: tenantSite,
          tenantId: currentTenantId,
          localeInput,
          now: Math.floor(now / MINUTE_MS) * MINUTE_MS,
        });
        const claimToken = await this.claimScheduledTick(currentTenantId, schedule.tickKey, now, executionContext);
        if (!claimToken) continue;
        try {
          const result = await this.run(
            windowMs,
            tenantSite,
            sendEmail,
            currentTenantId,
            recipients,
            localeInput,
            executionContext,
            undefined,
            'configured',
          );
          if (result.delivery?.email?.retryable) {
            throw new DeliveryProviderError('scheduled_tick_delivery_unavailable', { retryable: true });
          }
          await this.completeScheduledTick(currentTenantId, schedule.tickKey, claimToken);
        } catch (error) {
          // Hand the lease straight back rather than waiting it out: a transient failure
          // should be retryable on the next recovery pass.
          await this.releaseScheduledTick(currentTenantId, schedule.tickKey, claimToken,
            error instanceof DeliveryProviderError ? 'scheduled_tick_delivery_unavailable' : 'scheduled_tick_generation_failed');
          throw error;
        }
      } catch (error) {
        this.logger.error(
          `Scheduled report failed for tenant ${currentTenantId}: ${(error as Error).message}`,
        );
      }
    }
  }

  async run(
    windowMs: number,
    site: string,
    sendEmail: boolean,
    tenantId: string,
    recipients?: string[] | null,
    localeInput?: ReportLocaleInput,
    executionContext?: ReportRunContext,
    natsTenantContext?: ReportsNatsTenantContext,
    recipientSelection: 'configured' | 'explicit' = 'explicit',
    generationScope?: ReportGenerationScope,
  ) {
    let runContext: ReportRunContext | undefined;
    try {
      if (!tenantId.trim()) {
        throw new Error('tenantId is required for report generation');
      }
      const parsedNow = executionContext?.to ? Date.parse(executionContext.to) : Number.NaN;
      const now = Number.isFinite(parsedNow) ? parsedNow : Date.now();
      const parsedFrom = executionContext?.from ? Date.parse(executionContext.from) : Number.NaN;
      const from = Number.isFinite(parsedFrom) ? parsedFrom : now - windowMs;
      runContext =
        executionContext ??
        this.buildExecutionContext({
          windowMs,
          site,
          tenantId,
          localeInput,
          now,
        });
      // Run admission uses the current owner receipt even for an already frozen key.
      // Reuse it during fresh assembly rather than fetching the same inventory twice.
      const runInventory = await this.resolveAuthoritativeCameras(site, tenantId, generationScope);
      const archivedSite = runInventory?.siteStatus === 'archived';
      const templateData = await this.buildTemplateData(
        windowMs,
        site,
        tenantId,
        localeInput,
        runContext,
        runInventory, undefined, generationScope,
      );
      runContext = templateData.meta.runContext ?? runContext;
      if (archivedSite && !(await this.reportSnapshots.readRun(tenantId, runContext.reportRunId!)).artifact) {
        throw new ForbiddenException('Archived sites cannot create report artifacts');
      }
      const artifactContext = runContext;
      // Each caller is admitted above; only artifact work joins the per-pod printer queue.
      const { pdfBuffer, filename, link } = await this.artifactWork.run(tenantId, runContext.reportRunId!, async () => {
        let pdfBuffer: Buffer | Uint8Array;
        let filename: string;
        let link: string | null;
        const row = await this.reportSnapshots.readRun(tenantId,artifactContext.reportRunId!);
        if (archivedSite && !row.artifact) {
          throw new ForbiddenException('Archived sites cannot create report artifacts');
        }
        const bucket = row.artifact?.bucket ?? process.env.GCS_REPORTS_BUCKET;
        if (row.artifact && !this.storage.isEnabled()) throw new Error('Committed report artifact storage is unavailable');
        if (bucket && this.storage.isEnabled()) {
          const objectKey = reportArtifactObjectKey(tenantId,row.reportRunId);
          const binding = (version:string) => reportArtifactBinding(row,version);
          if (row.artifact?.objectKey && row.artifact.objectKey !== objectKey) throw new Error('Report artifact key mismatch');
          let stored = await this.storage.inspectReportArtifact(bucket,objectKey,binding,row.artifact);
          if (!stored) {
            if (archivedSite) throw new ForbiddenException('Archived sites cannot regenerate report artifacts');
            const rendered = await this.renderBrandedPdf(templateData,artifactContext,artifactContext);
            stored = await this.storage.createReportArtifact({bucket,objectKey,buffer:this.toBuffer(rendered.pdfBuffer),
              filename:rendered.filename,rendererVersion:`${REPORT_ARTIFACT_RENDERER_VERSION}:${resolveReportRendererMode()}`,binding});
          }
          const winner = archivedSite ? row.artifact! : await this.reportSnapshots.saveArtifact(tenantId,row.reportRunId,stored.artifact);
          // Mongo winner and object generation are both immutable; never return losing renderer bytes.
          const verified = await this.storage.inspectReportArtifact(bucket,objectKey,binding,winner);
          if (!verified) throw new Error('Committed report artifact could not be read');
          pdfBuffer = verified.buffer;
          filename = winner.filename;
          link = await this.storage.signReportArtifact(winner);
        } else {
          const rendered = await this.renderBrandedPdf(templateData,localeInput,artifactContext);
          pdfBuffer = rendered.pdfBuffer;
          filename = rendered.filename;
          link = await this.storePdf(pdfBuffer,filename,tenantId);
        }
        return { pdfBuffer, filename, link };
      });
      let emailDelivery: Array<{ _id?: unknown; id?: string; recipientMasked?: string; status?: string;
        providerAcceptanceState?: string; state?: string; dryRun?: boolean;
        callbackEvidence?: { authenticatedCallback?: boolean; state?: string } }> = [];
      let deliveryFailure: { status: 'failed' | 'unknown'; providerAcceptanceState?: string; retryable: boolean } | undefined;
      if (sendEmail) {
        try {
          emailDelivery = archivedSite
            ? await this.deliveryOutbox?.listForTenant({tenantId, sourceDomain:'reports',
                sourceId:runContext.reportRunId, channel:'email'}) ?? []
            : (await this.sendEmail(
            templateData,
            link,
            filename,
            pdfBuffer,
            recipients,
            runContext,
            recipientSelection,
          )) ?? [];
        } catch (error) {
          // The PDF is already committed. Delivery cannot turn it into a failed generation.
          const definiteRefusal = error instanceof DeliveryProviderError && !error.acceptanceIndeterminate;
          deliveryFailure = {
            status: definiteRefusal && !error.retryable || error instanceof BadRequestException ? 'failed' : 'unknown',
            providerAcceptanceState: definiteRefusal ? (error.retryable ? 'not_started' : 'rejected') : undefined,
            retryable: definiteRefusal && error.retryable,
          };
          // A lost enqueue acknowledgement may still have created jobs. Read their actual state.
          if (this.deliveryOutbox) {
            try {
              emailDelivery = await this.deliveryOutbox.listForTenant({ tenantId,
                sourceDomain: 'reports', sourceId: runContext.reportRunId, channel: 'email' });
            } catch { /* Delivery state remains unknown when the owner cannot be read. */ }
          }
          this.logger.warn('Report generated; email delivery did not complete');
        }
      }
      const providerAccepted =
        emailDelivery.length > 0 &&
        emailDelivery.every((job) => job.providerAcceptanceState === 'accepted' && !job.dryRun);
      const acceptanceStates = new Set(emailDelivery.map(job => job.providerAcceptanceState));
      const emailStatus = !sendEmail ? 'not_requested'
        : emailDelivery.length === 0 ? deliveryFailure?.status ?? 'unknown'
        : emailDelivery.some(job => job.providerAcceptanceState === 'indeterminate' || job.state === 'unknown') ? 'unknown'
        : emailDelivery.some(job => job.status === 'failed' || job.status === 'retry_dead') ? 'failed'
        : emailDelivery.some(job => job.status === 'retry_scheduled') ? 'retry_scheduled'
        : emailDelivery.every(job => job.dryRun === true) ? 'test_mode'
        : providerAccepted ? 'provider_accepted'
        : emailDelivery.every(job => job.status === 'queued' || job.status === 'sending') ? 'queued' : 'unknown';
      if (!archivedSite) await this.publishReportGeneratedEvent({
        natsTenantContext,
        runContext,
        site,
        windowMs,
        emailRequested: sendEmail,
        linkStored: Boolean(link),
      });
      this.logger.log(
        `Report ${archivedSite ? 'retained' : 'generated'} (${filename}) site=${site} windowMs=${windowMs} link=${this.summarizeReportLink(link)}`,
      );
      return {
        reportId: runContext.reportRunId,
        filename,
        link,
        window: {
          from: Date.parse(runContext.from ?? new Date(from).toISOString()),
          to: Date.parse(runContext.to ?? new Date(now).toISOString()),
        },
        site: runContext.site ?? site,
        delivery: {
          email: {
            requested: sendEmail,
            status: emailStatus,
            // Only a known pre-submit failure without a durable job needs scheduler recovery.
            retryable: emailDelivery.length === 0 && deliveryFailure?.retryable === true,
            providerAcceptanceState: !sendEmail
              ? undefined
              : providerAccepted
                ? 'accepted'
                : emailDelivery.length === 0 ? (archivedSite ? undefined : deliveryFailure ? deliveryFailure.providerAcceptanceState : 'not_started')
                  : acceptanceStates.size === 1 ? emailDelivery[0].providerAcceptanceState : undefined,
            recipientCount: emailDelivery.length,
            jobs: emailDelivery.map((job) => ({
              deliveryJobId: String(job._id ?? job.id ?? ''),
              recipientMasked: job.recipientMasked,
              status: job.status,
              providerAcceptanceState: job.providerAcceptanceState,
              ...(job.state ? { state: job.state } : {}),
              ...(job.dryRun !== undefined ? { dryRun: job.dryRun } : {}),
              ...(job.callbackEvidence ? { callbackEvidence: job.callbackEvidence } : {}),
            })),
            semantics: !sendEmail
              ? 'Email delivery was not requested'
              : archivedSite && emailDelivery.length === 0
                ? 'Frozen report retained; archived sites cannot start new delivery'
              : emailStatus === 'failed'
                ? 'Report generated; email delivery was refused or failed'
                : emailStatus === 'unknown'
                  ? 'Report generated; email delivery status is unavailable'
                : emailStatus === 'retry_scheduled'
                  ? 'Report generated; the delivery job will retry'
                : emailStatus === 'test_mode'
                  ? 'Report generated in test mode; no message was sent'
                : providerAccepted
                ? 'Provider accepted the message for processing; recipient delivery is not confirmed'
                : 'Queued for provider submission; recipient delivery is not confirmed',
          },
        },
      };
    } catch (error) {
      await this.publishReportFailedEvent({
        natsTenantContext,
        runContext,
        site,
        windowMs,
        error,
      });
      this.logger.error(`Report generation failed: ${(error as Error).message}`);
      throw error;
    }
  }

  private async publishReportGeneratedEvent(input: {
    natsTenantContext?: ReportsNatsTenantContext;
    runContext: ReportRunContext;
    site: string;
    windowMs: number;
    emailRequested: boolean;
    linkStored: boolean;
  }) {
    if (!this.reportsNatsPublisher || !input.natsTenantContext) return;
    try {
      const correlationId =
        input.runContext.reportRunId ??
        this.createReportId(
          input.natsTenantContext.tenantId,
          Date.parse(input.runContext.generatedAt ?? '') || Date.now(),
        );
      await this.reportsNatsPublisher.publish({
        tenantContext: input.natsTenantContext,
        eventType: 'report-generated',
        correlationId,
        occurredAt: input.runContext.generatedAt,
        metadata: {
          reportRunId: correlationId,
          site: input.runContext.site ?? input.site,
          windowMs: input.windowMs,
          emailRequested: input.emailRequested,
          linkStored: input.linkStored,
        },
      });
    } catch (error) {
      this.logger.warn(`Report NATS publication skipped: ${(error as Error).message}`);
    }
  }

  private async publishReportFailedEvent(input: {
    natsTenantContext?: ReportsNatsTenantContext;
    runContext?: ReportRunContext;
    site: string;
    windowMs: number;
    error: unknown;
  }) {
    if (!this.reportsNatsPublisher || !input.natsTenantContext || !input.runContext) return;
    try {
      const correlationId =
        input.runContext.reportRunId ??
        this.createReportId(
          input.natsTenantContext.tenantId,
          Date.parse(input.runContext.generatedAt ?? '') || Date.now(),
        );
      await this.reportsNatsPublisher.publish({
        tenantContext: input.natsTenantContext,
        eventType: 'report-failed',
        correlationId,
        occurredAt: new Date().toISOString(),
        metadata: {
          reportRunId: correlationId,
          site: input.runContext.site ?? input.site,
          windowMs: input.windowMs,
          failureClass: (input.error as Error).name || 'Error',
        },
      });
    } catch (publishError) {
      this.logger.warn(
        `Report NATS failure publication skipped: ${(publishError as Error).message}`,
      );
    }
  }

  async buildTemplateData(
    windowMs: number,
    site: string,
    tenantId: string,
    localeInput?: ReportLocaleInput,
    executionContext?: ReportRunContext,
    suppliedInventory?: Awaited<ReturnType<ReportsService['resolveAuthoritativeCameras']>>,
    browserSummary?: ReportBrowserSummaryRequest,
    generationScope?: ReportGenerationScope,
    fixedCutInput?: ReportFixedCutInput,
    preview = false,
  ): Promise<TemplateDataWithOperatorFacts> {
    // Same reason as the scheduler's: an on-demand report for a tenant created minutes ago must
    // carry that tenant's identity rather than the deploy-time one. Cache-windowed, so this is one
    // RPC per window across every caller, not one per report.
    await this.tenantCatalog?.refresh();
    const unnormalizedContext =
      executionContext ??
      this.buildExecutionContext({
        windowMs,
        site,
        tenantId,
        localeInput,
        reportRunId: `${this.createReportId(tenantId, Date.now())}-${randomUUID()}`,
      });
    const context = {
      ...unnormalizedContext,
      timezone: normalizeReportTimezone(unnormalizedContext.timezone),
    };
    if (browserSummary && browserSummary.phase !== 'prepare' && browserSummary.reportRunId !== context.reportRunId) {
      throw new NotFoundException('Prepared report is unavailable');
    }
    const now = context.to ? Date.parse(context.to) : 0;
    const from = context.from ? Date.parse(context.from) : now - windowMs;
    const fixedCut = fixedCutInput ? reportFixedCutSchema.parse(fixedCutInput.cut) : undefined;
    if (fixedCut && (!generationScope || !context.reportRunId || !fixedCut.capturedAt || fixedCut.ownerRevision !== fixedCutInput!.targetRevision ||
      fixedCut.scope.tenantId !== tenantId || fixedCut.scope.siteId !== site || fixedCut.scope.from !== from ||
      fixedCut.scope.to !== now || fixedCut.scope.timezone !== context.timezone ||
      !/^[a-f0-9]{64}$/.test(fixedCutInput!.requestHash))) throw new ForbiddenException('Fixed report cut scope is invalid');
    const fixedReceipt = fixedCut ? { requestHash: fixedCutInput!.requestHash, targetRevision: fixedCut.ownerRevision,
      cutHash: createHash('sha256').update(JSON.stringify(fixedCut)).digest('hex') } : undefined;
    const snapshotScope = JSON.stringify({
      site,
      windowMs,
      locale: createReportI18n(localeInput ?? context).locale,
      timezone: context.timezone,
      ...((unnormalizedContext as ReportRunContext & { relativeWindow?: boolean }).relativeWindow === true
        ? { mode: 'relative' }
        : { from, to: now }),
    });
    const saved = context.reportRunId
      ? await this.reportSnapshots.read(tenantId, context.reportRunId, snapshotScope)
      : null;
    if (saved) {
      if (fixedReceipt && JSON.stringify(saved.snapshot.fixedCutReceipt) !== JSON.stringify(fixedReceipt)) {
        throw new ForbiddenException('Saved report belongs to a different fixed cut');
      }
      if (browserSummary || generationScope) {
        const inventory = suppliedInventory ?? await this.resolveAuthoritativeCameras(site, tenantId, generationScope);
        authorizeReportArtifact(saved, tenantId, [...inventory.keys.keys()]);
        if (inventory.siteStatus === 'archived' && saved.summary === undefined) {
          throw new ForbiddenException('Archived sites cannot complete report generation');
        }
      }
      if (suppliedInventory?.siteStatus === 'archived' && saved.summary === undefined) {
        throw new ForbiddenException('Archived sites cannot complete report generation');
      }
      return this.renderFrozenSnapshot(saved, browserSummary);
    }
    // A stale browser selection must never acquire the same IDs from a new facts snapshot.
    if (browserSummary && browserSummary.phase !== 'prepare') throw new NotFoundException('Prepared report is unavailable');
    const i18n = createReportI18n(localeInput ?? context);
    const tenantFilter = { tenantId };
    const scope = await this.resolveSiteScope(site, tenantId);
    let authoritative: Awaited<ReturnType<ReportsService['resolveAuthoritativeCameras']>> | undefined;
    try {
      authoritative = suppliedInventory ?? await this.resolveAuthoritativeCameras(site,tenantId,generationScope);
      const originalCameras = scope.cameras;
      scope.cameraIds = [...authoritative.aliases.keys()].sort();
      scope.cameras = [...authoritative.keys].map(([id,aliases])=>{
        const original = originalCameras.find(camera=>aliases.includes(camera.cameraId));
        const current = authoritative?.cameras?.get(id);
        return {...original,cameraId:id,siteId:site === 'all' ? authoritative!.cameraSites.get(id)! : site,
          agentId:current?.agentId ?? original?.agentId ?? '',name:current?.name};
      });
      if (site === 'all' || generationScope) {
        const allowedAgentIds = new Set(scope.cameras.map(camera => camera.agentId));
        scope.agents = scope.agents.filter(agent => allowedAgentIds.has(agent.id));
        scope.agents = scope.agents.filter(agent => authoritative!.siteIds.includes(agent.siteId ?? ''));
        scope.agentIds = this.uniqueIds(scope.agents.map(agent => agent.id));
        scope.perimeters = scope.perimeters.filter(perimeter => authoritative!.aliases.has(perimeter.cameraId));
        scope.perimeterIds = this.uniqueIds(scope.perimeters.map(perimeter => perimeter.id));
        scope.footfallPerimeterIds = this.uniqueIds(scope.perimeters.filter(perimeter => perimeter.type === 'footfall').map(perimeter => perimeter.id));
        scope.perimeterCameraIds = this.uniqueIds(scope.perimeters.map(perimeter => perimeter.cameraId));
      }
    } catch {
      if (site === 'all' || generationScope) throw new ServiceUnavailableException('Aggregate report camera authority is unavailable');
      // Legacy copies cannot establish full current site scope; keep their facts explicitly partial.
      authoritative = undefined;
      scope.cameras = scope.cameras.map(camera => ({...camera, name: undefined}));
    }
    // Frozen reads return above. This check must stay outside the partial-facts
    // fallback so an archived owner receipt cannot be converted to unavailable facts.
    if (authoritative?.siteStatus === 'archived') {
      throw new ForbiddenException('Archived sites cannot create new reports');
    }
    const [locationNames, alertLabels] = await Promise.all([
      authoritative ? this.readReportLocationNames(tenantId, authoritative) : Promise.resolve({floors: new Map<string, string>(), zones: new Map<string, string>()}),
      authoritative ? this.readReportAlertLabels(tenantId) : Promise.resolve(new Map<string, string>()),
    ]);
    const { agents, agentIds, cameraIds } = scope;
    if (fixedCut && (!authoritative || JSON.stringify([...fixedCut.scope.cameraIds].sort()) !== JSON.stringify([...authoritative.aliases.keys()].sort()) ||
      fixedCut.events.some(event => event.tenantId !== tenantId || !authoritative!.aliases.has(event.cameraId) ||
        event.occurredAt < from || event.occurredAt >= now ||
        (site !== 'all' && event.siteId !== site && !fixedCut.scope.cameraIds.includes(event.cameraId))))) {
      throw new ForbiddenException('Fixed report camera scope has changed');
    }
    const incidentFacts = fixedCut ? (() => {
      const journalCursor = { fromRevision: fixedCut.baselineRevision, throughRevision: fixedCut.ownerRevision, baselineComplete: true };
      const facts = deriveReportIncidentFacts({ events: fixedCut.events, scope: fixedCut.scope, generatedAt: context.generatedAt ?? new Date(now).toISOString(), journalCursor });
      return materializeReportIncidentFacts(facts, fixedCut.scope, { schemaVersion: 'reports.incident-summary.v2',
        source: 'alerts.incidents.changes.page.v2', sourceContractVersion: 'alerts.incidents.changes.page.v2',
        capturedAt: fixedCut.capturedAt,
        identityEvidence: reportIncidentIdentityEvidence(fixedCut.events, fixedCut.scope, 'alerts.incidents.changes.page.v2', journalCursor) });
    })() : await this.timeFactStage('incidents', () => this.readIncidentFacts(
      tenantId,
      site,
      cameraIds,
      from,
      now,
      context.timezone,
      site === 'all' || !!generationScope,
      preview && browserSummary === undefined,
    ));
    if (!authoritative) {
      incidentFacts.completeness = 'partial';
      incidentFacts.reportSnapshot.completeness = 'partial';
      if(incidentFacts.reportSnapshot.identityEvidence)incidentFacts.reportSnapshot.identityEvidence.completeness='partial';
      if(incidentFacts.sourceAudit){
        for(const source of Object.values(incidentFacts.sourceAudit.sources))source.completeness='partial';
        if(incidentFacts.sourceAudit.mode==='shadow')incidentFacts.sourceAudit.comparison={...incidentFacts.sourceAudit.comparison,status:'not_comparable',reasons:[...incidentFacts.sourceAudit.comparison.reasons,'camera_scope_unavailable']};
      }
    }
    const reportIdentity = this.resolveTenantReportIdentity({
      tenantId,
      agents,
      preparedForFallback: i18n.strings.preparedForFallback,
      locale: i18n.locale,
    });
    const selectedSite = context.site && context.site !== 'all';
    const identityBoundToSite = reportIdentity.siteScope === context.site;
    const reportSiteName = selectedSite
      ? displayResourceName(authoritative?.siteName ?? (identityBoundToSite ? reportIdentity.siteName : undefined), 'site', i18n.locale)
      : displayResourceName(reportIdentity.siteName, 'site', i18n.locale);
    const operatorFacts = operatorFactsForReportWindow(
      generationScope && !generationScope.tenantWideAuthority
        ? {...normalizeReportOperatorFacts(undefined, {tenantId, siteId:site}), reason:'camera_scoped_site_aggregate_unavailable'}
        : await this.timeFactStage('operator-facts', () => this.readOperatorFacts(tenantId, site)),
      {
        from: context.from ?? new Date(from).toISOString(),
        to: context.to ?? new Date(now).toISOString(),
      },
    );
    const primaryBoundary =
      operatorFacts.status === 'available' ? operatorFacts.boundaries[0] : undefined;
    const ownerDayEntries =
      primaryBoundary?.dayEntries.status === 'available'
        ? (primaryBoundary.dayEntries.value ?? undefined)
        : undefined;
    const ownerMallEstimate =
      primaryBoundary?.mallEstimate.status === 'available'
        ? (primaryBoundary.mallEstimate.value ?? undefined)
        : undefined;
    const agentById = new Map<string, AgentEntity>();
    agents.forEach((a) => a.id && agentById.set(a.id, a));

    const occupancyMatch =
      site === 'all' || !!generationScope
        ? { cameraId: { $in: cameraIds } }
        : {
            $or: [{ floorId: { $in: agentIds } }, { cameraId: { $in: cameraIds } }],
          };
    const alertMatch =
      site === 'all' || !!generationScope
        ? { cameraId: { $in: cameraIds } }
        : {
            $or: [
              { siteId: site },
              { agentId: { $in: agentIds } },
              { floorId: { $in: agentIds } },
              { cameraId: { $in: cameraIds } },
            ],
          };
    const [events, prevEvents, alerts, liveStates] = await this.timeFactStage('window-observations', () => Promise.all([
      this.occupancyModel
      .find({ ...tenantFilter, ...occupancyMatch, ts: { $gte: from, $lt: now } })
      .select('peopleCount ts cameraId floorId zoneName')
      .lean()
      .exec(),

      this.occupancyModel
      .find({
        ...tenantFilter,
        ...occupancyMatch,
        ts: { $gte: from - windowMs, $lt: from },
      })
      .select('peopleCount ts cameraId floorId zoneName')
      .lean()
      .exec(),

      fixedCut ? Promise.resolve([]) : this.alertModel
      .find({ ...tenantFilter, ...alertMatch, ts: { $gte: from, $lt: now } })
      .select('id zoneName zoneId floorName floorId category severity title message type ts cameraId payload extras alertTags tags testReplay isTestReplay testContext')
      .lean()
      .exec(),

      authoritative ? this.readCameraStates(tenantId, site) : Promise.resolve(null),
    ]));
    const scopedAlerts = authoritative ? alerts.filter(alert => authoritative!.aliases.has(alert.cameraId)) : [];
    const replayTypes = new Set(scopedAlerts.filter(alert => isTestReplay(alert)).map(alert => alert.type));
    const reportTestReplay = scopedAlerts.some(alert => isTestReplay(alert)) || (incidentFacts.byType ?? []).some(entry => entry.testReplay === true);
    const reportTypes = (incidentFacts.byType ?? []).map(entry => ({
      ...entry,
      label: resolveAlertDisplayLabel({key: entry.type, configuredLabel: alertLabels.get(entry.type), locale: i18n.locale}),
      ...(entry.testReplay === true || replayTypes.has(entry.type) ? {testReplay: true} : {}),
    }));
    const cameraNames = new Map(scope.cameras.map(camera => [camera.cameraId, camera.name]));
    // Event-time names cannot stand in for the owner's current authorized location names.
    const displayAlerts = scopedAlerts.map(alert => {
      const alertLabel = resolveAlertDisplayLabel({key: alert.type, configuredLabel: alertLabels.get(alert.type), locale: i18n.locale});
      const cameraName = displayResourceName(cameraNames.get(authoritative?.aliases.get(alert.cameraId) ?? alert.cameraId), 'camera', i18n.locale);
      const testReplay = isTestReplay(alert);
      return {...alert, alertLabel, cameraName, testReplay,
        zoneName: displayResourceName(locationNames.zones.get(alert.zoneId ?? ''), 'zone', i18n.locale),
        floorName: displayResourceName(locationNames.floors.get(alert.floorId ?? ''), 'floor', i18n.locale),
        message: withTestReplay(`${alertLabel} — ${cameraName}`, testReplay),
      };
    });
    const liveStateSummary = this.summarizeLiveStates((liveStates?.states ?? []).map(state=>({...state,
      cameraId:authoritative?.aliases.get(state.cameraId) ?? state.cameraId})), scope.cameras);
    liveStateSummary.offlineCameras = liveStateSummary.offlineCameras.map(entry => ({...entry,
      location: displayResourceName(entry.location, 'camera', i18n.locale)}));
    const cameraHealth: SiteCameraHealthSnapshot = {
      source: 'gateway.live.camera-status',
      capturedAt: liveStates?.capturedAt ?? new Date().toISOString(),
      observedFrom: liveStateSummary.observedFrom,
      dataThrough: liveStateSummary.dataThrough,
      configuredCameras: liveStateSummary.cameraTotal,
      onlineCameras: liveStateSummary.cameraOnline,
      degradedCameras: liveStateSummary.cameraDegraded,
      confirmedOfflineCameras: liveStateSummary.cameraOffline,
      unreportedCameras: liveStateSummary.cameraUnknown,
    };
    const siteFacts = await this.timeFactStage('site-facts', () => readSiteReportFacts(
      { tenantId, siteId: site, cameraIds:authoritative ? [...authoritative.keys.keys()].sort() : cameraIds, from, to: now },
      authoritative ? (owner, command, payload) => {
        if (generationScope && !generationScope.tenantWideAuthority && (owner === 'lpr' || owner === 'watchlist'))
          return Promise.reject(new Error('Tenant-wide report inventory authority is unavailable'));
        return this.readSiteOwner(owner, command, payload);
      } : async()=>{throw new Error('Whole-site camera scope was not established by the topology owner');},
      authoritative && liveStates !== null ? cameraHealth : undefined,
    ));
    if (site === 'all') siteFacts.scope.siteIds = authoritative!.siteIds;

    const authorizedZoneNames = new Set(locationNames.zones.values());
    const occupancyMetrics = buildWindowScopedOccupancyMetrics({
      window: { from, to: now },
      events: events.map(event => ({...event, zoneName: authorizedZoneNames.has(event.zoneName ?? '') ? event.zoneName : displayResourceName(undefined, 'zone', i18n.locale)})),
      previousWindow: { from: from - windowMs, to: from },
      previousEvents: prevEvents.map(event => ({...event, zoneName: authorizedZoneNames.has(event.zoneName ?? '') ? event.zoneName : displayResourceName(undefined, 'zone', i18n.locale)})),
      scope: {
        agentIds,
        cameraIds,
        floorIds: agentIds,
      },
      floorNamesById: new Map(agentIds.map(id => [id, displayResourceName(locationNames.floors.get(id), 'floor', i18n.locale)])),
    });

    const alertsByZone = new Map(
      incidentFacts.byZone.map((row) => [
        row.id,
        { name: displayResourceName(locationNames.zones.get(row.id), 'zone', i18n.locale), count: row.count, floor: undefined as string | undefined },
      ]),
    );
    const alertsByCategory = new Map(
      (incidentFacts.byCategory ?? []).map((row) => [row.category, row.count]),
    );
    const alertsByFloorMap = new Map(
      incidentFacts.byFloor.map((row) => [row.id, row.count]),
    );
    const queueBreaches = this.buildQueueBreachReportEntries(displayAlerts);

    const { cameraTotal, cameraOffline, cameraHealth: currentCameraHealth } = liveStateSummary;

    const analyticsBase = await this.buildAnalyticsSection(
      from,
      now,
      displayAlerts,
      tenantId,
      site,
      scope,
      liveStateSummary,
      i18n.locale,
    );
    const analyticsSection: TemplateData['analytics'] = {
      ...analyticsBase,
      // A current camera-state snapshot cannot establish uptime over the report window.
      systemUptimePct: undefined,
      occupancyCurve: occupancyMetrics.occupancyCurve.map((bucket) => ({
        hour: bucket.label,
        count: bucket.count,
      })),
      occupancyCurveHasData: occupancyMetrics.occupancyCurve.length > 0,
    };

    const formatTrend = (trendPct?: number) => {
      if (trendPct === undefined || Number.isNaN(trendPct)) {
        return '-';
      }
      const formatted = Number.isInteger(trendPct) ? trendPct.toFixed(0) : trendPct.toFixed(1);
      return trendPct > 0 ? `+${formatted}%` : `${formatted}%`;
    };

    const reportId = context.reportRunId ?? `${this.createReportId(tenantId, now)}-${randomUUID()}`;
    const fallbackSummaryText =
      operatorFacts.status === 'available'
        ? this.buildFallbackSummaryText({
            i18n,
            siteName: reportSiteName,
            totalEntries: ownerDayEntries,
            alertCount: incidentFacts.total,
          })
        : i18n.locale === 'ar'
          ? 'تعداد الأشخاص الموثّق غير متاح لهذا التقرير. تبقى معلومات التنبيهات والكاميرات معروضة من مصادرها المنفصلة.'
          : 'Verified people counts are unavailable for this report. Alert and camera information remains available from its separate sources.';
    const summaryInput: GenerateSummaryInput = {
            locale: i18n.locale,
            localeTag: i18n.localeTag,
            context,
            facts: {
              siteName: reportSiteName,
              window: {
                from: context.from ?? new Date(from).toISOString(),
                to: context.to ?? new Date(now).toISOString(),
              },
              kpis: {
                totalEntries: ownerDayEntries,
                mallPeopleEstimate: ownerMallEstimate,
                cameraHealth: currentCameraHealth,
                cameraOffline: cameraTotal ? cameraOffline : undefined,
                floorsMonitored: agents.length || undefined,
                activeZones:
                  analyticsSection.perimeters.length + analyticsSection.footfall.entries.length ||
                  undefined,
              },
              alerts: {
                total: incidentFacts.total,
                byCategory: Array.from(alertsByCategory.entries()).map(([category, count]) => ({
                  category,
                  count,
                })),
                byType: reportTypes,
                ...(queueBreaches.length ? { queueBreaches } : {}),
              },
              anomalies: (analyticsSection.anomalies ?? []).slice(0, 3).map((anomaly) => ({
                message: anomaly.message,
                severity: anomaly.severity,
                time: anomaly.time,
              })),
              siteFacts,
            },
          };

    const template = buildReportTemplateData({
      meta: {
        reportId,
        siteName: reportSiteName,
        siteLocation: !selectedSite || identityBoundToSite ? reportIdentity.siteLocation : undefined,
        preparedFor: !selectedSite || identityBoundToSite ? reportIdentity.preparedFor : i18n.strings.preparedForFallback,
        generatedAt: context.generatedAt ?? new Date(now).toISOString(),
        dateFrom: context.from ?? new Date(from).toISOString(),
        dateTo: context.to,
        classification: i18n.strings.classification,
        window: `${i18n.formatTimeRange(context.from, context.to, context.timezone)} (${context.timezone})`,
        locale: i18n.locale,
        direction: i18n.direction,
        ...(reportTestReplay ? {testReplay: true} : {}),
        runContext: context,
      },
      summary: {
        status: i18n.strings.summary.status,
        text: fallbackSummaryText,
      },
      kpis: {
        mallPeopleEstimate: ownerMallEstimate,
        peakOccupancy: undefined,
        peakTime: undefined,
        avgDwellTime: undefined,
        cameraHealth: authoritative ? currentCameraHealth : undefined,
        cameraTotal: authoritative ? cameraTotal : undefined,
        cameraOffline: authoritative && cameraTotal ? cameraOffline : undefined,
        totalEntries: ownerDayEntries,
        floorsMonitored: agents.length || undefined,
        activeZones:
          analyticsSection.perimeters.length + analyticsSection.footfall.entries.length ||
          undefined,
      },
      demographics: { male: undefined, female: undefined, distribution: [] },
      timeAnalysis: {
        hourly: occupancyMetrics.hourly.map((bucket) => ({
          time: bucket.label,
          count: bucket.count,
        })),
        segments: occupancyMetrics.segments.map((segment) => ({
          label: i18n.strings.timeSegments[segment.key],
          avgOccupancy: segment.avgOccupancy ?? 0,
          trend: formatTrend(segment.trendPct),
        })),
      },
      floorPerformance: occupancyMetrics.floorPerformance.map((floor) => ({
        floor: displayResourceName(locationNames.floors.get(floor.floorId), 'floor', i18n.locale),
        totalCount: Math.round(floor.totalCount ?? 0),
        peakCount: Math.round(floor.peakCount ?? 0),
        peakPeriod: floor.peakPeriod ?? '',
        segments: {
          morning: Math.round(floor.segments.morning ?? 0),
          afternoon: Math.round(floor.segments.afternoon ?? 0),
          evening: Math.round(floor.segments.evening ?? 0),
        },
        topZone: floor.topZone,
        lowZone: floor.lowZone,
        alertCount: alertsByFloorMap.get(floor.floorId),
      })),
      alerts: {
        total: incidentFacts.total,
        byCategory: Array.from(alertsByCategory.entries()).map(([category, count]) => ({
          category,
          count,
        })),
        byType: reportTypes,
        byZone: Array.from(alertsByZone.values()).map((info) => ({
          zone: info.name,
          floor: info.floor,
          count: info.count,
        })),
        byFloor: Array.from(alertsByFloorMap.entries()).map(([floor, count]) => ({
          floor: displayResourceName(locationNames.floors.get(floor), 'floor', i18n.locale),
          count,
        })),
        ...(queueBreaches.length ? { queueBreaches } : {}),
      },
      analytics: analyticsSection,
    });
    const historyScope = {tenantId, siteId: site, cameraIds: authoritative ? [...authoritative.keys.keys()].sort() : [], from, to: now};
    const historyRead = await this.timeFactStage('camera-history', () => readReportCameraHistory(
      historyScope, this.readSiteOwner, new Date().toISOString()));
    const cameraHistory = buildReportCameraHistory({scope: historyScope, capturedAt: historyRead.capturedAt,
      events: historyRead.events, coverage: historyRead.coverage});
    cameraHistory.limitations.push(historyRead.reason);
    if (historyRead.status === 'unavailable') cameraHistory.status = 'unavailable';
    // Single-site configuration/history must never be attributed to an all-sites union.
    const reportBusinessAnalysis = site === 'all' ? undefined : ReportBusinessAnalysisSchema.parse(await this.timeFactStage('business-analysis', () => readReportBusinessAnalysis({
      scope: { ...historyScope, timezone: context.timezone, capturedAt: template.meta.generatedAt },
      cameras: [...(authoritative?.keys ?? [])].map(([cameraId, aliases]) => ({
        cameraId, registryId: cameraId, aliases: [...aliases],
        label: scope.cameras.find(camera => camera.cameraId === cameraId)?.name ?? cameraId,
      })),
      operatorFacts, incidentFacts, cameraHistory, locale: i18n.locale, testReplay: reportTestReplay,
    }, async (owner, command, payload) => fixedCut && owner === 'alerts' && command === 'alerts.list'
      ? Promise.reject(new Error('Live incident detail unavailable for fixed cut')) : owner === 'analytics' && generationScope && !generationScope.tenantWideAuthority && (command.includes('operator_facts') || command === 'analytics.dashboard.site.history')
      ? Promise.reject(new Error('Camera-scoped site estimate history is unavailable'))
      : owner === 'analytics'
      ? firstValueFrom(this.analyticsOwnerClient().send({ cmd: command }, {
          ...payload, internalToken: this.resolveSecretEnv(['INTERNAL_SERVICE_TOKEN'], ['INTERNAL_SERVICE_TOKEN_FILE']),
        }).pipe(timeout(3_000)))
      : this.readSiteOwner(owner, command, payload))));
    const templateWithOperatorFacts = Object.assign(template, {
      reportPresentationVersion: 'plain-v1' as const,
      reportBusinessAnalysis,
      cameraHistory,
      cameraLabels: Object.fromEntries(scope.cameras.filter(camera => camera.name?.trim()).map(camera => [camera.cameraId, camera.name!.trim()])),
      operatorFacts,
      incidentFacts,
      siteFacts,
      forecast: fixedCut ? { ...adaptDailyDetectionForecast({ tenantId, siteId: site, cameraIds, timezone: context.timezone, capturedAt: template.meta.generatedAt }), reason: 'history_incident_cut_unavailable' } : await this.timeFactStage('forecast', () => this.readDetectionForecast({tenantId,siteId:site,cameraIds,timezone:context.timezone,capturedAt:template.meta.generatedAt,incidentFacts})),
      sourceAvailability: {
        scope: authoritative ? 'available' : 'unavailable',
        incidents: incidentFacts.completeness,
        ...(fixedCut ? { incidentDetails: 'unavailable_fixed_cut' } : {}),
        analytics: operatorFacts.status,
        cameras: 'snapshot',
        ...Object.fromEntries(
          Object.entries(siteFacts.sources).map(([name, facts]) => [name, facts.status]),
        ),
      },
    }) as TemplateDataWithOperatorFacts;
    (templateWithOperatorFacts as TemplateDataWithOperatorFacts & {sourceAvailability:Record<string,string>}).sourceAvailability.forecast=templateWithOperatorFacts.forecast!.status;
    templateWithOperatorFacts.evidence = buildReportEvidence(templateWithOperatorFacts, {
      tenantId,
      site,
      generatedAt: templateWithOperatorFacts.meta.generatedAt,
      from: templateWithOperatorFacts.meta.dateFrom,
      to: templateWithOperatorFacts.meta.dateTo ?? templateWithOperatorFacts.meta.generatedAt,
    });

    const stableTemplate = stabilizeReportPdfData(templateWithOperatorFacts) as TemplateDataWithOperatorFacts;
    const {catalogue, coverage, modelContext} = buildReportEvidencePackage(stableTemplate);
    const caveat = coverage.status === 'partial' ? (i18n.locale === 'ar'
      ? 'بعض المصادر غير مكتملة؛ راجع حدود البيانات في هذا التقرير.' : 'Some sources are incomplete; see this report’s data limits.') : '';
    const overviewIds = [...new Set([...coverage.mandatoryFactIds, ...Object.keys(catalogue).filter(id => id.startsWith('C-')).slice(0, 4)])];
    stableTemplate.summary.text = stableTemplate.reportBusinessAnalysis
      ? stableTemplate.reportBusinessAnalysis.sections.filter(section => section.configured === 'configured' ||
          (section.id === 'incident-review' && section.status !== 'unavailable'))
          .slice(0, 3).map(section => section.summary).join(' ') || stableTemplate.reportBusinessAnalysis.purpose
      : [...overviewIds.map(id => catalogue[id]), caveat].filter(Boolean).join(' ') ||
      (i18n.locale === 'ar' ? 'الحقائق الموثقة غير متاحة لهذا التقرير.' : 'Checked facts are unavailable for this report.');
    stableTemplate.reportFactCatalogue = catalogue;
    // Bind the actual frozen fallback narrative and all chart/history data before adding its receipt.
    coverage.snapshotHash = buildReportEvidencePackage(stableTemplate).coverage.snapshotHash;
    if (modelContext.reasoning) modelContext.reasoning.snapshotHash = coverage.snapshotHash;
    stableTemplate.reportCoverage = coverage;
    stableTemplate.modelContext = modelContext;
    summaryInput.catalogue = catalogue; summaryInput.caveat = caveat; summaryInput.coverage = coverage;

    const frozen = await this.reportSnapshots.freeze(tenantId, reportId, snapshotScope, {
      ...(authoritative?.keys.size ? {accessScope: {basis: site === 'all' ? 'topology_tenant_owner_v1' : 'topology_owner_v1',
        tenantId, siteId: site, ...(site === 'all' ? {siteIds: authoritative.siteIds} : {}),
        cameraIds: [...authoritative.keys.keys()].sort()}} : {}),
      ...(fixedReceipt ? { fixedCutReceipt: fixedReceipt } : {}),
      template: stableTemplate,
      summaryInput,
      summaryValidation: 'fact-id-v1',
    });
    if (browserSummary) authorizeReportArtifact(frozen, tenantId, [...(authoritative?.keys.keys() ?? [])]);
    return this.renderFrozenSnapshot(frozen, browserSummary);
  }

  async buildBrowserSummaryTemplateData(
    windowMs: number, site: string, tenantId: string, localeInput: ReportLocaleInput,
    context: ReportRunContext, browserSummary: ReportBrowserSummaryRequest, generationScope?: ReportGenerationScope,
  ) {
    const prepared = await this.buildTemplateData(windowMs, site, tenantId, localeInput, context, undefined, browserSummary, generationScope);
    const row = await this.reportSnapshots.readRun(tenantId, context.reportRunId!);
    const data = browserSummary.phase === 'compare' || row.summary === undefined ? prepared : await this.renderFrozenSnapshot(row, { phase: 'prepare' });
    const input = row.snapshot.summaryInput as GenerateSummaryInput | null;
    const summaryMetadata = {
      reportRunId: row.reportRunId,
      catalogue: row.snapshot.summaryValidation === 'fact-id-v1' ? (input?.coverage ? input.catalogue ?? {} : boundedBrowserSummaryCatalogue(input?.catalogue)) : {},
      finalized: row.summary !== undefined,
      ...(input?.coverage ? {snapshotHash: input.coverage.snapshotHash, coverage: input.coverage,
        modelContext: (row.snapshot.template as TemplateDataWithOperatorFacts).modelContext} : {}),
    };
    if (browserSummary.phase !== 'compare') return {data, html: this.renderTemplateHtml(data), browserSummary: summaryMetadata};
    if (!input?.coverage) throw new BadRequestException('This frozen report does not support model comparison');
    let ids: string[];
    try { ids = validateReportModelReceipt(input.coverage, browserSummary); }
    catch { throw new BadRequestException('Model did not account for the complete frozen report'); }
    let selected: string | null;
    const frozenTemplate = row.snapshot.template as TemplateDataWithOperatorFacts;
    const frozenBusiness = frozenTemplate.reportBusinessAnalysis;
    try { selected = frozenBusiness ? interpretReportSummary(input, frozenBusiness, browserSummary.interpretation, browserSummary.factIds,
      frozenTemplate.cameraHistory ? { cameras: frozenTemplate.cameraHistory.cameras, labels: frozenTemplate.cameraLabels ?? {} } : undefined)
      : selectReportSummary(input, ids); }
    catch { throw new BadRequestException('Model analysis is not supported by the frozen evidence'); }
    if (!selected) throw new BadRequestException('Model selection is invalid');
    const fallbackData = structuredClone(row.snapshot.template) as TemplateDataWithOperatorFacts;
    const modelData = structuredClone(fallbackData);
    modelData.summary.text = withTestReplay(selected, isTestReplay(modelData.meta));
    const variants = [];
    // Comparison exports never replace the immutable winning summary or artifact.
    for (const variant of [{kind: 'fallback' as const, data: fallbackData}, {kind: 'model' as const, data: modelData}]) {
      const frozenContext = variant.data.meta.runContext;
      const rendered = await this.renderBrandedPdf(variant.data, frozenContext ?? variant.data.meta, frozenContext);
      if (rendered.pdfBuffer.length > MAX_REPORT_ARTIFACT_BYTES) throw new ServiceUnavailableException('Comparison PDF exceeds the export limit');
      variants.push({...variant, ...(variant.kind === 'model' ? {modelId: browserSummary.modelId} : {}),
        html: this.renderTemplateHtml(variant.data), pdfBase64: rendered.pdfBuffer.toString('base64'),
        filename: `${variant.data.meta.reportId}-${variant.kind === 'model' ? browserSummary.modelId : 'fallback'}.pdf`,
        sha256: createHash('sha256').update(rendered.pdfBuffer).digest('hex')});
    }
    return {data: modelData, html: this.renderTemplateHtml(modelData), browserSummary: summaryMetadata,
      comparison: {snapshotHash: input.coverage.snapshotHash, variants}};
  }

  async artifactHistory(tenantId: string, allowedCameraIds: string[], site?: string) {
    const selectedSite = site && site !== 'all' ? site : undefined;
    const rows = await this.reportSnapshots.listArtifacts(tenantId, selectedSite, allowedCameraIds);
    const data = [];
    for (const row of rows) {
      try {
        const authority = authorizeReportArtifact(row, tenantId, allowedCameraIds);
        if (selectedSite && (authority.siteId !== selectedSite ||
          (row.snapshot.template as TemplateData).meta.runContext?.site !== selectedSite)) continue;
        data.push(reportArtifactMetadata(row, site === undefined ? undefined : authority));
      } catch { /* Unknown or denied freezes do not reveal that a run exists. */ }
    }
    return {data};
  }

  async readArtifact(tenantId: string, reportRunId: string, allowedCameraIds: string[], includeBytes: boolean) {
    try {
      const row = await this.reportSnapshots.readRun(tenantId, reportRunId);
      authorizeReportArtifact(row, tenantId, allowedCameraIds);
      const metadata = reportArtifactMetadata(row);
      if (!row.artifact || metadata.sizeBytes > MAX_REPORT_ARTIFACT_BYTES || !this.storage.isEnabled() ||
        row.artifact.objectKey !== reportArtifactObjectKey(tenantId, reportRunId)) throw new Error();
      const stored = await this.storage.inspectReportArtifact(row.artifact.bucket, row.artifact.objectKey,
        version => reportArtifactBinding(row, version), row.artifact);
      if (!stored || stored.buffer.length > MAX_REPORT_ARTIFACT_BYTES) throw new Error();
      return reportArtifactReadResponseSchema.parse({...metadata,
        ...(includeBytes ? {bytesBase64: stored.buffer.toString('base64')} : {})});
    } catch { throw new NotFoundException('Report artifact is unavailable'); }
  }

  private async renderFrozenSnapshot(row: ReportRunEntity, browserSummary?: ReportBrowserSummaryRequest): Promise<TemplateDataWithOperatorFacts> {
    const template = structuredClone(row.snapshot.template) as TemplateDataWithOperatorFacts;
    const input = row.snapshot.summaryInput as GenerateSummaryInput | null;
    if (browserSummary?.phase === 'compare') return template;
    let selected: string | null = null;
    if (browserSummary?.phase === 'commit' && input && row.snapshot.summaryValidation === 'fact-id-v1') {
      if (input.coverage) {
        let ids: string[];
        try { ids = validateReportModelReceipt(input.coverage, browserSummary); }
        catch { throw new BadRequestException('Model did not account for the complete frozen report'); }
        try { selected = template.reportBusinessAnalysis
          ? interpretReportSummary(input, template.reportBusinessAnalysis, browserSummary.interpretation, browserSummary.factIds,
            template.cameraHistory ? { cameras: template.cameraHistory.cameras, labels: template.cameraLabels ?? {} } : undefined)
          : selectReportSummary(input, ids); }
        catch { throw new BadRequestException('Model analysis is not supported by the frozen evidence'); }
        if (!selected) throw new BadRequestException('Model selection is invalid');
      } else selected = selectReportSummary({...input, catalogue: boundedBrowserSummaryCatalogue(input.catalogue)}, browserSummary.factIds);
    }
    if (row.summary === undefined && browserSummary?.phase !== 'prepare') {
      const summary = withTestReplay(
        selected ?? (input && !input.coverage ? await this.reportSummaryLlm.generateSummary(input) : null) ??
        template.summary.text, isTestReplay(template.meta));
      const saved = await this.reportSnapshots.saveSummary(row.tenantId, row.reportRunId, summary);
      if (!saved) throw new Error('Report summary snapshot could not be read');
      template.summary.text = saved.summary ?? summary;
    } else if (row.summary !== undefined) {
      template.summary.text = row.summary;
    }
    template.summary.text = withTestReplay(template.summary.text, isTestReplay(template.meta));
    if (row.snapshot.summaryValidation !== 'fact-id-v1') {
      template.summary.text = (template.meta.locale === 'ar' ?
        'ملخص سابق غير متحقق من حقائقه: ' : 'Legacy summary (facts unchecked): ') + template.summary.text;
    }
    return template;
  }

  async buildTemplateHtml(
    windowMs: number,
    site: string,
    tenantId: string,
    localeInput?: ReportLocaleInput,
    executionContext?: ReportRunContext,
    generationScope?: ReportGenerationScope,
    standalonePreview = false,
  ) {
    const templateData = await this.buildTemplateData(
      windowMs,
      site,
      tenantId,
      localeInput,
      executionContext, undefined, undefined, generationScope, undefined, standalonePreview,
    );
    return this.renderTemplateHtml(templateData, localeInput ?? executionContext);
  }

  renderTemplateHtml(templateData: TemplateDataWithOperatorFacts, localeInput?: ReportLocaleInput) {
    const resolvedLocaleInput =
      localeInput ?? templateData.meta.runContext ?? templateData.meta;
    return renderEnterpriseReportHtml({
      data: templateData,
      localeInput: resolvedLocaleInput,
      charts: buildReportCharts(templateData, createReportI18n(resolvedLocaleInput)),
    });
  }

  private sumSegment(
    map: Map<
      string,
      {
        total: number;
        peak: number;
        peakTs?: number;
        morning: number;
        afternoon: number;
        evening: number;
        zones: Map<string, number>;
      }
    >,
    segment: 'morning' | 'afternoon' | 'evening',
  ) {
    return Array.from(map.values()).reduce((sum, entry) => sum + (entry[segment] ?? 0), 0);
  }

  private createReportId(tenantId: string, timestampMs: number) {
    const tenantSegment =
      tenantId
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '')
        .slice(0, 10) || 'tenant';
    const isoStamp = new Date(timestampMs).toISOString().replace(/[-:]/g, '').replace(/\..+$/, '');
    const millisSuffix = String(timestampMs % 1000).padStart(3, '0');
    return `RPT-${tenantSegment}-${isoStamp}-${millisSuffix}`;
  }

  private async buildAnalyticsSection(
    from: number,
    to: number,
    alerts: Array<{
      category?: string;
      type?: string;
      zoneName?: string;
      zoneId?: string;
      ts: number;
      floorName?: string;
      severity?: string;
      message?: string;
    }>,
    tenantId: string,
    site: string,
    scope: SiteScope,
    liveStateSummary: ReportLiveStateSummary,
    locale = 'en',
  ): Promise<TemplateData['analytics']> {
    const [footfallItems, footfallEvents, perimeterEvents, perimeterItems] = await this.timeFactStage('analytics-observations', () => Promise.all([
    // Footfall sources provide entry/exit flow for the reporting window.
      this.perimeterModel
      .find(
        site === 'all'
          ? { tenantId, type: 'footfall', cameraId: { $in: scope.cameraIds } }
          : {
              tenantId,
              type: 'footfall',
              $or: [{ agentId: { $in: scope.agentIds } }, { cameraId: { $in: scope.cameraIds } }],
            },
      )
      .select(
        'id slug label cameraId agentId type category is_passage is_stall_entry is_mall_entry totalIn totalOut latestCount',
      )
      .lean()
      .exec(),

      this.perimeterEventModel
      .find({
        tenantId,
        type: 'footfall',
        ts: { $gte: from, $lt: to },
        perimeterId: { $in: scope.footfallPerimeterIds },
      })
      .select('ts perimeterId cameraId agentId type count countIn countOut')
      .lean()
      .exec(),

    // Perimeter events provide occupancy samples for the reporting window.
      this.perimeterEventModel
      .find({
        tenantId,
        type: 'perimeter',
        ts: { $gte: from, $lt: to },
        perimeterId: { $in: scope.perimeterIds },
      })
      .select('ts perimeterId cameraId agentId type count countIn countOut')
      .lean()
      .exec(),

    // Perimeter zones provide zone-level occupancy labels and latest counts.
      this.perimeterModel
      .find(
        site === 'all'
          ? { tenantId, type: 'perimeter', cameraId: { $in: scope.cameraIds } }
          : {
              tenantId,
              type: 'perimeter',
              $or: [{ agentId: { $in: scope.agentIds } }, { cameraId: { $in: scope.cameraIds } }],
            },
      )
      .select(
        'id slug label cameraId agentId type category is_passage is_stall_entry is_mall_entry totalIn totalOut latestCount',
      )
      .lean()
      .exec(),

    ]));

    const analyticsMetrics = buildWindowScopedAnalyticsMetrics({
      window: { from, to },
      footfallItems: footfallItems.map(item => ({...item, label: displayResourceName(item.label, 'zone', locale)})),
      footfallEvents,
      perimeterItems: perimeterItems.map(item => ({...item, label: displayResourceName(item.label, 'zone', locale)})),
      perimeterEvents,
      scope: {
        agentIds: scope.agentIds,
        cameraIds: scope.cameraIds,
        perimeterIds: scope.perimeterIds,
        footfallPerimeterIds: scope.footfallPerimeterIds,
      },
    });

    const anomalies = alerts
      .filter(
        (alert) =>
          alert.severity === 'critical' ||
          alert.severity === 'high' ||
          (alert.category && /overcrowd|capacity|breach/i.test(alert.category)),
      )
      .slice(0, 20)
      .map((alert) => ({
        message:
          alert.message ??
          `${alert.category ?? alert.type ?? 'Alert'} at ${alert.zoneName ?? alert.zoneId ?? 'Unknown zone'}`,
        time: new Date(alert.ts).toISOString().slice(11, 16),
        severity: alert.severity ?? 'high',
      }));

    const describeHotZone = (flow: number) =>
      flow >= 100
        ? 'Traffic above peer zones during this window.'
        : 'Traffic concentrated here during this window.';
    const describeColdZone = (flow: number) =>
      flow <= 25
        ? 'Traffic below peer zones during this window.'
        : 'Traffic lighter here than peer zones during this window.';

    const template = {
      footfall: {
        totalIn: analyticsMetrics.footfall.totalIn,
        totalOut: analyticsMetrics.footfall.totalOut,
        netTally: analyticsMetrics.footfall.netTally,
        peakHour: analyticsMetrics.footfall.peakHour,
        entries: analyticsMetrics.footfall.entries.map((entry) => ({
          location: entry.location,
          cameraId: entry.cameraId ?? '',
          totalIn: entry.totalIn,
          totalOut: entry.totalOut,
          netTally: entry.netTally,
          busiestHour: entry.busiestHour,
          perimeterId: entry.perimeterId,
          totalFlow: entry.totalFlow,
          busiestBucketStartIso: entry.busiestBucketStartIso,
          sampleCount: entry.sampleCount,
          category: entry.category,
        })),
      },
      perimeters: analyticsMetrics.perimeters.map((entry) => ({
        zone: entry.zone,
        cameraId: entry.cameraId ?? '',
        avgOccupancy: entry.avgOccupancy,
        maxOccupancy: entry.maxOccupancy,
        utilizationPct: entry.utilizationPct,
      })),
      hourlyFootfall: analyticsMetrics.hourlyFootfall.map((bucket) => ({
        hour: bucket.label,
        count: bucket.count,
      })),
      occupancyCurve: [],
      anomalies,
      hotColdZones: analyticsMetrics.hotColdZones
        ? {
            hot: analyticsMetrics.hotColdZones.hot.map((zone) => ({
              name: zone.name,
              flow: zone.flow,
              peakPeriod: zone.peakPeriod,
              insight: describeHotZone(zone.flow),
            })),
            cold: analyticsMetrics.hotColdZones.cold.map((zone) => ({
              name: zone.name,
              flow: zone.flow,
              peakPeriod: zone.peakPeriod,
              insight: describeColdZone(zone.flow),
            })),
          }
        : undefined,
      conversionFunnel: analyticsMetrics.conversionFunnel?.map((entry) => ({
        storeName: entry.storeName,
        captureRate: entry.captureRate,
        fromPassage: entry.fromPassage,
        storeEntries: entry.storeEntries,
        passageTraffic: entry.passageTraffic,
      })),
      leaderboards: analyticsMetrics.leaderboards
        ? {
            byVolume: analyticsMetrics.leaderboards.byVolume ?? [],
            byDensity: analyticsMetrics.leaderboards.byDensity ?? [],
            byDwellTime: analyticsMetrics.leaderboards.byDwellTime ?? [],
          }
        : undefined,
      offlineCameras: liveStateSummary.offlineCameras,
      systemUptimePct: liveStateSummary.systemUptimePct,
      avgCaptureRate: analyticsMetrics.avgCaptureRate,
      topConversionStore: analyticsMetrics.topConversionStore,
      hourlyFootfallHasData: analyticsMetrics.hourlyFootfall.length > 0,
      occupancyCurveHasData: false,
      anomaliesHasData: anomalies.length > 0,
      offlineCamerasHasData: liveStateSummary.offlineCameras.length > 0,
    };
    return template;
    /*

    // Get avg and max from events
    const perimeterStats = new Map<string, { sum: number; count: number; max: number }>();
    perimeterEvents.forEach((ev) => {
      const stats = perimeterStats.get(ev.perimeterId) ?? {
        sum: 0,
        count: 0,
        max: 0,
      };
      stats.sum += ev.count ?? 0;
      stats.count += 1;
      stats.max = Math.max(stats.max, ev.count ?? 0);
      perimeterStats.set(ev.perimeterId, stats);
    });

    const perimeters = perimeterItems.map((item) => {
      const stats = perimeterStats.get(item.id);
      const avg = stats && stats.count > 0 ? stats.sum / stats.count : 0;
      const max = stats?.max ?? item.latestCount ?? 0;
      return {
        zone: item.label || item.slug,
        cameraId: item.cameraId,
        avgOccupancy: Math.round(avg * 10) / 10,
        maxOccupancy: max,
        utilizationPct: undefined, // can be computed if capacity is set on zone
      };
    });

    // ─── Hourly data arrays ───────────────────────────────────────
    const hourlyFootfall: Array<{ hour: string; count: number }> = [];
    for (let h = 0; h < 24; h++) {
      const hour = `${String(h).padStart(2, '0')}:00`;
      hourlyFootfall.push({
        hour,
        count: hourlyFootfallMap.get(hour) ?? 0,
      });
    }

    const occupancyCurve: Array<{ hour: string; count: number }> = [];
    for (let h = 0; h < 24; h++) {
      const hour = `${String(h).padStart(2, '0')}:00`;
      occupancyCurve.push({
        hour,
        count: hourlyOccupancyMap.get(hour) ?? 0,
      });
    }

    // ─── Anomalies from high-priority alerts ──────────────────────
    const anomalies = alerts
      .filter(
        (a) =>
          a.severity === 'critical' ||
          a.severity === 'high' ||
          (a.category && /overcrowd|capacity|breach/i.test(a.category)),
      )
      .slice(0, 20)
      .map((a) => ({
        message:
          a.message ??
          `${a.category ?? a.type ?? 'Alert'} at ${a.zoneName ?? a.zoneId ?? 'Unknown zone'}`,
        time: new Date(a.ts).toISOString().slice(11, 16),
        severity: a.severity ?? 'high',
      }));

    // ─── Hot / Cold zone computation ─────────────────────────
    type ZoneFlowItem = { name: string; flow: number; peakPeriod?: string };
    const allZoneFlows: ZoneFlowItem[] = [
      ...footfallItems.map((item) => ({
        name: item.label || item.slug,
        flow: item.totalIn ?? 0,
      })),
      ...perimeterItems.map((item) => {
        const stats = perimeterStats.get(item.id);
        return {
          name: item.label || item.slug,
          flow: stats?.max ?? item.latestCount ?? 0,
        };
      }),
    ].filter((z) => z.name);

    const sortedByFlow = [...allZoneFlows].sort((a, b) => b.flow - a.flow);
    const LOW_FLOW_THRESHOLD = 50;
    const hotZones: ZoneFlowEntry[] = sortedByFlow.slice(0, 3).map((z) => ({
      name: z.name,
      flow: z.flow,
      peakPeriod: z.peakPeriod,
      insight:
        z.flow > 500
          ? 'Consistently high traffic — ensure adequate staffing and signage.'
          : 'Active zone — monitor for peak-hour congestion.',
    }));
    const coldZones: ZoneFlowEntry[] = sortedByFlow
      .slice(-3)
      .reverse()
      .map((z) => ({
        name: z.name,
        flow: z.flow,
        peakPeriod: z.peakPeriod,
        insight:
          z.flow < LOW_FLOW_THRESHOLD
            ? 'Below average visitor retention; consider activating a promotional stand.'
            : 'Moderate traffic — review tenant offering to improve footfall.',
      }));

    // ─── Conversion funnel (store vs passage) ────────────────
    const passageItems = footfallItems.filter((p) => p.category === 'entry' || p.is_passage);
    const storeItems = footfallItems.filter((p) => p.category === 'store' || p.is_stall_entry);
    const totalPassageFlow = passageItems.reduce((s, p) => s + (p.totalIn ?? 0), 0);

    const conversionFunnel = storeItems
      .map((store) => {
        const nearestPassage = passageItems[0]?.label || passageItems[0]?.slug || 'Main Passage';
        const storeEntries = store.totalIn ?? 0;
        const passageTraffic = totalPassageFlow || 1;
        const captureRate = Math.round((storeEntries / passageTraffic) * 1000) / 10;
        return {
          storeName: store.label || store.slug,
          captureRate,
          fromPassage: nearestPassage,
          storeEntries,
          passageTraffic,
        };
      })
      .sort((a, b) => b.captureRate - a.captureRate);

    const avgCaptureRate =
      conversionFunnel.length > 0
        ? Math.round(
            (conversionFunnel.reduce((s, c) => s + c.captureRate, 0) / conversionFunnel.length) *
              10,
          ) / 10
        : undefined;

    const topConversionStore = conversionFunnel[0]
      ? {
          name: conversionFunnel[0].storeName,
          rate: conversionFunnel[0].captureRate,
          passage: conversionFunnel[0].fromPassage,
        }
      : undefined;

    // ─── Leaderboards ─────────────────────────────────────────
    const leaderboards = {
      byVolume: footfallItems
        .map((p) => ({ name: p.label || p.slug, entries: p.totalIn ?? 0 }))
        .sort((a, b) => b.entries - a.entries)
        .slice(0, 5),
      byDensity: perimeterItems
        .map((p) => ({
          name: p.label || p.slug,
          count: perimeterStats.get(p.id)?.max ?? p.latestCount ?? 0,
        }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 5),
      byDwellTime: perimeterItems
        .map((p) => {
          const stats = perimeterStats.get(p.id);
          const avgOcc = stats && stats.count > 0 ? stats.sum / stats.count : 0;
          // Estimate dwell time in minutes: avg occupancy × 1 min per person (rough proxy)
          return { name: p.label || p.slug, minutes: Math.round(avgOcc) };
        })
        .sort((a, b) => b.minutes - a.minutes)
        .slice(0, 5),
    };

    // ─── Offline cameras ──────────────────────────────────────
    const offlineStates = await this.liveStateModel
      .find(
        { tenantId, status: 'offline', cameraId: { $in: scope.cameraIds } },
      )
      .lean()
      .exec();
    const offlineCameras = offlineStates.map((s) => ({
      cameraId: s.cameraId,
      location: s.cameraId, // location label defaults to cameraId; enrichable if CameraEntity is joined
      lastHeartbeat: s.updatedAt
        ? new Date(s.updatedAt).toISOString().replace('T', ' ').slice(0, 19)
        : 'Unknown',
    }));

    // ─── System uptime % ──────────────────────────────────────
    const allStates = await this.liveStateModel
      .find({ tenantId, cameraId: { $in: scope.cameraIds } })
      .lean()
      .exec();
    const onlineCount = allStates.filter(
      (s) => s.status === 'online' || s.status === 'degraded',
    ).length;
    const systemUptimePct =
      allStates.length > 0 ? Math.round((onlineCount / allStates.length) * 1000) / 10 : 100;

    return {
      footfall: {
        totalIn,
        totalOut,
        netTally: totalIn - totalOut,
        peakHour,
        entries,
      },
      perimeters,
      hourlyFootfall,
      occupancyCurve,
      anomalies,
      hotColdZones: { hot: hotZones, cold: coldZones },
      conversionFunnel,
      leaderboards,
      offlineCameras,
      systemUptimePct,
      avgCaptureRate,
      topConversionStore,
    };
    */
  }

  async aggregate(from: number, to: number, site: string, tenantId: string) {
    const scope = await this.resolveSiteScope(site, tenantId);
    const { agents, agentIds, cameraIds } = scope;
    const mallCapacity = agents.reduce((sum, agent) => sum + (agent.capacity ?? 0), 0);

    const occupancyMatch =
      site === 'all'
        ? { tenantId, ts: { $gte: from, $lte: to }, cameraId: { $in: cameraIds } }
        : {
            tenantId,
            ts: { $gte: from, $lte: to },
            $or: [{ floorId: { $in: agentIds } }, { cameraId: { $in: cameraIds } }],
          };
    const occupancy = await this.occupancyModel
      .aggregate([
        { $match: occupancyMatch },
        {
          $group: {
            _id: {
              floorId: '$floorId',
              hour: {
                $dateToString: {
                  date: { $toDate: '$ts' },
                  format: '%Y-%m-%dT%H:00:00Z',
                },
              },
            },
            avg: { $avg: '$peopleCount' },
            peak: { $max: '$peopleCount' },
          },
        },
      ])
      .exec();

    const alertMatch =
      site === 'all'
        ? { tenantId, ts: { $gte: from, $lte: to }, cameraId: { $in: cameraIds } }
        : {
            tenantId,
            ts: { $gte: from, $lte: to },
            $or: [
              { siteId: site },
              { agentId: { $in: agentIds } },
              { floorId: { $in: agentIds } },
              { cameraId: { $in: cameraIds } },
            ],
          };
    const alerts = await this.alertModel
      .aggregate([
        { $match: alertMatch },
        {
          $group: {
            _id: { category: '$category', severity: '$severity' },
            count: { $sum: 1 },
          },
        },
      ])
      .exec();

    const uptime = await this.liveStateModel
      .aggregate([
        {
          $match: { tenantId, cameraId: { $in: cameraIds } },
        },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ])
      .exec();

    const recordingMatch =
      site === 'all'
        ? { tenantId, tStart: { $gte: from }, tEnd: { $lte: to }, cameraId: { $in: cameraIds } }
        : {
            tenantId,
            tStart: { $gte: from },
            tEnd: { $lte: to },
            cameraId: { $in: cameraIds },
          };
    const recordings = await this.recordingModel
      .aggregate([{ $match: recordingMatch }, { $group: { _id: null, total: { $sum: 1 } } }])
      .exec();

    return {
      occupancy,
      alerts,
      uptime,
      recordings: recordings[0]?.total ?? 0,
      window: { from, to },
      site,
      mallCapacity,
      agents,
    };
  }

  // Legacy PDFKit helpers kept with the parked renderer block below.
  private readonly B = {
    dark: '#0a0f1e',
    accent: '#00c9a7',
    surface: '#f8fafb',
    text: '#0f172a',
    muted: '#64748b',
    white: '#ffffff',
    red: '#ef4444',
    amber: '#f59e0b',
    blue: '#3b82f6',
    purple: '#8b5cf6',
    green: '#22c55e',
  };

  private fmt(v?: number | null, fallback = '—', locale = 'en') {
    if (v === undefined || v === null || Number.isNaN(v)) return fallback;
    return v.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-US');
  }

  private fmtPct(v?: number, locale = 'en') {
    if (v === undefined || v === null) return '—';
    return `${new Intl.NumberFormat(locale === 'ar' ? 'ar-EG' : 'en-US', {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }).format(v)}%`;
  }

  private fmtDate(iso?: string, locale = 'en') {
    if (!iso) return '—';
    try {
      return new Date(iso).toLocaleDateString(locale === 'ar' ? 'ar-EG' : 'en-US', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      });
    } catch {
      return iso;
    }
  }

  private async renderBrandedPdf(
    data: TemplateData,
    localeInput?: ReportLocaleInput,
    executionContext?: ReportRunContext,
  ) {
    return renderReportPdf({
      data,
      localeInput: executionContext ?? localeInput ?? data.meta.runContext ?? data.meta,
      onWarn: (message) => this.logger.warn(message),
    });
  }

  async storePdf(buffer: Buffer | Uint8Array, filename: string, tenantId: string) {
    if (!tenantId.trim()) {
      throw new Error('tenantId is required for report storage');
    }
    const asBuffer = this.toBuffer(buffer);
    const bucket = process.env.GCS_REPORTS_BUCKET;
    if (!bucket || !this.storage.isEnabled()) {
      return null;
    }
    const dataUrl = `data:application/pdf;base64,${asBuffer.toString('base64')}`;
    const { url } = await this.storage.uploadDataUrl(
      bucket,
      'reports',
      tenantId,
      dataUrl,
      filename,
    );
    return url;
  }

  private async sendEmail(
    data: Awaited<ReturnType<ReportsService['buildTemplateData']>>,
    link: string | null,
    filename: string,
    pdfBuffer: Buffer | Uint8Array,
    recipients?: string[] | null,
    executionContext?: ReportRunContext,
    recipientSelection: 'configured' | 'explicit' = 'explicit',
  ) {
    const asBuffer = this.toBuffer(pdfBuffer);
    const to = this.resolveRecipients(recipients, {
      allowFallback: recipients === undefined,
    });
    if (to.length === 0) {
      this.logger.warn('Email report skipped: SMTP env incomplete');
      return [];
    }

    const emailContent = renderReportDeliveryEmail({
      report: data,
      reportIsStabilized: true,
      context: executionContext ?? data.meta.runContext,
    });

    return (
      (await this.deliverPdfEmail({
        to,
        filename,
        pdf: asBuffer,
        emailContent,
        reportArtifact: {
          filename,
          url: link ?? undefined,
          contentType: 'application/pdf',
        },
        sourceId:
          executionContext?.reportRunId ?? data.meta.runContext?.reportRunId ?? data.meta.reportId,
        tenantId: executionContext?.tenantId ?? data.meta.runContext?.tenantId,
        requester: executionContext?.requestedBy,
        flow: 'generated_report',
        failureCorrelationId: executionContext?.reportRunId ?? data.meta.reportId,
        failureTenantId: executionContext?.tenantId,
        skipWarning: 'Email report skipped: SMTP env incomplete',
        recipientSelection,
      })) ?? []
    );
  }

  /**
   * The one path a report PDF takes to an inbox. Durable outbox when the tenant is known,
   * a direct SMTP send outside production, never a silent success: an unavailable outbox in
   * production is a retryable error, not an empty result.
   *
   * Returns undefined only when SMTP configuration is incomplete outside production —
   * callers decide whether that reads as `[]` or as nothing.
   */
  private async deliverPdfEmail(params: {
    to: string[];
    filename: string;
    pdf: Buffer;
    emailContent: { subject: string; html: string; text: string };
    reportArtifact: { filename: string; url?: string; contentType: string };
    sourceId: string;
    tenantId?: string;
    requester?: string;
    flow: 'generated_report' | 'attachment_only';
    failureCorrelationId?: string;
    failureTenantId?: string;
    skipWarning: string;
    recipientSelection?: 'configured' | 'explicit';
  }) {
    const { filename, pdf, emailContent, reportArtifact, sourceId, tenantId } = params;
    const authority = await this.readReportDeliveryAuthority(tenantId, sourceId);
    const to = normalizeReportRecipientEmails(params.to).filter(recipient => {
      const allowed = authority.settings?.delivery?.email?.enabled === true &&
        normalizeReportRecipientEmails(authority.settings?.emails).includes(recipient) &&
        authority.settings.delivery.email.recipientSites?.some(row => row.email === recipient && row.siteIds.includes(authority.scope.siteId));
      if (!allowed && params.recipientSelection !== 'configured') {
        throw new DeliveryProviderError('Report recipient is not assigned to the frozen report site', { retryable: false });
      }
      return allowed;
    });
    if (!to.length) throw new BadRequestException('No report recipients are assigned to the frozen report site');
    const host = process.env.SMTP_HOST;
    const user = this.resolveSecretEnv(['SMTP_USER'], ['SMTP_USER_FILE']);
    const pass = this.resolveSecretEnv(['SMTP_PASS'], ['SMTP_PASS_FILE']);
    const from = process.env.SMTP_FROM;

    const attachment = {
      filename,
      contentBase64: pdf.toString('base64'),
      contentType: 'application/pdf',
    };
    const adapter = this.createReportEmailAdapter({ host, user, pass, from });
    for (const recipient of to) await this.assertReportRecipientAuthorized({ tenantId: tenantId!,
      sourceDomain: 'reports', sourceId, recipientHash: hashDeliveryRecipient(recipient) }, recipient, [attachment]);

    if (this.deliveryOutbox && tenantId) {
      return Promise.all(
        to.map((recipient) =>
          this.deliveryOutbox!.enqueueAndSend(
            {
              tenantId,
              sourceDomain: 'reports',
              sourceId,
              recipient,
              recipientLabel: 'Report email recipient',
              channel: 'email',
              provider: 'smtp',
              idempotencyKey: buildDeliveryIdempotencyKey({
                tenantId,
                sourceDomain: 'reports',
                sourceId,
                channel: 'email',
                recipient,
              }),
              correlationId: sourceId,
              requester: params.requester,
              payload: {
                tenantId,
                from,
                to: recipient,
                subject: emailContent.subject,
                html: emailContent.html,
                text: emailContent.text,
                reportArtifact,
                attachments: [attachment],
              },
            },
            adapter,
          ),
        ),
      );
    }

    if (this.isProductionRuntime()) {
      throw new DeliveryProviderError('Durable report delivery outbox unavailable', {
        retryable: true,
      });
    }

    if (!host || !user || !pass || !from) {
      this.logger.warn(params.skipWarning);
      return undefined;
    }

    const mailOptions: SendMailOptions = {
      from,
      to,
      subject: emailContent.subject,
      html: emailContent.html,
      text: emailContent.text,
      attachments: [{ filename, content: pdf, contentType: 'application/pdf' }],
    };

    try {
      for (const recipient of to) {
        await this.assertReportRecipientAuthorized({ tenantId: tenantId!, sourceDomain: 'reports',
          sourceId, recipientHash: hashDeliveryRecipient(recipient) }, recipient, [attachment]);
      }
      const { default: nodemailer } = await import('nodemailer');
      const transporter = nodemailer.createTransport({
        host,
        port: Number(process.env.SMTP_PORT ?? '587'),
        secure: /^true$/i.test(process.env.SMTP_SECURE ?? 'false'),
        auth: { user, pass },
      });
      await transporter.sendMail(mailOptions);
      return to.map((recipient) => ({
        _id: '',
        recipientMasked: maskDeliveryRecipient(recipient),
        status: 'sent',
        providerAcceptanceState: 'accepted',
      }));
    } catch (error) {
      this.logger.warn(
        JSON.stringify(
          createReportDeliveryFailureMetric({
            channel: 'email',
            flow: params.flow,
            recipientCount: to.length,
            error,
            correlationId: params.failureCorrelationId,
            tenantId: params.failureTenantId,
          }),
        ),
      );
      throw error;
    }
  }

  async sendAttachmentOnlyEmail(
    filename: string,
    pdfBuffer: Buffer | Uint8Array,
    site?: string,
    recipients?: string[] | null,
    localeInput?: ReportLocaleInput,
    executionContext?: ReportRunContext,
  ) {
    const asBuffer = this.toBuffer(pdfBuffer);
    const i18n = createReportI18n(localeInput ?? executionContext ?? { locale: 'en' });

    const to = this.resolveRecipients(recipients, {
      allowFallback: recipients === undefined,
    });
    if (to.length === 0) {
      this.logger.warn('Email attachment skipped: SMTP env incomplete');
      return;
    }

    let siteName: string | undefined;
    if (executionContext?.tenantId && site && site !== 'all') {
      try { siteName = (await this.resolveAuthoritativeCameras(site, executionContext.tenantId)).siteName; }
      catch { siteName = undefined; }
    }
    const emailContent = renderReportAttachmentEmail({
      locale: i18n.locale,
      site: siteName,
      sentAtIso: executionContext?.generatedAt ?? new Date().toISOString(),
      context: executionContext,
    });

    return this.deliverPdfEmail({
      to,
      filename,
      pdf: asBuffer,
      emailContent,
      reportArtifact: {
        filename,
        contentType: 'application/pdf',
      },
      sourceId: executionContext?.reportRunId ?? filename,
      tenantId: executionContext?.tenantId,
      requester: executionContext?.requestedBy,
      flow: 'attachment_only',
      failureCorrelationId: executionContext?.reportRunId,
      failureTenantId: executionContext?.tenantId,
      skipWarning: 'Email attachment skipped: SMTP env incomplete',
    });
  }

  private createReportEmailAdapter(config: {
    host?: string;
    user?: string;
    pass?: string;
    from?: string;
  }): DeliveryProviderAdapter & {
    send: (payload: DeliveryMessagePayload & { tenantId?: unknown },
      context?: ReportDeliveryDispatchContext) => ReturnType<DeliveryProviderAdapter['send']>;
  } {
    return {
      channel: 'email',
      provider: 'smtp',
      send: async (payload: DeliveryMessagePayload & { tenantId?: unknown }, context?: ReportDeliveryDispatchContext) => {
        const message = payload as DeliveryMessagePayload & { tenantId?: unknown };
        // Cold dispatch supplies the stored job tenant; message fields are never authority.
        if (message.tenantId !== undefined && message.tenantId !== context?.tenantId) {
          throw new DeliveryProviderError('Report recipient authorization tenant mismatch', {
            retryable: false,
          });
        }
        await this.assertReportRecipientAuthorized(context, message.to, message.attachments);
        if (!config.host || !config.user || !config.pass || !config.from) {
          throw new DeliveryProviderError('SMTP report provider unavailable', {
            retryable: false,
          });
        }
        const { default: nodemailer } = await import('nodemailer');
        const transporter = nodemailer.createTransport({
          host: config.host,
          port: Number(process.env.SMTP_PORT ?? '587'),
          secure: /^true$/i.test(process.env.SMTP_SECURE ?? 'false'),
          auth: { user: config.user, pass: config.pass },
        });
        const result = await transporter.sendMail({
          from: message.from ?? config.from,
          to: message.to,
          subject: message.subject,
          html: message.html,
          text: message.text,
          attachments: message.attachments?.map((attachment) => ({
            filename: attachment.filename,
            content: attachment.contentBase64
              ? Buffer.from(attachment.contentBase64, 'base64')
              : Buffer.alloc(0),
            contentType: attachment.contentType,
          })),
        });
        return {
          providerMessageId: this.providerMessageId(result),
        };
      },
    };
  }

  private async readReportDeliveryAuthority(tenantId: unknown, sourceId: unknown) {
    if (typeof tenantId !== 'string' || !tenantId.trim() || typeof sourceId !== 'string' || !sourceId.trim()) {
      throw new DeliveryProviderError('Report recipient authorization context unavailable', { retryable: false });
    }
    let row: ReportRunEntity;
    let settings: ReportSettingsValue;
    try {
      settings = await this.reportSettings.getSettings(tenantId);
      row = await this.reportSnapshots.readRun(tenantId, sourceId);
    } catch (error) {
      throw new DeliveryProviderError('Report recipient authorization lookup unavailable', {
        retryable: !(error instanceof Error && error.message === 'Frozen report run does not exist'),
      });
    }
    const scope = reportArtifactAccessScopeSchema.safeParse(row?.snapshot?.accessScope);
    if (!scope.success || row?.tenantId !== tenantId || row.reportRunId !== sourceId || scope.data.tenantId !== tenantId) {
      throw new DeliveryProviderError('Report delivery requires the frozen owner site scope', { retryable: false });
    }
    return { row, scope: scope.data, settings };
  }

  private async assertReportRecipientAuthorized(context: ReportDeliveryDispatchContext | undefined,
    recipient: unknown, attachments: DeliveryMessagePayload['attachments']) {
    const recipients = normalizeReportRecipientEmails([recipient]);
    if (!context || context.sourceDomain !== 'reports' || recipients.length !== 1 ||
      context.recipientHash !== hashDeliveryRecipient(recipients[0])) {
      throw new DeliveryProviderError('Report recipient authorization context unavailable', {
        retryable: false,
      });
    }
    const { row, scope, settings } = await this.readReportDeliveryAuthority(context.tenantId, context.sourceId);
    if (settings?.delivery?.email?.enabled !== true ||
        !normalizeReportRecipientEmails(settings?.emails).includes(recipients[0]) ||
        !settings.delivery.email.recipientSites?.some(assignment =>
          assignment.email === recipients[0] && assignment.siteIds.includes(scope.siteId))) {
      throw new DeliveryProviderError('Report recipient is no longer authorized', {
        retryable: false,
      });
    }
    const receipt = reportArtifactSchema.safeParse(row.artifact);
    const attachment = attachments?.[0];
    if (!receipt.success || row.summary === undefined || receipt.data.sizeBytes > MAX_REPORT_ARTIFACT_BYTES ||
      receipt.data.objectKey !== reportArtifactObjectKey(context.tenantId, context.sourceId) ||
      receipt.data.reportBinding !== reportArtifactBinding(row, receipt.data.rendererVersion) ||
      attachments?.length !== 1 || !attachment || attachment.filename !== receipt.data.filename ||
      attachment.contentType !== 'application/pdf' || typeof attachment.contentBase64 !== 'string' ||
      attachment.contentBase64.length > Math.ceil(MAX_REPORT_ARTIFACT_BYTES / 3) * 4 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(attachment.contentBase64)) {
      throw new DeliveryProviderError('Report delivery requires the original committed PDF', { retryable: false });
    }
    const bytes = Buffer.from(attachment.contentBase64, 'base64');
    if (bytes.length !== receipt.data.sizeBytes || createHash('sha256').update(bytes).digest('hex') !== receipt.data.sha256) {
      throw new DeliveryProviderError('Report delivery PDF does not match the original run', { retryable: false });
    }
    try {
      if (!this.storage.isEnabled()) throw new Error('Storage unavailable');
      const stored = await this.storage.inspectReportArtifact(receipt.data.bucket, receipt.data.objectKey,
        version => reportArtifactBinding(row, version), receipt.data);
      if (!stored) throw new Error('Original PDF unavailable');
    } catch (error) {
      throw new DeliveryProviderError('Report delivery original PDF lookup unavailable', {
        retryable: (error as { code?: number })?.code !== 404,
      });
    }
  }

  private providerMessageId(result: unknown) {
    if (!result || typeof result !== 'object') return undefined;
    const value = (result as { messageId?: unknown }).messageId;
    return typeof value === 'string' ? value : undefined;
  }

  private isProductionRuntime() {
    return (process.env.NODE_ENV ?? '').trim().toLowerCase() === 'production';
  }

  private toBuffer(data: Buffer | Uint8Array): Buffer {
    return Buffer.isBuffer(data) ? data : Buffer.from(data);
  }

  private resolveSecretEnv(valueKeys: string[], fileKeys: string[]) {
    for (const key of valueKeys) {
      const value = process.env[key]?.trim();
      if (value) {
        return value;
      }
    }

    for (const key of fileKeys) {
      const path = process.env[key]?.trim();
      if (!path) {
        continue;
      }
      try {
        const value = readFileSync(path, 'utf8').trim();
        if (value) {
          return value;
        }
      } catch (error) {
        this.logger.warn(
          `Failed to read report secret file ${key}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    return undefined;
  }

  private resolveRecipients(
    recipients?: string[] | null,
    options: { allowFallback?: boolean } = {},
  ) {
    if (recipients === null) {
      return [];
    }
    const trimmed = (recipients ?? []).map((value) => value.trim()).filter(Boolean);
    if (trimmed.length > 0) {
      return Array.from(new Set(trimmed));
    }
    if (options.allowFallback === false || recipients !== undefined) {
      return [];
    }
    const envValue = process.env.REPORT_EMAIL_TO ?? process.env.SMTP_FROM ?? '';
    return envValue
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
  }
}
