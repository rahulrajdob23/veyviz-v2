import { Injectable, Logger, Optional } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { readFileSync } from 'node:fs';
import nodemailer from 'nodemailer';
import QuickChart from 'quickchart-js';
import {
  buildDeliveryIdempotencyKey,
  DeliveryProviderError,
  maskDeliveryRecipient,
  type DeliveryMessagePayload,
  type DeliveryProviderAdapter,
} from '@veyviz/shared';
import { renderReportAttachmentEmail, renderReportDeliveryEmail } from './report-email-renderer';
import { renderEnterpriseReportHtml, type ReportHtmlCharts } from './report-html.renderer';
import { renderReportPdf } from './report-pdf.renderer';
import { buildReportEvidence } from './report-evidence';
import { buildReportTemplateData } from './report-template.builder';
import { stabilizeReportPdfData, type ZoneFlowEntry } from './report-pdf';
import {
  buildWindowScopedAnalyticsMetrics,
  buildWindowScopedOccupancyMetrics,
} from './report-metrics';
import { StorageService } from './storage.service';
import { ReportSettingsService, type ReportSettingsValue } from './report-settings.service';
import { ReportSummaryLlmService } from './report-summary-llm.service';
import { CameraEntity } from '../models/camera.model';
import { OccupancyEventEntity } from '../models/occupancy-event.model';
import { AlertEntity } from '../models/alert.model';
import { LiveStateEntity } from '../models/livestate.model';
import { RecordingEntity } from '../models/recording.model';
import { AgentEntity } from '../models/agent.model';
import { PerimeterEntity } from '../models/perimeter.model';
import { PerimeterEventEntity } from '../models/perimeter-event.model';
import { createReportI18n, type ReportLocale, type ReportLocaleContext } from '../i18n/report-i18n';
import {
  normalizeReportRunContext,
  toReportLocaleContext,
  type ReportRunContext,
} from './report-run-context';
import {
  ReportsNatsPublisher,
  type ReportsNatsTenantContext,
} from '../events/reports-nats-publisher';
import { DeliveryOutboxService } from './delivery-outbox.service';
import { createReportDeliveryFailureMetric } from '../observability/report-delivery-observability';

type SiteScope = {
  agents: AgentEntity[];
  agentIds: string[];
  cameras: Array<Pick<CameraEntity, 'cameraId' | 'agentId' | 'siteId' | 'name'>>;
  cameraIds: string[];
  perimeters: PerimeterEntity[];
  perimeterIds: string[];
  footfallPerimeterIds: string[];
  perimeterCameraIds: string[];
};

const VALID_ALERT_CATEGORIES = new Set(['operational', 'suspicious']);
const CAMERA_HEALTH_ONLINE_STATUSES = new Set(['online', 'up', 'healthy']);
const SYSTEM_UPTIME_ONLINE_STATUSES = new Set(['online', 'degraded']);
const REPORT_TENANT_CATALOG_ENV = 'REPORT_TENANT_CATALOG_JSON';
const REPORT_IDENTITY_FIELD_MAX_LENGTH = 160;

type LiveStateSnapshot = Pick<LiveStateEntity, 'cameraId' | 'status' | 'updatedAt'>;
type OfflineCameraEntry = NonNullable<TemplateData['analytics']['offlineCameras']>[number];
type ReportLiveStateSummary = {
  cameraTotal: number;
  cameraOnline: number;
  cameraHealth?: number;
  systemUptimePct: number;
  offlineCameras: OfflineCameraEntry[];
};

type QueueBreachReportEntry = {
  alertType?: string;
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

type TemplateData = {
  meta: {
    reportId: string;
    siteName: string;
    siteLocation?: string;
    preparedFor?: string;
    generatedAt: string;
    dateFrom?: string;
    dateTo?: string;
    classification: string;
    window: string;
    locale: ReportLocale;
    direction: 'ltr' | 'rtl';
    runContext?: ReportRunContext;
  };
  summary: { status: string; text: string };
  dataQuality: {
    label: string;
    description: string;
    coveragePct: number;
    tone: 'good' | 'warn' | 'bad';
  };
  kpis: {
    totalOccupancy?: number;
    peakOccupancy?: number;
    peakTime?: string;
    avgDwellTime?: string;
    cameraHealth?: number;
    cameraTotal?: number;
    cameraOffline?: number;
    totalEntries?: number;
    floorsMonitored?: number;
    activeZones?: number;
  };
  demographics: {
    male?: number;
    female?: number;
    distribution: Array<{ age: string; pct: number }>;
  };
  timeAnalysis: {
    hourly: Array<{ time: string; count: number }>;
    segments: Array<{ label: string; avgOccupancy: number; trend: string }>;
  };
  floorPerformance: Array<{
    floor: string;
    totalCount: number;
    peakCount: number;
    peakPeriod: string;
    segments: { morning: number; afternoon: number; evening: number };
    topZone?: string;
    lowZone?: string;
    alertCount?: number;
  }>;
  alerts: {
    total: number;
    byCategory: Array<{ category: string; count: number }>;
    byType: Array<{ type: string; count: number }>;
    byZone: Array<{ zone: string; floor?: string; count: number }>;
    byFloor?: Array<{ floor: string; count: number }>;
    queueBreaches?: QueueBreachReportEntry[];
  };
  analytics: {
    footfall: {
      totalIn: number;
      totalOut: number;
      netTally: number;
      peakHour?: string;
      entries: Array<{
        location: string;
        cameraId: string;
        totalIn: number;
        totalOut: number;
        netTally: number;
        busiestHour?: string;
      }>;
    };
    perimeters: Array<{
      zone: string;
      cameraId: string;
      avgOccupancy: number;
      maxOccupancy: number;
      utilizationPct?: number;
    }>;
    hourlyFootfall: Array<{ hour: string; count: number }>;
    occupancyCurve: Array<{ hour: string; count: number }>;
    anomalies: Array<{
      message: string;
      time: string;
      severity: string;
    }>;
    hotColdZones?: { hot: ZoneFlowEntry[]; cold: ZoneFlowEntry[] };
    conversionFunnel?: Array<{
      storeName: string;
      captureRate: number;
      fromPassage: string;
      storeEntries: number;
      passageTraffic: number;
    }>;
    leaderboards?: {
      byVolume: Array<{ name: string; entries: number }>;
      byDensity: Array<{ name: string; count: number }>;
      byDwellTime: Array<{ name: string; minutes: number }>;
    };
    offlineCameras?: Array<{
      cameraId: string;
      location: string;
      lastHeartbeat: string;
    }>;
    systemUptimePct?: number;
    avgCaptureRate?: number;
    topConversionStore?: { name: string; rate: number; passage: string };
    hourlyFootfallHasData: boolean;
    occupancyCurveHasData: boolean;
    anomaliesHasData: boolean;
    offlineCamerasHasData: boolean;
  };
  topRisks: Array<{ title: string; detail: string }>;
  recommendedActions: Array<{ action: string; owner: string; priority: string }>;
  topAlertCategory?: { name: string; count: number };
  topEntryLocation?: { name: string; totalIn: number };
  trafficInsight: string;
  occupancyInsight: string;
  infrastructureNarrative: string;
  alertTotals: { operational: number; suspicious: number; unclassified: number };
  alertTone: 'good' | 'warn' | 'bad';
  cameraHealthBreakdown: { online: number; offline: number };
  zonePerformanceRows: Array<{
    name: string;
    status: string;
    flow: number;
    peakPeriod?: string;
    insight: string;
  }>;
  charts: {
    hourlyFootfall?: string;
    occupancyCurve?: string;
  };
  visibility: {
    topRisks: boolean;
    recommendedActions: boolean;
    zonePerformance: boolean;
    alerts: {
      anomalies: boolean;
      offlineCameras: boolean;
    };
    charts: {
      hourlyFootfall: boolean;
      occupancyCurve: boolean;
    };
  };
  evidence?: import('./report-contract').ReportEvidenceBundle;
};

type ReportLocaleInput = ReportLocaleContext & {
  locale?: string;
  preferredLanguage?: string;
  language?: string;
  timezone?: string;
};

@Injectable()
export class ReportsService {
  private readonly logger = new Logger(ReportsService.name);
  private readonly scheduledRunKeys = new Map<string, string>();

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
    private readonly storage: StorageService,
    private readonly reportSettings: ReportSettingsService,
    private readonly reportSummaryLlm: ReportSummaryLlmService,
    @Optional()
    private readonly reportsNatsPublisher?: ReportsNatsPublisher,
    @Optional()
    private readonly deliveryOutbox?: DeliveryOutboxService,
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
    return input.i18n.formatMessage(input.i18n.strings.summary.text, {
      siteName: input.siteName,
      entries: input.i18n.formatCount(input.totalEntries ?? 0, '0'),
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

    const catalog: Record<string, TenantReportIdentity> = {};
    for (const [tenantId, entry] of Object.entries(parsed as Record<string, unknown>)) {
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

  private resolveTenantIdsFromReportCatalog() {
    return Object.keys(this.parseTenantReportCatalog());
  }

  private async resolveScheduledTenantIds() {
    const agentTenantIds = await this.agentModel
      .distinct('tenantId', { tenantId: { $exists: true, $ne: '' } })
      .exec();

    return this.uniqueIds([
      ...agentTenantIds.map((tenantId) => String(tenantId)),
      ...this.resolveTenantIdsFromReportCatalog(),
    ]);
  }

  private resolveTenantReportIdentity(input: {
    tenantId: string;
    agents: AgentEntity[];
    preparedForFallback: string;
  }): Required<Pick<TenantReportIdentity, 'siteName' | 'preparedFor'>> &
    Pick<TenantReportIdentity, 'siteLocation' | 'siteScope'> {
    const tenantConfig = this.parseTenantReportCatalog()[input.tenantId.trim()];
    const legacySiteName = normalizeReportIdentityField(process.env.REPORT_SITE_NAME);
    const derivedSiteName =
      input.agents.length === 1
        ? (input.agents[0].siteId ?? input.agents[0].name ?? 'Site')
        : 'Multi-site';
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
    return this.parseTenantReportCatalog()[tenantId.trim()]?.siteScope ?? fallback;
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
      locale: localeContext.locale,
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

  private shouldRunScheduledReport(tenantId: string, settings: ReportSettingsValue, now: number) {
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

      const minuteKey = `${cronExpression}|${timezone}|${localTime.year}-${String(
        localTime.month,
      ).padStart(2, '0')}-${String(localTime.dayOfMonth).padStart(2, '0')}T${String(
        localTime.hour,
      ).padStart(2, '0')}:${String(localTime.minute).padStart(2, '0')}`;
      if (this.scheduledRunKeys.get(tenantId) === minuteKey) {
        return { due: false, legacyFallback };
      }

      this.scheduledRunKeys.set(tenantId, minuteKey);
      return { due: true, legacyFallback, timezone };
    } catch (error) {
      this.logger.warn(
        `Scheduled report skipped for tenant ${tenantId}: invalid timezone or cron (${timezone}, ${cronExpression}) - ${(error as Error).message}`,
      );
      return { due: false, legacyFallback };
    }
  }

  private async resolveSiteScope(site: string, tenantId: string): Promise<SiteScope> {
    const tenantFilter = { tenantId };
    const agentFilter = site === 'all' ? tenantFilter : { ...tenantFilter, siteId: site };
    const cameraFilter = site === 'all' ? tenantFilter : { ...tenantFilter, siteId: site };

    const agents = await this.agentModel.find(agentFilter).lean().exec();
    const agentIds = this.uniqueIds(agents.map((agent) => agent.id));

    const cameras = await this.cameraModel
      .find(cameraFilter, { cameraId: 1, agentId: 1, siteId: 1, name: 1 })
      .lean()
      .exec();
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

  private summarizeLiveStates(
    states: LiveStateSnapshot[],
    cameras: SiteScope['cameras'],
  ): ReportLiveStateSummary {
    const cameraNamesById = new Map(
      cameras.map((camera) => [camera.cameraId, camera.name ?? camera.cameraId] as const),
    );
    let cameraOnline = 0;
    let uptimeOnlineCount = 0;
    const offlineCameras = states
      .filter((state) => {
        const normalizedStatus =
          typeof state.status === 'string' ? state.status.trim().toLowerCase() : '';
        if (CAMERA_HEALTH_ONLINE_STATUSES.has(normalizedStatus)) {
          cameraOnline += 1;
        }
        if (SYSTEM_UPTIME_ONLINE_STATUSES.has(normalizedStatus)) {
          uptimeOnlineCount += 1;
        }
        return normalizedStatus === 'offline';
      })
      .map((state) => ({
        cameraId: state.cameraId,
        location: cameraNamesById.get(state.cameraId) ?? state.cameraId,
        lastHeartbeat: state.updatedAt
          ? new Date(state.updatedAt).toISOString().replace('T', ' ').slice(0, 19)
          : 'Unknown',
      }))
      .sort(
        (left, right) =>
          left.location.localeCompare(right.location) ||
          left.cameraId.localeCompare(right.cameraId),
      );

    const template = {
      cameraTotal: states.length,
      cameraOnline,
      cameraHealth: states.length
        ? Number(((cameraOnline / states.length) * 100).toFixed(1))
        : undefined,
      systemUptimePct:
        states.length > 0 ? Math.round((uptimeOnlineCount / states.length) * 1000) / 10 : 100,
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
          category: this.toReportString(alert.category),
          severity: this.toReportString(alert.severity),
          cameraId: this.toReportString(alert.cameraId),
          zoneName: this.toReportString(alert.zoneName) ?? this.toReportString(alert.zoneId),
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

  @Cron(CronExpression.EVERY_MINUTE)
  async runScheduled() {
    const windowMs = Number(process.env.REPORT_WINDOW_MS ?? 24 * 60 * 60 * 1000);
    const site = process.env.REPORT_SITE ?? 'all';
    const now = Date.now();
    const tenants = await this.resolveScheduledTenantIds();
    if (!tenants.length) {
      this.logger.warn('Scheduled report skipped: no tenants found');
      return;
    }
    for (const tenantId of tenants) {
      const currentTenantId = String(tenantId);
      try {
        const settings = await this.reportSettings.getSettings(currentTenantId);
        const schedule = this.shouldRunScheduledReport(currentTenantId, settings, now);
        if (!schedule.due) {
          continue;
        }

        const legacyFallback = schedule.legacyFallback;
        const localeInput: ReportLocaleInput = {
          ...(settings.locale ? { locale: settings.locale } : {}),
          ...(schedule.timezone ? { timezone: schedule.timezone } : {}),
        };
        const recipients =
          settings.delivery.email.useConfiguredRecipients === false
            ? null
            : settings.emails.length > 0
              ? settings.emails
              : [];
        const sendEmail = legacyFallback ? true : settings.delivery.email.enabled;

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
            `Scheduled report skipped for tenant ${currentTenantId}: no configured recipients available`,
          );
          continue;
        }

        const tenantSite = this.resolveTenantReportSiteScope(currentTenantId, site);
        await this.run(windowMs, tenantSite, sendEmail, currentTenantId, recipients, localeInput);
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
      const templateData = await this.buildTemplateData(
        windowMs,
        site,
        tenantId,
        localeInput,
        runContext,
      );
      const { pdfBuffer, filename } = await this.renderBrandedPdf(
        templateData,
        localeInput,
        runContext,
      );
      const link = await this.storePdf(pdfBuffer, filename, tenantId);
      const emailDelivery = sendEmail
        ? ((await this.sendEmail(
            templateData,
            link,
            filename,
            pdfBuffer,
            recipients,
            runContext,
          )) ?? [])
        : [];
      const providerAccepted =
        emailDelivery.length > 0 &&
        emailDelivery.every((job) => job.providerAcceptanceState === 'accepted');
      await this.publishReportGeneratedEvent({
        natsTenantContext,
        runContext,
        site,
        windowMs,
        emailRequested: sendEmail,
        linkStored: Boolean(link),
      });
      this.logger.log(
        `Report generated (${filename}) site=${site} windowMs=${windowMs} link=${this.summarizeReportLink(link)}`,
      );
      return {
        reportId: runContext.reportRunId,
        filename,
        link,
        window: { from, to: now },
        site: runContext.site ?? site,
        delivery: {
          email: {
            requested: sendEmail,
            status: !sendEmail
              ? 'not_requested'
              : providerAccepted
                ? 'provider_accepted'
                : 'queued',
            providerAcceptanceState: !sendEmail
              ? undefined
              : providerAccepted
                ? 'accepted'
                : 'not_started',
            recipientCount: emailDelivery.length,
            jobs: emailDelivery.map((job) => ({
              deliveryJobId: String(job._id ?? ''),
              recipientMasked: job.recipientMasked,
              status: job.status,
              providerAcceptanceState: job.providerAcceptanceState,
            })),
            semantics: !sendEmail
              ? 'Email delivery was not requested'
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
  ): Promise<TemplateData> {
    const context =
      executionContext ?? this.buildExecutionContext({ windowMs, site, tenantId, localeInput });
    const now = context.to ? Date.parse(context.to) : 0;
    const from = context.from ? Date.parse(context.from) : now - windowMs;
    const i18n = createReportI18n(localeInput ?? context);
    const tenantFilter = { tenantId };
    const scope = await this.resolveSiteScope(site, tenantId);
    const { agents, agentIds, cameraIds } = scope;
    const reportIdentity = this.resolveTenantReportIdentity({
      tenantId,
      agents,
      preparedForFallback: i18n.strings.preparedForFallback,
    });
    const reportSiteName = reportIdentity.siteName;
    const agentById = new Map<string, AgentEntity>();
    agents.forEach((a) => a.id && agentById.set(a.id, a));

    const occupancyMatch =
      site === 'all'
        ? {}
        : {
            $or: [{ floorId: { $in: agentIds } }, { cameraId: { $in: cameraIds } }],
          };
    const events = await this.occupancyModel
      .find({ ...tenantFilter, ...occupancyMatch, ts: { $gte: from, $lt: now } })
      .select('peopleCount ts cameraId floorId zoneName')
      .lean()
      .exec();

    const prevEvents = await this.occupancyModel
      .find({
        ...tenantFilter,
        ...occupancyMatch,
        ts: { $gte: from - windowMs, $lt: from },
      })
      .select('peopleCount ts cameraId floorId zoneName')
      .lean()
      .exec();

    const alertMatch =
      site === 'all'
        ? {}
        : {
            $or: [
              { siteId: site },
              { agentId: { $in: agentIds } },
              { floorId: { $in: agentIds } },
              { cameraId: { $in: cameraIds } },
            ],
          };
    const alerts = await this.alertModel
      .find({ ...tenantFilter, ...alertMatch, ts: { $gte: from, $lte: now } })
      .select('zoneName zoneId floorName category severity message type ts cameraId payload')
      .lean()
      .exec();

    const liveStates = await this.liveStateModel
      .find(site === 'all' ? { tenantId } : { tenantId, cameraId: { $in: cameraIds } })
      .select('cameraId status updatedAt')
      .lean()
      .exec();
    const liveStateSummary = this.summarizeLiveStates(liveStates, scope.cameras);

    const occupancyMetrics = buildWindowScopedOccupancyMetrics({
      window: { from, to: now },
      events,
      previousWindow: { from: from - windowMs, to: from },
      previousEvents: prevEvents,
      scope: {
        agentIds,
        cameraIds,
        floorIds: agentIds,
      },
      floorNamesById: new Map(
        agents
          .filter((agent) => Boolean(agent.id))
          .map((agent) => [agent.id, agent.name ?? agent.id] as const),
      ),
    });

    const alertsByZone = new Map<string, { count: number; floor?: string }>();
    const alertsByCategory = new Map<string, number>();
    const alertsByFloorMap = new Map<string, number>();
    let unresolvedAlertCategoryCount = 0;
    alerts.forEach((alert) => {
      const zoneKey = alert.zoneName || alert.zoneId || 'Unknown';
      const zoneEntry = alertsByZone.get(zoneKey) ?? { count: 0, floor: alert.floorName };
      alertsByZone.set(zoneKey, {
        count: zoneEntry.count + 1,
        floor: zoneEntry.floor ?? alert.floorName,
      });

      const floorKey = alert.floorName ?? 'Unknown Floor';
      alertsByFloorMap.set(floorKey, (alertsByFloorMap.get(floorKey) ?? 0) + 1);

      const category =
        typeof alert.category === 'string' && VALID_ALERT_CATEGORIES.has(alert.category)
          ? alert.category
          : null;
      if (category) {
        alertsByCategory.set(category, (alertsByCategory.get(category) ?? 0) + 1);
      } else {
        unresolvedAlertCategoryCount += 1;
      }
    });
    if (unresolvedAlertCategoryCount > 0) {
      this.logger.warn(
        `Skipped ${unresolvedAlertCategoryCount} alerts with missing or invalid category while building report category totals for tenant ${tenantId}.`,
      );
    }
    const queueBreaches = this.buildQueueBreachReportEntries(alerts);

    const { cameraTotal, cameraOnline, cameraHealth } = liveStateSummary;

    const analyticsBase = await this.buildAnalyticsSection(
      from,
      now,
      alerts,
      tenantId,
      site,
      scope,
      liveStateSummary,
    );
    const analyticsSection: TemplateData['analytics'] = {
      ...analyticsBase,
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

    const reportId = context.reportRunId ?? this.createReportId(tenantId, now);
    const fallbackSummaryText = this.buildFallbackSummaryText({
      i18n,
      siteName: reportSiteName,
      totalEntries: analyticsSection.footfall.totalIn ?? 0,
      alertCount: alerts.length,
    });
    const generatedSummaryText =
      (await this.reportSummaryLlm.generateSummary({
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
            totalEntries: analyticsSection.footfall.totalIn || undefined,
            totalOccupancy: occupancyMetrics.totalOccupancy,
            peakOccupancy: occupancyMetrics.peakOccupancy,
            peakTime: occupancyMetrics.peakTime,
            cameraHealth,
            cameraOffline: cameraTotal ? cameraTotal - cameraOnline : undefined,
            floorsMonitored: agents.length || undefined,
            activeZones:
              analyticsSection.perimeters.length + analyticsSection.footfall.entries.length ||
              undefined,
          },
          alerts: {
            total: alerts.length,
            byCategory: Array.from(alertsByCategory.entries()).map(([category, count]) => ({
              category,
              count,
            })),
            byType: Array.from(
              alerts.reduce<Map<string, number>>((map, alert) => {
                map.set(alert.type, (map.get(alert.type) ?? 0) + 1);
                return map;
              }, new Map()),
            ).map(([type, count]) => ({ type, count })),
            ...(queueBreaches.length ? { queueBreaches } : {}),
          },
          anomalies: (analyticsSection.anomalies ?? []).slice(0, 3).map((anomaly) => ({
            message: anomaly.message,
            severity: anomaly.severity,
            time: anomaly.time,
          })),
        },
      })) ?? fallbackSummaryText;

    const template = buildReportTemplateData({
      meta: {
        reportId,
        siteName: reportSiteName,
        siteLocation: reportIdentity.siteLocation,
        preparedFor: reportIdentity.preparedFor,
        generatedAt: context.generatedAt ?? new Date(now).toISOString(),
        dateFrom: context.from ?? new Date(from).toISOString(),
        dateTo: context.to,
        classification: i18n.strings.classification,
        window: i18n.formatTimeRange(context.from, context.to),
        locale: i18n.locale,
        direction: i18n.direction,
        runContext: context,
      },
      summary: {
        status: i18n.strings.summary.status,
        text: generatedSummaryText,
      },
      kpis: {
        totalOccupancy: occupancyMetrics.totalOccupancy,
        peakOccupancy: occupancyMetrics.peakOccupancy,
        peakTime: occupancyMetrics.peakTime,
        avgDwellTime: undefined,
        cameraHealth,
        cameraTotal,
        cameraOffline: cameraTotal ? cameraTotal - cameraOnline : undefined,
        totalEntries: analyticsSection.footfall.totalIn || undefined,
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
        floor: floor.floor,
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
        alertCount: alertsByFloorMap.get(floor.floor),
      })),
      alerts: {
        total: alerts.length,
        byCategory: Array.from(alertsByCategory.entries()).map(([category, count]) => ({
          category,
          count,
        })),
        byType: Array.from(
          alerts.reduce<Map<string, number>>((map, alert) => {
            map.set(alert.type || 'Alert', (map.get(alert.type || 'Alert') ?? 0) + 1);
            return map;
          }, new Map()),
        ).map(([type, count]) => ({ type, count })),
        byZone: Array.from(alertsByZone.entries()).map(([zone, info]) => ({
          zone,
          floor: info.floor,
          count: info.count,
        })),
        byFloor: Array.from(alertsByFloorMap.entries()).map(([floor, count]) => ({
          floor,
          count,
        })),
        ...(queueBreaches.length ? { queueBreaches } : {}),
      },
      analytics: analyticsSection,
    });
    template.evidence = buildReportEvidence(template, {
      tenantId,
      site,
      generatedAt: template.meta.generatedAt,
      from: template.meta.dateFrom,
      to: template.meta.dateTo ?? template.meta.generatedAt,
    });

    return stabilizeReportPdfData(template) as TemplateData;
  }

  async buildTemplateHtml(
    windowMs: number,
    site: string,
    tenantId: string,
    localeInput?: ReportLocaleInput,
    executionContext?: ReportRunContext,
  ) {
    const templateData = await this.buildTemplateData(
      windowMs,
      site,
      tenantId,
      localeInput,
      executionContext,
    );
    const resolvedLocaleInput =
      localeInput ?? executionContext ?? templateData.meta.runContext ?? templateData.meta;
    const charts = await this.buildTemplateHtmlCharts(templateData, resolvedLocaleInput);

    return renderEnterpriseReportHtml({
      data: templateData,
      localeInput: resolvedLocaleInput,
      charts,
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
  ): Promise<TemplateData['analytics']> {
    // Footfall sources provide entry/exit flow for the reporting window.
    const footfallItems = await this.perimeterModel
      .find(
        site === 'all'
          ? { tenantId, type: 'footfall' }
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
      .exec();

    const footfallEvents = await this.perimeterEventModel
      .find({
        tenantId,
        type: 'footfall',
        ts: { $gte: from, $lt: to },
        ...(site === 'all' ? {} : { perimeterId: { $in: scope.footfallPerimeterIds } }),
      })
      .select('ts perimeterId cameraId agentId type count countIn countOut')
      .lean()
      .exec();

    // Perimeter events provide occupancy samples for the reporting window.
    const perimeterEvents = await this.perimeterEventModel
      .find({
        tenantId,
        type: 'perimeter',
        ts: { $gte: from, $lt: to },
        ...(site === 'all' ? {} : { perimeterId: { $in: scope.perimeterIds } }),
      })
      .select('ts perimeterId cameraId agentId type count countIn countOut')
      .lean()
      .exec();

    // Perimeter zones provide zone-level occupancy labels and latest counts.
    const perimeterItems = await this.perimeterModel
      .find(
        site === 'all'
          ? { tenantId, type: 'perimeter' }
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
      .exec();

    const analyticsMetrics = buildWindowScopedAnalyticsMetrics({
      window: { from, to },
      footfallItems,
      footfallEvents,
      perimeterItems,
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
        totalIn: analyticsMetrics.footfall.totalIn ?? 0,
        totalOut: analyticsMetrics.footfall.totalOut ?? 0,
        netTally: analyticsMetrics.footfall.netTally ?? 0,
        peakHour: analyticsMetrics.footfall.peakHour,
        entries: analyticsMetrics.footfall.entries.map((entry) => ({
          location: entry.location,
          cameraId: entry.cameraId ?? '',
          totalIn: entry.totalIn,
          totalOut: entry.totalOut,
          netTally: entry.netTally,
          busiestHour: entry.busiestHour,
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
        site === 'all'
          ? { tenantId, status: 'offline' }
          : { tenantId, status: 'offline', cameraId: { $in: scope.cameraIds } },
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
      .find(site === 'all' ? { tenantId } : { tenantId, cameraId: { $in: scope.cameraIds } })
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
        ? { tenantId, ts: { $gte: from, $lte: to } }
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
        ? { tenantId, ts: { $gte: from, $lte: to } }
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
          $match: site === 'all' ? { tenantId } : { tenantId, cameraId: { $in: cameraIds } },
        },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ])
      .exec();

    const recordingMatch =
      site === 'all'
        ? { tenantId, tStart: { $gte: from }, tEnd: { $lte: to } }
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
      buildChart: (title, config) => this.buildChart(title, config),
      onWarn: (message) => this.logger.warn(message),
    });
    /*
    const i18n = createReportI18n(localeInput ?? executionContext ?? data.meta.runContext ?? data.meta);
    const doc = new PDFDocument({
      size: 'A4',
      margin: 36,
      bufferPages: true,
      info: {
        Title: `Veyviz Intelligence Report - ${data.meta.reportId}`,
        Author: 'Veyviz Edge Analytics Engine v3.2',
        Subject: `Report ${data.meta.reportId}`,
      },
    });

    const pageW = doc.page.width - 72; // usable width
    const B = this.B;
    const fontPath = i18n.resolveFontPath();
    if (fontPath) {
      doc.registerFont('ReportFont', fontPath);
    }
    const regularFont = fontPath ? 'ReportFont' : 'Helvetica';
    const boldFont = fontPath ? 'ReportFont' : 'Helvetica-Bold';
    const align = i18n.isRtl ? 'right' : 'left';
    const num = (value?: number | null, fallback = '—') => this.fmt(value, fallback, i18n.locale);
    const pct = (value?: number) => this.fmtPct(value, i18n.locale);
    const date = (value?: string) => this.fmtDate(value, i18n.locale);
    const title = i18n.strings;

    // ── HEADER ────────────────────────────────────────────────────
    doc.rect(36, 36, pageW, 60).fill(B.dark);
    doc
      .fillColor(B.accent)
      .fontSize(7)
      .font(regularFont)
      .text(title.title, 48, 44, { width: pageW - 24, align });
    doc
      .fillColor(B.white)
      .fontSize(13)
      .font(boldFont)
      .text(title.subtitle, 48, 54, { width: pageW * 0.6, align });
    doc
      .fillColor('#94a3b8')
      .fontSize(7)
      .font(regularFont)
      .text(
        `${title.reportingDate} ${date(data.meta.dateFrom)} ${title.labels.from} ${date(data.meta.generatedAt)}`,
        48,
        72,
        { width: pageW * 0.7, align },
      );

    // Right side: site info
    doc
      .fillColor('#94a3b8')
      .fontSize(6)
      .font(regularFont)
      .text(title.siteLocation, pageW - 100, 44, { width: 120, align: 'right' });
    doc
      .fillColor(B.white)
      .fontSize(9)
      .font(boldFont)
      .text(data.meta.siteName, pageW - 100, 53, { width: 120, align: 'right' });
    if (data.meta.siteLocation) {
      doc
        .fillColor('#94a3b8')
        .fontSize(7)
        .font(regularFont)
        .text(data.meta.siteLocation, pageW - 100, 64, { width: 120, align: 'right' });
    }
    doc
      .fillColor(B.accent)
      .fontSize(7)
      .font(regularFont)
      .text(data.meta.preparedFor ?? title.preparedForFallback, pageW - 100, 78, {
        width: 120,
        align: 'right',
      });

    // Classification bar
    doc
      .fillColor(B.muted)
      .fontSize(6)
      .font(regularFont)
      .text(data.meta.classification, 36, 100)
      .text(`ID: ${data.meta.reportId}`, 36, 100, { width: pageW, align: 'right' });

    doc.y = 115;

    // ── Helper: Section Header ────────────────────────────────────
    const sectionHeader = (num: string, title: string) => {
      const y = doc.y;
      doc.rect(36, y, pageW, 18).fill(B.dark);
      doc
        .fillColor(B.accent)
        .fontSize(7)
        .font(boldFont)
        .text(num, 44, y + 5, { align });
      doc
        .fillColor(B.white)
        .fontSize(8)
        .font(boldFont)
        .text(i18n.formatLabel(title), 58, y + 5, { width: pageW - 26, align });
      doc.y = y + 22;
      doc.fillColor(B.text).font(regularFont);
    };

    const subSection = (id: string, title: string) => {
      doc
        .fillColor(B.dark)
        .fontSize(7)
        .font(boldFont)
        .text(`${id}  ${i18n.formatLabel(title)}`, 36, doc.y, { width: pageW, align });
      doc.moveDown(0.3);
      doc.font(regularFont);
    };

    // ── Helper: KPI row (4 across) ───────────────────────────────
    const kpiRow = (kpis: Array<{ label: string; value: string; sub?: string }>) => {
      const y = doc.y;
      const colW = (pageW - 18) / 4;
      kpis.forEach((kpi, i) => {
        const x = 36 + i * (colW + 6);
        doc.rect(x, y, colW, 36).lineWidth(0.5).strokeColor('#e2e8f0').stroke();
        doc
          .fillColor(B.muted)
          .fontSize(6)
          .text(kpi.label.toUpperCase(), x + 6, y + 4, { width: colW - 12 });
        doc
          .fillColor(B.text)
          .fontSize(14)
          .font('Helvetica-Bold')
          .text(kpi.value, x + 6, y + 13, { width: colW - 12 });
        if (kpi.sub) {
          doc
            .fillColor(B.muted)
            .fontSize(6)
            .font('Helvetica')
            .text(kpi.sub, x + 6, y + 28, { width: colW - 12 });
        }
      });
      doc.y = y + 42;
      doc.font('Helvetica');
    };

    // ── Helper: Table ─────────────────────────────────────────────
    const drawTable = (headers: string[], rows: string[][], colWidths?: number[]) => {
      const cols = colWidths ?? headers.map(() => pageW / headers.length);
      let y = doc.y;
      // Header row
      doc.rect(36, y, pageW, 14).fill(B.dark);
      let x = i18n.isRtl ? 36 + pageW : 36;
      const orderedHeaders = i18n.isRtl ? [...headers].reverse() : headers;
      const orderedCols = i18n.isRtl ? [...cols].reverse() : cols;
      orderedHeaders.forEach((h, i) => {
        const width = orderedCols[i];
        const startX = i18n.isRtl ? x - width : x;
        doc
          .fillColor(B.accent)
          .fontSize(6)
          .font(boldFont)
          .text(i18n.formatLabel(h), startX + 4, y + 4, {
            width: width - 8,
            align,
          });
        x = i18n.isRtl ? x - width : x + width;
      });
      y += 14;
      // Data rows
      rows.forEach((row, ri) => {
        if (y > doc.page.height - 60) {
          doc.addPage();
          y = 36;
        }
        const bg = ri % 2 === 0 ? B.white : B.surface;
        doc.rect(36, y, pageW, 13).fill(bg);
        x = i18n.isRtl ? 36 + pageW : 36;
        const orderedRow = i18n.isRtl ? [...row].reverse() : row;
        orderedRow.forEach((cell, ci) => {
          const width = orderedCols[ci];
          const startX = i18n.isRtl ? x - width : x;
          doc
            .fillColor(B.text)
            .fontSize(7)
            .font(regularFont)
            .text(cell, startX + 4, y + 3, { width: width - 8, align });
          x = i18n.isRtl ? x - width : x + width;
        });
        y += 13;
      });
      doc.y = y + 4;
    };

    const divider = () => {
      doc
        .moveTo(36, doc.y)
        .lineTo(36 + pageW, doc.y)
        .strokeColor('#e2e8f0')
        .lineWidth(0.5)
        .stroke();
      doc.y += 6;
    };

    // ══════ SECTION 1: EXECUTIVE SUMMARY ══════════════════════════
    sectionHeader('1', title.section.executiveSummary);
    subSection('1.1', title.section.infrastructureHealth);

    const analytics = data.analytics;
    const camerasOnline = (data.kpis.cameraTotal ?? 0) - (data.kpis.cameraOffline ?? 0);
    const systemUptime = analytics.systemUptimePct ?? data.kpis.cameraHealth ?? 0;

    kpiRow([
      {
        label: title.kpi.floorsMonitored,
        value: num(data.kpis.floorsMonitored ?? data.floorPerformance.length),
        sub: title.kpi.activeFloorAgents,
      },
      {
        label: title.kpi.camerasOnline,
        value: `${num(camerasOnline)} / ${num(data.kpis.cameraTotal)}`,
        sub: `${(analytics.offlineCameras ?? []).length > 0 ? title.kpi.offlineCount.replace('{count}', num((analytics.offlineCameras ?? []).length)) : title.kpi.allHealthy}`,
      },
      {
        label: title.kpi.activeZones,
        value: num(data.kpis.activeZones),
        sub: title.kpi.perimetersAndFootfall,
      },
      {
        label: title.kpi.systemUptime,
        value: pct(systemUptime),
        sub: title.kpi.cameraHeartbeatHealth,
      },
    ]);

    if (data.summary.text) {
      doc.fillColor(B.text).fontSize(7).text(data.summary.text, 36, doc.y, { width: pageW });
      doc.moveDown(0.5);
    }

    divider();

    // ══════ SECTION 2: OPERATIONS & UTILIZATION ═══════════════════
    sectionHeader('2', title.section.operationsAndUtilization);
    subSection('2.1', title.section.globalKpiOverview);

    kpiRow([
      {
        label: title.kpi.totalFacilityEntries,
        value: num(data.kpis.totalEntries ?? analytics.footfall.totalIn),
        sub: title.kpi.visitorsThroughMainEntries,
      },
      {
        label: title.kpi.peakHourlyFlow,
        value: analytics.footfall.peakHour ?? '—',
        sub: `${num(data.kpis.peakOccupancy)} ${title.kpi.people}`,
      },
      {
        label: title.kpi.avgTrueOccupancy,
        value: num(data.kpis.totalOccupancy),
        sub: title.kpi.concurrentVisitors,
      },
      {
        label: title.kpi.avgDwellTime,
        value: data.kpis.avgDwellTime ?? '—',
        sub: title.kpi.perVisitor,
      },
    ]);

    // 2.2 Hot/Cold Zones
    const hotZones = analytics.hotColdZones?.hot ?? [];
    const coldZones = analytics.hotColdZones?.cold ?? [];
    if (hotZones.length > 0 || coldZones.length > 0) {
      subSection('2.2', title.section.hotColdZones);
      const zoneRows = [
        ...hotZones.map((z) => [
          z.name,
          title.labels.hot,
          num(z.flow),
          z.peakPeriod ?? '—',
          z.insight,
        ]),
        ...coldZones.map((z) => [
          z.name,
          title.labels.cold,
          num(z.flow),
          z.peakPeriod ?? '—',
          z.insight,
        ]),
      ];
      drawTable(
        [
          title.table.zoneName,
          title.table.type,
          title.table.trafficFlow,
          title.table.peakPeriod,
          title.table.insight,
        ],
        zoneRows,
        [pageW * 0.2, pageW * 0.1, pageW * 0.12, pageW * 0.13, pageW * 0.45],
      );
    }

    // 2.3 Conversion Funnel
    const funnel = analytics.conversionFunnel ?? [];
    if (funnel.length > 0) {
      subSection('2.3', title.section.storeCaptureRateAndFunnel);
      if (analytics.topConversionStore) {
        doc
          .fillColor(B.text)
          .fontSize(7)
          .text(
            `${title.labels.highestCaptureRate}: ${analytics.topConversionStore.name} — ${pct(analytics.topConversionStore.rate)} ${title.labels.from} ${analytics.topConversionStore.passage}`,
            36,
            doc.y,
            { width: pageW, align },
          );
        doc.moveDown(0.3);
      }
      drawTable(
        [
          title.table.storeName,
          title.table.passage,
          title.table.storeEntries,
          title.table.passageTraffic,
          title.table.captureRate,
        ],
        funnel.map((c) => [
          c.storeName,
          c.fromPassage,
          num(c.storeEntries),
          num(c.passageTraffic),
          pct(c.captureRate),
        ]),
        [pageW * 0.25, pageW * 0.2, pageW * 0.15, pageW * 0.2, pageW * 0.2],
      );
    }

    // 2.4 Leaderboards
    const lb = analytics.leaderboards;
    if (lb && (lb.byVolume.length > 0 || lb.byDensity.length > 0 || lb.byDwellTime.length > 0)) {
      subSection('2.4', title.section.performanceLeaderboards);
      const lbRows: string[][] = [];
      const maxRows = Math.max(lb.byVolume.length, lb.byDensity.length, lb.byDwellTime.length, 5);
      for (let i = 0; i < Math.min(maxRows, 5); i++) {
        const vol = lb.byVolume[i];
        const dns = lb.byDensity[i];
        const dwl = lb.byDwellTime[i];
        lbRows.push([
          vol ? `${i + 1}. ${vol.name} (${num(vol.entries)})` : '',
          dns ? `${i + 1}. ${dns.name} (${num(dns.count)})` : '',
          dwl ? `${i + 1}. ${dwl.name} (${dwl.minutes}m)` : '',
        ]);
      }
      drawTable(
        [title.table.topByVolume, title.table.mostCrowded, title.table.highestDwellTime],
        lbRows,
        [pageW * 0.34, pageW * 0.33, pageW * 0.33],
      );
    }

    // Floor Performance
    if (data.floorPerformance.length > 0) {
      subSection('2.5', title.section.floorPerformance);
      drawTable(
        [
          title.table.floor,
          title.table.current,
          title.table.peak,
          title.table.peakTime,
          title.table.morning,
          title.table.afternoon,
          title.table.evening,
          title.table.topZone,
        ],
        data.floorPerformance.map((f) => [
          f.floor,
          num(f.totalCount),
          num(f.peakCount),
          f.peakPeriod,
          num(f.segments.morning),
          num(f.segments.afternoon),
          num(f.segments.evening),
          f.topZone ?? '—',
        ]),
        [
          pageW * 0.15,
          pageW * 0.09,
          pageW * 0.09,
          pageW * 0.11,
          pageW * 0.11,
          pageW * 0.12,
          pageW * 0.11,
          pageW * 0.22,
        ],
      );
    }

    // Charts: hourly footfall + occupancy curve
    const charts: Array<{ title: string; buffer: Buffer }> = [];
    try {
      if (analytics.hourlyFootfall.length > 0) {
        const footfallChart = await this.buildChart(title.charts.hourlyFootfallDistribution, {
          type: 'bar',
          data: {
            labels: analytics.hourlyFootfall.map((h) => h.hour),
            datasets: [
              {
                label: title.kpi.visitorsThroughMainEntries,
                data: analytics.hourlyFootfall.map((h) => h.count),
                backgroundColor: B.accent,
              },
            ],
          },
          options: { plugins: { legend: { display: false } } },
        });
        charts.push(footfallChart);
      }
      if (analytics.occupancyCurve.length > 0) {
        const occupancyChart = await this.buildChart(title.charts.occupancyCurve, {
          type: 'line',
          data: {
            labels: analytics.occupancyCurve.map((h) => h.hour),
            datasets: [
              {
                label: title.kpi.avgTrueOccupancy,
                data: analytics.occupancyCurve.map((h) => h.count),
                borderColor: B.blue,
                backgroundColor: `${B.blue}33`,
                fill: true,
              },
            ],
          },
          options: { plugins: { legend: { display: false } }, elements: { point: { radius: 2 } } },
        });
        charts.push(occupancyChart);
      }
    } catch (error) {
      this.logger.warn(`Chart rendering failed: ${(error as Error).message}`);
    }

    charts.forEach((chart) => {
      if (doc.y > doc.page.height - 260) doc.addPage();
      doc.fillColor(B.text).fontSize(8).font('Helvetica-Bold').text(chart.title, 36, doc.y);
      doc.font('Helvetica').moveDown(0.2);
      doc.image(chart.buffer, 36, doc.y, { fit: [pageW, 180] });
      doc.y += 190;
    });

    divider();

    // ══════ SECTION 3: SECURITY & OPERATIONAL HEALTH ══════════════
    if (doc.y > doc.page.height - 200) doc.addPage();
    sectionHeader('3', title.section.edgeInfrastructureHealth);

    // 3.1 Alert Summary
    subSection('3.1', title.section.alertSummary);
    doc
      .fillColor(B.text)
      .fontSize(7)
      .text(
        `${title.labels.totalAlerts}: ${num(data.alerts.total)}${data.alerts.total === 0 ? ` — ${title.labels.noAlertsTriggered}` : ''}`,
        36,
        doc.y,
        { width: pageW, align },
      );
    doc.moveDown(0.4);

    if (data.alerts.byCategory.length > 0) {
      drawTable(
        [title.table.alertCategory, title.table.count],
        data.alerts.byCategory.map((a) => [a.category, String(a.count)]),
        [pageW * 0.7, pageW * 0.3],
      );
    }

    // Alerts by type
    if (data.alerts.byType.length > 0) {
      drawTable(
        [title.table.alertType, title.table.count],
        data.alerts.byType.map((a) => [a.type, String(a.count)]),
        [pageW * 0.7, pageW * 0.3],
      );
    }

    // Alerts by floor
    if ((data.alerts.byFloor ?? []).length > 0) {
      doc
        .fillColor(B.dark)
        .fontSize(7)
        .font(boldFont)
        .text(title.section.floorPerformance, 36, doc.y, { width: pageW, align });
      doc.moveDown(0.3);
      doc.font(regularFont);
      drawTable(
        [title.table.floor, title.table.count],
        (data.alerts.byFloor ?? []).map((a) => [a.floor, String(a.count)]),
        [pageW * 0.7, pageW * 0.3],
      );
    }

    // 3.2 Offline Cameras
    const offlineCameras = analytics.offlineCameras ?? [];
    subSection('3.2', title.section.edgeInfrastructureHealth);
    doc
      .fillColor(B.text)
      .fontSize(7)
      .text(`${title.section.edgeInfrastructureHealth}: ${pct(systemUptime)}`, 36, doc.y, {
        width: pageW,
        align,
      });
    doc.moveDown(0.3);

    if (offlineCameras.length > 0) {
      drawTable(
        [title.table.cameraId, title.table.location, title.table.lastHeartbeat, title.table.status],
        offlineCameras.map((c) => [c.cameraId, c.location, c.lastHeartbeat, title.labels.offline]),
        [pageW * 0.25, pageW * 0.3, pageW * 0.3, pageW * 0.15],
      );
    } else {
      doc
        .fillColor(B.green)
        .fontSize(7)
        .text(`✓ ${title.labels.allCamerasHealthy}`, 36, doc.y, { width: pageW, align });
      doc.moveDown(0.5);
    }

    // Anomalies
    if (analytics.anomalies.length > 0) {
      if (doc.y > doc.page.height - 120) doc.addPage();
      subSection('3.3', title.section.anomaliesAndNotableEvents);
      drawTable(
        [title.table.time, title.table.severity, title.table.message],
        analytics.anomalies.map((a) => [a.time, a.severity.toUpperCase(), a.message]),
        [pageW * 0.1, pageW * 0.12, pageW * 0.78],
      );
    }

    // ── FOOTER ────────────────────────────────────────────────────
    const pages = doc.bufferedPageRange();
    for (let i = pages.start; i < pages.start + pages.count; i++) {
      doc.switchToPage(i);
      doc
        .fillColor(B.muted)
        .fontSize(6)
        .font(regularFont)
        .text(title.labels.generatedFooter, 36, doc.page.height - 30, {
          width: pageW * 0.75,
          lineBreak: false,
        });
      doc
        .fillColor(B.muted)
        .fontSize(6)
        .font(regularFont)
        .text(
          `${data.meta.classification} · ${data.meta.reportId} · Page ${i + 1} of ${pages.count}`,
          36,
          doc.page.height - 30,
          { width: pageW, align: 'right' },
        );
    }

    // ── Finalize ──────────────────────────────────────────────────
    const chunks: Buffer[] = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.end();

    const pdfBuffer = await new Promise<Buffer>((resolve) => {
      doc.on('end', () => resolve(Buffer.concat(chunks)));
    });
    const filename = `Veyviz_Report_${data.meta.reportId}.pdf`;
    return { pdfBuffer, filename };
    */
  }

  private async buildChart(title: string, config: Record<string, unknown>) {
    const qc = new QuickChart();
    qc.setConfig(config);
    qc.setWidth(800);
    qc.setHeight(400);
    const buffer = await qc.toBinary();
    return { title, buffer };
  }

  private async buildTemplateHtmlCharts(
    data: TemplateData,
    localeInput: ReportLocaleInput | ReportRunContext,
  ): Promise<ReportHtmlCharts> {
    const i18n = createReportI18n(localeInput);
    const charts: ReportHtmlCharts = {};

    if (data.analytics.hourlyFootfall.some((entry) => entry.count > 0)) {
      const { buffer } = await this.buildChart(i18n.strings.charts.hourlyFootfallDistribution, {
        type: 'bar',
        data: {
          labels: data.analytics.hourlyFootfall.map((entry) => entry.hour),
          datasets: [
            {
              label: i18n.strings.kpi.visitorsThroughMainEntries,
              data: data.analytics.hourlyFootfall.map((entry) => entry.count),
              backgroundColor: '#00c9a7',
            },
          ],
        },
        options: { plugins: { legend: { display: false } } },
      });
      charts.hourlyFootfall = `data:image/png;base64,${buffer.toString('base64')}`;
    }

    if (data.analytics.occupancyCurve.some((entry) => entry.count > 0)) {
      const { buffer } = await this.buildChart(i18n.strings.charts.occupancyCurve, {
        type: 'line',
        data: {
          labels: data.analytics.occupancyCurve.map((entry) => entry.hour),
          datasets: [
            {
              label: i18n.strings.kpi.avgTrueOccupancy,
              data: data.analytics.occupancyCurve.map((entry) => entry.count),
              borderColor: '#2563eb',
              backgroundColor: '#2563eb33',
              fill: true,
            },
          ],
        },
        options: {
          plugins: { legend: { display: false } },
          elements: { point: { radius: 2 } },
        },
      });
      charts.occupancyCurve = `data:image/png;base64,${buffer.toString('base64')}`;
    }

    return charts;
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
  ) {
    const asBuffer = this.toBuffer(pdfBuffer);
    const host = process.env.SMTP_HOST;
    const user = this.resolveSecretEnv(['SMTP_USER'], ['SMTP_USER_FILE']);
    const pass = this.resolveSecretEnv(['SMTP_PASS'], ['SMTP_PASS_FILE']);
    const from = process.env.SMTP_FROM;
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
      link,
      context: executionContext ?? data.meta.runContext,
    });

    const attachment = {
      filename,
      contentBase64: asBuffer.toString('base64'),
      contentType: 'application/pdf',
    };
    const reportArtifact = {
      filename,
      url: link ?? undefined,
      contentType: 'application/pdf',
    };
    const sourceId =
      executionContext?.reportRunId ?? data.meta.runContext?.reportRunId ?? data.meta.reportId;
    const tenantId = executionContext?.tenantId ?? data.meta.runContext?.tenantId;
    const adapter = this.createReportEmailAdapter({ host, user, pass, from });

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
              requester: executionContext?.requestedBy,
              payload: {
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
      this.logger.warn('Email report skipped: SMTP env incomplete');
      return [];
    }

    const transporter = nodemailer.createTransport({
      host,
      port: Number(process.env.SMTP_PORT ?? '587'),
      secure: /^true$/i.test(process.env.SMTP_SECURE ?? 'false'),
      auth: { user, pass },
    });

    const mailOptions: nodemailer.SendMailOptions = {
      from,
      to,
      subject: emailContent.subject,
      html: emailContent.html,
      text: emailContent.text,
      attachments: [{ filename, content: asBuffer, contentType: 'application/pdf' }],
    };

    try {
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
            flow: 'generated_report',
            recipientCount: to.length,
            error,
            correlationId: executionContext?.reportRunId ?? data.meta.reportId,
            tenantId: executionContext?.tenantId,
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

    const host = process.env.SMTP_HOST;
    const user = this.resolveSecretEnv(['SMTP_USER'], ['SMTP_USER_FILE']);
    const pass = this.resolveSecretEnv(['SMTP_PASS'], ['SMTP_PASS_FILE']);
    const from = process.env.SMTP_FROM;
    const to = this.resolveRecipients(recipients, {
      allowFallback: recipients === undefined,
    });
    if (to.length === 0) {
      this.logger.warn('Email attachment skipped: SMTP env incomplete');
      return;
    }

    const emailContent = renderReportAttachmentEmail({
      locale: i18n.locale,
      site,
      sentAtIso: executionContext?.generatedAt ?? new Date().toISOString(),
      context: executionContext,
    });

    const sourceId = executionContext?.reportRunId ?? filename;
    const tenantId = executionContext?.tenantId;
    const attachment = {
      filename,
      contentBase64: asBuffer.toString('base64'),
      contentType: 'application/pdf',
    };
    const reportArtifact = {
      filename,
      contentType: 'application/pdf',
    };
    const adapter = this.createReportEmailAdapter({ host, user, pass, from });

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
              requester: executionContext?.requestedBy,
              payload: {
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
      this.logger.warn('Email attachment skipped: SMTP env incomplete');
      return;
    }

    const transporter = nodemailer.createTransport({
      host,
      port: Number(process.env.SMTP_PORT ?? '587'),
      secure: /^true$/i.test(process.env.SMTP_SECURE ?? 'false'),
      auth: { user, pass },
    });

    const mailOptions: nodemailer.SendMailOptions = {
      from,
      to,
      subject: emailContent.subject,
      html: emailContent.html,
      text: emailContent.text,
      attachments: [{ filename, content: asBuffer, contentType: 'application/pdf' }],
    };

    try {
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
            flow: 'attachment_only',
            recipientCount: to.length,
            error,
            correlationId: executionContext?.reportRunId,
            tenantId: executionContext?.tenantId,
          }),
        ),
      );
      throw error;
    }
  }

  private createReportEmailAdapter(config: {
    host?: string;
    user?: string;
    pass?: string;
    from?: string;
  }): DeliveryProviderAdapter {
    return {
      channel: 'email',
      provider: 'smtp',
      send: async (payload) => {
        const message = payload as DeliveryMessagePayload;
        if (!config.host || !config.user || !config.pass || !config.from) {
          throw new DeliveryProviderError('SMTP report provider unavailable', {
            retryable: false,
          });
        }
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
