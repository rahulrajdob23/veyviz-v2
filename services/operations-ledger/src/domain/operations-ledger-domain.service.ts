import {readAlertsIncidentTaskOpening,readAlertsGenericIncidentTaskOpening} from '../services/incident-task-opening.client';
import {ResolveGenericLedgerOpeningResultSchema} from '@veyviz/contracts/dist/generic-staff-opening-v1';
import {GenericLedgerTaskTransitionFactSchema} from '@veyviz/contracts/dist/generic-ledger-fact-v1';
import {OperationsGenericAlertSourceSchema} from '@veyviz/shared/dist/domain/operations-ledger';
import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import { StaffTaskAssignV2BodySchema, StaffTaskAssignResultSchema } from '@veyviz/contracts/dist/staff-follow-up-v1';
import {StaffTaskCurrentReadResultSchema} from '@veyviz/contracts/dist/staff-follow-up-v1';
import { z } from 'zod';
import {VisitFollowUpBindingResultSchema,VisitFollowUpReceiptSchema,type VisitFollowUpBinding} from '@veyviz/contracts/dist/visit-follow-up-v1';
import { readKernelClockSample, businessTransitionClockBound } from '@veyviz/shared/dist/domain/kernel-clock-sample';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
  Logger,
  type OnModuleInit,
} from '@nestjs/common';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'crypto';
import { readFileSync } from 'node:fs';
import { firstValueFrom, timeout } from 'rxjs';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { InjectModel } from '@nestjs/mongoose';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules â€” roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  OperationsRulePackIdSchema,
  normalizeOperationsLedgerEventContract,
  type OperationsLedgerSettings,
  type OperationsLedgerEventStatus,
  type OperationsLedgerEventContractEnvelope,
  type OperationsLedgerEventContractType,
  type OperationsRulePackId,
} from '@veyviz/shared/dist/domain/operations-ledger';
import type { ClientSession, Model } from 'mongoose';
import { OperationsAlertTriageTenantFenceEntity } from '../models/operations-alert-triage-tenant-fence.model';
import { IncidentTaskOpeningSchema, ResolveLedgerOpeningBodySchema, IncidentTaskCommittedTransitionSchema, IncidentTaskStatusV2OwnerBodySchema, IncidentTaskStatusV2ResultSchema, type IncidentTaskOpening } from '@veyviz/contracts/dist/incident-task-context-v1';
import { isDeepStrictEqual } from 'node:util';
import { StaffEnabledReadResultSchema } from '@veyviz/contracts/dist/staff-follow-up-v1';
import { assertOperationsLedgerEnabled } from './operations-ledger-module-gate';
import { computeOperationsEvidenceHealth } from './operations-ledger-evidence';
import {
  evaluateOperationsRules,
  type OperationsContextInput,
  type OperationsRuleInput,
} from './operations-ledger-rule-engine';
import { OperationsAreaCameraMappingEntity } from '../models/operations-area-camera-mapping.model';
import { OperationsAreaEntity } from '../models/operations-area.model';
import { OperationsVisitEntity } from '../models/operations-visit.model';
import { OperationsGuestIdentityPolicyEntity } from '../models/operations-guest-identity-policy.model';
import { OperationsGuestIdentityEntity } from '../models/operations-guest-identity.model';
import { OperationsAuditLogEntity } from '../models/operations-audit-log.model';
import { OperationsCalibrationSyncEntity } from '../models/operations-calibration-sync.model';
import { OperationsCameraCapabilityEntity } from '../models/operations-camera-capability.model';
import { OperationsContextEntity } from '../models/operations-context.model';
import { OperationsDeadLetterEntity } from '../models/operations-dead-letter.model';
import { OperationsEscalationEntity } from '../models/operations-escalation.model';
import { OperationsEvidenceHealthSnapshotEntity } from '../models/operations-evidence-health-snapshot.model';
import { OperationsFinancialBasisEntity } from '../models/operations-financial-basis.model';
import { OperationsIdentityEnableRequestEntity } from '../models/operations-identity-enable-request.model';
import { OperationsIngestionCheckpointEntity } from '../models/operations-ingestion-checkpoint.model';
import { OperationsLedgerEventEntity } from '../models/operations-ledger-event.model';
import {
  OperationsLedgerOutboxEventEntity,
  type OperationsLedgerOutboxStatus,
} from '../models/operations-ledger-outbox-event.model';
import { OperationsLedgerSettingsEntity } from '../models/operations-ledger-settings.model';
import { OperationsTaskWorkflowEntity } from '../models/operations-task-workflow.model';
import { OperationsObservationEntity } from '../models/operations-observation.model';
import { OperationsRetentionPolicyEntity } from '../models/operations-retention-policy.model';
import { OperationsReportEntity } from '../models/operations-report.model';
import { OperationsRuleEntity } from '../models/operations-rule.model';
import { AlertsTriageReportService } from '../alerts-triage-report.service';

const i5Ref=z.string().min(1).max(512).refine(value=>value===value.trim()&&!/[\u0000-\u001f\u007f]/u.test(value));
const i5Hash=z.string().regex(/^[a-f0-9]{64}$/);
const i5MaterializationSchema=z.object({version:z.literal(1),tenantId:i5Ref,registryId:i5Ref,siteId:i5Ref,ledgerEventId:i5Ref,
  materializationIdempotencyKey:i5Ref,sourceEventId:i5Ref,acceptedEventId:i5Ref,observationIds:z.array(i5Ref).min(1).max(100),
  ledgerRuleId:i5Ref,envelopeDigest:i5Hash,digest:i5Hash}).strict();
const i5AcceptedSourceSchema=z.object({version:z.literal(1),tenantId:i5Ref,registryId:i5Ref,siteId:i5Ref,
  sourceEventId:i5Ref,acceptedEventId:i5Ref,envelopeDigest:i5Hash}).strict();

export type OperationsListEventsInput = {
  tenantId: string;
  siteId?: string;
  status?: string;
  areaId?: string;
  from?: string;
  to?: string;
  allowedCameraIds?: string[];
  limit?: string;
};

type LprVisitDecisionInput = {
  tenantId: string;
  siteId?: string;
  zoneId?: string;
  zoneName?: string;
  visitId: string;
  actionId: string;
  decision: string;
  decisionLabel: string;
  reason?: string;
  plateText: string;
  cameraId: string;
  cameraName?: string;
  actorId?: string;
  actorDisplayName?: string;
  // Two shapes genuinely arrive here. Remote callers send an ISO string, because a Date
  // cannot survive the JSON hop between services; the in-process replay path
  // (consumeLprDecisionEnvelope) hands over a real Date. Accepting only Date meant every
  // remote call failed.
  occurredAt?: string | Date;
  confidence?: number;
  evidenceRefs?: {
    snapshotObjectId?: string;
    clipObjectId?: string;
    recordingId?: string;
  };
  approval?: Record<string, unknown>;
  sourceEventType?: Extract<
    OperationsLedgerEventContractType,
    'lpr.visit_decision_recorded.v1' | 'operations.ledger.decision_recorded.v1'
  >;
};

type OperationsLedgerPublishOptions = {
  replayNow?: boolean;
};

type OperationsLedgerReplayInput = {
  tenantId?: string;
  limit?: number;
  eventIds?: string[];
  includeDeadLettered?: boolean;
};

type OperationsLedgerReplayResult = {
  processed: number;
  deadLettered: number;
  failed: number;
};

type OperationsCalibrationEventInput = {
  tenantId: string;
  siteId: string;
  zoneId?: string;
  registryId: string;
  cameraId: string;
  calibrationVersion: number;
  lineIds?: string[];
  polygonIds?: string[];
  ignoreRegionIds?: string[];
  eventId?: string;
  occurredAt?: string;
  topologyCursor?: string;
  calibrationSyncStatus?: string;
  aiWorkerLoadedCalibrationVersion?: number;
  lastWorkerAckAt?: string;
  actorId?: string;
};

// The ledger is append-only, so the time an operator's decision happened is written
// once and never corrected. A caller that sends a timestamp we cannot read is told so;
// quietly stamping "now" instead would file the decision under the wrong business time
// with nothing anywhere reporting a problem. Only an absent timestamp defaults to now.
function toIsoTimestamp(value?: string | Date | null): string {
  if (value === undefined || value === null || value === '') return new Date().toISOString();
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error('operations ledger occurredAt is not a readable timestamp');
  }
  return parsed.toISOString();
}

const GENERIC_RULE_TEMPLATES = [
  {
    id: 'controlled_area_entry_outside_window',
    label: 'Entry into controlled area outside allowed window',
    observationType: 'line_crossing',
    requiredGeometry: ['lineId'],
    contextUse: 'allowed_window',
  },
  {
    id: 'controlled_area_entry_during_allowed_window',
    label: 'Entry into controlled area during approved window',
    observationType: 'line_crossing',
    requiredGeometry: ['lineId'],
    contextUse: 'allowed_window',
  },
  {
    id: 'restricted_area_presence',
    label: 'Restricted area occupied',
    observationType: 'occupancy',
    requiredGeometry: ['polygonId'],
    contextUse: 'restricted_window',
  },
  {
    id: 'dwell_beyond_threshold',
    label: 'Area occupied beyond allowed dwell time',
    observationType: 'dwell',
    requiredGeometry: ['polygonId'],
    contextUse: 'threshold',
  },
  {
    id: 'occupancy_above_limit',
    label: 'Occupancy above configured limit',
    observationType: 'occupancy',
    requiredGeometry: ['polygonId'],
    contextUse: 'occupancy_limit',
  },
  {
    id: 'occupancy_after_context_end',
    label: 'Area occupied after booking or context end',
    observationType: 'occupancy',
    requiredGeometry: ['polygonId'],
    contextUse: 'ended_context',
  },
  {
    id: 'active_context_restricted_presence',
    label: 'Restricted area occupied during active operational context',
    observationType: 'occupancy',
    requiredGeometry: ['polygonId'],
    contextUse: 'active_context',
  },
  {
    id: 'selected_camera_identity_required',
    label: 'Identity required at selected camera',
    observationType: 'identity_checkpoint',
    requiredGeometry: ['lineId', 'cameraId'],
    contextUse: 'identity_policy',
  },
] as const;

const DEFAULT_OPERATIONS_RULE_PACKS = [
  ...OperationsRulePackIdSchema.options,
] as OperationsRulePackId[];
const DEAD_LETTER_REDACTED_VALUE = '[redacted]';
const DEAD_LETTER_SENSITIVE_KEY_PATTERN =
  /(?:url|uri|password|secret|token|credential|authorization|cookie|api[-_]?key|imagebase64|framebytes|signed)/i;

function listFromEnv(env: NodeJS.ProcessEnv, name: string, fallback: string[] = []) {
  const raw = String(env[name] ?? '').trim();
  if (!raw) return fallback;
  return raw
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
}

function boolFromEnv(env: NodeJS.ProcessEnv, name: string, fallback: boolean) {
  const raw = String(env[name] ?? '')
    .trim()
    .toLowerCase();
  if (!raw) return fallback;
  if (['1', 'true', 'yes', 'on'].includes(raw)) return true;
  if (['0', 'false', 'no', 'off'].includes(raw)) return false;
  throw new Error(`Invalid boolean for ${name}`);
}

function resolveBootstrapTenantId(env: NodeJS.ProcessEnv) {
  return String(
    env.OPERATIONS_LEDGER_TENANT_ID ||
      env.TENANT_ID ||
      env.KEYCLOAK_REALM ||
      env.NEXT_PUBLIC_DEFAULT_TENANT ||
      '',
  ).trim();
}

function resolveBootstrapTenantIds(env: NodeJS.ProcessEnv) {
  const explicitTenantIds = listFromEnv(env, 'OPERATIONS_LEDGER_TENANT_IDS', []);
  if (explicitTenantIds.length > 0) {
    return [...new Set(explicitTenantIds)];
  }

  const tenantId = resolveBootstrapTenantId(env);
  return tenantId ? [tenantId] : [];
}

function parseOperationsRulePacks(values: string[]) {
  return values.map((value) => {
    const parsed = OperationsRulePackIdSchema.safeParse(value);
    if (!parsed.success) {
      throw new Error(`Invalid Operations Ledger rule pack: ${value}`);
    }
    return parsed.data;
  });
}

type OperationsLedgerBootstrapTenantConfig = {
  tenantId: string;
  enabled: boolean;
  enabledSiteIds: string[];
  rulePacks: OperationsRulePackId[];
  identityEnabled: boolean;
  reportsEnabled: boolean;
  updatedBy: string;
};

function boolFromCatalog(value: unknown, fallback: boolean) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
    if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  }
  return fallback;
}

function stringListFromCatalog(value: unknown, fallback: string[]) {
  if (Array.isArray(value)) {
    return value.map((entry) => String(entry).trim()).filter(Boolean);
  }
  if (typeof value === 'string') {
    return value
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
  }
  return fallback;
}

function resolveBootstrapTenantConfigs(
  env: NodeJS.ProcessEnv,
): OperationsLedgerBootstrapTenantConfig[] {
  const rawConfig = String(env.OPERATIONS_LEDGER_TENANT_CONFIG_JSON ?? '').trim();
  const globalRulePacks = parseOperationsRulePacks(
    listFromEnv(env, 'OPERATIONS_LEDGER_RULE_PACKS', DEFAULT_OPERATIONS_RULE_PACKS),
  );
  const globalEnabledSiteIds = listFromEnv(env, 'OPERATIONS_LEDGER_ENABLED_SITE_IDS', []);
  const globalEnabled = boolFromEnv(env, 'OPERATIONS_LEDGER_ENABLED', true);
  const globalIdentityEnabled = boolFromEnv(env, 'OPERATIONS_LEDGER_IDENTITY_ENABLED', false);
  const globalReportsEnabled = boolFromEnv(env, 'OPERATIONS_LEDGER_REPORTS_ENABLED', true);
  const updatedBy = String(env.OPERATIONS_LEDGER_UPDATED_BY || 'helm-bootstrap').trim();

  if (rawConfig) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawConfig);
    } catch (error) {
      throw new Error(`Invalid OPERATIONS_LEDGER_TENANT_CONFIG_JSON: ${(error as Error).message}`);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('OPERATIONS_LEDGER_TENANT_CONFIG_JSON must be a JSON object');
    }

    return Object.entries(parsed as Record<string, unknown>)
      .map(([tenantId, entry]) => {
        const normalizedTenantId = tenantId.trim();
        if (!normalizedTenantId || !entry || typeof entry !== 'object' || Array.isArray(entry)) {
          return null;
        }
        const value = entry as Record<string, unknown>;
        return {
          tenantId: normalizedTenantId,
          enabled: boolFromCatalog(value.enabled, globalEnabled),
          enabledSiteIds: stringListFromCatalog(value.enabledSiteIds, globalEnabledSiteIds),
          rulePacks: parseOperationsRulePacks(
            stringListFromCatalog(value.rulePacks, globalRulePacks),
          ),
          identityEnabled: boolFromCatalog(value.identityEnabled, globalIdentityEnabled),
          reportsEnabled: boolFromCatalog(value.reportsEnabled, globalReportsEnabled),
          updatedBy,
        };
      })
      .filter((entry): entry is OperationsLedgerBootstrapTenantConfig => entry !== null);
  }

  return resolveBootstrapTenantIds(env).map((tenantId) => ({
    tenantId,
    enabled: globalEnabled,
    enabledSiteIds: globalEnabledSiteIds,
    rulePacks: globalRulePacks,
    identityEnabled: globalIdentityEnabled,
    reportsEnabled: globalReportsEnabled,
    updatedBy,
  }));
}

@Injectable()
export class OperationsLedgerDomainService implements OnModuleInit {
  private readonly logger = new Logger(OperationsLedgerDomainService.name);

  constructor(
    @InjectModel(OperationsLedgerSettingsEntity.name)
    private readonly settingsModel: Model<OperationsLedgerSettingsEntity>,
    @InjectModel(OperationsIngestionCheckpointEntity.name)
    private readonly ingestionCheckpointModel: Model<OperationsIngestionCheckpointEntity>,
    @InjectModel(OperationsDeadLetterEntity.name)
    private readonly deadLetterModel: Model<OperationsDeadLetterEntity>,
    @InjectModel(OperationsLedgerOutboxEventEntity.name)
    private readonly outboxModel: Model<OperationsLedgerOutboxEventEntity>,
    @InjectModel(OperationsCalibrationSyncEntity.name)
    private readonly calibrationSyncModel: Model<OperationsCalibrationSyncEntity>,
    @InjectModel(OperationsObservationEntity.name)
    private readonly observationModel: Model<OperationsObservationEntity>,
    @InjectModel(OperationsAreaEntity.name)
    private readonly areaModel: Model<OperationsAreaEntity>,
    @InjectModel(OperationsAreaCameraMappingEntity.name)
    private readonly mappingModel: Model<OperationsAreaCameraMappingEntity>,
    @InjectModel(OperationsRuleEntity.name)
    private readonly ruleModel: Model<OperationsRuleEntity>,
    @InjectModel(OperationsFinancialBasisEntity.name)
    private readonly financialBasisModel: Model<OperationsFinancialBasisEntity>,
    @InjectModel(OperationsContextEntity.name)
    private readonly contextModel: Model<OperationsContextEntity>,
    @InjectModel(OperationsCameraCapabilityEntity.name)
    private readonly capabilityModel: Model<OperationsCameraCapabilityEntity>,
    @InjectModel(OperationsEvidenceHealthSnapshotEntity.name)
    private readonly evidenceHealthSnapshotModel: Model<OperationsEvidenceHealthSnapshotEntity>,
    @InjectModel(OperationsLedgerEventEntity.name)
    private readonly eventModel: Model<OperationsLedgerEventEntity>,
    @InjectModel(OperationsEscalationEntity.name)
    private readonly escalationModel: Model<OperationsEscalationEntity>,
    @InjectModel(OperationsRetentionPolicyEntity.name)
    private readonly retentionPolicyModel: Model<OperationsRetentionPolicyEntity>,
    @InjectModel(OperationsIdentityEnableRequestEntity.name)
    private readonly identityEnableRequestModel: Model<OperationsIdentityEnableRequestEntity>,
    @InjectModel(OperationsReportEntity.name)
    private readonly reportModel: Model<OperationsReportEntity>,
    @InjectModel(OperationsAuditLogEntity.name)
    private readonly auditModel: Model<OperationsAuditLogEntity>,
    private readonly alertsTriageReports: AlertsTriageReportService,
    @InjectModel(OperationsTaskWorkflowEntity.name) private readonly workflows: Model<OperationsTaskWorkflowEntity> = undefined!,
  ) {}

  async onModuleInit() {
    await Promise.all([this.auditModel.createIndexes(), this.eventModel.createIndexes(), ...(this.workflows ? [this.workflows.createIndexes()] : [])]);
    await this.bootstrapSettingsFromEnv(process.env);
  }

  private async bootstrapSettingsFromEnv(env: NodeJS.ProcessEnv) {
    if (!boolFromEnv(env, 'OPERATIONS_LEDGER_BOOTSTRAP_ENABLED', false)) {
      return;
    }

    const tenantConfigs = resolveBootstrapTenantConfigs(env);
    if (tenantConfigs.length === 0) {
      throw new Error(
        'OPERATIONS_LEDGER_TENANT_IDS, OPERATIONS_LEDGER_TENANT_ID, TENANT_ID, KEYCLOAK_REALM, or NEXT_PUBLIC_DEFAULT_TENANT is required',
      );
    }

    const now = new Date();

    for (const tenantConfig of tenantConfigs) {
      await this.withActiveTenantFence(tenantConfig.tenantId, async session => {
        if (this.settingsModel.db !== this.eventModel.db) throw new Error('operations_ledger_transaction_connection_mismatch');
        const existing = await this.settingsModel.collection.findOne({ tenantId: tenantConfig.tenantId }, { session });
        if (existing && Object.prototype.hasOwnProperty.call(existing, 'taskPolicy')) return true;
        await this.settingsModel.updateOne(
          { tenantId: tenantConfig.tenantId },
          {
            $setOnInsert: {
              tenantId: tenantConfig.tenantId,
              createdAt: now,
            },
            $set: {
              enabled: tenantConfig.enabled,
              enabledSiteIds: tenantConfig.enabledSiteIds,
              rulePacks: tenantConfig.rulePacks,
              identityEnabled: tenantConfig.identityEnabled,
              reportsEnabled: tenantConfig.reportsEnabled,
              updatedAt: now,
              updatedBy: tenantConfig.updatedBy,
            },
          },
          { upsert: !existing, session },
        );
        return true;
      });
    }
  }

  private async getSettingsOrThrow(
    tenantId: string,
    siteId?: string,
    rulePackId?: OperationsRulePackId,
  ) {
    const settings = await this.settingsModel.findOne({ tenantId }).lean().exec();
    assertOperationsLedgerEnabled(settings as OperationsLedgerSettings | null, {
      siteId,
      rulePackId,
    });
    return settings;
  }

  async publishAnalyticsEvents(
    tenantId: string,
    events: Array<Record<string, unknown>>,
    options: OperationsLedgerPublishOptions = {},
  ) {
    return this.publishAuditEventCandidates(
      tenantId,
      events,
      (event) => this.toOperationsLedgerEnvelope(event),
      options,
    );
  }

  async publishAuditEvents(
    tenantId: string,
    auditEvents: Array<Record<string, unknown>>,
    options: OperationsLedgerPublishOptions = {},
  ) {
    return this.publishAuditEventCandidates(
      tenantId,
      auditEvents,
      (event) => normalizeOperationsLedgerEventContract(event),
      options,
    );
  }

  private async publishAuditEventCandidates(
    tenantIdLike: string,
    candidates: Array<Record<string, unknown>>,
    normalize: (event: Record<string, unknown>) => OperationsLedgerEventContractEnvelope | null,
    options: OperationsLedgerPublishOptions,
  ) {
    const tenantId = this.requiredEventText(tenantIdLike, 'tenantId');
    const envelopes: OperationsLedgerEventContractEnvelope[] = [];
    const explicitSources = new WeakMap<object,string>();
    let deadLettered = 0;
    for (const candidate of candidates) {
      const envelope = normalize(candidate);
      if (!envelope) {
        deadLettered += await this.deadLetterEvents(
          tenantId,
          [candidate],
          new Error('operations ledger audit event envelope is malformed'),
        );
        continue;
      }
      if (envelope.tenantId !== tenantId) {
        deadLettered += await this.deadLetterEvents(
          tenantId,
          [candidate],
          new Error('operations ledger audit event tenant does not match authorized tenant'),
        );
        continue;
      }
      if(typeof candidate.sourceEventId==='string'&&candidate.sourceEventId.length>0&&candidate.sourceEventId===candidate.sourceEventId.trim()&&candidate.sourceEventId===envelope.sourceEventId)
        explicitSources.set(envelope,candidate.sourceEventId);
      envelopes.push(envelope);
    }

    await this.publishOperationsLedgerEnvelopes(envelopes,explicitSources);

    if (options.replayNow !== false && envelopes.length > 0) {
      const replayed = await this.replayPublishedOutboxEnvelopes(envelopes);
      return { ...replayed, published: envelopes.length, deadLettered: replayed.deadLettered + deadLettered };
    }

    return { published: envelopes.length, deadLettered };
  }

  async publishLprVisitDecision(
    input: LprVisitDecisionInput,
    options: OperationsLedgerPublishOptions = {},
  ) {
    const occurredAt = toIsoTimestamp(input.occurredAt);
    const siteId = input.siteId?.trim() || 'unknown-site';
    const areaId = input.zoneId?.trim() || 'lpr-visit-decisions';
    const idempotencyKey = `ops-ledger:${input.tenantId}:lpr-visit-decision:${input.actionId}`;
    const envelope: OperationsLedgerEventContractEnvelope = {
      eventId: `lpr-visit-decision:${input.actionId}`,
      eventType: 'lpr.visit_decision_recorded.v1',
      schemaVersion: 1,
      tenantId: input.tenantId,
      sourceService: 'analytics-service',
      occurredAt,
      receivedAt: new Date().toISOString(),
      dedupeKey: idempotencyKey,
      idempotencyKey,
      replayKey: idempotencyKey,
      sourceEventId: input.visitId,
      action: 'decision_recorded',
      actor: {
        type: input.actorId ? 'user' : 'system',
        id: input.actorId || 'operations-ledger',
        displayName: input.actorDisplayName,
      },
      correlation: {},
      provenance: {
        siteId,
        areaId,
        cameraId: input.cameraId,
      },
      measurement: {
        confidence: input.confidence,
        plateText: input.plateText,
      },
      evidence: {
        refs: input.evidenceRefs ?? {},
        lineage: ['analytics-service', 'operations-ledger'],
      },
      payload: {
        kind: 'lpr_visit_decision',
        visitId: input.visitId,
        actionId: input.actionId,
        decision: input.decision,
        decisionLabel: input.decisionLabel,
        reason: input.reason,
        plateText: input.plateText,
        cameraName: input.cameraName,
        zoneName: input.zoneName,
        approval: input.approval,
      },
    };

    await this.publishOperationsLedgerEnvelopes([envelope]);
    if (options.replayNow === false) {
      return { published: 1 };
    }
    return this.replayPublishedOutboxEnvelopes([envelope]);
  }

  async publishCalibrationReadinessEvent(
    input: OperationsCalibrationEventInput,
    options: OperationsLedgerPublishOptions = {},
  ) {
    return this.publishCalibrationEvent(
      'drawing.calibration_readiness_changed.v1',
      'calibration_readiness_changed',
      input,
      options,
    );
  }

  async publishDrawingCalibrationEvent(
    input: OperationsCalibrationEventInput,
    options: OperationsLedgerPublishOptions = {},
  ) {
    return this.publishCalibrationEvent(
      'drawing.calibration_published.v1',
      'calibration_published',
      input,
      options,
    );
  }

  async replayOperationsLedgerOutbox(
    input: OperationsLedgerReplayInput = {},
  ): Promise<OperationsLedgerReplayResult> {
    const now = new Date();
    const limit = Math.min(Math.max(Number(input.limit ?? 100), 1), 500);
    const statuses: OperationsLedgerOutboxStatus[] = input.includeDeadLettered
      ? ['pending', 'failed', 'dead_lettered']
      : ['pending', 'failed'];
    const filter: Record<string, unknown> = {
      status: { $in: statuses },
      availableAt: { $lte: now },
      $or: [{ direction: { $exists: false } }, { direction: 'inbound' }],
    };
    if (input.tenantId) filter.tenantId = input.tenantId;
    if (input.eventIds?.length) filter.eventId = { $in: input.eventIds };

    const rows = (await this.outboxModel
      .find(filter)
      .sort({ availableAt: 1, createdAt: 1 })
      .limit(limit)
      .lean()
      .exec()) as Array<OperationsLedgerOutboxEventEntity & { createdAt?: Date }>;

    const result: OperationsLedgerReplayResult = {
      processed: 0,
      deadLettered: 0,
      failed: 0,
    };

    for (const row of rows) {
      const tenantId = String(row.tenantId ?? '').trim();
      const id = String(row.id ?? '').trim();
      if (!tenantId || !id) {
        result.failed += 1;
        continue;
      }

      const claim = await this.outboxModel.updateOne(
        { tenantId, id, status: { $in: statuses }, availableAt: { $lte: now },
          $or: [{ direction: { $exists: false } }, { direction: 'inbound' }] },
        {
          $set: {
            status: 'processing',
            processingStartedAt: now,
          },
          $inc: { attempts: 1 },
        },
      );
      if (claim.modifiedCount !== 1) continue;

      try {
        const outcome = await this.consumeOperationsLedgerOutboxEnvelope(row.envelope);
        if (outcome.deadLettered) {
          await this.outboxModel.updateOne(
            { tenantId, id },
            {
              $set: {
                status: 'dead_lettered',
                deadLetteredAt: new Date(),
              },
            },
          );
          result.deadLettered += 1;
        } else {
          await this.outboxModel.updateOne(
            { tenantId, id },
            {
              $set: {
                status: 'processed',
                processedAt: new Date(),
              },
              $unset: { lastErrorCode: '', lastErrorMessage: '' },
            },
          );
          result.processed += 1;
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (this.isPermanentOutboxEnvelopeError(error)) {
          await this.deadLetterOutboxRow(row, error);
          await this.outboxModel.updateOne(
            { tenantId, id },
            {
              $set: {
                status: 'dead_lettered',
                deadLetteredAt: new Date(),
                lastErrorCode: 'malformed_envelope',
                lastErrorMessage: message.slice(0, 500),
              },
            },
          );
          result.deadLettered += 1;
          continue;
        }

        await this.outboxModel.updateOne(
          { tenantId, id },
          {
            $set: {
              status: 'failed',
              failedAt: new Date(),
              availableAt: new Date(Date.now() + 60_000),
              lastErrorCode: 'consumer_error',
              lastErrorMessage: message.slice(0, 500),
            },
          },
        );
        result.failed += 1;
      }
    }

    return result;
  }

  private async publishCalibrationEvent(
    eventType: Extract<
      OperationsLedgerEventContractType,
      'drawing.calibration_published.v1' | 'drawing.calibration_readiness_changed.v1'
    >,
    action: 'calibration_published' | 'calibration_readiness_changed',
    input: OperationsCalibrationEventInput,
    options: OperationsLedgerPublishOptions,
  ) {
    const eventId =
      input.eventId?.trim() ||
      `${eventType}:${input.tenantId}:${input.registryId}:${input.cameraId}:${input.calibrationVersion}`;
    const idempotencyKey = `${eventType}:${input.tenantId}:${input.registryId}:${input.cameraId}:${input.calibrationVersion}:${eventId}`;
    const envelope: OperationsLedgerEventContractEnvelope = {
      eventId,
      eventType,
      schemaVersion: 1,
      tenantId: input.tenantId,
      sourceService: 'topology-service',
      occurredAt: input.occurredAt ?? new Date().toISOString(),
      receivedAt: new Date().toISOString(),
      dedupeKey: idempotencyKey,
      idempotencyKey,
      replayKey: idempotencyKey,
      action,
      actor: {
        type: 'service',
        id: input.actorId ?? 'topology-service',
        role: 'calibration-publisher',
      },
      correlation: {},
      provenance: {
        siteId: input.siteId,
        zoneId: input.zoneId,
        registryId: input.registryId,
        cameraId: input.cameraId,
        calibrationVersion: input.calibrationVersion,
        topologyCursor: input.topologyCursor,
      },
      measurement: {
        calibrationVersion: input.calibrationVersion,
        aiWorkerLoadedCalibrationVersion: input.aiWorkerLoadedCalibrationVersion,
      },
      evidence: {
        refs: {},
        lineage: ['topology-service', 'operations-ledger'],
      },
      payload: {
        calibrationSyncStatus: input.calibrationSyncStatus,
        lastWorkerAckAt: input.lastWorkerAckAt,
        lineIds: input.lineIds,
        polygonIds: input.polygonIds,
        ignoreRegionIds: input.ignoreRegionIds,
      },
    };

    await this.publishOperationsLedgerEnvelopes([envelope]);
    if (options.replayNow === false) {
      return { published: 1 };
    }
    return this.replayPublishedOutboxEnvelopes([envelope]);
  }

  private async publishOperationsLedgerEnvelopes(
    envelopes: OperationsLedgerEventContractEnvelope[],
    explicitSources?: WeakMap<object,string>,
  ) {
    const seen = new Set<string>();
    const now = new Date();
    for (const envelope of envelopes) {
      const idempotencyKey = this.outboxIdempotencyKey(envelope);
      const dedupeKey = `${envelope.tenantId}:${idempotencyKey}`;
      if (seen.has(dedupeKey)) {
        continue;
      }
      seen.add(dedupeKey);
      await this.outboxModel.updateOne(
        {
          tenantId: envelope.tenantId,
          idempotencyKey,
        },
        {
          $setOnInsert: {
            id: randomUUID(),
            tenantId: envelope.tenantId,
            eventId: envelope.eventId,
            eventType: envelope.eventType,
            sourceService: envelope.sourceService,
            idempotencyKey,
            replayKey: envelope.replayKey ?? envelope.dedupeKey,
            status: 'pending',
            envelope,
            ...(explicitSources?.get(envelope) ? {i5AcceptedSource:{version:1,sourceEventId:explicitSources.get(envelope),envelopeDigest:ruleEpisodeHash(envelope)}} : {}),
            attempts: 0,
            availableAt: now,
          },
        },
        { upsert: true },
      );
    }
  }

  private async replayPublishedOutboxEnvelopes(
    envelopes: OperationsLedgerEventContractEnvelope[],
  ): Promise<OperationsLedgerReplayResult> {
    const byTenant = new Map<string, Set<string>>();
    for (const envelope of envelopes) {
      const eventIds = byTenant.get(envelope.tenantId) ?? new Set<string>();
      eventIds.add(envelope.eventId);
      byTenant.set(envelope.tenantId, eventIds);
    }

    const aggregate: OperationsLedgerReplayResult = {
      processed: 0,
      deadLettered: 0,
      failed: 0,
    };
    for (const [tenantId, eventIdSet] of byTenant) {
      const eventIds = Array.from(eventIdSet);
      for (let index = 0; index < eventIds.length; index += 500) {
        const batch = eventIds.slice(index, index + 500);
        const replayed = await this.replayOperationsLedgerOutbox({
          tenantId,
          eventIds: batch,
          limit: batch.length,
        });
        aggregate.processed += replayed.processed;
        aggregate.deadLettered += replayed.deadLettered;
        aggregate.failed += replayed.failed;
      }
    }
    return aggregate;
  }

  private async consumeOperationsLedgerOutboxEnvelope(envelopeLike: unknown) {
    const envelope = normalizeOperationsLedgerEventContract(envelopeLike);
    if (!envelope) {
      throw new Error('operations ledger outbox envelope is malformed');
    }

    if (
      envelope.eventType === 'operations.ledger.decision_recorded.v1' ||
      envelope.eventType === 'lpr.visit_decision_recorded.v1'
    ) {
      await this.consumeLprDecisionEnvelope(envelope);
      return { deadLettered: false };
    }

    if (
      envelope.eventType === 'drawing.calibration_published.v1' ||
      envelope.eventType === 'drawing.calibration_readiness_changed.v1'
    ) {
      await this.consumeCalibrationEnvelope(envelope);
      return { deadLettered: false };
    }

    const evaluated = await this.evaluateAnalyticsEvents([envelope]);
    return { deadLettered: Number(evaluated.deadLettered ?? 0) > 0 };
  }

  private async consumeLprDecisionEnvelope(envelope: OperationsLedgerEventContractEnvelope) {
    const payload = this.eventRecord(envelope.payload);
    const provenance = this.eventRecord(envelope.provenance);
    const actor = this.eventRecord(envelope.actor);
    const sourceEventType =
      envelope.eventType === 'lpr.visit_decision_recorded.v1'
        ? 'lpr.visit_decision_recorded.v1'
        : 'operations.ledger.decision_recorded.v1';
    if (payload.kind !== 'lpr_visit_decision') {
      throw new Error('operations ledger decision event payload kind is unsupported');
    }

    await this.recordLprVisitDecision({
      tenantId: envelope.tenantId,
      siteId: this.firstEventText(provenance.siteId),
      zoneId: this.firstEventText(provenance.areaId),
      zoneName: this.firstEventText(payload.zoneName),
      visitId: this.requiredEventText(payload.visitId, 'visitId'),
      actionId: this.requiredEventText(payload.actionId, 'actionId'),
      decision: this.requiredEventText(payload.decision, 'decision'),
      decisionLabel: this.requiredEventText(payload.decisionLabel, 'decisionLabel'),
      reason: this.firstEventText(payload.reason),
      plateText: this.requiredEventText(payload.plateText, 'plateText'),
      cameraId: this.requiredEventText(provenance.cameraId, 'cameraId'),
      cameraName: this.firstEventText(payload.cameraName),
      actorId: this.firstEventText(actor.id),
      actorDisplayName: this.firstEventText(actor.displayName),
      occurredAt: new Date(envelope.occurredAt),
      confidence: this.firstEventNumber(envelope.measurement.confidence),
      evidenceRefs: envelope.evidence.refs,
      approval: this.eventRecord(payload.approval),
      sourceEventType,
    });
  }

  private async consumeCalibrationEnvelope(envelope: OperationsLedgerEventContractEnvelope) {
    const provenance = this.eventRecord(envelope.provenance);
    const payload = this.eventRecord(envelope.payload);
    const measurement = this.eventRecord(envelope.measurement);
    const tenantId = envelope.tenantId;
    const registryId = this.requiredEventText(provenance.registryId, 'registryId');
    const cameraId = this.requiredEventText(provenance.cameraId, 'cameraId');
    const siteId = this.requiredEventText(provenance.siteId, 'siteId');
    const calibrationVersion =
      this.firstEventNumber(provenance.calibrationVersion, measurement.calibrationVersion) ?? 0;
    if (!Number.isInteger(calibrationVersion) || calibrationVersion <= 0) {
      throw new Error('calibrationVersion is required');
    }

    const workerVersion = this.firstEventNumber(measurement.aiWorkerLoadedCalibrationVersion);
    const syncStatus =
      this.firstEventText(payload.calibrationSyncStatus) ??
      (workerVersion === calibrationVersion ? 'current' : 'pending_worker_update');
    const lastWorkerAckAtText = this.firstEventText(payload.lastWorkerAckAt);
    const lastWorkerAckAt = lastWorkerAckAtText ? new Date(lastWorkerAckAtText) : undefined;

    await this.calibrationSyncModel.updateOne(
      {
        tenantId,
        registryId,
        cameraId,
      },
      {
        $setOnInsert: {
          tenantId,
          registryId,
          cameraId,
        },
        $set: {
          siteId,
          publishedCalibrationVersion: calibrationVersion,
          aiWorkerLoadedCalibrationVersion: workerVersion,
          lastWorkerAckAt,
          calibrationSyncStatus: syncStatus,
        },
      },
      { upsert: true },
    );

    if (envelope.eventType === 'drawing.calibration_published.v1') {
      await this.syncPublishedCalibrationDrawingRefs({
        tenantId,
        siteId,
        registryId,
        cameraId,
        calibrationVersion,
        lineIds: this.eventStringList(payload.lineIds),
        polygonIds: this.eventStringList(payload.polygonIds),
        ignoreRegionIds: this.eventStringList(payload.ignoreRegionIds),
      });
    }
  }

  private async syncPublishedCalibrationDrawingRefs(input: {
    tenantId: string;
    siteId: string;
    registryId: string;
    cameraId: string;
    calibrationVersion: number;
    lineIds: string[];
    polygonIds: string[];
    ignoreRegionIds: string[];
  }) {
    if (
      input.lineIds.length === 0 &&
      input.polygonIds.length === 0 &&
      input.ignoreRegionIds.length === 0
    ) {
      return;
    }

    const areas = (await this.areaModel
      .find({
        tenantId: input.tenantId,
        siteId: input.siteId,
        enabled: true,
        cameraIds: { $in: [input.registryId, input.cameraId] },
      })
      .lean()
      .exec()) as OperationsAreaEntity[];
    const drawingRef = {
      registryId: input.registryId,
      calibrationVersion: input.calibrationVersion,
      lineIds: input.lineIds,
      polygonIds: input.polygonIds,
      ignoreRegionIds: input.ignoreRegionIds,
    };
    const now = new Date();

    for (const area of areas) {
      if (!area?.id) continue;
      const existingRefs = Array.isArray(area.drawingRefs) ? area.drawingRefs : [];
      const nextRefs = [
        ...existingRefs.filter(
          (ref) =>
            ref.registryId !== input.registryId ||
            ref.calibrationVersion !== input.calibrationVersion,
        ),
        drawingRef,
      ];
      await this.areaModel.updateOne(
        { tenantId: input.tenantId, id: area.id },
        {
          $set: {
            drawingRefs: nextRefs,
            updatedAt: now,
          },
        },
      );

      const blockedRules = (await this.ruleModel
        .find({
          tenantId: input.tenantId,
          siteId: input.siteId,
          areaId: area.id,
          deployabilityStatus: 'needs_published_drawing',
        })
        .lean()
        .exec()) as OperationsRuleEntity[];
      for (const rule of blockedRules) {
        if (!rule?.id || rule.deployabilityStatus !== 'needs_published_drawing') continue;
        await this.ruleModel.updateOne(
          { tenantId: input.tenantId, id: rule.id },
          {
            $set: {
              deployabilityStatus: 'ready',
              updatedAt: now,
            },
          },
        );
      }
    }
  }

  private toOperationsLedgerEnvelope(
    event: Record<string, unknown>,
  ): OperationsLedgerEventContractEnvelope | null {
    const existing = normalizeOperationsLedgerEventContract(event);
    if (existing) return existing;

    const tenantId = this.firstEventText(event.tenantId);
    const eventType = this.eventContractTypeForLegacyEvent(event);
    const eventId =
      this.firstEventText(event.eventId, event.sourceEventId) ??
      `${eventType}:${this.firstEventText(event.cameraId) ?? 'camera'}:${event.ts ?? Date.now()}`;
    const sourceStreamName = this.firstEventText(event.sourceStreamName);
    const sourceMessageId = this.firstEventText(event.sourceMessageId);
    const dedupeKey =
      this.firstEventText(event.idempotencyKey, event.dedupeKey, event.replayKey) ??
      (sourceStreamName && sourceMessageId
        ? `${sourceStreamName}:${sourceMessageId}:${eventId}`
        : eventId);
    const occurredAt = this.occurredAtForEvent(event);
    if (!tenantId || !eventId || !dedupeKey || !occurredAt) {
      return null;
    }

    return normalizeOperationsLedgerEventContract({
      eventId,
      eventType,
      tenantId,
      sourceService: this.firstEventText(event.sourceService) ?? 'analytics-service',
      occurredAt,
      receivedAt: new Date().toISOString(),
      schemaVersion: 1,
      dedupeKey,
      idempotencyKey: this.firstEventText(event.idempotencyKey) ?? dedupeKey,
      replayKey: this.firstEventText(event.replayKey) ?? dedupeKey,
      sourceEventId: this.firstEventText(event.sourceEventId, event.eventId),
      sourceStreamName,
      sourceMessageId,
      correlation: {},
      provenance: {
        siteId: this.firstEventText(event.siteId),
        areaId: this.firstEventText(event.areaId),
        ruleId: this.firstEventText(event.ruleId),
        cameraId: this.firstEventText(event.cameraId),
        registryId: this.firstEventText(event.registryId),
        lineId: this.firstEventText(event.lineId),
        polygonId: this.firstEventText(event.polygonId),
        calibrationVersion: this.firstEventNumber(event.calibrationVersion),
        topologyCursor: this.firstEventText(event.topologyCursor),
      },
      measurement: {
        count: this.firstEventNumber(event.count),
        countIn: this.firstEventNumber(event.countIn),
        countOut: this.firstEventNumber(event.countOut),
        occupancy: this.firstEventNumber(event.occupancy),
      },
      evidence: {
        refs: this.eventRecord(event.evidenceRefs),
        lineage: ['analytics-service', 'operations-ledger'],
      },
      payload: event,
    });
  }

  private eventContractTypeForLegacyEvent(
    event: Record<string, unknown>,
  ): OperationsLedgerEventContractType {
    const type = this.firstEventText(event.type, event.kind);
    const intent = this.firstEventText(event.intent);
    if (type === 'restricted_zone' || intent === 'restricted_zone') {
      return 'analytics.restricted_zone_presence.v1';
    }
    if (type === 'lpr_plate') return 'lpr.plate_recognized.v1';
    if (type === 'lpr_policy') return 'lpr.policy_matched.v1';
    return 'analytics.queue_threshold_breached.v1';
  }

  private outboxIdempotencyKey(envelope: OperationsLedgerEventContractEnvelope) {
    return envelope.idempotencyKey || envelope.dedupeKey || envelope.replayKey || envelope.eventId;
  }

  private occurredAtForEvent(event: Record<string, unknown>) {
    const explicit = this.firstEventText(event.occurredAt);
    if (explicit && Number.isFinite(Date.parse(explicit))) {
      return new Date(explicit).toISOString();
    }
    const ts = this.firstEventNumber(event.ts);
    if (ts !== undefined) {
      return new Date(ts).toISOString();
    }
    return new Date().toISOString();
  }

  async listEvents(input: OperationsListEventsInput) {
    await this.getSettingsOrThrow(input.tenantId, input.siteId);
    const filter: Record<string, unknown> = { tenantId: input.tenantId };
    if (input.siteId) filter.siteId = input.siteId;
    if (input.status) filter.status = input.status;
    if (input.areaId) filter.areaId = input.areaId;
    this.applyAllowedCameraFilter(filter, input.allowedCameraIds);
    if (input.from || input.to) {
      filter.occurredAt = {
        ...(input.from ? { $gte: new Date(input.from) } : {}),
        ...(input.to ? { $lte: new Date(input.to) } : {}),
      };
    }
    const limit = Math.min(Math.max(Number(input.limit ?? 100), 1), 250);
    return this.eventModel.find(filter).sort({ occurredAt: -1 }).limit(limit).lean().exec();
  }

  async listRuleTemplates(input: { tenantId: string; siteId?: string }) {
    await this.getSettingsOrThrow(input.tenantId, input.siteId);
    return GENERIC_RULE_TEMPLATES.map((template) => ({ ...template }));
  }

  async getException(input: {
    tenantId: string;
    exceptionId: string;
    allowedCameraIds?: string[];
  }) {
    await this.getSettingsOrThrow(input.tenantId);
    const filter: Record<string, unknown> = {
      tenantId: input.tenantId,
      id: input.exceptionId,
    };
    this.applyTaskCameraFilter(filter, input.allowedCameraIds);
    return this.eventModel.findOne(filter).lean().exec();
  }

  async reviewEvent(input: {
    tenantId: string;
    eventId: string;
    status: Extract<
      OperationsLedgerEventStatus,
      'reviewing' | 'authorized' | 'escalated' | 'resolved' | 'false_positive'
    >;
    actorId: string;
    actorRole: string;
    note?: string;
    requestId?: string;
    allowedCameraIds?: string[];
    commandId?: string;
    expectedVersion?: number;
  }) {
    await this.getSettingsOrThrow(input.tenantId);
    const reviewedAt = new Date();
    return this.versionedDecision(input, input.eventId, 'event.review', {
        status: input.status, lastUpdatedAt: reviewedAt, lastUpdatedBy: input.actorId,
        review: { reviewedBy: input.actorId, reviewedAt: reviewedAt.toISOString(), note: input.note },
      }, { status: input.status, note: input.note });
  }

  async decideException(input: {
    tenantId: string;
    exceptionId: string;
    decision: 'assigned_action' | 'authorized' | 'resolved' | 'false_alert' | 'incident_locked';
    actorId: string;
    actorRole: string;
    note?: string;
    assignToUserId?: string;
    requestId?: string;
    allowedCameraIds?: string[];
    commandId?: string;
    expectedVersion?: number;
  }) {
    await this.getSettingsOrThrow(input.tenantId);
    const reviewedAt = new Date();
    return this.versionedDecision(input, input.exceptionId, 'exception.decision', {
        status: input.decision, incidentLocked: input.decision === 'incident_locked',
        lastUpdatedAt: reviewedAt, lastUpdatedBy: input.actorId,
        review: { decision: input.decision, reviewedBy: input.actorId, reviewedAt: reviewedAt.toISOString(), note: input.note, assignToUserId: input.assignToUserId },
      }, { decision: input.decision, note: input.note, assignToUserId: input.assignToUserId });
  }

  private async withActiveTenantFence<T>(tenantId: string, operation: (session: ClientSession) => Promise<T>, existingOnly = false): Promise<T | null> {
    const connection = this.eventModel.db;
    if (this.auditModel.db !== connection) throw new Error('operations_ledger_transaction_connection_mismatch');
    const fence = connection.model<OperationsAlertTriageTenantFenceEntity>(OperationsAlertTriageTenantFenceEntity.name);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const session = await connection.startSession();
      try {
        const result = await session.withTransaction(async () => {
          const state = await fence.findOneAndUpdate({ _id: tenantId, ...(existingOnly ? { purgedAt: { $exists: false } } : {}) }, { $inc: { version: 1 } },
            { upsert: !existingOnly, new: true, setDefaultsOnInsert: false, session, maxTimeMS: 10000 }).lean().exec();
          if (existingOnly && !state) throw new Error('operations_ledger_no_matching_write');
          if (!state || state.purgedAt) throw new Error('operations_ledger_tenant_purged');
          const value = await operation(session);
          if (value === null) throw new Error('operations_ledger_no_matching_write');
          return value;
        }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, maxCommitTimeMS: 10000 });
        if (result === undefined) throw new Error('operations_ledger_transaction_no_result');
        return result;
      } catch (error) {
        if (error instanceof Error && error.message === 'operations_ledger_no_matching_write') return null;
        if ((error as { code?: number } | null)?.code === 11000 && attempt < 2) continue;
        throw error;
      } finally { await session.endSession(); }
    }
    throw new Error('operations_ledger_transaction_retry_exhausted');
  }

  /** Read-only context: fresh Alerts owner opening on both sides of the existing Ledger proof. */
  async resolveCommittedIncidentTaskContext(input:{tenantId:string;incidentId:string;allowedCameraIds:string[]}){
    const scope=ResolveLedgerOpeningBodySchema.safeParse({incidentId:input.incidentId,allowedCameraIds:input.allowedCameraIds});
    if(!scope.success||!input.tenantId?.trim())return {available:false as const};
    try{
      const opening=IncidentTaskOpeningSchema.parse(await readAlertsIncidentTaskOpening(input.tenantId,scope.data));
      if(opening.tenantId!==input.tenantId||opening.incidentId!==scope.data.incidentId||!scope.data.allowedCameraIds.includes(opening.registryId))return {available:false as const};
      const eventId=await this.readCommittedIncidentTask({tenantId:input.tenantId,opening,allowedCameraIds:scope.data.allowedCameraIds});
      if(!eventId)return {available:false as const};
      const current=await readAlertsIncidentTaskOpening(input.tenantId,scope.data);
      if(!isDeepStrictEqual(opening,current))return {available:false as const};
      return {available:true as const,eventId};
    }catch{/* Native opening may be unavailable for a generic Alert. */}
    return this.resolveGenericCommittedIncidentTaskContext(input);
  }

  /** A proven current cycle and its capabilities are read in one Ledger transaction. */
  async resolveIncidentTaskStatusV2(input:{tenantId:string;allowedCameraIds:string[];body:unknown}){
    const body=IncidentTaskStatusV2OwnerBodySchema.safeParse(input.body);
    if(!body.success||!input.tenantId?.trim()||!input.allowedCameraIds.includes(body.data.expectedRegistryId))return {available:false as const};
    const b=body.data,scope={tenantId:input.tenantId,incidentId:b.incidentId,allowedCameraIds:input.allowedCameraIds};
    const project=async(session:ClientSession,event:OperationsLedgerEventEntity,settings:OperationsLedgerSettingsEntity|null)=>{
      const task=event.task;
      if(event.id!==b.expectedEventId||this.taskCameraId(event)!==b.expectedRegistryId||event.version!==b.expectedEventVersion||
        !task||task.workflowId!==b.expectedWorkflowId||typeof task.cycleId!=='string'||!task.cycleId||typeof task.policyRevision!=='string'||!task.policyRevision||
        typeof task.assigneeId!=='string'||!task.assigneeId||!['assigned','accepted','attended','resolved','verified'].includes(String(task.state)))return null;
      const {policy}=await this.selectedTaskPolicy(input.tenantId,settings,event,task.workflowId,session);
      if(!policy||policy.revision!==b.expectedPolicyRevision)return null;
      const actions=['assign','accept','attend','resolve','verify','reopen'] as const;
      if(b.roles.some(role=>actions.some(action=>this.taskPolicyError(policy,action,role)==='LEDGER_TASK_POLICY_UNAVAILABLE')))return null;
      const permitted=actions.filter(action=>b.roles.some(role=>!this.taskPolicyError(policy,action,role))&&!this.taskTransitionError(event,action,b.actorId)).map(action=>({
        action,evidenceRefs:Object.fromEntries(Object.entries(event.evidenceRefs??{}).filter(([key,value])=>
          ['snapshotObjectId','clipObjectId','recordingId'].includes(key)&&policy.evidenceKinds[action].includes(key)&&typeof value==='string'&&value)),
      }));
      const result=IncidentTaskStatusV2ResultSchema.safeParse({available:true,tenantId:input.tenantId,eventId:event.id,registryId:b.expectedRegistryId,siteId:event.siteId,expectedPolicyRevision:policy.revision,
        task:{cycleId:task.cycleId,eventVersion:event.version,state:task.state,assigneeId:task.assigneeId,...(task.backupId?{backupId:task.backupId}:{}),workflowId:task.workflowId,policyRevision:task.policyRevision},actions:permitted});
      return result.success?result.data:null;
    };
    let opening:IncidentTaskOpening|undefined;
    try{opening=IncidentTaskOpeningSchema.parse(await readAlertsIncidentTaskOpening(input.tenantId,{incidentId:b.incidentId,allowedCameraIds:input.allowedCameraIds}));}
    catch{/* A generic opening is a separate existing owner path. */}
    if(opening){
      try{
        if(opening.tenantId!==input.tenantId||opening.incidentId!==b.incidentId||opening.registryId!==b.expectedRegistryId)return {available:false as const};
        const value=await this.readCommittedIncidentTaskProjected({tenantId:input.tenantId,opening,allowedCameraIds:input.allowedCameraIds},project);
        if(!value)return {available:false as const};
        const current=await readAlertsIncidentTaskOpening(input.tenantId,{incidentId:b.incidentId,allowedCameraIds:input.allowedCameraIds});
        return isDeepStrictEqual(opening,current)?value:{available:false as const};
      }catch{return {available:false as const};}
    }
    return await this.resolveGenericCommittedIncidentTaskProjected(scope,project)??{available:false as const};
  }

  private async resolveGenericCommittedIncidentTaskContext(input:{tenantId:string;incidentId:string;allowedCameraIds:string[]}){
    const eventId=await this.resolveGenericCommittedIncidentTaskProjected(input,async(_session,event)=>event.id);
    return eventId?{available:true as const,eventId}:{available:false as const};
  }

  private async resolveGenericCommittedIncidentTaskProjected<T>(input:{tenantId:string;incidentId:string;allowedCameraIds:string[]},
    project:(session:ClientSession,event:OperationsLedgerEventEntity,settings:OperationsLedgerSettingsEntity|null)=>Promise<T|null>):Promise<T|null>{
    try{
      const scope=ResolveLedgerOpeningBodySchema.parse({incidentId:input.incidentId,allowedCameraIds:input.allowedCameraIds});
      const query={tenantId:input.tenantId,sourceKind:'generic_alert','genericSource.incidentId':scope.incidentId,registryId:{$in:scope.allowedCameraIds}};
      const candidates=await this.eventModel.find(query).limit(2).maxTimeMS(5000).lean().exec();if(candidates.length!==1)return null;
      const source=OperationsGenericAlertSourceSchema.safeParse(candidates[0].genericSource);if(!source.success)return null;
      const first=await readAlertsGenericIncidentTaskOpening(input.tenantId,{incidentId:scope.incidentId,sourceActionableId:source.data.sourceActionableId,allowedCameraIds:scope.allowedCameraIds});
      const projected=await this.withActiveTenantFence(input.tenantId,async session=>{
        const settings=await this.settingsModel.findOne({tenantId:input.tenantId}).session(session).lean().exec();
        assertOperationsLedgerEnabled(settings as OperationsLedgerSettings|null,{siteId:first.opening.siteId});
        const rows=await this.eventModel.find(query).limit(2).maxTimeMS(5000).session(session).lean().exec();if(rows.length!==1)return null;
        const event=rows[0],actual=OperationsGenericAlertSourceSchema.safeParse(event.genericSource),task=event.task;
        if(!actual.success||event.siteId!==first.opening.siteId||event.registryId!==first.opening.registryId||event.cameraId!==first.opening.registryId||
          !isDeepStrictEqual({sourceKind:'generic_alert',siteId:event.siteId,registryId:event.registryId,...actual.data},first.opening)||
          !task||!['assigned','accepted','attended','resolved','verified'].includes(String(task.state))||typeof task.cycleId!=='string'||!task.cycleId||
          typeof task.workflowId!=='string'||!task.workflowId||typeof task.policyRevision!=='string'||!task.policyRevision||!Number.isSafeInteger(event.version))return null;
        const facts=await this.outboxModel.find({tenantId:input.tenantId,eventId:event.id,direction:'outbound',eventType:'operations.ledger.task.transition.v1'}).limit(501).maxTimeMS(5000).session(session).lean().exec();
        if(facts.length>500)return null;let proven=false;const versions=new Map<string,string>(),commands=new Map<string,string>(),ids=new Map<string,string>();
        for(const row of facts){
          const env=row.envelope as Record<string,unknown>,proof=GenericLedgerTaskTransitionFactSchema.safeParse(row.ledgerFactDelivery?.body);
          if(!env||env.sourceKind!=='generic_alert'||env.tenantId!==input.tenantId||env.eventId!==event.id||env.eventType!==row.eventType||
            env.registryId!==event.registryId||env.cameraId!==event.cameraId||!isDeepStrictEqual(env.sourceEventIds,event.sourceEventIds)||
            typeof env.commandId!=='string'||typeof env.taskCycleId!=='string'||!Number.isSafeInteger(env.taskVersion)||Number(env.taskVersion)>event.version||
            typeof env.actorId!=='string'||!env.actorId||typeof env.action!=='string'||!['assign','accept','attend','resolve','verify','reopen'].includes(env.action)||
            !Number.isSafeInteger(new Date(env.occurredAt as string|Date).getTime())||new Date(env.occurredAt as string|Date).getTime()<0||
            typeof row.idempotencyKey!=='string'||!row.idempotencyKey)return null;
          const tuple=ruleEpisodeHash({eventId:event.id,version:env.taskVersion,cycle:env.taskCycleId,command:env.commandId,fact:row.idempotencyKey,action:env.action,actor:env.actorId,at:env.occurredAt,source:env.sourceEventIds,camera:env.cameraId,evidence:env.evidenceRefs??{}});
          for(const [map,key] of [[versions,String(env.taskVersion)],[commands,env.commandId],[ids,row.idempotencyKey]] as const){const old=map.get(key);if(old&&old!==tuple)return null;map.set(key,tuple);}
          if(row.ledgerFactDelivery?.state==='accepted'){
            if(!proof.success||proof.data.tenantId!==input.tenantId||proof.data.eventId!==event.id||proof.data.factId!==row.idempotencyKey||
              !isDeepStrictEqual(proof.data.opening,first.opening)||!isDeepStrictEqual(proof.data.sourceEventIds,event.sourceEventIds)||
              proof.data.taskVersion!==env.taskVersion||proof.data.action!==env.action||proof.data.actorId!==env.actorId||
              proof.data.taskTransition.commandId!==env.commandId||proof.data.taskTransition.taskCycleId!==env.taskCycleId||
              proof.data.occurredAt!==new Date(env.occurredAt as string|Date).getTime()||!isDeepStrictEqual(proof.data.evidenceRefs,env.evidenceRefs??{}))return null;
            if(proof.data.taskTransition.taskCycleId===task.cycleId)proven=true;
          }
        }
        return proven?project(session,event,settings):null;
      },true);
      if(!projected)return null;
      const second=await readAlertsGenericIncidentTaskOpening(input.tenantId,{incidentId:scope.incidentId,sourceActionableId:source.data.sourceActionableId,allowedCameraIds:scope.allowedCameraIds});
      return isDeepStrictEqual(first,second)?projected:null;
    }catch{return null;}
  }

  async readCommittedIncidentTask(input: { tenantId: string; opening: IncidentTaskOpening; allowedCameraIds: string[] }): Promise<string | null> {
    return this.readCommittedIncidentTaskProjected(input,async(_session,event)=>event.id);
  }

  private async readCommittedIncidentTaskProjected<T>(input: { tenantId: string; opening: IncidentTaskOpening; allowedCameraIds: string[] },
    project:(session:ClientSession,event:OperationsLedgerEventEntity,settings:OperationsLedgerSettingsEntity|null)=>Promise<T|null>):Promise<T|null> {
    const openingResult = IncidentTaskOpeningSchema.safeParse(input?.opening);
    const scope = ResolveLedgerOpeningBodySchema.safeParse({ incidentId: input?.opening?.incidentId, allowedCameraIds: input?.allowedCameraIds });
    if (!openingResult.success || !scope.success || input.tenantId !== openingResult.data.tenantId ||
        !scope.data.allowedCameraIds.includes(openingResult.data.registryId)) return null;
    const opening = openingResult.data;
    if (this.eventModel.db !== this.outboxModel.db || this.eventModel.db !== this.settingsModel.db)
      throw new Error('operations_ledger_transaction_connection_mismatch');
    const validRef = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 200 && v.trim() === v && !/[\u0000-\u001f\u007f]/.test(v);
    const cameraFilter = (prefix: string) => ({ $or: [
      { [`${prefix}registryId`]: opening.registryId },
      { [`${prefix}registryId`]: { $exists: false }, [`${prefix}cameraId`]: opening.registryId },
    ] });
    return this.withActiveTenantFence(input.tenantId, async session => {
      const settings = await this.settingsModel.findOne({ tenantId: input.tenantId }).session(session).lean().exec();
      assertOperationsLedgerEnabled(settings as OperationsLedgerSettings | null, { siteId: opening.siteId });
      const candidates = await this.eventModel.find({ tenantId: input.tenantId, sourceEventIds: opening.sourceEventId,
        ...cameraFilter('') }).limit(2).maxTimeMS(5000).session(session).lean().exec();
      if (candidates.length !== 1) return null;
      const event = candidates[0], task = event.task;
      if (!validRef(event.id) || event.tenantId !== input.tenantId || event.siteId !== opening.siteId || this.taskCameraId(event) !== opening.registryId ||
          !Array.isArray(event.sourceEventIds) || !event.sourceEventIds.includes(opening.sourceEventId) ||
          !Number.isSafeInteger(event.version) || event.version < 1 || !task ||
          !['assigned', 'accepted', 'attended', 'resolved', 'verified'].includes(String(task.state)) ||
          !validRef(task.workflowId) || !validRef(task.policyRevision) || !validRef(task.cycleId)) return null;
      // shortcut: 500 related records bound the read; index and capacity qualification remain required.
      const rows = await this.outboxModel.find({ tenantId: input.tenantId, direction: 'outbound',
        eventType: 'operations.ledger.task.transition.v1', $or: [
        { 'envelope.sourceEventIds': opening.sourceEventId, ...cameraFilter('envelope.') },
        { 'ledgerFactDelivery.body.sourceEventIds': opening.sourceEventId, ...cameraFilter('ledgerFactDelivery.body.') },
      ] }).limit(501).maxTimeMS(5000).session(session).lean().exec();
      if (rows.length > 500) return null;
      let proven = false;
      const versions = new Map<unknown, unknown>(), commands = new Map<unknown, unknown>(), facts = new Map<unknown, unknown>();
      for (const row of rows) {
        const env = row.envelope as Record<string, any>;
        if (row.direction !== 'outbound' || row.eventType !== 'operations.ledger.task.transition.v1' ||
            row.sourceService !== 'operations-ledger' || row.tenantId !== input.tenantId || row.eventId !== event.id ||
            !validRef(row.idempotencyKey) || !env || env.tenantId !== row.tenantId || env.eventId !== row.eventId ||
            env.eventType !== row.eventType || this.taskCameraId({ cameraId: env.cameraId, registryId: env.registryId }) !== opening.registryId || !validRef(env.cameraId) ||
            !Array.isArray(env.sourceEventIds) || !env.sourceEventIds.includes(opening.sourceEventId) ||
            !isDeepStrictEqual(event.sourceEventIds, env.sourceEventIds) ||
            env.sourceEventIds.length > 100 || env.sourceEventIds.some((id: unknown) => !validRef(id)) ||
            !validRef(env.actorId) || !validRef(env.commandId) || !validRef(env.taskCycleId) ||
            !Number.isSafeInteger(env.taskVersion) || env.taskVersion < 1 || env.taskVersion > event.version ||
            env.occurredAt == null || !Number.isSafeInteger(new Date(env.occurredAt).getTime()) || new Date(env.occurredAt).getTime() < 0 ||
            !['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen'].includes(env.action)) return null;
        const tuple = { eventId: row.eventId, taskVersion: env.taskVersion, taskCycleId: env.taskCycleId,
          commandId: env.commandId, factId: row.idempotencyKey, action: env.action, actorId: env.actorId,
          occurredAt: new Date(env.occurredAt).getTime(), cameraId: env.cameraId, registryId: env.registryId,
          sourceEventIds: env.sourceEventIds, evidenceRefs: env.evidenceRefs ?? {} };
        for (const [map, key] of [[versions, env.taskVersion], [commands, env.commandId], [facts, row.idempotencyKey]] as const) {
          if (map.has(key) && !isDeepStrictEqual(map.get(key), tuple)) return null;
          map.set(key, tuple);
        }
        if (!row.ledgerFactDelivery) continue;
        const delivery = row.ledgerFactDelivery;
        if (delivery.state !== 'reserved' && delivery.state !== 'accepted') return null;
        const parsed = IncidentTaskCommittedTransitionSchema.safeParse(delivery.body);
        if (!parsed.success || !isDeepStrictEqual(parsed.data, delivery.body)) return null;
        const body = parsed.data;
        if (body.tenantId !== input.tenantId || body.factId !== row.idempotencyKey || body.eventId !== event.id ||
            body.incidentId !== opening.incidentId || body.cameraId !== env.cameraId || body.registryId !== env.registryId ||
            body.eventType !== env.eventType || body.actorId !== env.actorId || body.action !== env.action ||
            body.occurredAt !== new Date(env.occurredAt).getTime() || body.taskVersion !== env.taskVersion ||
            body.taskTransition.commandId !== env.commandId || body.taskTransition.taskCycleId !== env.taskCycleId ||
            !isDeepStrictEqual(body.sourceEventIds, env.sourceEventIds) ||
            !isDeepStrictEqual(body.evidenceRefs, env.evidenceRefs ?? {}) ||
            (['ruleId', 'episodeId', 'registryId', 'openingAlertId', 'sourceEventId'] as const).some(key => body.opening[key] !== opening[key])) return null;
        if (delivery.state === 'accepted') {
          if (row.status !== 'processed') return null;
          if (body.taskTransition.taskCycleId === task.cycleId) proven = true;
        }
      }
      return proven ? project(session,event,settings) : null;
    }, true);
  }

  private async touchActiveTenantFence(tenantId: string, session: ClientSession): Promise<void> {
    const fence = this.eventModel.db.model<OperationsAlertTriageTenantFenceEntity>(OperationsAlertTriageTenantFenceEntity.name);
    const state = await fence.findOneAndUpdate({ _id: tenantId }, { $inc: { version: 1 } },
      { upsert: true, new: true, setDefaultsOnInsert: false, session, maxTimeMS: 10000 }).lean().exec();
    if (!state || state.purgedAt) throw new Error('operations_ledger_tenant_purged');
  }

  private async versionedDecision(
    input: { tenantId: string; actorId: string; actorRole: string; note?: string; requestId?: string; allowedCameraIds?: string[]; commandId?: string; expectedVersion?: number },
    eventId: string, action: string, update: Record<string, unknown>, payload: Record<string, unknown>,
  ) {
    const versioned = input.commandId !== undefined || input.expectedVersion !== undefined;
    if (versioned && (typeof input.commandId !== 'string' || !input.commandId.trim() || input.commandId.length > 200 ||
        !Number.isSafeInteger(input.expectedVersion) || (input.expectedVersion as number) < 0)) {
      throw new BadRequestException('INVALID_LEDGER_COMMAND');
    }
    if (this.eventModel.db !== this.auditModel.db) throw new Error('ledger_models_require_same_mongo_connection');
    const digest = createHash('sha256').update(JSON.stringify({ action, eventId, actorId: input.actorId,
      actorRole: input.actorRole, expectedVersion: input.expectedVersion, payload })).digest('hex');
    const filter: Record<string, unknown> = { tenantId: input.tenantId, id: eventId };
    this.applyAllowedCameraFilter(filter, input.allowedCameraIds);
    if (!versioned) { filter.i5Managed = { $exists: false }; filter.task = { $exists: false }; }
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const session = await this.eventModel.db.startSession();
      try {
        return await session.withTransaction(async () => {
        const visible = await this.eventModel.findOne(filter).session(session).lean().exec();
        if (!visible) return null;
        const receipt = versioned ? await this.auditModel.findOne({ tenantId: input.tenantId, commandId: input.commandId }).session(session).lean().exec() : null;
        if (receipt) {
          if (receipt.commandDigest !== digest) throw new ConflictException('LEDGER_COMMAND_CONFLICT');
          if (receipt.commandOutcome?.cameraId !== visible.cameraId) return null;
          return receipt.commandOutcome;
        }
        await this.touchActiveTenantFence(input.tenantId, session);
        const event = await this.eventModel.findOneAndUpdate(
          { ...filter, ...(versioned ? { version: input.expectedVersion } : {}) }, { $set: { ...update, ...(versioned ? { i5Managed: true } : {}) }, $inc: { version: 1 } },
          { new: true, session },
        ).lean().exec();
        if (!event) throw new ConflictException('LEDGER_VERSION_CONFLICT');
        await this.auditModel.create([{
          tenantId: input.tenantId, entityType: action === 'event.review' ? 'operations-ledger-event' : 'operations-ledger-exception',
          entityId: eventId, action, actorId: input.actorId, actorRole: input.actorRole, note: input.note,
          requestId: input.requestId, createdAt: update.lastUpdatedAt,
          ...(versioned ? { commandId: input.commandId, commandDigest: digest, commandOutcome: event } : {}),
        }], { session });
        return event;
        }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, maxCommitTimeMS: 10000 });
      } catch (error) {
        if ((error as { code?: number }).code !== 11000 || attempt === 2) throw error;
      } finally {
        await session.endSession();
      }
    }
    throw new Error('ledger_command_retry_exhausted');
  }

  async listTaskPolicies(input: { tenantId: string; actorId: string; allowedCameraIds: string[]; internalToken: string; cursor?: string; limit?: number }) {
    const limit = input.limit ?? 10;
    if (!input.actorId?.trim() || !input.internalToken?.trim() || !Array.isArray(input.allowedCameraIds) || !Number.isInteger(limit) || limit < 1 || limit > 10) throw new ForbiddenException('LEDGER_TASK_POLICY_UNAVAILABLE');
    const settings = await this.settingsModel.findOne({ tenantId: input.tenantId }).lean().exec(); assertOperationsLedgerEnabled(settings as OperationsLedgerSettings | null, {});
    const scopeHash = createHash('sha256').update(JSON.stringify([input.tenantId, input.actorId, [...input.allowedCameraIds].sort()])).digest('hex');
    const sign = (encoded: string) => createHmac('sha256', input.internalToken.trim()).update('ledger-workflow-list-v1\0').update(encoded).digest();
    let offset = 0;
    if (input.cursor) try {
      const parts = input.cursor.split('.'); if (parts.length !== 2 || !parts.every(part => /^[A-Za-z0-9_-]+$/.test(part))) throw new Error();
      const signature = Buffer.from(parts[1], 'base64url'), expected = sign(parts[0]); if (signature.toString('base64url') !== parts[1] || signature.length !== expected.length || !timingSafeEqual(signature, expected)) throw new Error();
      const raw = Buffer.from(parts[0], 'base64url'); if (raw.toString('base64url') !== parts[0]) throw new Error();
      const value = JSON.parse(raw.toString('utf8')); if (!value || Object.keys(value).sort().join(',') !== 'offset,scopeHash,v' || value.v !== 1 || value.scopeHash !== scopeHash || !Number.isSafeInteger(value.offset) || value.offset < 1) throw new Error();
      offset = value.offset;
    } catch { throw new ForbiddenException('LEDGER_TASK_POLICY_UNAVAILABLE'); }
    const rows = await this.workflows.find({ tenantId: input.tenantId }).sort({ workflowId: 1 }).skip(offset).limit(limit + 1).maxTimeMS(10000).lean().exec();
    const allowed = new Set(input.allowedCameraIds);
    const items = rows.slice(0, limit).filter(row => row.cameraIds.length > 0 && row.cameraIds.every(id => allowed.has(id))).map(row => ({ workflowId: row.workflowId, name: row.name, revision: row.policy.revision, cameraIds: row.cameraIds }));
    let nextCursor: string | null = null;
    if (rows.length > limit) { const next = offset + limit; if (!Number.isSafeInteger(next)) throw new ForbiddenException('LEDGER_TASK_POLICY_UNAVAILABLE'); const encoded = Buffer.from(JSON.stringify({ v: 1, offset: next, scopeHash })).toString('base64url'); nextCursor = `${encoded}.${sign(encoded).toString('base64url')}`; }
    return { defaultAvailable: Boolean(settings?.taskPolicy), items, nextCursor };
  }

  async readStaffWorkflow(tenantId: string, input: { workflowId: string; revision: string; registryIds: string[] }) {
    const settings = await this.settingsModel.findOne({ tenantId }).lean().exec();
    assertOperationsLedgerEnabled(settings as OperationsLedgerSettings | null, {});
    const workflow = await this.workflows.findOne({ tenantId, workflowId: input.workflowId }).lean().exec();
    if (!workflow || workflow.policy?.revision !== input.revision || input.registryIds.some(id => !workflow.cameraIds.includes(id))) throw new ForbiddenException('LEDGER_TASK_POLICY_UNAVAILABLE');
    const { accept, attend, resolve } = workflow.policy.transitionRoles;
    return { revision: workflow.policy.revision, attendanceDueMs: workflow.policy.attendanceDueMs,
      ...(workflow.policy.acceptanceDueMs === undefined ? {} : { acceptanceDueMs: workflow.policy.acceptanceDueMs }), ...(workflow.policy.reminderMs === undefined ? {} : { reminderMs: workflow.policy.reminderMs }), transitionRoles: { accept, attend, resolve } };
  }

  private acceptanceSchedule(policy: NonNullable<OperationsLedgerSettingsEntity['taskPolicy']>, now: Date) {
    if (policy.acceptanceDueMs === undefined && policy.reminderMs === undefined) return {};
    if (!Number.isSafeInteger(policy.acceptanceDueMs) || policy.acceptanceDueMs! <= 0 || policy.acceptanceDueMs! > 86400000 ||
      (policy.reminderMs !== undefined && (!Number.isSafeInteger(policy.reminderMs) || policy.reminderMs <= 0 || policy.reminderMs > 86400000))) throw new BadRequestException('LEDGER_TASK_POLICY_INVALID');
    const due = new Date(now.getTime() + policy.acceptanceDueMs!);
    if (!Number.isFinite(due.getTime())) throw new BadRequestException('LEDGER_TASK_POLICY_INVALID');
    return { acceptanceDueAt: due, nextAcceptanceCheckAt: due, ...(policy.reminderMs === undefined ? {} : { acceptanceReminderMs: policy.reminderMs, acceptanceReminderCount: 0 }) };
  }

  async readCurrentStaffTask(tenantId:string,body:{eventId:string;taskCycleId:string;registryId:string}){
    try{
      const result=await this.withActiveTenantFence(tenantId,async session=>{
        const event=await this.eventModel.findOne({tenantId,id:body.eventId}).session(session).lean().exec();
        if(!event||this.taskCameraId(event)!==body.registryId||event.task?.cycleId!==body.taskCycleId)return {available:false as const};
        const taskTime=(value:unknown)=>value instanceof Date?value.getTime():typeof value==='string'||typeof value==='number'?new Date(value).getTime():NaN;
        const parsed=StaffTaskCurrentReadResultSchema.safeParse({available:true,tenantId,registryId:body.registryId,eventId:event.id,
          taskCycleId:event.task.cycleId,taskVersion:event.version,state:event.task.state,assigneeId:event.task.assigneeId,
          ...(event.task.backupId===undefined?{}:{backupId:event.task.backupId}),workflowId:event.task.workflowId,revision:event.task.policyRevision,
          ...(event.task.acceptanceDueAt==null?{}:{acceptanceDueAt:taskTime(event.task.acceptanceDueAt)}),
          ...(event.task.acceptanceOverdueAt==null?{}:{acceptanceOverdueAt:taskTime(event.task.acceptanceOverdueAt)}),
          ...(event.task.dueAt==null?{}:{dueAt:taskTime(event.task.dueAt)}),
          ...(event.task.overdueAt==null?{}:{overdueAt:taskTime(event.task.overdueAt)})});
        return parsed.success?parsed.data:{available:false as const};
      },true);
      return result??{available:false as const};
    }catch{return {available:false as const};}
  }

  async readStaffAssignment(tenantId: string, body: { decisionId: string; assignmentVersion: 1 | 2; digest: string }) {
    const commandId = `staff-task:${createHash('sha256').update(JSON.stringify([tenantId, body.decisionId])).digest('hex')}`;
    const identity = { tenantId, decisionId: body.decisionId, assignmentVersion: body.assignmentVersion, commandId, digest: body.digest };
    try {
      const value = await this.withActiveTenantFence(tenantId, async session => {
        const receipt = await this.auditModel.findOne({ tenantId, commandId }).session(session).lean().exec();
        if (!receipt) return { ...identity, status: 'absent' as const };
        if (receipt.commandDigest !== body.digest || (receipt.assignmentVersion ?? 1) !== body.assignmentVersion)
          return { ...identity, status: 'conflict' as const };
        const parsed = StaffTaskAssignResultSchema.safeParse(receipt.commandOutcome);
        if (!parsed.success || receipt.entityType !== 'operations-ledger-task' || receipt.entityId !== parsed.data.eventId ||
            !['task.assign', 'task.link'].includes(receipt.action)) return { ...identity, status: 'unavailable' as const };
        return { ...identity, status: 'committed' as const, outcome: parsed.data };
      }, true);
      return value ?? { ...identity, status: 'unavailable' as const };
    } catch { return { ...identity, status: 'unavailable' as const }; }
  }

  async assignStaffTaskV2(tenantId: string, raw: unknown) {
    const body = StaffTaskAssignV2BodySchema.parse(raw);
    if('sourceKind' in body.opening){
      const current=await readAlertsGenericIncidentTaskOpening(tenantId,{incidentId:body.opening.incidentId,sourceActionableId:body.opening.sourceActionableId,allowedCameraIds:[body.opening.registryId]});
      if(current.tenantId!==tenantId||!isDeepStrictEqual(current.opening,body.opening))throw new ConflictException('LEDGER_STAFF_SOURCE_UNAVAILABLE');
      return this.assignStaffTask(tenantId,{decisionId:body.decisionId,registryId:body.opening.registryId,sourceEventId:body.opening.sourceEventId,
        workflowId:body.workflowId,revision:body.revision,ownerId:body.ownerId,...(body.backupId?{backupId:body.backupId}:{})},{body,generic:current});
    }
    const opening = await readAlertsIncidentTaskOpening(tenantId, { incidentId: body.opening.incidentId, allowedCameraIds: [body.opening.registryId] });
    const selected = { incidentId: opening.incidentId, siteId: opening.siteId, registryId: opening.registryId,
      ruleId: opening.ruleId, episodeId: opening.episodeId, openingAlertId: opening.openingAlertId, sourceEventId: opening.sourceEventId };
    if (opening.tenantId !== tenantId || !isDeepStrictEqual(selected, body.opening)) throw new ConflictException('LEDGER_STAFF_SOURCE_UNAVAILABLE');
    return this.assignStaffTask(tenantId, { decisionId: body.decisionId, registryId: body.opening.registryId,
      sourceEventId: body.opening.sourceEventId, workflowId: body.workflowId, revision: body.revision,
      ownerId: body.ownerId, ...(body.backupId ? { backupId: body.backupId } : {}) }, { body, opening });
  }

  async assignStaffTask(tenantId: string, input: { decisionId: string; registryId: string; sourceEventId: string; workflowId: string; revision: string; ownerId: string; backupId?: string }, v2?: { body: ReturnType<typeof StaffTaskAssignV2BodySchema.parse>; opening?: IncidentTaskOpening; generic?: ReturnType<typeof ResolveGenericLedgerOpeningResultSchema.parse> }) {
    if (this.eventModel.db !== this.settingsModel.db || this.eventModel.db !== this.outboxModel.db || this.eventModel.db !== this.workflows.db || (v2 && (this.eventModel.db !== this.auditModel.db || (!v2.generic && this.eventModel.db !== this.observationModel.db)))) throw new Error('ledger_models_require_same_mongo_connection');
    const commandId = `staff-task:${createHash('sha256').update(JSON.stringify([tenantId, input.decisionId])).digest('hex')}`;
    const digest = v2 ? ruleEpisodeHash({ version: 2, tenantId, body: v2.body }) : createHash('sha256').update(JSON.stringify(input)).digest('hex');
    let outcome;
    try { outcome = await this.withActiveTenantFence(tenantId, async session => {
      const receipt = await this.auditModel.findOne({ tenantId, commandId }).session(session).lean().exec();
      if (receipt) {
        if (receipt.commandDigest !== digest || (receipt.assignmentVersion ?? 1) !== (v2 ? 2 : 1)) throw new ConflictException('LEDGER_COMMAND_CONFLICT');
        return receipt.commandOutcome;
      }
      const settings = await this.settingsModel.findOne({ tenantId }).session(session).lean().exec();
      assertOperationsLedgerEnabled(settings as OperationsLedgerSettings | null, v2 ? {siteId:v2.body.opening.siteId} : {});
      let event:OperationsLedgerEventEntity;
      if(v2?.generic){
        const current=v2.generic,opening=current.opening,display=current.display,evidenceRefs=current.evidence.available?current.evidence.refs:{};
        if(!('sourceKind' in v2.body.opening)||!isDeepStrictEqual(opening,v2.body.opening))throw new ConflictException('LEDGER_STAFF_SOURCE_UNAVAILABLE');
        const eventId=`generic-alert:${ruleEpisodeHash([tenantId,opening.sourceActionableId])}`;
        const {sourceKind:_kind,siteId:_site,registryId:_registry,...genericSource}=opening;void _kind;void _site;void _registry;
        const existing=await this.eventModel.find({tenantId,id:eventId}).limit(2).maxTimeMS(5000).session(session).lean().exec();
        if(existing.length>1)throw new ConflictException('LEDGER_STAFF_SOURCE_UNAVAILABLE');
        if(existing.length){event=existing[0];if(event.sourceKind!=='generic_alert'||event.siteId!==opening.siteId||event.cameraId!==opening.registryId||event.registryId!==opening.registryId||
          !isDeepStrictEqual(event.genericSource,genericSource)||!isDeepStrictEqual(event.evidenceRefs??{},evidenceRefs)||event.title!==display.typeLabel||event.sourceTimeAssurance!==display.timeAssurance||
          new Date(event.occurredAt).getTime()!==display.occurredAtMs||new Date(event.sourceReceivedAt!).getTime()!==display.receivedAtMs)throw new ConflictException('LEDGER_STAFF_SOURCE_UNAVAILABLE');}
        else{
          const now=new Date(),priority=display.severity==='critical'?'high':display.severity;
          const created=await this.eventModel.create([{id:eventId,idempotencyKey:eventId,tenantId,siteId:opening.siteId,cameraId:opening.registryId,registryId:opening.registryId,
            sourceKind:'generic_alert',genericSource,title:display.typeLabel,status:'open',occurredAt:new Date(display.occurredAtMs),sourceReceivedAt:new Date(display.receivedAtMs),
            sourceTimeAssurance:display.timeAssurance,evidenceRefs,sourceEventIds:[opening.sourceEventId],observationIds:[],priority,version:1,incidentLocked:false,lastUpdatedAt:now}],{session});
          if(created.length!==1)throw new ConflictException('LEDGER_STAFF_SOURCE_UNAVAILABLE');event=created[0].toObject();
        }
      }else{
        const events = await this.eventModel.find({ tenantId, registryId: input.registryId, sourceEventIds: input.sourceEventId }).limit(2).maxTimeMS(5000).session(session).lean().exec();
        if (events.length !== 1) throw new ConflictException('LEDGER_STAFF_SOURCE_UNAVAILABLE');
        event=events[0];
      }
      if (v2 && (event.siteId !== v2.body.opening.siteId || event.registryId !== v2.body.opening.registryId)) throw new ConflictException('LEDGER_STAFF_SOURCE_UNAVAILABLE');
      let binding: Record<string,unknown>|undefined;
      if(v2&&!v2.generic){
        if(!v2.opening)throw new ConflictException('LEDGER_STAFF_SOURCE_UNAVAILABLE');
        const parsed=i5MaterializationSchema.safeParse(event.i5Materialization);
        if(!parsed.success)throw new ConflictException('LEDGER_STAFF_SOURCE_UNAVAILABLE');
        const {digest:materializationDigest,...materialization}=parsed.data;
        if(ruleEpisodeHash(materialization)!==materializationDigest||materialization.tenantId!==tenantId||materialization.registryId!==input.registryId||
          materialization.siteId!==v2.opening.siteId||materialization.ledgerEventId!==event.id||materialization.ledgerRuleId!==event.ruleId||
          materialization.materializationIdempotencyKey!==event.idempotencyKey||materialization.sourceEventId!==v2.opening.sourceEventId||
          new Set(materialization.observationIds).size!==materialization.observationIds.length||!isDeepStrictEqual(event.observationIds,materialization.observationIds))
          throw new ConflictException('LEDGER_STAFF_SOURCE_UNAVAILABLE');
        const observations=await this.observationModel.find({tenantId,id:{$in:materialization.observationIds}}).limit(101).maxTimeMS(5000).session(session).lean().exec();
        if(observations.length!==materialization.observationIds.length)throw new ConflictException('LEDGER_STAFF_SOURCE_UNAVAILABLE');
        for(const observation of observations){
          const source=i5AcceptedSourceSchema.safeParse(observation.i5AcceptedSource);
          if(!source.success||!materialization.observationIds.includes(observation.id)||observation.tenantId!==tenantId||observation.registryId!==input.registryId||
            observation.siteId!==materialization.siteId||source.data.tenantId!==tenantId||source.data.registryId!==input.registryId||source.data.siteId!==materialization.siteId||
            source.data.sourceEventId!==materialization.sourceEventId||source.data.acceptedEventId!==materialization.acceptedEventId||source.data.envelopeDigest!==materialization.envelopeDigest)
            throw new ConflictException('LEDGER_STAFF_SOURCE_UNAVAILABLE');
        }
        const identity={version:1,tenantId,ledgerEventId:event.id,materializationDigest,incidentId:v2.opening.incidentId,siteId:v2.opening.siteId,
          registryId:v2.opening.registryId,ruleId:v2.opening.ruleId,episodeId:v2.opening.episodeId,openingAlertId:v2.opening.openingAlertId,
          sourceEventId:v2.opening.sourceEventId,openingHash:v2.opening.openingHash};
        binding={...identity,bindingDigest:ruleEpisodeHash(identity)};
        if(event.i5IncidentBinding&&!isDeepStrictEqual(event.i5IncidentBinding,binding))throw new ConflictException('LEDGER_STAFF_SOURCE_UNAVAILABLE');
      }
      const workflow = await this.workflows.findOne({ tenantId, workflowId: input.workflowId, 'policy.revision': input.revision, cameraIds: input.registryId }).session(session).lean().exec();
      if (!workflow || !Number.isSafeInteger(workflow.policy.attendanceDueMs) || workflow.policy.attendanceDueMs <= 0) throw new ConflictException('LEDGER_TASK_POLICY_UNAVAILABLE');
      if (!await this.staffAssigneesEligible(tenantId, [input.ownerId, ...(input.backupId ? [input.backupId] : [])], input.registryId, workflow.policy)) throw new ForbiddenException('LEDGER_TASK_ASSIGNEE_UNAVAILABLE');
      const fenced = await this.workflows.updateOne({ tenantId, workflowId: input.workflowId, 'policy.revision': input.revision, cameraIds: input.registryId }, { $inc: { policyFence: 1 } }, { session });
      if (fenced.matchedCount !== 1) throw new ConflictException('LEDGER_TASK_POLICY_VERSION_CONFLICT');
      if (event.task?.state) {
        if (!['assigned', 'accepted', 'attended'].includes(String(event.task.state)) || event.task.workflowId !== input.workflowId || event.task.policyRevision !== input.revision || event.task.assigneeId !== input.ownerId || event.task.backupId !== input.backupId || typeof event.task.cycleId !== 'string' || !event.task.cycleId) throw new ConflictException('LEDGER_TASK_ALREADY_EXISTS');
        if(binding&&!event.i5IncidentBinding){
          const linked=await this.eventModel.updateOne({tenantId,id:event.id,version:event.version,i5IncidentBinding:{$exists:false}},{$set:{i5IncidentBinding:binding}},{session});
          if(linked.matchedCount!==1)throw new ConflictException('LEDGER_VERSION_CONFLICT');
        }
        const result = { eventId: event.id, taskCycleId: event.task.cycleId, version: event.version, state: event.task.state, assigneeId: event.task.assigneeId };
        await this.auditModel.create([{ tenantId, entityType: 'operations-ledger-task', entityId: event.id, action: 'task.link', actorId: 'response-policy-service', actorRole: 'service', createdAt: new Date(), commandId, commandDigest: digest, ...(v2 ? { assignmentVersion: 2 } : {}), commandOutcome: result, evidenceRefs: {} }], { session });
        return result;
      }
      const now = new Date(), dueAt = new Date(now.getTime() + workflow.policy.attendanceDueMs);
      if (!Number.isFinite(dueAt.getTime())) throw new BadRequestException('LEDGER_TASK_POLICY_INVALID');
      const actorId = 'response-policy-service', actorRole = 'service';
      if (input.backupId && (!workflow.policy.acceptanceDueMs || input.backupId === input.ownerId)) throw new BadRequestException('LEDGER_TASK_POLICY_INVALID');
      const task = { state: 'assigned', assigneeId: input.ownerId, ...(input.backupId ? { backupId: input.backupId } : {}), assignedBy: actorId, policyRevision: input.revision, workflowId: input.workflowId, dueAt, cycleId: commandId, ...this.acceptanceSchedule(workflow.policy, now) };
      const updated = await this.eventModel.findOneAndUpdate({ tenantId, id: event.id, version: event.version, 'task.state': { $exists: false } }, { $set: { task, i5Managed: true, ...(binding?{i5IncidentBinding:binding}:{}), lastUpdatedAt: now, lastUpdatedBy: actorId }, $inc: { version: 1 } }, { new: true, session }).lean().exec();
      if (!updated) throw new ConflictException('LEDGER_VERSION_CONFLICT');
      const result = { eventId: event.id, taskCycleId: commandId, version: updated.version, state: 'assigned', assigneeId: input.ownerId };
      await this.auditModel.create([{ tenantId, entityType: 'operations-ledger-task', entityId: event.id, action: 'task.assign', actorId, actorRole, createdAt: now, commandId, commandDigest: digest, ...(v2 ? { assignmentVersion: 2 } : {}), commandOutcome: result, evidenceRefs: {} }], { session });
      const idempotencyKey = `task-action:${createHash('sha256').update(JSON.stringify([tenantId, event.id, commandId])).digest('hex')}`;
      const eventType = 'operations.ledger.task.transition.v1';
      await this.outboxModel.create([{ id: idempotencyKey, tenantId, eventId: event.id, eventType, sourceService: 'operations-ledger', direction: 'outbound', idempotencyKey, status: 'pending', attempts: 0, availableAt: now,
        envelope: { eventType, tenantId, eventId: event.id, cameraId: event.cameraId, registryId: input.registryId, sourceEventIds: event.sourceEventIds, ...(event.sourceKind==='generic_alert'?{sourceKind:'generic_alert'}:{}), action: 'assign', commandId, actorId, taskCycleId: commandId, taskVersion: updated.version, evidenceRefs: {}, occurredAt: now } }], { session });
      return result;
    }); } catch(error) {
      if(v2){
        const existing=await this.readStaffAssignment(tenantId,{decisionId:input.decisionId,assignmentVersion:2,digest});
        if(existing.status==='committed')return existing.outcome;
      }
      throw error;
    }
    if (!outcome) throw new Error('LEDGER_STAFF_ASSIGNMENT_UNAVAILABLE');
    return outcome;
  }

  async readTaskPolicy(tenantId: string, workflowId?: string, allowedCameraIds?: string[], eventId?: string, scopedQueue?: true) {
    const settings = await this.settingsModel.findOne({ tenantId }).lean().exec();
    assertOperationsLedgerEnabled(settings as OperationsLedgerSettings | null, {});
    if (eventId) {
      if (!Array.isArray(allowedCameraIds) || !allowedCameraIds.length) throw new ForbiddenException('LEDGER_TASK_POLICY_UNAVAILABLE');
      const filter: Record<string, unknown> = { tenantId, id: eventId };
      this.applyTaskCameraFilter(filter, allowedCameraIds);
      const event = await this.eventModel.findOne(filter).lean().exec();
      if (!event) throw new ForbiddenException('LEDGER_TASK_POLICY_UNAVAILABLE');
      const frozen = typeof event.task?.workflowId === 'string' ? event.task.workflowId : undefined;
      if (event.task?.state && workflowId !== frozen) throw new ForbiddenException('LEDGER_TASK_POLICY_UNAVAILABLE');
      const selected = await this.selectedTaskPolicy(tenantId, settings, event, event.task?.state ? frozen : workflowId);
      return { policy: selected.policy ?? null };
    }
    if (!workflowId) return { policy: settings?.taskPolicy ?? null };
    if (!Array.isArray(allowedCameraIds) || !allowedCameraIds.length) throw new ForbiddenException('LEDGER_TASK_POLICY_UNAVAILABLE');
    const workflow = await this.workflows.findOne({ tenantId, workflowId }).lean().exec();
    if (!workflow || !workflow.cameraIds.length) throw new ForbiddenException('LEDGER_TASK_POLICY_UNAVAILABLE');
    if (scopedQueue) {
      if (!workflow.cameraIds.some(id => allowedCameraIds.includes(id))) throw new ForbiddenException('LEDGER_TASK_POLICY_UNAVAILABLE');
      return { policy: workflow.policy };
    }
    if (workflow.cameraIds.some(id => !allowedCameraIds.includes(id))) throw new ForbiddenException('LEDGER_TASK_POLICY_UNAVAILABLE');
    return { policy: workflow.policy, workflow: { id: workflow.workflowId, name: workflow.name, cameraIds: workflow.cameraIds } };
  }

  async writeTaskPolicy(input: { tenantId: string; actorId: string; actorRole: string; commandId: string;
    expectedRevision: string | null; policy: NonNullable<OperationsLedgerSettingsEntity['taskPolicy']>; workflowId?: string; name?: string; cameraIds?: string[]; allowedCameraIds?: string[] }) {
    if (input.workflowId) return this.writeNamedTaskPolicy(input);
    if (this.eventModel.db !== this.auditModel.db || this.eventModel.db !== this.settingsModel.db) throw new Error('ledger_models_require_same_mongo_connection');
    const digest = createHash('sha256').update(JSON.stringify({ action: 'task-policy.write', actorId: input.actorId,
      actorRole: input.actorRole, expectedRevision: input.expectedRevision, policy: input.policy })).digest('hex');
    const session = await this.eventModel.db.startSession();
    try {
      return await session.withTransaction(async () => {
        const settings = await this.settingsModel.findOne({ tenantId: input.tenantId }).session(session).lean().exec();
        assertOperationsLedgerEnabled(settings as OperationsLedgerSettings | null, {});
        const receipt = await this.auditModel.findOne({ tenantId: input.tenantId, commandId: input.commandId }).session(session).lean().exec();
        if (receipt) {
          if (receipt.commandDigest !== digest) throw new ConflictException('LEDGER_COMMAND_CONFLICT');
          return receipt.commandOutcome;
        }
        const actualRevision = settings?.taskPolicy?.revision ?? null;
        if (actualRevision !== input.expectedRevision || input.policy.revision === actualRevision) throw new ConflictException('LEDGER_TASK_POLICY_VERSION_CONFLICT');
        const open = await this.eventModel.exists({ tenantId: input.tenantId, 'task.workflowId': { $exists: false }, 'task.state': { $in: ['assigned', 'accepted', 'attended', 'resolved'] } }).session(session).exec();
        if (open) throw new ConflictException('LEDGER_TASK_POLICY_OPEN_CYCLES');
        const revisionFilter = actualRevision === null ? { 'taskPolicy.revision': { $exists: false } } : { 'taskPolicy.revision': actualRevision };
        await this.touchActiveTenantFence(input.tenantId, session);
        const updated = await this.settingsModel.updateOne({ tenantId: input.tenantId, enabled: true, ...revisionFilter },
          { $set: { taskPolicy: input.policy, updatedBy: input.actorId }, $inc: { taskPolicyFence: 1 } }, { session });
        if (updated.matchedCount !== 1) throw new ConflictException('LEDGER_TASK_POLICY_VERSION_CONFLICT');
        const outcome = { policy: input.policy };
        await this.auditModel.create([{ tenantId: input.tenantId, entityType: 'operations-ledger-settings', entityId: 'task-policy',
          action: 'task-policy.write', actorId: input.actorId, actorRole: input.actorRole, createdAt: new Date(),
          commandId: input.commandId, commandDigest: digest, commandOutcome: outcome }], { session });
        return outcome;
      }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, maxCommitTimeMS: 10000 });
    } finally { await session.endSession(); }
  }

  private async writeNamedTaskPolicy(input: { tenantId: string; actorId: string; actorRole: string; commandId: string; expectedRevision: string | null; policy: NonNullable<OperationsLedgerSettingsEntity['taskPolicy']>; workflowId?: string; name?: string; cameraIds?: string[]; allowedCameraIds?: string[] }) {
    const workflowId = input.workflowId; const cameraIds = input.cameraIds;
    if (!workflowId || !input.name?.trim() || !cameraIds?.length || cameraIds.length > 64 || new Set(cameraIds).size !== cameraIds.length || !input.allowedCameraIds || cameraIds.some(id => !input.allowedCameraIds!.includes(id))) throw new ForbiddenException('LEDGER_TASK_POLICY_UNAVAILABLE');
    if (this.workflows.db !== this.eventModel.db || this.auditModel.db !== this.eventModel.db || this.settingsModel.db !== this.eventModel.db) throw new Error('ledger_models_require_same_mongo_connection');
    const digest = createHash('sha256').update(JSON.stringify({ action: 'named-task-policy.write', actorId: input.actorId, actorRole: input.actorRole, workflowId, name: input.name, cameraIds, expectedRevision: input.expectedRevision, policy: input.policy })).digest('hex');
    const session = await this.eventModel.db.startSession();
    try { return await session.withTransaction(async () => {
      const settings = await this.settingsModel.findOne({ tenantId: input.tenantId }).session(session).lean().exec(); assertOperationsLedgerEnabled(settings as OperationsLedgerSettings | null, {});
      const previous = await this.workflows.findOne({ tenantId: input.tenantId, workflowId }).session(session).lean().exec();
      if (previous && previous.cameraIds.some(id => !input.allowedCameraIds!.includes(id))) throw new ForbiddenException('LEDGER_TASK_POLICY_UNAVAILABLE');
      const receipt = await this.auditModel.findOne({ tenantId: input.tenantId, commandId: input.commandId }).session(session).lean().exec();
      if (receipt) { if (receipt.commandDigest !== digest) throw new ConflictException('LEDGER_COMMAND_CONFLICT'); return receipt.commandOutcome; }
      if ((previous?.policy.revision ?? null) !== input.expectedRevision || input.policy.revision === input.expectedRevision) throw new ConflictException('LEDGER_TASK_POLICY_VERSION_CONFLICT');
      // A revision names one historical policy for the life of this tenant/workflow.
      if (await this.auditModel.exists({ tenantId: input.tenantId, entityType: 'operations-task-workflow', entityId: workflowId,
        action: 'task-policy.write', 'commandOutcome.policy.revision': input.policy.revision }).session(session).maxTimeMS(10000).exec())
        throw new ConflictException('LEDGER_TASK_POLICY_VERSION_CONFLICT');
      if (await this.eventModel.exists({ tenantId: input.tenantId, 'task.workflowId': workflowId, 'task.state': { $in: ['assigned', 'accepted', 'attended', 'resolved'] } }).session(session).exec()) throw new ConflictException('LEDGER_TASK_POLICY_OPEN_CYCLES');
      await this.touchActiveTenantFence(input.tenantId, session);
      if (previous) { const changed = await this.workflows.updateOne({ tenantId: input.tenantId, workflowId, 'policy.revision': input.expectedRevision }, { $set: { name: input.name, cameraIds, policy: input.policy, updatedBy: input.actorId }, $inc: { policyFence: 1 } }, { session }); if (changed.matchedCount !== 1) throw new ConflictException('LEDGER_TASK_POLICY_VERSION_CONFLICT'); }
      else await this.workflows.create([{ tenantId: input.tenantId, workflowId, name: input.name, cameraIds, policy: input.policy, updatedBy: input.actorId }], { session });
      const outcome = { policy: input.policy, workflow: { id: workflowId, name: input.name, cameraIds } };
      await this.auditModel.create([{ tenantId: input.tenantId, entityType: 'operations-task-workflow', entityId: workflowId, action: 'task-policy.write', actorId: input.actorId, actorRole: input.actorRole, createdAt: new Date(), commandId: input.commandId, commandDigest: digest, commandOutcome: outcome }], { session });
      return outcome;
    }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, maxCommitTimeMS: 10000 }); } finally { await session.endSession(); }
  }

  private taskPolicyError(policy: OperationsLedgerSettingsEntity['taskPolicy'], action: string, actorRole: string) {
    if (!policy?.revision || !Number.isSafeInteger(policy.attendanceDueMs) || policy.attendanceDueMs <= 0 ||
        typeof policy.escalationRoleId !== 'string' || !policy.escalationRoleId.trim() || policy.escalationRoleId.length > 200 ||
        !Array.isArray(policy.transitionRoles?.[action]) || !Array.isArray(policy.evidenceKinds?.[action])) return 'LEDGER_TASK_POLICY_UNAVAILABLE';
    return policy.transitionRoles[action].includes(actorRole) ? null : 'LEDGER_TASK_ACTION_FORBIDDEN';
  }

  private taskTransitionError(event: OperationsLedgerEventEntity, action: string, actorId: string) {
    const previous = event.task ?? {};
    const allowed: Record<string, Array<unknown>> = {
      assign: [undefined, 'assigned', 'accepted'], accept: ['assigned'], attend: ['accepted'],
      resolve: ['attended'], verify: ['resolved'], reopen: ['resolved', 'verified'],
    };
    if (!allowed[action]?.includes(previous.state)) return 'LEDGER_TASK_TRANSITION_CONFLICT';
    if (action === 'accept' && previous.assigneeId !== actorId && !(previous.backupId === actorId && previous.acceptanceOverdueAt instanceof Date)) return 'LEDGER_TASK_ASSIGNEE_REQUIRED';
    if (action === 'attend' && previous.assigneeId !== actorId) return 'LEDGER_TASK_ASSIGNEE_REQUIRED';
    if (action === 'verify' && (typeof previous.resolverId !== 'string' || !previous.resolverId || previous.resolverId === actorId)) return 'LEDGER_TASK_INDEPENDENT_VERIFIER_REQUIRED';
    if (action === 'reopen' && (typeof previous.assigneeId !== 'string' || !previous.assigneeId)) return 'LEDGER_TASK_ASSIGNEE_REQUIRED';
    return null;
  }

  private taskCameraId(event: Pick<OperationsLedgerEventEntity, 'cameraId' | 'registryId'>): string | null {
    const value = event.registryId === undefined ? event.cameraId : event.registryId;
    return typeof value === 'string' && value.trim() && value === value.trim() ? value : null;
  }

  private applyTaskCameraFilter(filter: Record<string, unknown>, allowedCameraIds?: string[]) {
    if (Array.isArray(allowedCameraIds)) filter.$or = [{ registryId: { $in: allowedCameraIds } }, { registryId: { $exists: false }, cameraId: { $in: allowedCameraIds } }];
  }

  private async selectedTaskPolicy(tenantId: string, settings: OperationsLedgerSettingsEntity | null, event: OperationsLedgerEventEntity, workflowId: string | undefined, session?: ClientSession) {
    if (event.task?.workflowId !== undefined && (typeof event.task.workflowId !== 'string' || !event.task.workflowId.trim()))
      return { policy: undefined, workflow: null };
    if (!workflowId) return { policy: settings?.taskPolicy, workflow: null };
    if (!this.workflows) return { policy: undefined, workflow: null };
    const query = this.workflows.findOne({ tenantId, workflowId });
    const workflow = await (session ? query.session(session) : query).lean().exec();
    const cameraId = this.taskCameraId(event);
    if (!cameraId || !workflow || !workflow.cameraIds.includes(cameraId) || (event.task?.state && event.task.state !== 'verified' && event.task.policyRevision !== workflow.policy.revision)) return { policy: undefined, workflow: null };
    return { policy: workflow.policy, workflow };
  }

  async taskCapabilities(input: { tenantId: string; eventId: string; actorId: string; actorRole: string; allowedCameraIds: string[]; workflowId?: string }) {
    const filter: Record<string, unknown> = { tenantId: input.tenantId, id: input.eventId };
    this.applyTaskCameraFilter(filter, input.allowedCameraIds);
    const event = await this.eventModel.findOne(filter).lean().exec();
    if (!event) return null;
    const settings = await this.settingsModel.findOne({ tenantId: input.tenantId }).lean().exec();
    assertOperationsLedgerEnabled(settings as OperationsLedgerSettings | null, {});
    const frozen = typeof event.task?.workflowId === 'string' ? event.task.workflowId : undefined;
    if (event.task?.state && input.workflowId !== undefined && input.workflowId !== frozen) return { available: false, actions: [] };
    const workflowId = event.task?.state ? frozen : input.workflowId;
    const { policy } = await this.selectedTaskPolicy(input.tenantId, settings, event, workflowId);
    const actions = ['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen'] as const;
    if (actions.some(action => this.taskPolicyError(policy, action, input.actorRole) === 'LEDGER_TASK_POLICY_UNAVAILABLE'))
      return { available: false, actions: [] };
    return { available: true, policyRevision: policy!.revision, ...(workflowId ? { workflowId } : {}), actions: actions.filter(action =>
      !this.taskPolicyError(policy, action, input.actorRole) && !this.taskTransitionError(event, action, input.actorId)).map(action => ({
        action, evidenceRefs: Object.fromEntries(Object.entries(event.evidenceRefs ?? {}).filter(([key, value]) =>
          ['snapshotObjectId', 'clipObjectId', 'recordingId'].includes(key) && policy!.evidenceKinds[action].includes(key) && typeof value === 'string' && value)),
      })) };
  }

  async taskAction(input: {
    tenantId: string; eventId: string; commandId: string; expectedVersion: number;
    action: 'assign' | 'accept' | 'attend' | 'resolve' | 'verify' | 'reopen';
    actorId: string; actorRole: string; allowedCameraIds?: string[];
    assigneeId?: string; evidenceRefs?: Record<string, string>; workflowId?: string; expectedPolicyRevision?: string;
  }) {
    if (!input.commandId?.trim() || input.commandId.length > 200 || !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0 ||
        !['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen'].includes(input.action) || !input.actorId?.trim() || !input.actorRole?.trim()) {
      throw new BadRequestException('INVALID_LEDGER_TASK_COMMAND');
    }
    if (input.workflowId !== undefined && (input.action !== 'assign' || !input.workflowId.trim() || input.workflowId.length > 200)) throw new BadRequestException('INVALID_LEDGER_TASK_COMMAND');
    if (input.expectedPolicyRevision !== undefined && (typeof input.expectedPolicyRevision !== 'string' || !input.expectedPolicyRevision.trim() || input.expectedPolicyRevision.length > 200)) throw new BadRequestException('INVALID_LEDGER_TASK_COMMAND');
    await this.getSettingsOrThrow(input.tenantId);
    if (this.eventModel.db !== this.auditModel.db || this.eventModel.db !== this.settingsModel.db || this.eventModel.db !== this.outboxModel.db) throw new Error('ledger_models_require_same_mongo_connection');
    const digest = createHash('sha256').update(JSON.stringify({ action: input.action, eventId: input.eventId,
      actorId: input.actorId, actorRole: input.actorRole, expectedVersion: input.expectedVersion,
      assigneeId: input.assigneeId, evidenceRefs: input.evidenceRefs, ...(input.workflowId ? { workflowId: input.workflowId } : {}), ...(input.expectedPolicyRevision !== undefined ? { expectedPolicyRevision: input.expectedPolicyRevision } : {}) })).digest('hex');
    const filter: Record<string, unknown> = { tenantId: input.tenantId, id: input.eventId };
    this.applyTaskCameraFilter(filter, input.allowedCameraIds);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const session = await this.eventModel.db.startSession();
      try {
        return await session.withTransaction(async () => {
          const event = await this.eventModel.findOne(filter).session(session).lean().exec();
          if (!event) return null;
          if (!this.taskCameraId(event)) throw new ForbiddenException('LEDGER_TASK_POLICY_UNAVAILABLE');
          const settings = await this.settingsModel.findOne({ tenantId: input.tenantId }).session(session).lean().exec();
          assertOperationsLedgerEnabled(settings as OperationsLedgerSettings | null, {});
          const frozenWorkflow = typeof event.task?.workflowId === 'string' ? event.task.workflowId : undefined;
          if (event.task?.state && input.workflowId !== undefined && input.workflowId !== frozenWorkflow) throw new ConflictException('LEDGER_TASK_WORKFLOW_CONFLICT');
          const workflowId = event.task?.state ? frozenWorkflow : input.workflowId;
          const { policy, workflow } = await this.selectedTaskPolicy(input.tenantId, settings, event, workflowId, session);
          const policyError = this.taskPolicyError(policy, input.action, input.actorRole);
          if (policyError || !policy) throw new ForbiddenException(policyError ?? 'LEDGER_TASK_POLICY_UNAVAILABLE');
          const receipt = await this.auditModel.findOne({ tenantId: input.tenantId, commandId: input.commandId }).session(session).lean().exec();
          if (receipt) {
            if (receipt.commandDigest !== digest) throw new ConflictException('LEDGER_COMMAND_CONFLICT');
            return receipt.commandOutcome?.cameraId === event.cameraId ? receipt.commandOutcome : null;
          }
          if (event.version !== input.expectedVersion) throw new ConflictException('LEDGER_VERSION_CONFLICT');
          if (input.expectedPolicyRevision !== undefined && policy.revision !== input.expectedPolicyRevision) throw new ConflictException('LEDGER_TASK_POLICY_VERSION_CONFLICT');
          await this.touchActiveTenantFence(input.tenantId, session);
          const policyFence = workflowId && workflow
            ? await this.workflows.updateOne({ tenantId: input.tenantId, workflowId, 'policy.revision': policy.revision, cameraIds: this.taskCameraId(event) }, { $inc: { policyFence: 1 } }, { session })
            : await this.settingsModel.updateOne({ tenantId: input.tenantId, enabled: true, 'taskPolicy.revision': policy.revision }, { $inc: { taskPolicyFence: 1 } }, { session });
          if (policyFence.matchedCount !== 1) throw new ConflictException('LEDGER_TASK_POLICY_VERSION_CONFLICT');
          const previous = event.task ?? {};
          const transitionError = this.taskTransitionError(event, input.action, input.actorId);
          if (transitionError) {
            if (transitionError === 'LEDGER_TASK_TRANSITION_CONFLICT' || input.action === 'reopen') throw new ConflictException(transitionError);
            throw new ForbiddenException(transitionError);
          }
          if (input.action === 'assign' && !input.assigneeId?.trim()) throw new BadRequestException('LEDGER_TASK_ASSIGNEE_REQUIRED');
          if (input.action === 'assign' && !await this.staffAssigneesEligible(input.tenantId, [input.assigneeId!], this.taskCameraId(event)!, policy)) throw new ForbiddenException('LEDGER_TASK_ASSIGNEE_UNAVAILABLE');
          const refs = input.evidenceRefs ?? {};
          const entries = Object.entries(refs);
          if ((input.action === 'resolve' || input.action === 'verify') && entries.length === 0) throw new BadRequestException('LEDGER_TASK_EVIDENCE_REQUIRED');
          if (entries.some(([key, value]) => !policy.evidenceKinds[input.action].includes(key) || !['snapshotObjectId', 'clipObjectId', 'recordingId'].includes(key) || typeof value !== 'string' || !value || event.evidenceRefs?.[key as keyof typeof event.evidenceRefs] !== value)) {
            throw new BadRequestException('LEDGER_TASK_EVIDENCE_INVALID');
          }
          const now = new Date();
          const nextState = { assign: 'assigned', accept: 'accepted', attend: 'attended', resolve: 'resolved', verify: 'verified', reopen: 'assigned' }[input.action];
          const task: Record<string, unknown> = { ...previous, state: nextState };
          if (input.action === 'assign' || input.action === 'reopen') {
            const dueAt = new Date(now.getTime() + (policy.attendanceDueMs as number));
            if (!Number.isFinite(dueAt.getTime())) throw new BadRequestException('LEDGER_TASK_POLICY_INVALID');
            Object.assign(task, { assigneeId: input.action === 'assign' ? input.assigneeId : previous.assigneeId, assignedBy: input.actorId, policyRevision: policy.revision, ...(workflowId ? { workflowId } : {}), dueAt, cycleId: input.commandId, resolverId: undefined, overdueAt: undefined, acceptanceDueAt: undefined, nextAcceptanceCheckAt: undefined, acceptanceOverdueAt: undefined, acceptanceReminderMs: undefined, acceptanceReminderCount: undefined, ...this.acceptanceSchedule(policy, now) });
            for (const key of ['resolverId', 'overdueAt', 'acceptanceDueAt', 'nextAcceptanceCheckAt', 'acceptanceOverdueAt', 'acceptanceReminderMs', 'acceptanceReminderCount']) if (task[key] === undefined) delete task[key];
            delete task.primaryAssigneeId;
            if (input.action === 'assign' || task.backupId === task.assigneeId) delete task.backupId;
          }
          if (input.action === 'accept') { if (previous.assigneeId !== input.actorId) { task.primaryAssigneeId = previous.assigneeId; task.assigneeId = input.actorId; } delete task.nextAcceptanceCheckAt; }
          if (input.action === 'resolve') task.resolverId = input.actorId;
          const updated = await this.eventModel.findOneAndUpdate({ ...filter, version: input.expectedVersion },
            { $set: { task, i5Managed: true, lastUpdatedAt: now, lastUpdatedBy: input.actorId }, $inc: { version: 1 } }, { new: true, session }).lean().exec();
          if (!updated) throw new ConflictException('LEDGER_VERSION_CONFLICT');
          await this.auditModel.create([{ tenantId: input.tenantId, entityType: 'operations-ledger-task', entityId: input.eventId,
            action: `task.${input.action}`, actorId: input.actorId, actorRole: input.actorRole, createdAt: now,
            commandId: input.commandId, commandDigest: digest, commandOutcome: updated, evidenceRefs: refs }], { session });
          const idempotencyKey = `task-action:${createHash('sha256').update(JSON.stringify([input.tenantId, input.eventId, input.commandId])).digest('hex')}`;
          const eventType = 'operations.ledger.task.transition.v1';
          await this.outboxModel.create([{ id: idempotencyKey, tenantId: input.tenantId, eventId: input.eventId, eventType,
            sourceService: 'operations-ledger', direction: 'outbound', idempotencyKey, status: 'pending', attempts: 0, availableAt: now,
            envelope: { eventType, tenantId: input.tenantId, eventId: input.eventId, cameraId: event.cameraId, ...(event.registryId === undefined ? {} : { registryId: event.registryId }), sourceEventIds: event.sourceEventIds ?? [], ...(event.sourceKind==='generic_alert'?{sourceKind:'generic_alert'}:{}), action: input.action,
              commandId: input.commandId, actorId: input.actorId, taskCycleId: task.cycleId, taskVersion: updated.version,
              evidenceRefs: refs, occurredAt: now } }], { session });
          return updated;
        }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, maxCommitTimeMS: 10000 });
      } catch (error) {
        if ((error as { code?: number }).code !== 11000 || attempt === 2) throw error;
      } finally { await session.endSession(); }
    }
    throw new Error('ledger_command_retry_exhausted');
  }

  async listDueTenants(input: { afterTenantId?: string; limit: number }) {
    if (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 100 ||
        (input.afterTenantId !== undefined && (typeof input.afterTenantId !== 'string' || !input.afterTenantId.trim()))) {
      throw new BadRequestException('INVALID_LEDGER_DUE_BATCH');
    }
    const filter: Record<string, unknown> = { enabled: true };
    if (input.afterTenantId) filter.tenantId = { $gt: input.afterTenantId };
    const visitEnabled = process.env.OPERATIONS_MANUAL_VISITS_ENABLED === 'true' &&
      process.env.OPERATIONS_VISIT_FOLLOW_UP_QUALIFIED === 'true' && process.env.OPERATIONS_VISIT_CAMERA_BINDING_QUALIFIED === 'true';
    const rows = await this.settingsModel.aggregate([
      { $match: filter },
      { $lookup: { from: 'operations_task_workflows', let: { owner: '$tenantId' }, pipeline: [
        { $match: { $expr: { $eq: ['$tenantId', '$$owner'] } } }, { $limit: 1 }, { $project: { _id: 1 } },
      ], as: 'namedWorkflow' } },
      ...(visitEnabled ? [{ $lookup: { from: 'operations_visits', let: { owner: '$tenantId' }, pipeline: [
        { $match: { $expr: { $eq: ['$tenantId', '$$owner'] }, state: 'expected', cameraRegistryId: { $type: 'string', $ne: '' },
          'arrivalFollowUp.status': 'pending', 'arrivalFollowUp.deadlineAt': { $lte: new Date() } } },
        { $limit: 1 }, { $project: { _id: 1 } },
      ], as: 'dueVisit' } }] : []),
      { $set: { taskEligible: { $or: [
        { $regexMatch: { input: { $cond: [{ $eq: [{ $type: '$taskPolicy.revision' }, 'string'] }, '$taskPolicy.revision', ''] }, regex: /^(?=.{1,200}$).*\S.*$/ } },
        { $gt: [{ $size: '$namedWorkflow' }, 0] },
      ] }, visitEligible: visitEnabled ? { $gt: [{ $size: '$dueVisit' }, 0] } : false } },
      { $match: { $or: [{ taskEligible: true }, { visitEligible: true }] } },
      { $sort: { tenantId: 1 } }, { $limit: input.limit }, { $project: { _id: 0, tenantId: 1, taskEligible: 1, visitEligible: 1 } },
    ]).option({ maxTimeMS: 10000 }).exec();
    return rows.map(row => ({ tenantId: row.tenantId as string, taskEligible: row.taskEligible === true, visitEligible: row.visitEligible === true }));
  }

  async listRoleEscalations(input: { tenantId: string; roleId: string; allowedCameraIds: string[]; workflowId?: string }) {
    await this.getSettingsOrThrow(input.tenantId);
    if (!input.roleId?.trim() || !Array.isArray(input.allowedCameraIds)) throw new BadRequestException('INVALID_LEDGER_ROLE_QUEUE');
    if (!input.allowedCameraIds.length) return { items: [], hasMore: false };
    const rows = await this.escalationModel.aggregate([
      { $match: { tenantId: input.tenantId, channel: 'role', target: input.roleId, status: 'pending', ...(input.workflowId ? { workflowId: input.workflowId } : { workflowId: { $exists: false } }) } },
      { $lookup: { from: 'operations_ledger_events', let: { ledgerEventId: '$eventId' }, pipeline: [
        { $match: { tenantId: input.tenantId, cameraId: { $in: input.allowedCameraIds }, $expr: { $eq: ['$id', '$$ledgerEventId'] } } },
        { $limit: 1 },
      ], as: 'event' } },
      { $unwind: '$event' }, { $sort: { createdAt: 1, id: 1 } }, { $limit: 21 },
      { $project: { _id: 0, id: 1, event: 1, createdAt: 1 } },
    ]).option({ maxTimeMS: 5000 }).exec();
    return { items: rows.slice(0, 20), hasMore: rows.length > 20 };
  }

  async acknowledgeRoleEscalation(input: { tenantId: string; escalationId: string; eventId: string; roleId: string;
    actorId: string; commandId: string; expectedVersion: number; allowedCameraIds: string[] }) {
    if (!input.actorId?.trim() || !input.commandId?.trim() || !input.roleId?.trim() || !Array.isArray(input.allowedCameraIds) ||
        !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0) throw new BadRequestException('INVALID_LEDGER_ROLE_ACK');
    if (this.eventModel.db !== this.auditModel.db || this.eventModel.db !== this.escalationModel.db) throw new Error('ledger_models_require_same_mongo_connection');
    const filter: Record<string, unknown> = { tenantId: input.tenantId, id: input.eventId };
    this.applyAllowedCameraFilter(filter, input.allowedCameraIds);
    const digest = createHash('sha256').update(JSON.stringify({ action: 'role-escalation.ack', tenantId: input.tenantId,
      escalationId: input.escalationId, eventId: input.eventId, roleId: input.roleId, actorId: input.actorId, expectedVersion: input.expectedVersion })).digest('hex');
    const session = await this.eventModel.db.startSession();
    try { return await session.withTransaction(async () => {
      const event = await this.eventModel.findOne(filter).session(session).lean().exec();
      if (!event) return null;
      const receipt = await this.auditModel.findOne({ tenantId: input.tenantId, commandId: input.commandId }).session(session).lean().exec();
      if (receipt) { if (receipt.commandDigest !== digest) throw new ConflictException('LEDGER_COMMAND_CONFLICT'); return receipt.commandOutcome; }
      if (event.version !== input.expectedVersion) throw new ConflictException('LEDGER_VERSION_CONFLICT');
      await this.touchActiveTenantFence(input.tenantId, session);
      const fenced = await this.eventModel.findOneAndUpdate({ ...filter, version: input.expectedVersion },
        { $set: { i5Managed: true }, $inc: { version: 1 } }, { new: true, session }).lean().exec();
      if (!fenced) throw new ConflictException('LEDGER_VERSION_CONFLICT');
      const item = await this.escalationModel.findOneAndUpdate({ tenantId: input.tenantId, id: input.escalationId, eventId: input.eventId,
        channel: 'role', target: input.roleId, status: 'pending' }, { $set: { status: 'acknowledged' } }, { new: true, session }).lean().exec();
      if (!item) throw new ConflictException('LEDGER_ROLE_ACK_CONFLICT');
      const outcome = { id: item.id, eventId: input.eventId, status: 'acknowledged', version: fenced.version };
      await this.auditModel.create([{ tenantId: input.tenantId, entityType: 'operations-escalation', entityId: item.id,
        action: 'role-escalation.ack', actorId: input.actorId, actorRole: input.roleId, createdAt: new Date(), commandId: input.commandId,
        commandDigest: digest, commandOutcome: outcome }], { session });
      return outcome;
    }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, maxCommitTimeMS: 10000 }); }
    finally { await session.endSession(); }
  }

  private async escalationRoleActive(tenantId: string, roleId: string): Promise<boolean> {
    // This client is only allowed over explicitly enabled, CA-verified IAM TLS.
    if (process.env.IAM_SERVICE_TLS_ENABLED?.trim().toLowerCase() !== 'true' ||
        !process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE?.trim()) return false;
    let client: ReturnType<typeof createInternalTcpClient> | undefined;
    try {
      const token = readFileSync(process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE.trim(), 'utf8').trim();
      if (!token) return false;
      client = createInternalTcpClient({ hostEnvKeys: ['IAM_SERVICE_HOST'], portEnvKeys: ['IAM_SERVICE_PORT'],
        tlsEnabledEnvKeys: ['IAM_SERVICE_TLS_ENABLED'], defaultHost: 'iam-service', defaultPort: 7013 });
      const result = await firstValueFrom(client.send<{ activeRoleIds?: string[] }>({ cmd: 'iam.task-roles.resolve.v1' },
        { tenantId, internalToken: token, body: { mode: 'active', roleIds: [roleId] } }).pipe(timeout(5000)));
      return Array.isArray(result?.activeRoleIds) && result.activeRoleIds.includes(roleId);
    } catch { return false; }
    finally { client?.close(); }
  }

  private async staffAssigneesEligible(tenantId: string, ids: string[], registryId: string, policy: NonNullable<OperationsLedgerSettingsEntity['taskPolicy']>): Promise<boolean> {
    if (process.env.IAM_SERVICE_TLS_ENABLED?.trim().toLowerCase() !== 'true' || !process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE?.trim()) return false;
    let client: ReturnType<typeof createInternalTcpClient> | undefined;
    try {
      const internalToken = readFileSync(process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE.trim(), 'utf8').trim();
      const roles = policy.transitionRoles, roleIds = [...new Set([...(roles.accept ?? []), ...(roles.attend ?? []), ...(roles.resolve ?? [])])];
      if (!internalToken || !roleIds.length || roleIds.length > 16 || ids.length < 1 || ids.length > 2 || new Set(ids).size !== ids.length) return false;
      client = createInternalTcpClient({ hostEnvKeys: ['IAM_SERVICE_HOST'], portEnvKeys: ['IAM_SERVICE_PORT'], tlsEnabledEnvKeys: ['IAM_SERVICE_TLS_ENABLED'], defaultHost: 'iam-service', defaultPort: 7013 });
      const request = (cmd: string, body: Record<string, unknown>) => firstValueFrom(client!.send<unknown>({ cmd }, { tenantId, internalToken, body }).pipe(timeout(5000)));
      const enabled = StaffEnabledReadResultSchema.safeParse(await request('iam.staff-enabled.read.v1', { ids }));
      if (!enabled.success || !enabled.data.available) return false;
      const enabledItems = enabled.data.items;
      if (enabledItems.length !== ids.length || ids.some(id => !enabledItems.some(item => item.id === id && item.enabled))) return false;
      for (const principalId of ids) {
        const [membership, permissions] = await Promise.all([request('iam.task-roles.resolve.v1', { mode: 'membership', roleIds, principalId, cameraId: registryId }), request('iam.permissions.resolve', { principalType: 'user', principalId, context: { cameraId: registryId } })]);
        const matched = (membership as { matchedRoleIds?: unknown })?.matchedRoleIds, granted = (permissions as { data?: unknown })?.data;
        if (!Array.isArray(matched) || !Array.isArray(granted) || !granted.includes('operations.ledger.read') || !granted.includes('operations.events.review') ||
          ![roles.accept, roles.attend, roles.resolve].every(actionRoles => Array.isArray(actionRoles) && actionRoles.some(role => matched.includes(role)))) return false;
      }
      return true;
    } catch { return false; }
    finally { client?.close(); }
  }

  async runAcceptanceDueTasks(input: { tenantId: string; limit: number }) {
    if (!input.tenantId?.trim() || !Number.isInteger(input.limit) || input.limit < 1 || input.limit > 100) throw new BadRequestException('INVALID_LEDGER_DUE_BATCH');
    if (this.eventModel.db !== this.settingsModel.db || this.eventModel.db !== this.auditModel.db || this.eventModel.db !== this.outboxModel.db || this.workflows?.db !== this.eventModel.db) throw new Error('ledger_models_require_same_mongo_connection');
    const settings = await this.settingsModel.findOne({ tenantId: input.tenantId }).lean().exec();
    if (!settings?.enabled) return { scanned: 0, emitted: 0 };
    const now = new Date(), cursor = settings.taskAcceptanceCursor, version = settings.taskAcceptanceCursorVersion ?? 0;
    if (!Number.isSafeInteger(version) || version < 0 || cursor && (!(cursor.dueAt instanceof Date) || !(cursor.sweepAsOf instanceof Date) || !Number.isFinite(cursor.dueAt.getTime()) || !Number.isFinite(cursor.sweepAsOf.getTime()) || cursor.dueAt > cursor.sweepAsOf || typeof cursor.eventId !== 'string' || !cursor.eventId)) throw new Error('LEDGER_ACCEPTANCE_CURSOR_INVALID');
    const sweepAsOf = cursor?.sweepAsOf ?? now;
    const filter: Record<string, unknown> = { tenantId: input.tenantId, 'task.state': 'assigned', 'task.nextAcceptanceCheckAt': { $lte: sweepAsOf } };
    if (cursor) filter.$or = [{ 'task.nextAcceptanceCheckAt': { $gt: cursor.dueAt } }, { 'task.nextAcceptanceCheckAt': cursor.dueAt, id: { $gt: cursor.eventId } }];
    const due = await this.eventModel.find(filter).sort({ 'task.nextAcceptanceCheckAt': 1, id: 1 }).limit(input.limit).maxTimeMS(10000).lean().exec();
    if (!due.length && !cursor) return { scanned: 0, emitted: 0 };
    let emitted = 0, reconciliationPending = false;
    for (const candidate of due) {
      const task = candidate.task ?? {}, cycleId = task.cycleId, dueAt = task.acceptanceDueAt, next = task.nextAcceptanceCheckAt;
      if (typeof cycleId !== 'string' || !cycleId || typeof task.assigneeId !== 'string' || !task.assigneeId.trim() || (task.backupId !== undefined && (typeof task.backupId !== 'string' || !task.backupId.trim() || task.backupId === task.assigneeId)) || !(dueAt instanceof Date) || !(next instanceof Date) || !Number.isFinite(dueAt.getTime()) || !Number.isFinite(next.getTime())) { reconciliationPending = true; continue; }
      const session = await this.eventModel.db.startSession();
      try {
        const changed = await session.withTransaction(async () => {
          const current = await this.settingsModel.findOne({ tenantId: input.tenantId }).session(session).lean().exec();
          if (!current?.enabled) return false;
          const workflowId = typeof task.workflowId === 'string' ? task.workflowId : undefined;
          const { policy, workflow } = await this.selectedTaskPolicy(input.tenantId, current, candidate, workflowId, session);
          if (!policy || policy.revision !== task.policyRevision || !Number.isSafeInteger(policy.acceptanceDueMs) || policy.acceptanceDueMs! <= 0 || policy.acceptanceDueMs! > 86400000 || policy.reminderMs !== (task.acceptanceReminderMs === null ? undefined : task.acceptanceReminderMs)) return false;
          const overdue = task.acceptanceOverdueAt === undefined || task.acceptanceOverdueAt === null;
          if (!overdue && (!(task.acceptanceOverdueAt instanceof Date) || !Number.isFinite(task.acceptanceOverdueAt.getTime()) || !Number.isSafeInteger(policy.reminderMs) || policy.reminderMs! <= 0 || policy.reminderMs! > 86400000 || !Number.isSafeInteger(task.acceptanceReminderCount) || (task.acceptanceReminderCount as number) < 0 || (task.acceptanceReminderCount as number) >= Number.MAX_SAFE_INTEGER)) return false;
          await this.touchActiveTenantFence(input.tenantId, session);
          const fenced = workflowId && workflow ? await this.workflows.updateOne({ tenantId: input.tenantId, workflowId, 'policy.revision': policy.revision, cameraIds: this.taskCameraId(candidate) }, { $inc: { policyFence: 1 } }, { session }) :
            await this.settingsModel.updateOne({ tenantId: input.tenantId, enabled: true, 'taskPolicy.revision': policy.revision }, { $inc: { taskPolicyFence: 1 } }, { session });
          if (fenced.matchedCount !== 1) return false;
          const clockBefore = await readKernelClockSample();
          const transitionAt = new Date();
          if (transitionAt < dueAt) return false;
          const count = overdue ? 0 : (task.acceptanceReminderCount as number) + 1;
          const update: Record<string, unknown> = { ...(overdue ? { 'task.acceptanceOverdueAt': transitionAt } : { 'task.acceptanceReminderCount': count }), i5Managed: true };
          if (policy.reminderMs !== undefined) update['task.nextAcceptanceCheckAt'] = new Date(transitionAt.getTime() + policy.reminderMs);
          const event = await this.eventModel.findOneAndUpdate({ tenantId: input.tenantId, id: candidate.id, version: candidate.version, 'task.state': 'assigned', 'task.cycleId': cycleId, 'task.nextAcceptanceCheckAt': next },
            { $set: update, ...(policy.reminderMs === undefined ? { $unset: { 'task.nextAcceptanceCheckAt': 1 } } : {}), $inc: { version: 1 } }, { new: true, session }).lean().exec();
          if (!event) return false;
          const clockAfter = await readKernelClockSample();
          const clockProof = clockBefore && clockAfter && businessTransitionClockBound(clockBefore, clockAfter, transitionAt.getTime())
            ? { before: clockBefore, after: clockAfter } : undefined;
          const eventType = overdue ? 'operations.ledger.task.acceptance-overdue.v1' : 'operations.ledger.task.acceptance-reminder.v1';
          const idempotencyKey = `acceptance:${createHash('sha256').update(JSON.stringify([input.tenantId, event.id, cycleId, overdue ? 'overdue' : count])).digest('hex')}`;
          const actorId = 'operations-ledger-service';
          await this.auditModel.create([{ tenantId: input.tenantId, entityType: 'operations-ledger-task', entityId: event.id, action: overdue ? 'task.acceptance_overdue' : 'task.acceptance_reminder', actorId, actorRole: 'service', createdAt: transitionAt, commandId: idempotencyKey, commandDigest: idempotencyKey, commandOutcome: { eventId: event.id, taskCycleId: cycleId, version: event.version } }], { session });
          await this.outboxModel.create([{ id: idempotencyKey, tenantId: input.tenantId, eventId: event.id, eventType, sourceService: 'operations-ledger', direction: 'outbound', idempotencyKey, status: 'pending', attempts: 0, availableAt: transitionAt,
            envelope: { eventType, tenantId: input.tenantId, eventId: event.id, cameraId: event.cameraId, ...(event.registryId === undefined ? {} : { registryId: event.registryId }), sourceEventIds: event.sourceEventIds ?? [], ...(event.sourceKind==='generic_alert'?{sourceKind:'generic_alert'}:{}), taskCycleId: cycleId, taskVersion: event.version, taskPolicyRevision: policy.revision, acceptanceDueAt: dueAt, occurredAt: transitionAt, ...(clockProof ? { clockProof } : {}), assigneeId: task.assigneeId, ...(typeof task.backupId === 'string' ? { backupId: task.backupId } : {}) } }], { session });
          return true;
        }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, maxCommitTimeMS: 10000 });
        if (changed) emitted += 1; else reconciliationPending = true;
      } finally { await session.endSession(); }
    }
    const last = due[due.length - 1], lastDue = last?.task?.nextAcceptanceCheckAt;
    const nextCursor = due.length === input.limit && last && lastDue instanceof Date ? { dueAt: lastDue, eventId: last.id, sweepAsOf } : undefined;
    const cursorFilter = settings.taskAcceptanceCursorVersion === undefined ? { taskAcceptanceCursorVersion: { $exists: false } } : { taskAcceptanceCursorVersion: version };
    await this.withActiveTenantFence(input.tenantId, async session => {
      const updated = await this.settingsModel.updateOne({ tenantId: input.tenantId, enabled: true, ...cursorFilter }, { ...(nextCursor ? { $set: { taskAcceptanceCursor: nextCursor } } : { $unset: { taskAcceptanceCursor: 1 } }), $inc: { taskAcceptanceCursorVersion: 1 } }, { session });
      if (updated.matchedCount !== 1) throw new ConflictException('LEDGER_ACCEPTANCE_CURSOR_CONFLICT');
      return true;
    });
    return { scanned: due.length, emitted, ...(reconciliationPending ? { reconciliationPending: true } : {}) };
  }

  async runDueTasks(input: { tenantId: string; limit: number }) {
    if (!input.tenantId?.trim() || !Number.isInteger(input.limit) || input.limit < 1 || input.limit > 100) throw new BadRequestException('INVALID_LEDGER_DUE_BATCH');
    if (this.workflows && await this.workflows.exists({ tenantId: input.tenantId }).maxTimeMS(10000).exec()) return this.runMixedDueTasks(input);
    const validPolicy = (settings: OperationsLedgerSettingsEntity | null) => {
      const policy = settings?.taskPolicy;
      return settings?.enabled === true && typeof policy?.revision === 'string' && policy.revision.trim().length > 0 && policy.revision.length <= 200 &&
        Number.isSafeInteger(policy.attendanceDueMs) && policy.attendanceDueMs > 0 &&
        typeof policy.escalationRoleId === 'string' && policy.escalationRoleId.trim().length > 0 && policy.escalationRoleId.length <= 200 &&
        ['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen'].every(action =>
          Array.isArray(policy.transitionRoles?.[action]) && Array.isArray(policy.evidenceKinds?.[action]));
    };
    const settings = await this.settingsModel.findOne({ tenantId: input.tenantId }).lean().exec();
    if (!validPolicy(settings)) return { scanned: 0, emitted: 0, skipReason: 'task_policy_unavailable' };
    if (this.eventModel.db !== this.outboxModel.db || this.eventModel.db !== this.settingsModel.db || this.eventModel.db !== this.escalationModel.db) throw new Error('ledger_models_require_same_mongo_connection');
    const now = new Date();
    const dueFilter = { tenantId: input.tenantId, 'task.workflowId': { $exists: false }, 'task.state': { $in: ['assigned', 'accepted'] },
      'task.dueAt': { $lte: now }, 'task.overdueAt': null };
    const revision = settings!.taskPolicy!.revision;
    const due = await this.eventModel.find({ ...dueFilter, 'task.policyRevision': revision }).sort({ 'task.dueAt': 1, id: 1 }).limit(input.limit).lean().exec();
    const reconciliationPending = Boolean(await this.eventModel.exists({ ...dueFilter, 'task.policyRevision': { $ne: revision } }).maxTimeMS(10000).exec());
    if (due.length && !await this.escalationRoleActive(input.tenantId, settings!.taskPolicy!.escalationRoleId))
      return { scanned: due.length, emitted: 0, skipReason: 'escalation_role_unavailable', ...(reconciliationPending ? { reconciliationPending: true } : {}) };
    let emitted = 0;
    let policyChanged = false;
    for (const candidate of due) {
      const cycleId = candidate.task?.cycleId;
      if (typeof cycleId !== 'string' || !cycleId) continue;
      const idempotencyKey = `task-overdue:${createHash('sha256').update(JSON.stringify([candidate.id, cycleId])).digest('hex')}`;
      const session = await this.eventModel.db.startSession();
      try {
        const changed = await session.withTransaction(async () => {
          const current = await this.settingsModel.findOne({ tenantId: input.tenantId }).session(session).lean().exec();
          const revision = candidate.task?.policyRevision;
          if (!validPolicy(current) || typeof revision !== 'string' || current?.taskPolicy?.revision !== revision) return 'policy_changed';
          await this.touchActiveTenantFence(input.tenantId, session);
          const fence = await this.settingsModel.updateOne({ tenantId: input.tenantId, enabled: true, 'taskPolicy.revision': revision },
            { $inc: { taskPolicyFence: 1 } }, { session });
          if (fence.matchedCount !== 1) return 'policy_changed';
          const clockBefore = await readKernelClockSample();
          const transitionAt = new Date();
          if (!(candidate.task?.dueAt instanceof Date) || transitionAt < candidate.task.dueAt) return false;
          const event = await this.eventModel.findOneAndUpdate({ tenantId: input.tenantId, id: candidate.id, version: candidate.version,
            'task.workflowId': { $exists: false }, 'task.cycleId': cycleId, 'task.state': { $in: ['assigned', 'accepted'] }, 'task.dueAt': { $lte: now }, 'task.overdueAt': null },
          { $set: { 'task.overdueAt': transitionAt, i5Managed: true }, $inc: { version: 1 } }, { new: true, session }).lean().exec();
          if (!event) return false;
          const clockAfter = await readKernelClockSample();
          const clockProof = clockBefore && clockAfter && businessTransitionClockBound(clockBefore, clockAfter, transitionAt.getTime())
            ? { before: clockBefore, after: clockAfter } : undefined;
          await this.escalationModel.create([{ id: idempotencyKey, tenantId: input.tenantId, siteId: event.siteId,
            eventId: event.id, channel: 'role', target: current!.taskPolicy!.escalationRoleId,
            status: 'pending', reason: 'attendance_overdue', createdAt: transitionAt }], { session });
          const eventType = 'operations.ledger.action.overdue.v1';
          await this.outboxModel.create([{ id: idempotencyKey, tenantId: input.tenantId, eventId: event.id, eventType,
            sourceService: 'operations-ledger', direction: 'outbound', idempotencyKey, status: 'pending', attempts: 0, availableAt: transitionAt,
            envelope: { eventType, tenantId: input.tenantId, eventId: event.id, cameraId: event.cameraId, ...(event.registryId === undefined ? {} : { registryId: event.registryId }), sourceEventIds: event.sourceEventIds ?? [], ...(event.sourceKind==='generic_alert'?{sourceKind:'generic_alert'}:{}),
              taskCycleId: cycleId, taskVersion: event.version, taskPolicyRevision: revision, dueAt: event.task?.dueAt, occurredAt: transitionAt, ...(clockProof ? { clockProof } : {}),
              ...(typeof event.task?.assignedBy === 'string' ? { actorId: event.task.assignedBy } : {}) } }], { session });
          return true;
        }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, maxCommitTimeMS: 10000 });
        if (changed === true) emitted += 1;
        if (changed === 'policy_changed') policyChanged = true;
      } finally { await session.endSession(); }
    }
    return { scanned: due.length, emitted, ...(policyChanged ? { skipReason: 'policy_changed' } : {}),
      ...(reconciliationPending ? { reconciliationPending: true } : {}) };
  }

  private async runMixedDueTasks(input: { tenantId: string; limit: number }) {
    if (!input.tenantId?.trim() || !Number.isInteger(input.limit) || input.limit < 1 || input.limit > 100) throw new BadRequestException('INVALID_LEDGER_DUE_BATCH');
    const validPolicy = (settings: OperationsLedgerSettingsEntity | null) => {
      const policy = settings?.taskPolicy;
      return settings?.enabled === true && typeof policy?.revision === 'string' && policy.revision.trim().length > 0 && policy.revision.length <= 200 &&
        Number.isSafeInteger(policy.attendanceDueMs) && policy.attendanceDueMs > 0 &&
        typeof policy.escalationRoleId === 'string' && policy.escalationRoleId.trim().length > 0 && policy.escalationRoleId.length <= 200 &&
        ['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen'].every(action =>
          Array.isArray(policy.transitionRoles?.[action]) && Array.isArray(policy.evidenceKinds?.[action]));
    };
    const settings = await this.settingsModel.findOne({ tenantId: input.tenantId }).lean().exec();
    if (!settings?.enabled) return { scanned: 0, emitted: 0, skipReason: 'task_policy_unavailable' };
    if (this.eventModel.db !== this.outboxModel.db || this.eventModel.db !== this.settingsModel.db || this.eventModel.db !== this.escalationModel.db || this.workflows?.db !== this.eventModel.db) throw new Error('ledger_models_require_same_mongo_connection');
    const now = new Date();
    const dueFilter = { tenantId: input.tenantId, 'task.state': { $in: ['assigned', 'accepted'] },
      'task.dueAt': { $lte: now }, 'task.overdueAt': null };
    const cursor = settings.taskDueCursor;
    if (cursor && (!(cursor.dueAt instanceof Date) || !Number.isFinite(cursor.dueAt.getTime()) || !(cursor.sweepAsOf instanceof Date) || !Number.isFinite(cursor.sweepAsOf.getTime()) || cursor.dueAt > cursor.sweepAsOf || typeof cursor.eventId !== 'string' || !cursor.eventId))
      throw new Error('LEDGER_DUE_CURSOR_INVALID');
    const version = settings.taskDueCursorVersion ?? 0;
    if (!Number.isSafeInteger(version) || version < 0) throw new Error('LEDGER_DUE_CURSOR_INVALID');
    const sweepAsOf = cursor?.sweepAsOf ?? now;
    const pageFilter: Record<string, unknown> = { ...dueFilter, 'task.dueAt': { $lte: sweepAsOf } };
    if (cursor) pageFilter.$or = [ { 'task.dueAt': { $gt: cursor.dueAt } }, { 'task.dueAt': cursor.dueAt, id: { $gt: cursor.eventId } } ];
    // Examine every due row, including unresolved policies, so one bad workflow cannot pin the scan.
    const due = await this.eventModel.find(pageFilter).sort({ 'task.dueAt': 1, id: 1 }).limit(input.limit).maxTimeMS(10000).lean().exec();
    let reconciliationPending = false;
    let roleUnavailable = false;
    let emitted = 0;
    let policyChanged = false;
    for (const candidate of due) {
      const cycleId = candidate.task?.cycleId;
      if (typeof cycleId !== 'string' || !cycleId) { reconciliationPending = true; continue; }
      const workflowId = typeof candidate.task?.workflowId === 'string' ? candidate.task.workflowId : undefined;
      const candidatePolicy = await this.selectedTaskPolicy(input.tenantId, settings, candidate, workflowId);
      if (!candidatePolicy.policy || candidatePolicy.policy.revision !== candidate.task?.policyRevision || !validPolicy({ enabled: true, taskPolicy: candidatePolicy.policy } as OperationsLedgerSettingsEntity)) { reconciliationPending = true; continue; }
      if (!await this.escalationRoleActive(input.tenantId, candidatePolicy.policy.escalationRoleId)) { roleUnavailable = true; continue; }
      const idempotencyKey = `task-overdue:${createHash('sha256').update(JSON.stringify([candidate.id, cycleId])).digest('hex')}`;
      const session = await this.eventModel.db.startSession();
      try {
        const changed = await session.withTransaction(async () => {
          const current = await this.settingsModel.findOne({ tenantId: input.tenantId }).session(session).lean().exec();
          const revision = candidate.task?.policyRevision;
          if (!current?.enabled || typeof revision !== 'string') return 'policy_changed';
          const { policy: chosen, workflow } = await this.selectedTaskPolicy(input.tenantId, current, candidate, workflowId, session);
          if (!chosen || chosen.revision !== revision || !validPolicy({ enabled: true, taskPolicy: chosen } as OperationsLedgerSettingsEntity)) return 'policy_changed';
          await this.touchActiveTenantFence(input.tenantId, session);
          const fence = workflowId && workflow
            ? await this.workflows.updateOne({ tenantId: input.tenantId, workflowId, 'policy.revision': revision, cameraIds: this.taskCameraId(candidate) }, { $inc: { policyFence: 1 } }, { session })
            : await this.settingsModel.updateOne({ tenantId: input.tenantId, enabled: true, 'taskPolicy.revision': revision }, { $inc: { taskPolicyFence: 1 } }, { session });
          if (fence.matchedCount !== 1) return 'policy_changed';
          const clockBefore = await readKernelClockSample();
          const transitionAt = new Date();
          if (!(candidate.task?.dueAt instanceof Date) || transitionAt < candidate.task.dueAt) return false;
          const event = await this.eventModel.findOneAndUpdate({ tenantId: input.tenantId, id: candidate.id, cameraId: candidate.cameraId, version: candidate.version,
            ...(workflowId ? { 'task.workflowId': workflowId } : { 'task.workflowId': { $exists: false } }), 'task.cycleId': cycleId, 'task.state': { $in: ['assigned', 'accepted'] }, 'task.dueAt': { $lte: now }, 'task.overdueAt': null },
          { $set: { 'task.overdueAt': transitionAt, i5Managed: true }, $inc: { version: 1 } }, { new: true, session }).lean().exec();
          if (!event) return false;
          const clockAfter = await readKernelClockSample();
          const clockProof = clockBefore && clockAfter && businessTransitionClockBound(clockBefore, clockAfter, transitionAt.getTime())
            ? { before: clockBefore, after: clockAfter } : undefined;
          await this.escalationModel.create([{ id: idempotencyKey, tenantId: input.tenantId, siteId: event.siteId,
            eventId: event.id, channel: 'role', target: chosen.escalationRoleId, ...(workflowId ? { workflowId } : {}),
            status: 'pending', reason: 'attendance_overdue', createdAt: transitionAt }], { session });
          const eventType = 'operations.ledger.action.overdue.v1';
          await this.outboxModel.create([{ id: idempotencyKey, tenantId: input.tenantId, eventId: event.id, eventType,
            sourceService: 'operations-ledger', direction: 'outbound', idempotencyKey, status: 'pending', attempts: 0, availableAt: transitionAt,
            envelope: { eventType, tenantId: input.tenantId, eventId: event.id, cameraId: event.cameraId, ...(event.registryId === undefined ? {} : { registryId: event.registryId }), sourceEventIds: event.sourceEventIds ?? [], ...(event.sourceKind==='generic_alert'?{sourceKind:'generic_alert'}:{}),
              taskCycleId: cycleId, taskVersion: event.version, taskPolicyRevision: revision, dueAt: event.task?.dueAt, occurredAt: transitionAt, ...(clockProof ? { clockProof } : {}),
              ...(typeof event.task?.assignedBy === 'string' ? { actorId: event.task.assignedBy } : {}) } }], { session });
          return true;
        }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, maxCommitTimeMS: 10000 });
        if (changed === true) emitted += 1;
        if (changed === 'policy_changed') policyChanged = true;
      } finally { await session.endSession(); }
    }
    const last = due[due.length - 1];
    const next = due.length === input.limit && last && last.task?.dueAt instanceof Date && typeof last.id === 'string'
      ? { dueAt: last.task.dueAt, eventId: last.id, sweepAsOf } : undefined;
    const versionFilter = settings.taskDueCursorVersion === undefined
      ? { taskDueCursorVersion: { $exists: false } } : { taskDueCursorVersion: version };
    const cursorSession = await this.eventModel.db.startSession();
    let moved: { matchedCount: number };
    try {
      moved = await cursorSession.withTransaction(async () => {
        await this.touchActiveTenantFence(input.tenantId, cursorSession);
        return this.settingsModel.updateOne({ tenantId: input.tenantId, enabled: true, ...versionFilter },
          { ...(next ? { $set: { taskDueCursor: next } } : { $unset: { taskDueCursor: 1 } }), $inc: { taskDueCursorVersion: 1 } },
          { session: cursorSession, timestamps: false, maxTimeMS: 10000 }).exec();
      }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, maxCommitTimeMS: 10000 });
    } finally { await cursorSession.endSession(); }
    if (moved.matchedCount !== 1) return { scanned: due.length, emitted, skipReason: 'cursor_changed', ...(reconciliationPending ? { reconciliationPending: true } : {}) };
    return { scanned: due.length, emitted, ...(policyChanged ? { skipReason: 'policy_changed' } : roleUnavailable ? { skipReason: 'escalation_role_unavailable' } : {}),
      ...(reconciliationPending ? { reconciliationPending: true } : {}) };
  }

  async recordLprVisitDecision(input: LprVisitDecisionInput) {
    await this.getSettingsOrThrow(input.tenantId, input.siteId);
    const occurredAt = new Date(toIsoTimestamp(input.occurredAt));
    const idempotencyKey = `ops-ledger:${input.tenantId}:lpr-visit-decision:${input.actionId}`;
    const eventId = `op:${input.tenantId}:lpr-visit-decision:${input.actionId}`;
    const status = this.statusForLprVisitDecision(input.decision);
    const siteId = input.siteId?.trim() || 'unknown-site';
    const areaId = input.zoneId?.trim() || 'lpr-visit-decisions';
    const evidenceRefs = input.evidenceRefs ?? {};
    const event = {
      id: eventId,
      idempotencyKey,
      tenantId: input.tenantId,
      siteId,
      areaId,
      ruleId: 'lpr.visit_decision',
      rulePackId: 'selected_camera_identity_required' as OperationsRulePackId,
      title: `LPR visit decision: ${input.decisionLabel}`,
      plainLanguageIssue: `Operator recorded ${input.decisionLabel} for vehicle ${input.plateText}.`,
      limitation:
        'Manual LPR visit decision; durable vehicle policy is unchanged unless separately edited.',
      status,
      occurredAt,
      cameraId: input.cameraId,
      measurement: {
        identityStatus: input.decision === 'false_read' ? 'unmatched' : 'recognized',
        identityDisplayName: input.plateText,
        confidence: input.confidence,
      },
      evidenceHealth: computeOperationsEvidenceHealth({
        cameraOnline: true,
        streamStable: true,
        clipAvailable: Boolean(evidenceRefs.clipObjectId || evidenceRefs.recordingId),
        snapshotAvailable: Boolean(evidenceRefs.snapshotObjectId),
        calibrationMatched: true,
        aiWorkerCurrent: true,
        frameDark: false,
        frameBlurred: false,
        lensBlocked: false,
        cameraMovedAfterCalibration: false,
        warningPeriod: false,
        timestampDrift: false,
      }),
      evidenceRefs,
      financialBasisStatus: 'not_configured',
      sourceEventIds: [input.visitId],
      sourceEventType: input.sourceEventType ?? 'operations.ledger.decision_recorded.v1',
      observationIds: [],
      priority:
        input.decision === 'denied_entry' || input.decision === 'escalated' ? 'high' : 'medium',
      version: 1,
      incidentLocked: false,
      lastUpdatedAt: occurredAt,
      lastUpdatedBy: input.actorId,
      review: {
        decision: input.decision,
        decisionLabel: input.decisionLabel,
        reviewedBy: input.actorId,
        reviewedAt: occurredAt.toISOString(),
        note: input.reason,
        visitId: input.visitId,
        plateText: input.plateText,
        cameraId: input.cameraId,
        cameraName: input.cameraName,
        zoneId: input.zoneId,
        zoneName: input.zoneName,
        actorId: input.actorId,
        actorDisplayName: input.actorDisplayName,
        approval: input.approval,
      },
    };

    return this.withActiveTenantFence(input.tenantId, async session => {
      const inserted = await this.eventModel.updateOne(
        { tenantId: input.tenantId, idempotencyKey },
        { $setOnInsert: event },
        { upsert: true, session },
      );
      if (inserted.upsertedCount) {
        await this.auditModel.create([{
          tenantId: input.tenantId,
          entityType: 'operations-ledger-event',
          entityId: eventId,
          action: 'lpr.visit_decision',
          actorId: input.actorId,
          actorRole: input.actorDisplayName,
          note: input.reason,
          createdAt: occurredAt,
        }], { session });
      }
      return event;
    });
  }

  async listAreas(input: { tenantId: string; siteId?: string; allowedCameraIds?: string[] }) {
    await this.getSettingsOrThrow(input.tenantId, input.siteId);
    const filter = this.tenantSiteFilter(input);
    const areaIds = await this.resolveAllowedAreaIds(input);
    if (Array.isArray(areaIds)) filter.id = { $in: areaIds };
    return this.areaModel.find(filter).lean().exec();
  }

  async upsertArea(input: {
    tenantId: string;
    body: Record<string, unknown>;
    actorId: string;
    actorRole: string;
    requestId?: string;
    allowedCameraIds?: string[];
  }) {
    await this.getSettingsOrThrow(input.tenantId, String(input.body.siteId ?? ''));
    const siteId = String(input.body.siteId ?? '').trim();
    const areaId = String(input.body.id ?? '').trim();
    if (!siteId || !areaId) {
      throw new BadRequestException('Operations Ledger area id and siteId are required.');
    }
    const cameraIds = Array.isArray(input.body.cameraIds)
      ? input.body.cameraIds.map(String).filter(Boolean)
      : [];
    if (Array.isArray(input.allowedCameraIds)) {
      const allowed = new Set(input.allowedCameraIds);
      const deniedCamera = cameraIds.find((cameraId) => !allowed.has(cameraId));
      if (deniedCamera) {
        throw new ForbiddenException('Operations scope does not allow this area camera.');
      }
    }
    const now = new Date();
    const area = await this.areaModel
      .findOneAndUpdate(
        { tenantId: input.tenantId, id: areaId },
        {
          $set: {
            siteId,
            name: String(input.body.name ?? areaId),
            areaType: String(input.body.areaType ?? 'custom'),
            cameraIds,
            drawingRefs: Array.isArray(input.body.drawingRefs) ? input.body.drawingRefs : [],
            enabledRulePackIds: Array.isArray(input.body.enabledRulePackIds)
              ? input.body.enabledRulePackIds.map(String).filter(Boolean)
              : [],
            enabled: input.body.enabled !== false,
          },
        },
        { new: true, upsert: true },
      )
      .lean()
      .exec();

    await this.auditModel.create({
      tenantId: input.tenantId,
      entityType: 'operations-area',
      entityId: areaId,
      action: 'area.upsert',
      actorId: input.actorId,
      actorRole: input.actorRole,
      requestId: input.requestId,
      createdAt: now,
    });
    return area;
  }

  async listRules(input: {
    tenantId: string;
    siteId?: string;
    areaId?: string;
    allowedCameraIds?: string[];
  }) {
    await this.getSettingsOrThrow(input.tenantId, input.siteId);
    const filter = this.tenantSiteAreaFilter(input);
    const areaIds = await this.resolveAllowedAreaIds(input);
    if (Array.isArray(areaIds)) filter.areaId = { $in: areaIds };
    return this.ruleModel.find(filter).lean().exec();
  }

  async createRuleInstance(input: {
    tenantId: string;
    body: Record<string, unknown>;
    actorId: string;
    actorRole: string;
    requestId?: string;
    allowedCameraIds?: string[];
  }) {
    await this.getSettingsOrThrow(input.tenantId, String(input.body.siteId ?? ''));
    await this.assertAreaAllowed({
      tenantId: input.tenantId,
      siteId: String(input.body.siteId ?? ''),
      areaId: String(input.body.areaId ?? ''),
      allowedCameraIds: input.allowedCameraIds,
    });
    const now = new Date();
    const id = String(input.body.id ?? `rule:${input.tenantId}:${randomUUID()}`);
    const created = await this.ruleModel.create({
      id,
      tenantId: input.tenantId,
      siteId: String(input.body.siteId),
      areaId: String(input.body.areaId),
      rulePackId: String(input.body.rulePackId ?? input.body.ruleTemplateId),
      name: String(input.body.name ?? 'Operations rule'),
      enabled: Boolean(input.body.enabled ?? false),
      deployabilityStatus: String(input.body.deployabilityStatus ?? 'paused'),
      financialBasisStatus: String(input.body.financialBasisStatus ?? 'not_configured'),
      parameters:
        typeof input.body.parameters === 'object' && input.body.parameters !== null
          ? input.body.parameters
          : {},
      createdAt: now,
      updatedAt: now,
    });
    await this.auditModel.create({
      tenantId: input.tenantId,
      entityType: 'operations-rule',
      entityId: id,
      action: 'rule.create',
      actorId: input.actorId,
      actorRole: input.actorRole,
      requestId: input.requestId,
      createdAt: now,
    });
    return created;
  }

  async updateRuleInstance(input: {
    tenantId: string;
    ruleId: string;
    body: Record<string, unknown>;
    actorId: string;
    actorRole: string;
    requestId?: string;
    allowedCameraIds?: string[];
  }) {
    await this.getSettingsOrThrow(input.tenantId, String(input.body.siteId ?? ''));
    const now = new Date();
    const existingRule = await this.ruleModel
      .findOne({ tenantId: input.tenantId, id: input.ruleId })
      .lean()
      .exec();
    await this.assertAreaAllowed({
      tenantId: input.tenantId,
      siteId: String(existingRule?.siteId ?? input.body.siteId ?? ''),
      areaId: String(existingRule?.areaId ?? input.body.areaId ?? ''),
      allowedCameraIds: input.allowedCameraIds,
    });
    const update: Record<string, unknown> = { updatedAt: now };
    for (const key of [
      'name',
      'enabled',
      'deployabilityStatus',
      'financialBasisStatus',
      'parameters',
    ]) {
      if (key in input.body) update[key] = input.body[key];
    }
    const rule = await this.ruleModel
      .findOneAndUpdate(
        { tenantId: input.tenantId, id: input.ruleId },
        { $set: update },
        { new: true },
      )
      .lean()
      .exec();
    await this.auditModel.create({
      tenantId: input.tenantId,
      entityType: 'operations-rule',
      entityId: input.ruleId,
      action: 'rule.update',
      actorId: input.actorId,
      actorRole: input.actorRole,
      requestId: input.requestId,
      createdAt: now,
    });
    return rule;
  }

  private async visitBindingCurrent(tenantId:string,binding:VisitFollowUpBinding):Promise<boolean> {
    if(process.env.ALERTS_SERVICE_TLS_ENABLED?.trim().toLowerCase()!=='true')return false;
    let client:ReturnType<typeof createInternalTcpClient>|undefined;
    try{
      const file=process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim(),internalToken=(file?readFileSync(file,'utf8'):process.env.INTERNAL_SERVICE_TOKEN)?.trim();
      if(!internalToken)return false;
      client=createInternalTcpClient({hostEnvKeys:['ALERTS_SERVICE_HOST'],portEnvKeys:['ALERTS_SERVICE_PORT'],tlsEnabledEnvKeys:['ALERTS_SERVICE_TLS_ENABLED'],defaultHost:'alerts-service',defaultPort:7001});
      const raw=await firstValueFrom(client.send<unknown>({cmd:'alerts.visit-follow-up.binding.read.v1'},{tenantId,internalToken,binding}).pipe(timeout(5000)));
      const result=VisitFollowUpBindingResultSchema.safeParse(raw);
      return result.success&&!!result.data.data&&JSON.stringify(result.data.data)===JSON.stringify(binding);
    }catch{return false;}finally{client?.close();}
  }

  async readVisitFollowUpReceipt(tenantId:string,factId:string){
    if(process.env.OPERATIONS_VISIT_POLICY_LINK_QUALIFIED!=='true')return {data:null};
    const visits=this.eventModel.db.model<OperationsVisitEntity>(OperationsVisitEntity.name);
    if([this.outboxModel.db,this.auditModel.db].some(db=>db!==visits.db))throw new Error('ledger_models_require_same_mongo_connection');
    return this.withActiveTenantFence(tenantId,async session=>{
      const row=await this.outboxModel.findOne({tenantId,idempotencyKey:factId,sourceService:'operations-ledger',direction:'outbound',eventType:'operations.visit.arrival-deadline-missed.v1'}).session(session).lean().exec();
      if(!row||!row.envelope||typeof row.envelope!=='object')return {data:null};
      const envelope=row.envelope as Record<string,unknown>,binding=envelope.binding;
      const asTime=(value:unknown)=>value instanceof Date?value.getTime():typeof value==='string'||typeof value==='number'?new Date(value).getTime():NaN;
      const deadlineAt=asTime(envelope.deadlineAt),occurredAt=asTime(envelope.occurredAt);
      const parsed=VisitFollowUpReceiptSchema.safeParse({version:1,tenantId,factId,visitId:envelope.visitId,areaId:envelope.areaId,cycleId:envelope.cycleId,visitVersion:envelope.visitVersion,deadlineAt,occurredAt,clockProof:envelope.clockProof,binding});
      if(!parsed.success||row.eventId!==parsed.data.visitId||envelope.tenantId!==tenantId||envelope.eventType!==row.eventType||envelope.registryId!==parsed.data.binding.registryId||envelope.siteId!==parsed.data.binding.siteId)return {data:null};
      const clock=businessTransitionClockBound(parsed.data.clockProof.before,parsed.data.clockProof.after,occurredAt);
      if(!clock||clock.lowerAt<deadlineAt)return {data:null};
      const visit=await visits.findOne({tenantId,id:parsed.data.visitId,siteId:parsed.data.binding.siteId,areaId:parsed.data.areaId,cameraRegistryId:parsed.data.binding.registryId,version:{$gte:parsed.data.visitVersion},'arrivalFollowUp.cycleId':parsed.data.cycleId,'arrivalFollowUp.status':'missed','arrivalFollowUp.deadlineAt':new Date(deadlineAt),'arrivalFollowUp.missedAt':new Date(occurredAt)}).session(session).lean().exec();
      if(!visit||JSON.stringify(visit.arrivalFollowUp?.binding)!==JSON.stringify(parsed.data.binding))return {data:null};
      const audit=await this.auditModel.findOne({tenantId,entityType:'operations-visit',entityId:visit.id,commandId:factId,action:'visit.arrival_deadline_missed','commandOutcome.cycleId':parsed.data.cycleId,'commandOutcome.version':parsed.data.visitVersion}).session(session).lean().exec();
      return {data:audit?parsed.data:null};
    });
  }

  private async assertVisitArrivalIndex(visits: Model<OperationsVisitEntity>) {
    const indexes = await visits.collection.indexes();
    const key = { tenantId: 1, 'arrivalFollowUp.status': 1, 'arrivalFollowUp.deadlineAt': 1, id: 1 };
    if (!indexes.some(index => index.name === 'visit_arrival_followup_due_v1' && JSON.stringify(index.key) === JSON.stringify(key) &&
      !index.unique && !index.sparse && !index.partialFilterExpression && !index.collation && index.hidden !== true && index.expireAfterSeconds === undefined))
      throw new ServiceUnavailableException('VISIT_FOLLOW_UP_UNAVAILABLE');
  }

  private async recordMissedVisitArrival(tenantId: string, visit: OperationsVisitEntity, follow: { cycleId: string; deadlineAt: Date }, camera: string,
    occurredAt: Date, clockProof: { before: unknown; after: unknown }, session: ClientSession) {
    const eventType = 'operations.visit.arrival-deadline-missed.v1';
    const idempotencyKey = `visit-arrival:${createHash('sha256').update(JSON.stringify([tenantId, visit.id, follow.cycleId])).digest('hex')}`;
    await this.auditModel.create([{ tenantId, entityType: 'operations-visit', entityId: visit.id, action: 'visit.arrival_deadline_missed', actorId: 'operations-ledger-service', actorRole: 'service', commandId: idempotencyKey, commandDigest: idempotencyKey, commandOutcome: { visitId: visit.id, cycleId: follow.cycleId, version: visit.version }, createdAt: occurredAt }], { session });
    await this.outboxModel.create([{ id: idempotencyKey, tenantId, eventId: visit.id, eventType, sourceService: 'operations-ledger', direction: 'outbound', idempotencyKey, status: 'pending', attempts: 0, availableAt: occurredAt, envelope: { eventType, tenantId, siteId: visit.siteId, areaId: visit.areaId, visitId: visit.id, registryId: camera, cycleId: follow.cycleId, visitVersion: visit.version, deadlineAt: follow.deadlineAt, occurredAt, clockProof, ...(visit.arrivalFollowUp?.binding ? { binding: visit.arrivalFollowUp.binding } : {}) } }], { session });
  }

  async runDueVisitFollowUps(input: { tenantId: string; limit: number }) {
    if (process.env.OPERATIONS_VISIT_FOLLOW_UP_QUALIFIED !== 'true' || process.env.OPERATIONS_VISIT_CAMERA_BINDING_QUALIFIED !== 'true') return { scanned: 0, emitted: 0 };
    if (!input.tenantId?.trim() || !Number.isInteger(input.limit) || input.limit < 1 || input.limit > 100) throw new BadRequestException('INVALID_LEDGER_DUE_BATCH');
    const visits = this.eventModel.db.model<OperationsVisitEntity>(OperationsVisitEntity.name);
    if ([this.settingsModel.db, this.auditModel.db, this.outboxModel.db, this.mappingModel.db, this.areaModel.db].some(db => db !== visits.db)) throw new Error('ledger_models_require_same_mongo_connection');
    await this.assertVisitArrivalIndex(visits);
    const settings = await this.settingsModel.findOne({ tenantId: input.tenantId }).lean().exec();
    if (!settings?.enabled) return { scanned: 0, emitted: 0 };
    const cursor = settings.visitArrivalCursor, version = settings.visitArrivalCursorVersion ?? 0;
    if (!Number.isSafeInteger(version) || version < 0 || cursor && (!(cursor.dueAt instanceof Date) || !(cursor.sweepAsOf instanceof Date) || !Number.isFinite(cursor.dueAt.getTime()) || !Number.isFinite(cursor.sweepAsOf.getTime()) || cursor.dueAt > cursor.sweepAsOf || typeof cursor.visitId !== 'string' || !cursor.visitId)) throw new Error('VISIT_ARRIVAL_CURSOR_INVALID');
    const sweepAsOf = cursor?.sweepAsOf ?? new Date();
    const filter: Record<string, unknown> = { tenantId: input.tenantId, state: 'expected', 'arrivalFollowUp.status': 'pending', 'arrivalFollowUp.deadlineAt': { $lte: sweepAsOf } };
    if (cursor) filter.$or = [{ 'arrivalFollowUp.deadlineAt': { $gt: cursor.dueAt } }, { 'arrivalFollowUp.deadlineAt': cursor.dueAt, id: { $gt: cursor.visitId } }];
    const due = await visits.find(filter).sort({ 'arrivalFollowUp.deadlineAt': 1, id: 1 }).limit(input.limit).maxTimeMS(10000).lean().exec();
    if (!due.length && !cursor) return { scanned: 0, emitted: 0 };
    let emitted = 0;
    for (const candidate of due) {
      const follow = candidate.arrivalFollowUp, camera = candidate.cameraRegistryId;
      if (!follow || !(follow.deadlineAt instanceof Date) || !Number.isFinite(follow.deadlineAt.getTime()) || !follow.cycleId || !camera) continue;
      const changed = await this.withActiveTenantFence(input.tenantId, async session => {
        const current = await this.settingsModel.findOne({ tenantId: input.tenantId, enabled: true }).session(session).lean().exec();
        if (!current) return false;
        const area = await this.areaModel.collection.updateOne({ tenantId: input.tenantId, siteId: candidate.siteId, id: candidate.areaId, enabled: true }, { $inc: { visitScopeFence: 1 } }, { session });
        if (area.matchedCount !== 1) return false;
        const pinned = await this.mappingModel.collection.updateOne({ tenantId: input.tenantId, siteId: candidate.siteId, areaId: candidate.areaId, cameraId: camera, enabled: true }, { $inc: { visitScopeFence: 1 } }, { session });
        if (pinned.matchedCount !== 1) return false;
        const before = await readKernelClockSample(), occurredAt = new Date(), after = await readKernelClockSample();
        const bound = before && after && businessTransitionClockBound(before, after, occurredAt.getTime());
        if (!bound || bound.lowerAt < follow.deadlineAt.getTime()) return false;
        const visit = await visits.findOneAndUpdate({ tenantId: input.tenantId, id: candidate.id, siteId: candidate.siteId, areaId: candidate.areaId, cameraRegistryId: camera, state: 'expected', version: candidate.version, 'arrivalFollowUp.status': 'pending', 'arrivalFollowUp.cycleId': follow.cycleId, 'arrivalFollowUp.deadlineAt': follow.deadlineAt },
          { $set: { 'arrivalFollowUp.status': 'missed', 'arrivalFollowUp.missedAt': occurredAt, updatedAt: occurredAt }, $inc: { version: 1 } }, { new: true, session }).lean().exec();
        if (!visit) return false;
        await this.recordMissedVisitArrival(input.tenantId, visit, follow, camera, occurredAt, { before, after }, session);
        return true;
      });
      if (changed) emitted++;
    }
    const last = due[due.length - 1], lastDue = last?.arrivalFollowUp?.deadlineAt;
    const nextCursor = due.length === input.limit && last && lastDue instanceof Date ? { dueAt: lastDue, visitId: last.id, sweepAsOf } : undefined;
    const cursorFilter = settings.visitArrivalCursorVersion === undefined ? { visitArrivalCursorVersion: { $exists: false } } : { visitArrivalCursorVersion: version };
    await this.withActiveTenantFence(input.tenantId, async session => {
      const updated = await this.settingsModel.updateOne({ tenantId: input.tenantId, enabled: true, ...cursorFilter }, { ...(nextCursor ? { $set: { visitArrivalCursor: nextCursor } } : { $unset: { visitArrivalCursor: 1 } }), $inc: { visitArrivalCursorVersion: 1 } }, { session });
      if (updated.matchedCount !== 1) throw new ConflictException('VISIT_ARRIVAL_CURSOR_CONFLICT');
      return true;
    });
    return { scanned: due.length, emitted };
  }

  async visitChoices(input: { tenantId: string; siteId: string; allowedCameraIds: string[]; limit: number }) {
    if (process.env.OPERATIONS_MANUAL_VISITS_ENABLED !== 'true') throw new ServiceUnavailableException('MANUAL_VISITS_UNAVAILABLE');
    if (!Array.isArray(input.allowedCameraIds) || !input.allowedCameraIds.length) throw new ForbiddenException('Operations scope does not allow this area.');
    await this.getSettingsOrThrow(input.tenantId, input.siteId);
    const rows = await this.mappingModel.aggregate<{ _id: string; cameraIds: string[]; areas: Array<{ id: string; name: string }> }>([
      { $match: { tenantId: input.tenantId, siteId: input.siteId, enabled: true, cameraId: { $in: input.allowedCameraIds } } },
      { $group: { _id: '$areaId', cameraIds: { $addToSet: '$cameraId' } } },
      { $lookup: { from: this.areaModel.collection.name, let: { areaId: '$_id' }, pipeline: [
        { $match: { tenantId: input.tenantId, siteId: input.siteId, enabled: true, $expr: { $eq: ['$id', '$$areaId'] } } },
        { $project: { _id: 0, id: 1, name: 1 } }, { $limit: 2 },
      ], as: 'areas' } },
      { $match: { 'areas.0': { $exists: true } } }, { $sort: { _id: 1 } }, { $limit: input.limit + 1 },
    ]).option({ maxTimeMS: 5000 }).exec();
    if (rows.some(row => typeof row._id !== 'string' || !row._id.trim() || row._id !== row._id.trim() || row._id.length > 200 || row.areas.length !== 1 ||
      row.areas[0].id !== row._id || !Array.isArray(row.cameraIds) || row.cameraIds.some(id=>typeof id!=='string'||!input.allowedCameraIds.includes(id)) || typeof row.areas[0].name !== 'string' || !row.areas[0].name.trim() || row.areas[0].name.trim().length > 200))
      throw new ServiceUnavailableException('MANUAL_VISITS_UNAVAILABLE');
    let arrivalFollowUpAvailable = process.env.OPERATIONS_VISIT_CAMERA_BINDING_QUALIFIED === 'true' && process.env.OPERATIONS_VISIT_FOLLOW_UP_QUALIFIED === 'true';
    if (arrivalFollowUpAvailable) { try { await this.assertVisitArrivalIndex(this.eventModel.db.model<OperationsVisitEntity>(OperationsVisitEntity.name)); } catch { arrivalFollowUpAvailable = false; } }
    return { choices: rows.slice(0, input.limit).map(row => ({ siteId: input.siteId, areaId: row._id, label: row.areas[0].name.trim(), cameraIds:row.cameraIds.length>64?[]:[...row.cameraIds].sort() })),
      hasMore: rows.length > input.limit, cameraBindingAvailable:process.env.OPERATIONS_VISIT_CAMERA_BINDING_QUALIFIED==='true',
      ...(arrivalFollowUpAvailable ? { arrivalFollowUpAvailable: true } : {}) };
  }

  private async assertVisitArea(input: { tenantId: string; siteId: string; areaId: string; allowedCameraIds: string[] }, session?: ClientSession) {
    const area = this.areaModel.findOne({ tenantId: input.tenantId, siteId: input.siteId, id: input.areaId, enabled: true });
    const mapping = this.mappingModel.findOne({ tenantId: input.tenantId, siteId: input.siteId, areaId: input.areaId,
      cameraId: { $in: input.allowedCameraIds }, enabled: true });
    if (session) { area.session(session); mapping.session(session); }
    if (!await area.lean().exec() || !await mapping.lean().exec()) throw new ForbiddenException('Operations scope does not allow this area.');
  }

  private async visitAllowedCameras(input:{tenantId:string;siteId:string;areaId:string;allowedCameraIds:string[]},session?:ClientSession){
    const query=this.mappingModel.find({tenantId:input.tenantId,siteId:input.siteId,areaId:input.areaId,enabled:true,cameraId:{$in:input.allowedCameraIds}}).select({cameraId:1,_id:0}).limit(5001);
    if(session)query.session(session);const rows=await query.lean().exec();if(rows.length>5000)throw new ServiceUnavailableException('MANUAL_VISITS_UNAVAILABLE');return [...new Set(rows.map(row=>row.cameraId))];
  }

  async readGuestIdentityPolicy(tenantId: string) {
    const policies = this.eventModel.db.model<OperationsGuestIdentityPolicyEntity>(OperationsGuestIdentityPolicyEntity.name);
    const row = await policies.findOne({ tenantId }).lean().exec();
    if (!row) return { revision: 0, policy: null, retentionSemantics: 'original_expiry_per_identity' as const };
    return { revision: row.revision, policy: { enabled: row.enabled, purpose: row.purpose,
      allowedParticulars: row.allowedParticulars, retentionDays: row.retentionDays }, retentionSemantics: 'original_expiry_per_identity' as const };
  }

  async writeGuestIdentityPolicy(input: { tenantId: string; actorId: string; actorRole: string; commandId: string; expectedRevision: number;
    policy: { enabled: boolean; purpose: 'guest_visit'; allowedParticulars: Array<'displayName' | 'phone'>; retentionDays: number } }) {
    const policy = input.policy;
    if (!input.actorId || !input.commandId || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0 ||
      !policy || typeof policy.enabled !== 'boolean' || policy.purpose !== 'guest_visit' ||
      !Array.isArray(policy.allowedParticulars) || policy.allowedParticulars.some(value => value !== 'displayName' && value !== 'phone') ||
      new Set(policy.allowedParticulars).size !== policy.allowedParticulars.length ||
      !Number.isSafeInteger(policy.retentionDays) || policy.retentionDays < 1 || policy.retentionDays > 36500)
      throw new BadRequestException('GUEST_IDENTITY_POLICY_INVALID');
    const policies = this.eventModel.db.model<OperationsGuestIdentityPolicyEntity>(OperationsGuestIdentityPolicyEntity.name);
    let indexes: Awaited<ReturnType<typeof policies.collection.indexes>>;
    let auditIndexes: typeof indexes;
    try { indexes = await policies.collection.indexes(); auditIndexes = await this.auditModel.collection.indexes(); } catch { throw new ServiceUnavailableException('GUEST_IDENTITY_POLICY_UNAVAILABLE'); }
    if (!indexes.some(index => index.name === 'guest_identity_policy_tenant' && JSON.stringify(index.key) === JSON.stringify({ tenantId: 1 }) &&
      index.unique && !index.sparse && !index.partialFilterExpression && !index.collation && index.hidden !== true && index.expireAfterSeconds === undefined) ||
      !auditIndexes.some(index => JSON.stringify(index.key) === JSON.stringify({ tenantId: 1, commandId: 1 }) && index.unique &&
        JSON.stringify(index.partialFilterExpression) === JSON.stringify({ commandId: { $type: 'string' } }) && !index.sparse && !index.collation &&
        index.hidden !== true && index.expireAfterSeconds === undefined))
      throw new ServiceUnavailableException('GUEST_IDENTITY_POLICY_UNAVAILABLE');
    const digest = createHash('sha256').update(JSON.stringify({ action: 'guest-identity-policy.write', actorId: input.actorId,
      actorRole: input.actorRole, expectedRevision: input.expectedRevision, policy })).digest('hex');
    return this.withActiveTenantFence(input.tenantId, async session => {
      const receipt = await this.auditModel.findOne({ tenantId: input.tenantId, commandId: input.commandId }).session(session).lean().exec();
      if (receipt) { if (receipt.commandDigest !== digest) throw new ConflictException('LEDGER_COMMAND_CONFLICT'); return receipt.commandOutcome; }
      const prior = await policies.findOne({ tenantId: input.tenantId }).session(session).lean().exec();
      if ((prior?.revision ?? 0) !== input.expectedRevision) throw new ConflictException('GUEST_IDENTITY_POLICY_VERSION_CONFLICT');
      const revision = input.expectedRevision + 1;
      if (!Number.isSafeInteger(revision)) throw new ConflictException('GUEST_IDENTITY_POLICY_VERSION_CONFLICT');
      const now = new Date();
      if (prior) {
        const result = await policies.updateOne({ tenantId: input.tenantId, revision: input.expectedRevision },
          { $set: { ...policy, revision, updatedBy: input.actorId, updatedAt: now } }, { session });
        if (result.matchedCount !== 1) throw new ConflictException('GUEST_IDENTITY_POLICY_VERSION_CONFLICT');
      } else await policies.create([{ tenantId: input.tenantId, ...policy, revision, updatedBy: input.actorId, updatedAt: now }], { session });
      const outcome = { revision, policy, retentionSemantics: 'original_expiry_per_identity' as const };
      await this.auditModel.create([{ tenantId: input.tenantId, entityType: 'operations-guest-identity-policy', entityId: input.tenantId,
        action: 'guest-identity-policy.write', actorId: input.actorId, actorRole: input.actorRole, createdAt: now,
        commandId: input.commandId, commandDigest: digest, commandOutcome: outcome }], { session });
      return outcome;
    });
  }

  private async visitScope(input: { tenantId: string; siteId: string; areaId: string; allowedCameraIds: string[] }) {
    if (process.env.OPERATIONS_MANUAL_VISITS_ENABLED !== 'true') throw new ServiceUnavailableException('MANUAL_VISITS_UNAVAILABLE');
    if (!Array.isArray(input.allowedCameraIds) || !input.allowedCameraIds.length) throw new ForbiddenException('Operations scope does not allow this area.');
    await this.getSettingsOrThrow(input.tenantId, input.siteId);
    await this.assertVisitArea(input);
    const visits = this.eventModel.db.model<OperationsVisitEntity>(OperationsVisitEntity.name);
    if (this.auditModel.db !== visits.db) throw new ServiceUnavailableException('MANUAL_VISITS_UNAVAILABLE');
    let indexes: Awaited<ReturnType<typeof visits.collection.indexes>>;
    let auditIndexes: typeof indexes;
    try { indexes = await visits.collection.indexes(); auditIndexes = await this.auditModel.collection.indexes(); }
    catch { throw new ServiceUnavailableException('MANUAL_VISITS_UNAVAILABLE'); }
    const required = [
      { name: 'visit_tenant_id', key: { tenantId: 1, id: 1 }, unique: true },
      { name: 'visit_tenant_ref', key: { tenantId: 1, visitRef: 1 }, unique: true },
      { name: 'visit_scope_list', key: { tenantId: 1, siteId: 1, areaId: 1, id: 1 }, unique: false },
    ];
    if (!required.every(want => indexes.some(index => index.name === want.name && JSON.stringify(index.key) === JSON.stringify(want.key) &&
      Boolean(index.unique) === want.unique && !index.sparse && !index.partialFilterExpression && !index.collation &&
      index.hidden !== true && index.expireAfterSeconds === undefined)) ||
      !auditIndexes.some(index => JSON.stringify(index.key) === JSON.stringify({ tenantId: 1, commandId: 1 }) && index.unique &&
        JSON.stringify(index.partialFilterExpression) === JSON.stringify({ commandId: { $type: 'string' } }) && !index.sparse && !index.collation &&
        index.hidden !== true && index.expireAfterSeconds === undefined))
      throw new ServiceUnavailableException('MANUAL_VISITS_UNAVAILABLE');
    return visits;
  }

  async listVisits(input: { tenantId: string; siteId: string; areaId: string; allowedCameraIds: string[]; limit: number; afterId?: string }) {
    const visits = await this.visitScope(input);
    const cameras=await this.visitAllowedCameras(input);
    const rows=await visits.find({ tenantId: input.tenantId, siteId: input.siteId, areaId: input.areaId, ...(input.afterId === undefined ? {} : { id: { $gt: input.afterId } }), $or:[{cameraRegistryId:{$exists:false}},{cameraRegistryId:{$in:cameras}}] })
      .select({ _id: 0, id: 1, tenantId: 1, siteId: 1, areaId: 1, cameraRegistryId:1, visitRef: 1, hostRef: 1,
        expectedFrom: 1, expectedUntil: 1, arrivalFollowUp: 1, state: 1, version: 1, updatedAt: 1 })
      .sort({ id: 1 }).limit(input.limit).lean().exec();
    return rows.map(({arrivalFollowUp,...row})=>{
      if(!arrivalFollowUp)return row;
      const {binding,...visible}=arrivalFollowUp;
      return {...row,arrivalFollowUp:{...visible,...(binding?{responseSourceConfigured:true as const}:{})}};
    });
  }

  async listGuestIdentities(input: { tenantId: string; siteId: string; areaId: string; allowedCameraIds: string[]; limit: number; afterId?: string }) {
    const visits = await this.listVisits(input);
    const policies = this.eventModel.db.model<OperationsGuestIdentityPolicyEntity>(OperationsGuestIdentityPolicyEntity.name);
    const identities = this.eventModel.db.model<OperationsGuestIdentityEntity>(OperationsGuestIdentityEntity.name);
    let policyIndexes: Awaited<ReturnType<typeof policies.collection.indexes>>;
    let identityIndexes: typeof policyIndexes;
    try { policyIndexes = await policies.collection.indexes(); identityIndexes = await identities.collection.indexes(); }
    catch { throw new ServiceUnavailableException('GUEST_IDENTITY_UNAVAILABLE'); }
    const usable = (index: typeof policyIndexes[number]) => !index.sparse && !index.partialFilterExpression && !index.collation &&
      index.hidden !== true && index.expireAfterSeconds === undefined;
    if (!policyIndexes.some(index => index.name === 'guest_identity_policy_tenant' && JSON.stringify(index.key) === JSON.stringify({ tenantId: 1 }) && index.unique && usable(index)) ||
      !identityIndexes.some(index => index.name === 'guest_identity_tenant_visit' && JSON.stringify(index.key) === JSON.stringify({ tenantId: 1, visitId: 1 }) && index.unique && usable(index)))
      throw new ServiceUnavailableException('GUEST_IDENTITY_UNAVAILABLE');
    const policy = await policies.findOne({ tenantId: input.tenantId }).lean().exec();
    const visitsModel = this.eventModel.db.model<OperationsVisitEntity>(OperationsVisitEntity.name);
    const v2 = await visitsModel.find({ tenantId: input.tenantId, siteId: input.siteId, areaId: input.areaId,
      id: { $in: visits.map(visit => visit.id) }, guestIdentityVersion: 2 }).select({ _id: 0, id: 1, packagePresentAtArrival: 1 }).lean().exec();
    const v2Ids = new Set(v2.map(visit => visit.id));
    const packages = new Map(v2.map(visit => [visit.id, visit.packagePresentAtArrival]));
    const policyUsable = policy?.enabled === true && policy.purpose === 'guest_visit' && Number.isSafeInteger(policy.revision) && policy.revision > 0 &&
      Array.isArray(policy.allowedParticulars) && policy.allowedParticulars.every(value => value === 'displayName' || value === 'phone');
    const rows = policyUsable ? await identities.find({ tenantId: input.tenantId, siteId: input.siteId, areaId: input.areaId,
      visitId: { $in: [...v2Ids] }, expiresAt: { $gt: new Date() } }).lean().exec() : [];
    if (new Set(rows.map(row => row.visitId)).size !== rows.length) throw new ServiceUnavailableException('GUEST_IDENTITY_UNAVAILABLE');
    const byVisit = new Map(rows.map(row => [row.visitId, row]));
    let auditIndexes: Awaited<ReturnType<typeof policies.collection.indexes>>;
    try { auditIndexes = await this.auditModel.collection.indexes(); } catch { throw new ServiceUnavailableException('GUEST_IDENTITY_UNAVAILABLE'); }
    if (!auditIndexes.some(index => JSON.stringify(index.key) === JSON.stringify({ tenantId: 1, entityType: 1, entityId: 1, createdAt: -1 }) &&
      !index.sparse && !index.partialFilterExpression && !index.collation && index.hidden !== true && index.expireAfterSeconds === undefined))
      throw new ServiceUnavailableException('GUEST_IDENTITY_UNAVAILABLE');
    const timelines = new Map(await Promise.all([...v2Ids].map(async visitId => {
      const entries = await this.auditModel.find({ tenantId: input.tenantId, entityType: 'operations-visit', entityId: visitId,
        action: { $in: ['visit.create', 'visit.arrive', 'visit.admit', 'visit.deny', 'visit.depart'] } })
        .select({ _id: 0, action: 1, createdAt: 1 }).sort({ createdAt: -1 }).limit(20).lean().exec();
      return [visitId, entries.reverse().map(entry => ({ action: entry.action.slice(6), at: entry.createdAt.toISOString(), provenance: 'staff_confirmed' as const }))] as const;
    })));
    const fresh = await policies.findOne({ tenantId: input.tenantId }).lean().exec();
    if ((fresh?.revision ?? 0) !== (policy?.revision ?? 0)) throw new ServiceUnavailableException('GUEST_IDENTITY_POLICY_CHANGED');
    const current = new Set((await this.listVisits(input)).map(visit => visit.id));
    return visits.flatMap(visit => {
      const row = byVisit.get(visit.id);
      if (!current.has(visit.id) || !v2Ids.has(visit.id)) return [];
      const permitted = row && row.expiresAt instanceof Date && row.expiresAt.getTime() > Date.now() && policyUsable;
      const visible = permitted && row && policy ? { ...(policy.allowedParticulars.includes('displayName') ? { displayName: row.displayName } : {}),
        ...(row.phone && policy.allowedParticulars.includes('phone') ? { phone: row.phone } : {}) } : {};
      return [{ visitId: visit.id, visitRef: visit.visitRef, siteId: visit.siteId, areaId: visit.areaId, state: visit.state, version: visit.version,
        expectedFrom: new Date(visit.expectedFrom).toISOString(), expectedUntil: new Date(visit.expectedUntil).toISOString(), hostMode: 'current_staff' as const,
        ...(permitted && row ? { hostUserId: row.hostUserId } : {}), particulars: Object.keys(visible).length ? visible : null,
        retentionUntil: permitted && row ? row.expiresAt.toISOString() : null,
        ...(typeof packages.get(visit.id) === 'boolean' ? { packagePresentAtArrival: packages.get(visit.id) } : {}), timeline: timelines.get(visit.id) ?? [] }];
    });
  }

  async readVisitFollowUpBinding(input:{tenantId:string;siteId:string;areaId:string;visitId:string;allowedCameraIds:string[]}){
    const visits=await this.visitScope(input),cameras=await this.visitAllowedCameras(input);
    const visit=await visits.findOne({tenantId:input.tenantId,siteId:input.siteId,areaId:input.areaId,id:input.visitId,cameraRegistryId:{$in:cameras}}).lean().exec();
    return {data:visit?.arrivalFollowUp?.binding??null};
  }

  async writeVisit(input: { tenantId: string; siteId: string; areaId: string; allowedCameraIds: string[]; actorId: string; actorRole: string;
    commandId: string; expectedVersion: number; action: 'create' | 'arrive' | 'admit' | 'deny' | 'depart' | 'bind_camera';
    visitId?: string; visitRef?: string; hostRef?: string | null; expectedFrom?: string; expectedUntil?: string; cameraRegistryId?:string; arrivalFollowUp?: { deadlineAt: string; binding?: VisitFollowUpBinding };
    guestV2?: { displayName: string; phone?: string }; guestPackagePresentAtArrival?: boolean }) {
    const visits = await this.visitScope(input);
    if (input.guestPackagePresentAtArrival !== undefined && (input.action !== 'arrive' || typeof input.guestPackagePresentAtArrival !== 'boolean'))
      throw new BadRequestException('GUEST_ARRIVAL_INVALID');
    const digest = createHash('sha256').update(JSON.stringify({ tenantId: input.tenantId, siteId: input.siteId, areaId: input.areaId,
      actorId: input.actorId, actorRole: input.actorRole, expectedVersion: input.expectedVersion, action: input.action,
      visitId: input.visitId, visitRef: input.visitRef, hostRef: input.hostRef, expectedFrom: input.expectedFrom, expectedUntil: input.expectedUntil,
      ...(input.cameraRegistryId===undefined?{}:{cameraRegistryId:input.cameraRegistryId}), ...(input.arrivalFollowUp===undefined?{}:{arrivalFollowUp:input.arrivalFollowUp}),
      ...(input.guestV2 === undefined ? {} : { guestIdentityVersion: 2 }),
      ...(input.guestPackagePresentAtArrival === undefined ? {} : { guestPackagePresentAtArrival: input.guestPackagePresentAtArrival }) })).digest('hex');
    const identities = input.guestV2 ? this.eventModel.db.model<OperationsGuestIdentityEntity>(OperationsGuestIdentityEntity.name) : undefined;
    const policies = input.guestV2 ? this.eventModel.db.model<OperationsGuestIdentityPolicyEntity>(OperationsGuestIdentityPolicyEntity.name) : undefined;
    if (identities && policies) {
      let indexes: Awaited<ReturnType<typeof identities.collection.indexes>>; let policyIndexes: typeof indexes;
      try { indexes = await identities.collection.indexes(); policyIndexes = await policies.collection.indexes(); }
      catch { throw new ServiceUnavailableException('GUEST_IDENTITY_UNAVAILABLE'); }
      const usable = (index: typeof indexes[number]) => !index.sparse && !index.partialFilterExpression && !index.collation && index.hidden !== true;
      if (!indexes.some(i => i.name === 'guest_identity_tenant_visit' && JSON.stringify(i.key) === JSON.stringify({ tenantId: 1, visitId: 1 }) && i.unique && usable(i) && i.expireAfterSeconds === undefined) ||
        !indexes.some(i => i.name === 'guest_identity_expiry' && JSON.stringify(i.key) === JSON.stringify({ expiresAt: 1 }) && !i.unique && i.expireAfterSeconds === 0 && usable(i)) ||
        !policyIndexes.some(i => i.name === 'guest_identity_policy_tenant' && JSON.stringify(i.key) === JSON.stringify({ tenantId: 1 }) && i.unique && usable(i) && i.expireAfterSeconds === undefined))
        throw new ServiceUnavailableException('GUEST_IDENTITY_UNAVAILABLE');
    }
    return this.withActiveTenantFence(input.tenantId, async session => {
      await this.assertVisitArea(input, session);
      const cameras=await this.visitAllowedCameras(input,session);
      if(input.cameraRegistryId!==undefined&&!cameras.includes(input.cameraRegistryId))throw new ForbiddenException('Operations scope does not allow this camera.');
      const visible={$or:[{cameraRegistryId:{$exists:false}},{cameraRegistryId:{$in:cameras}}]};
      const pin=async(id:string)=>{const result=await this.mappingModel.collection.updateOne({tenantId:input.tenantId,siteId:input.siteId,areaId:input.areaId,cameraId:id,enabled:true},{$inc:{visitScopeFence:1}},{session});if(result.matchedCount!==1)throw new ForbiddenException('Operations scope does not allow this camera.');};
      const receipt = await this.auditModel.findOne({ tenantId: input.tenantId, commandId: input.commandId }).session(session).lean().exec();
      let guestPolicy: OperationsGuestIdentityPolicyEntity | null = null;
      if (input.guestV2 && identities && policies) {
        if (input.action !== 'create' || input.hostRef != null) throw new BadRequestException('GUEST_IDENTITY_INVALID');
        guestPolicy = await policies.findOne({ tenantId: input.tenantId }).session(session).lean().exec();
        if (!guestPolicy?.enabled || guestPolicy.purpose !== 'guest_visit' || !Number.isSafeInteger(guestPolicy.revision) || guestPolicy.revision < 1 ||
          !Number.isSafeInteger(guestPolicy.retentionDays) || guestPolicy.retentionDays < 1 || guestPolicy.retentionDays > 36500 ||
          !Array.isArray(guestPolicy.allowedParticulars) || !guestPolicy.allowedParticulars.includes('displayName') ||
          (input.guestV2.phone !== undefined && !guestPolicy.allowedParticulars.includes('phone')))
          throw new ServiceUnavailableException('GUEST_IDENTITY_CONFIGURE_FIRST');
        const pinPolicy = await policies.collection.updateOne({ tenantId: input.tenantId, revision: guestPolicy.revision, enabled: true }, { $inc: { admissionFence: 1 } }, { session });
        if (pinPolicy.matchedCount !== 1) throw new ServiceUnavailableException('GUEST_IDENTITY_CONFIGURE_FIRST');
      }
      if (receipt) {
        if (receipt.commandDigest !== digest) throw new ConflictException('LEDGER_COMMAND_CONFLICT');
        const existing=await visits.findOne({tenantId:input.tenantId,siteId:input.siteId,areaId:input.areaId,id:receipt.entityId,...visible}).session(session).lean().exec();
        if(!existing)throw new ForbiddenException('Operations scope does not allow this visit.');
        if (input.guestV2 && identities && guestPolicy) {
          const identity = await identities.findOne({ tenantId: input.tenantId, visitId: existing.id, siteId: input.siteId, areaId: input.areaId,
            hostUserId: input.actorId, expiresAt: { $gt: new Date() } }).session(session).lean().exec();
          if (!identity || identity.displayName !== input.guestV2.displayName || identity.phone !== input.guestV2.phone)
            throw new ConflictException('LEDGER_COMMAND_CONFLICT');
        }
        if(existing.cameraRegistryId)await pin(existing.cameraRegistryId);
        return receipt.commandOutcome;
      }
      if (input.action === 'create' && input.hostRef != null)
        throw new ServiceUnavailableException('VISIT_HOST_IDENTITY_UNAVAILABLE');
      if(input.cameraRegistryId!==undefined&&process.env.OPERATIONS_VISIT_CAMERA_BINDING_QUALIFIED!=='true')throw new ServiceUnavailableException('VISIT_CAMERA_BINDING_UNAVAILABLE');
      if(input.arrivalFollowUp && (input.action !== 'create' || !input.cameraRegistryId || process.env.OPERATIONS_VISIT_FOLLOW_UP_QUALIFIED !== 'true')) throw new ServiceUnavailableException('VISIT_FOLLOW_UP_UNAVAILABLE');
      if(input.arrivalFollowUp && (!Number.isFinite(Date.parse(input.arrivalFollowUp.deadlineAt)) || Date.parse(input.arrivalFollowUp.deadlineAt) <= Date.now())) throw new BadRequestException('INVALID_VISIT_FOLLOW_UP_DEADLINE');
      if(input.arrivalFollowUp) await this.assertVisitArrivalIndex(visits);
      if(input.arrivalFollowUp?.binding && (process.env.OPERATIONS_VISIT_POLICY_LINK_QUALIFIED !== 'true' || input.arrivalFollowUp.binding.siteId !== input.siteId || input.arrivalFollowUp.binding.registryId !== input.cameraRegistryId || !await this.visitBindingCurrent(input.tenantId,input.arrivalFollowUp.binding))) throw new ServiceUnavailableException('VISIT_FOLLOW_UP_BINDING_UNAVAILABLE');
      if(input.action!=='create'){const existing=await visits.findOne({tenantId:input.tenantId,siteId:input.siteId,areaId:input.areaId,id:input.visitId,...visible}).session(session).lean().exec();
        if(!existing)throw new ConflictException('VISIT_TRANSITION_CONFLICT');if(existing.cameraRegistryId)await pin(existing.cameraRegistryId);
        if(input.action==='bind_camera' && existing.arrivalFollowUp) throw new ConflictException('VISIT_FOLLOW_UP_CAMERA_FIXED');}
      if(input.cameraRegistryId!==undefined)await pin(input.cameraRegistryId);
      const now = new Date();
      let result: OperationsVisitEntity | null;
      if (input.action === 'create') {
        try {
          const created = await visits.create([{ id: `visit:${randomUUID()}`, tenantId: input.tenantId, siteId: input.siteId, areaId: input.areaId,
            visitRef: input.visitRef, hostRef: input.hostRef, ...(input.guestV2 ? { guestIdentityVersion: 2 } : {}), ...(input.cameraRegistryId===undefined?{}:{cameraRegistryId:input.cameraRegistryId}), expectedFrom: new Date(input.expectedFrom!), expectedUntil: new Date(input.expectedUntil!),
            ...(input.arrivalFollowUp ? { arrivalFollowUp: { deadlineAt: new Date(input.arrivalFollowUp.deadlineAt), status: 'pending', cycleId: input.commandId, ...(input.arrivalFollowUp.binding ? { binding: input.arrivalFollowUp.binding } : {}) } } : {}),
            state: 'expected', version: 1, updatedAt: now }], { session });
          result = created[0].toObject();
          if (input.guestV2 && identities && guestPolicy) {
            await identities.create([{ tenantId: input.tenantId, visitId: result.id, siteId: input.siteId, areaId: input.areaId,
              hostUserId: input.actorId, ...input.guestV2, purpose: 'guest_visit', policyRevision: guestPolicy.revision,
              createdAt: now, expiresAt: new Date(now.getTime() + guestPolicy.retentionDays * 86400000) }], { session });
          }
        } catch (error) {
          const duplicate = error as { code?: number; keyPattern?: Record<string, unknown> } | null;
          const keys = duplicate?.keyPattern;
          if (duplicate?.code === 11000 && keys && Object.keys(keys).length === 2 && keys.tenantId === 1 && keys.visitRef === 1)
            throw new ConflictException('VISIT_REFERENCE_CONFLICT');
          throw error;
        }
      } else {
        const allowed = { arrive: 'expected', admit: 'arrived', deny: 'arrived', depart: 'admitted', bind_camera:'expected' } as const;
        const next = { arrive: 'arrived', admit: 'admitted', deny: 'denied', depart: 'departed', bind_camera:'expected' } as const;
        const filter: Record<string, unknown> = { tenantId: input.tenantId, siteId: input.siteId, areaId: input.areaId,
          id: input.visitId, version: input.expectedVersion, state: allowed[input.action], ...visible };
        if (input.action === 'admit') { filter.expectedFrom = { $lte: now }; filter.expectedUntil = { $gte: now }; }
        if (input.action === 'arrive') {
          const current = await visits.findOne(filter).session(session).lean().exec();
          if (!current || input.guestPackagePresentAtArrival !== undefined && current.guestIdentityVersion !== 2) throw new ConflictException('VISIT_TRANSITION_CONFLICT');
          if (input.guestPackagePresentAtArrival !== undefined) filter.guestIdentityVersion = 2;
          const follow = current.arrivalFollowUp;
          let late: { before: unknown; after: unknown; occurredAt: Date } | undefined;
          let followUpdate: Record<string, unknown> = {};
          if (follow?.status === 'pending') {
            if (!current.cameraRegistryId || !(follow.deadlineAt instanceof Date) || !Number.isFinite(follow.deadlineAt.getTime()) || !follow.cycleId) throw new ServiceUnavailableException('VISIT_FOLLOW_UP_UNAVAILABLE');
            const before = await readKernelClockSample(), occurredAt = new Date(), after = await readKernelClockSample();
            const bound = before && after && businessTransitionClockBound(before, after, occurredAt.getTime());
            if (!bound || bound.lowerAt < follow.deadlineAt.getTime() && bound.upperAt >= follow.deadlineAt.getTime()) throw new ServiceUnavailableException('VISIT_FOLLOW_UP_CLOCK_UNAVAILABLE');
            filter['arrivalFollowUp.status'] = 'pending'; filter['arrivalFollowUp.cycleId'] = follow.cycleId; filter['arrivalFollowUp.deadlineAt'] = follow.deadlineAt;
            if (bound.upperAt < follow.deadlineAt.getTime()) followUpdate = { 'arrivalFollowUp.status': 'fulfilled' };
            else { late = { before, after, occurredAt }; followUpdate = { 'arrivalFollowUp.status': 'missed', 'arrivalFollowUp.missedAt': occurredAt }; }
          }
          result = await visits.findOneAndUpdate(filter, { $set: { state: 'arrived', updatedAt: now, ...followUpdate,
            ...(input.guestPackagePresentAtArrival === undefined ? {} : { packagePresentAtArrival: input.guestPackagePresentAtArrival }) }, $inc: { version: 1 } }, { new: true, session }).lean().exec();
          if (result && late && follow && current.cameraRegistryId) await this.recordMissedVisitArrival(input.tenantId, result, follow, current.cameraRegistryId, late.occurredAt, { before: late.before, after: late.after }, session);
        } else result = await visits.findOneAndUpdate(filter, { $set: { state: next[input.action], updatedAt: now, ...(input.action==='bind_camera'?{cameraRegistryId:input.cameraRegistryId}: {}) }, $inc: { version: 1 } },
          { new: true, session }).lean().exec();
        if (!result) throw new ConflictException('VISIT_TRANSITION_CONFLICT');
      }
      const outcome = { id: result.id, state: result.state, version: result.version };
      await this.auditModel.create([{ tenantId: input.tenantId, entityType: 'operations-visit', entityId: result.id,
        action: `visit.${input.action}`, actorId: input.actorId, actorRole: input.actorRole, commandId: input.commandId,
        commandDigest: digest, commandOutcome: outcome, createdAt: now }], { session });
      return outcome;
    });
  }

  async listContexts(input: {
    tenantId: string;
    siteId?: string;
    areaId?: string;
    allowedCameraIds?: string[];
  }) {
    await this.getSettingsOrThrow(input.tenantId, input.siteId);
    const filter = this.tenantSiteFilter(input);
    if (input.areaId) filter.areaIds = input.areaId;
    const areaIds = await this.resolveAllowedAreaIds(input);
    if (Array.isArray(areaIds)) filter.areaIds = { $in: areaIds };
    return this.contextModel.find(filter).sort({ startsAt: -1 }).lean().exec();
  }

  async createContext(input: {
    tenantId: string;
    body: Record<string, unknown>;
    actorId: string;
    actorRole: string;
    requestId?: string;
    allowedCameraIds?: string[];
  }) {
    await this.getSettingsOrThrow(input.tenantId, String(input.body.siteId ?? ''));
    const requestedAreaIds = Array.isArray(input.body.areaIds)
      ? input.body.areaIds.map(String)
      : [];
    await this.assertAllAreasAllowed({
      tenantId: input.tenantId,
      siteId: String(input.body.siteId ?? ''),
      areaIds: requestedAreaIds,
      allowedCameraIds: input.allowedCameraIds,
    });
    const now = new Date();
    const id = String(input.body.id ?? `ctx:${input.tenantId}:${randomUUID()}`);
    const context = await this.contextModel.create({
      id,
      tenantId: input.tenantId,
      ...input.body,
      startsAt: new Date(String(input.body.startsAt)),
      endsAt: new Date(String(input.body.endsAt)),
      version: 1,
    });
    await this.auditModel.create({
      tenantId: input.tenantId,
      entityType: 'operations-context',
      entityId: id,
      action: 'context.create',
      actorId: input.actorId,
      actorRole: input.actorRole,
      requestId: input.requestId,
      createdAt: now,
    });
    return context;
  }

  async updateContext(input: {
    tenantId: string;
    contextId: string;
    body: Record<string, unknown>;
    actorId: string;
    actorRole: string;
    requestId?: string;
    allowedCameraIds?: string[];
  }) {
    await this.getSettingsOrThrow(input.tenantId, String(input.body.siteId ?? ''));
    const now = new Date();
    const existingContext = await this.contextModel
      .findOne({ tenantId: input.tenantId, id: input.contextId })
      .lean()
      .exec();
    const nextAreaIds = Array.isArray(input.body.areaIds)
      ? input.body.areaIds.map(String)
      : Array.isArray(existingContext?.areaIds)
        ? existingContext.areaIds.map(String)
        : [];
    await this.assertAllAreasAllowed({
      tenantId: input.tenantId,
      siteId: String(existingContext?.siteId ?? input.body.siteId ?? ''),
      areaIds: nextAreaIds,
      allowedCameraIds: input.allowedCameraIds,
    });
    const context = await this.contextModel
      .findOneAndUpdate(
        { tenantId: input.tenantId, id: input.contextId },
        {
          $set: {
            ...input.body,
            startsAt: new Date(String(input.body.startsAt)),
            endsAt: new Date(String(input.body.endsAt)),
          },
          $inc: { version: 1 },
        },
        { new: true },
      )
      .lean()
      .exec();
    await this.auditModel.create({
      tenantId: input.tenantId,
      entityType: 'operations-context',
      entityId: input.contextId,
      action: 'context.update',
      actorId: input.actorId,
      actorRole: input.actorRole,
      requestId: input.requestId,
      createdAt: now,
    });
    return context;
  }

  async listCameraCapabilities(input: {
    tenantId: string;
    siteId?: string;
    allowedCameraIds?: string[];
  }) {
    await this.getSettingsOrThrow(input.tenantId, input.siteId);
    const filter = this.tenantSiteFilter(input);
    this.applyAllowedCameraFilter(filter, input.allowedCameraIds);
    return this.capabilityModel.find(filter).lean().exec();
  }

  async listEvidenceHealth(input: {
    tenantId: string;
    siteId?: string;
    areaId?: string;
    allowedCameraIds?: string[];
  }) {
    await this.getSettingsOrThrow(input.tenantId, input.siteId);
    const filter = this.tenantSiteFilter(input);
    this.applyAllowedCameraFilter(filter, input.allowedCameraIds);
    const capabilities = await this.capabilityModel.find(filter).lean().exec();
    return capabilities.map((capability) => ({
      id: capability.id,
      tenantId: capability.tenantId,
      siteId: capability.siteId,
      cameraId: capability.cameraId,
      evidenceHealth: capability.evidenceHealth,
      updatedAt: capability.updatedAt,
    }));
  }

  async updateCameraCapability(input: {
    tenantId: string;
    cameraId: string;
    body: Record<string, unknown>;
    actorId: string;
    actorRole: string;
    requestId?: string;
    allowedCameraIds?: string[];
  }) {
    await this.getSettingsOrThrow(input.tenantId, String(input.body.siteId ?? ''));
    const now = new Date();
    const filter: Record<string, unknown> = {
      tenantId: input.tenantId,
      cameraId: input.cameraId,
    };
    if (Array.isArray(input.allowedCameraIds) && !input.allowedCameraIds.includes(input.cameraId)) {
      throw new ForbiddenException('Operations scope does not allow this camera.');
    }
    const capability = await this.capabilityModel
      .findOneAndUpdate(
        filter,
        {
          $set: {
            ...input.body,
            updatedAt: now,
          },
          $setOnInsert: {
            id: `cap:${input.tenantId}:${input.cameraId}`,
            tenantId: input.tenantId,
            cameraId: input.cameraId,
            evidenceHealth: {
              status: 'warning',
              reasons: [],
              message: 'Evidence health has not been audited yet.',
            },
            usedByRuleIds: [],
          },
        },
        { new: true, upsert: true },
      )
      .lean()
      .exec();
    await this.auditModel.create({
      tenantId: input.tenantId,
      entityType: 'operations-camera-capability',
      entityId: input.cameraId,
      action: 'camera_capability.update',
      actorId: input.actorId,
      actorRole: input.actorRole,
      requestId: input.requestId,
      createdAt: now,
    });
    return capability;
  }

  async listAreaCameraMappings(input: {
    tenantId: string;
    siteId?: string;
    areaId?: string;
    allowedCameraIds?: string[];
  }) {
    await this.getSettingsOrThrow(input.tenantId, input.siteId);
    const filter = this.tenantSiteAreaFilter(input);
    this.applyAllowedCameraFilter(filter, input.allowedCameraIds);
    return this.mappingModel.find(filter).lean().exec();
  }

  async getReportData(input: {
    tenantId: string;
    siteId?: string;
    areaId?: string;
    allowedCameraIds?: string[];
    section?: string;
    from?: string;
    to?: string;
    cursor?: string;
    limit?: number;
  }) {
    await this.getSettingsOrThrow(input.tenantId, input.siteId);
    if (input.section === 'alerts_triage') return this.alertsTriageReports.read(input);
    if (input.section) throw new BadRequestException('UNSUPPORTED_OPERATIONS_REPORT_SECTION');
    return this.listEvents({
      tenantId: input.tenantId,
      siteId: input.siteId,
      areaId: input.areaId,
      limit: '250',
      allowedCameraIds: input.allowedCameraIds,
    });
  }

  async createReport(input: {
    tenantId: string;
    body: {
      siteId: string;
      from: string;
      to: string;
      areaIds?: string[];
      sections: string[];
      delivery?: Record<string, unknown>;
    };
    actorId: string;
    actorRole: string;
    requestId?: string;
    allowedCameraIds?: string[];
  }) {
    await this.getSettingsOrThrow(input.tenantId, input.body.siteId);
    if (!Array.isArray(input.body.sections) || input.body.sections.some(section => typeof section !== 'string')) {
      throw new BadRequestException('OPERATIONS_REPORT_SECTIONS_REQUIRED');
    }
    if (input.body.areaIds?.length) {
      await this.assertAllAreasAllowed({
        tenantId: input.tenantId,
        siteId: input.body.siteId,
        areaIds: input.body.areaIds,
        allowedCameraIds: input.allowedCameraIds,
      });
    }
    let events = await this.listEvents({
      tenantId: input.tenantId,
      siteId: input.body.siteId,
      from: input.body.from,
      to: input.body.to,
      limit: '250',
      allowedCameraIds: input.allowedCameraIds,
    });
    const reportAreaIds = new Set(input.body.areaIds ?? []);
    if (reportAreaIds.size > 0) {
      events = events.filter((event) => reportAreaIds.has(String(event.areaId)));
    }
    const openEvents = events.filter((event) => event.status === 'open');
    const weakEvidence = events.filter(
      (event) => String(event.evidenceHealth?.status ?? '') === 'weak',
    );
    const billingPending = events.filter(
      (event) => String(event.financialBasisStatus ?? '') === 'not_configured',
    );
    const now = new Date();
    const alertsTriage = input.body.sections.includes('alerts_triage')
      ? await this.alertsTriageReports.read({
          tenantId: input.tenantId, siteId: input.body.siteId,
          from: input.body.from, to: input.body.to, areaIds: input.body.areaIds,
          allowedCameraIds: input.allowedCameraIds, limit: 1,
        }) : undefined;
    const report = await this.reportModel.create({
      id: `ops-report:${input.tenantId}:${randomUUID()}`,
      tenantId: input.tenantId,
      siteId: input.body.siteId,
      module: 'operations_ledger',
      from: new Date(input.body.from),
      to: new Date(input.body.to),
      areaIds: input.body.areaIds ?? [],
      sections: input.body.sections,
      delivery: input.body.delivery ?? {},
      scopedCameraIds: input.allowedCameraIds,
      preview: {
        totalExceptions: events.length,
        openExceptions: openEvents.length,
        resolvedExceptions: events.filter((event) => event.status === 'resolved').length,
        weakEvidence: weakEvidence.length,
        billingPending: billingPending.length,
        amountStatus: billingPending.length > 0 ? 'not_configured' : 'configured_or_not_applicable',
        ...(alertsTriage ? { alertsTriage: {
          ...alertsTriage.summary, window: alertsTriage.window,
          generatedAt: alertsTriage.generatedAt, projectionFreshness: alertsTriage.projectionFreshness,
        } } : {}),
      },
      status: 'preview_ready',
      createdBy: input.actorId,
      createdAt: now,
    });
    await this.auditModel.create({
      tenantId: input.tenantId,
      entityType: 'operations-report',
      entityId: report.id,
      action: 'report.create',
      actorId: input.actorId,
      actorRole: input.actorRole,
      requestId: input.requestId,
      createdAt: now,
    });
    return report;
  }

  async getReport(input: { tenantId: string; reportId: string; allowedCameraIds?: string[] }) {
    await this.getSettingsOrThrow(input.tenantId);
    const filter: Record<string, unknown> = {
      tenantId: input.tenantId,
      id: input.reportId,
    };
    const report = await this.reportModel.findOne(filter).lean().exec();
    if (!Array.isArray(input.allowedCameraIds)) {
      return report;
    }
    if (!report) {
      return report;
    }
    const scopedCameraIds = Array.isArray(report.scopedCameraIds)
      ? report.scopedCameraIds.map(String)
      : [];
    const allowed = new Set(input.allowedCameraIds);
    if (
      scopedCameraIds.length === 0 ||
      scopedCameraIds.some((cameraId) => !allowed.has(cameraId))
    ) {
      throw new ForbiddenException('Operations scope does not allow this report.');
    }
    return report;
  }

  async assertFinancialBasisAllowsAmount(input: {
    tenantId: string;
    siteId: string;
    ruleId: string;
  }) {
    const basis = await this.financialBasisModel
      .findOne({
        tenantId: input.tenantId,
        siteId: input.siteId,
        ruleId: input.ruleId,
      })
      .lean()
      .exec();
    if (!basis || basis.status === 'not_configured' || basis.basisType === 'none') {
      throw new ForbiddenException('Financial basis is not configured for this operations rule.');
    }
    return basis;
  }

  async storeObservation(input: Partial<OperationsObservationEntity> & { tenantId: string }) {
    await this.getSettingsOrThrow(input.tenantId, input.siteId);
    return this.observationModel.create(input);
  }

  async evaluateAnalyticsEvents(events: Array<Record<string, unknown>>) {
    void this.calibrationSyncModel;
    void this.evidenceHealthSnapshotModel;
    void this.escalationModel;
    void this.retentionPolicyModel;
    void this.identityEnableRequestModel;
    if (events.length === 0) return { inserted: 0 };
    const acceptedContracts = new WeakMap<object, OperationsLedgerEventContractEnvelope>();
    const normalizedEvents = events.map((event) => {
      const normalized = this.normalizeAnalyticsLedgerEvent(event);
      const accepted = normalizeOperationsLedgerEventContract(event);
      if (accepted) acceptedContracts.set(normalized, accepted);
      return normalized;
    });
    const tenantIds = Array.from(
      new Set(normalizedEvents.map((event) => String(event.tenantId ?? '')).filter(Boolean)),
    );
    let inserted = 0;
    let deadLettered = 0;

    for (const tenantId of tenantIds) {
      try {
        const settings = await this.settingsModel.findOne({ tenantId }).lean().exec();
        if (!settings?.enabled) continue;

        const tenantEvents = await this.filterUnprocessedEvents(
          tenantId,
          normalizedEvents.filter((event) => event.tenantId === tenantId),
        );
        if (tenantEvents.length === 0) continue;
        const areas = await this.areaModel.find({ tenantId, enabled: true }).lean().exec();
        const rules = await this.ruleModel.find({ tenantId, enabled: true }).lean().exec();
        const contexts = await this.contextModel.find({ tenantId, enabled: true }).lean().exec();
        const contextInputs = this.toRuleEngineContexts(contexts as OperationsContextEntity[]);
        const output: Record<string, unknown>[] = [];
        const observations: Array<{ filter: Record<string, unknown>; document: Record<string, unknown> }> = [];
        const acceptedForOutput: Array<{ contract: OperationsLedgerEventContractEnvelope; digest: string }> = [];

        for (const event of tenantEvents) {
          const correlation = this.resolveAnalyticsCalibrationCorrelation(
            event,
            areas as OperationsAreaEntity[],
          );
          if (!correlation.accepted) {
            deadLettered += await this.deadLetterEvents(
              tenantId,
              [event],
              new Error(correlation.reason),
            );
            continue;
          }
          const {
            area,
            cameraId,
            registryId,
            calibrationVersion,
            topologyCursor,
            lineId,
            polygonId,
          } = correlation;
          const observedAt = new Date(Number(event.ts ?? Date.now()));
          const source = this.buildEventSource(tenantId, event);
          const eventEvidenceRefs =
            typeof event.evidenceRefs === 'object' && event.evidenceRefs !== null
              ? (event.evidenceRefs as Record<string, unknown>)
              : {};
          const observedOccupancy =
            typeof event.occupancy === 'number'
              ? event.occupancy
              : typeof event.count === 'number'
                ? event.count
                : undefined;
          const evidenceHealth = computeOperationsEvidenceHealth({
            cameraOnline: true,
            streamStable: true,
            clipAvailable: Boolean(
              event.recordingUrl ||
                event.alertRecordingUrl ||
                eventEvidenceRefs.clipObjectId ||
                eventEvidenceRefs.recordingId,
            ),
            snapshotAvailable: Boolean(event.snapshotUrl || eventEvidenceRefs.snapshotObjectId),
            calibrationMatched: true,
            aiWorkerCurrent: true,
            frameDark: false,
            frameBlurred: false,
            lensBlocked: false,
            cameraMovedAfterCalibration: false,
            warningPeriod: false,
            timestampDrift: false,
          });
          const observationIdempotencyKey = `${source.idempotencyKey}:observation:${lineId ?? polygonId ?? cameraId}`;
          const observationId = `obs:${observationIdempotencyKey}`;

          const accepted = acceptedContracts.get(event);
          const acceptedSourceId = accepted && typeof accepted.sourceEventId === 'string' && accepted.sourceEventId.trim() === accepted.sourceEventId && accepted.sourceEventId.length > 0 ? accepted.sourceEventId : undefined;
          const acceptedDigest = accepted && acceptedSourceId ? ruleEpisodeHash(accepted) : undefined;
          if (accepted && acceptedDigest) acceptedForOutput.push({contract:accepted,digest:acceptedDigest});
          observations.push({filter:{ tenantId, idempotencyKey: observationIdempotencyKey },document:{
                id: observationId,
                tenantId,
                siteId: String(event.siteId ?? ''),
                cameraId,
                observedAt,
                observationType: lineId
                  ? 'line_crossing'
                  : polygonId
                    ? 'occupancy'
                    : 'tracking_count',
                registryId,
                lineId,
                polygonId,
                calibrationVersion,
                topologyCursor,
                measurement: {
                  count: typeof event.count === 'number' ? event.count : undefined,
                  countIn: Number(event.countIn ?? 0),
                  countOut: Number(event.countOut ?? 0),
                  occupancy: observedOccupancy,
                },
                evidenceRefs: eventEvidenceRefs,
                sourceEventId: typeof event.eventId === 'string' ? event.eventId : undefined,
                sourceStreamName: source.sourceStreamName,
                sourceMessageId: source.sourceMessageId,
                idempotencyKey: observationIdempotencyKey,
                ...(acceptedSourceId && acceptedDigest ? {i5AcceptedSource:{version:1,tenantId,registryId,siteId:String(event.siteId ?? area.siteId),
                  sourceEventId:acceptedSourceId,acceptedEventId:accepted!.eventId,envelopeDigest:acceptedDigest}} : {}),
              }});

          const evaluated = evaluateOperationsRules({
            event: {
              tenantId,
              siteId: String(event.siteId ?? area.siteId),
              areaId: area.id,
              cameraId,
              registryId,
              calibrationVersion,
              occurredAt: observedAt.toISOString(),
              lineId,
              polygonId,
              countIn: Number(event.countIn ?? 0),
              countOut: Number(event.countOut ?? 0),
              occupancy: observedOccupancy,
            },
            rules: this.toRuleEngineRules(rules as OperationsRuleEntity[], area.id),
            contexts: contextInputs,
          });

          for (const result of evaluated) {
            const eventIdempotencyKey = `${source.idempotencyKey}:event:${result.ruleId}`;
            const ledgerEventId = `op:${tenantId}:${result.ruleId}:${event.eventId ?? event.sourceEventId ?? event.ts}`;
            const materialization = acceptedSourceId && acceptedDigest ? { version:1,tenantId,registryId,siteId:String(event.siteId ?? area.siteId),
              ledgerEventId,materializationIdempotencyKey:eventIdempotencyKey,sourceEventId:acceptedSourceId,acceptedEventId:accepted!.eventId,
              observationIds:[observationId],ledgerRuleId:result.ruleId,envelopeDigest:acceptedDigest } : undefined;
            const evidenceNeedsReview =
              result.status === 'open' && evidenceHealth.status === 'weak';
            output.push({
              id: ledgerEventId,
              idempotencyKey: eventIdempotencyKey,
              tenantId,
              siteId: String(event.siteId ?? area.siteId),
              areaId: area.id,
              ruleId: result.ruleId,
              rulePackId: result.rulePackId,
              title: result.title,
              plainLanguageIssue: result.plainLanguageIssue,
              limitation: result.limitation,
              status: evidenceNeedsReview ? 'reviewing' : result.status,
              occurredAt: observedAt,
              cameraId,
              registryId,
              lineId,
              polygonId,
              calibrationVersion,
              topologyCursor,
              measurement: {
                count: event.count,
                countIn: event.countIn,
                countOut: event.countOut,
                occupancy: observedOccupancy,
              },
              evidenceHealth,
              evidenceRefs: eventEvidenceRefs,
              financialBasisStatus: result.financialBasisStatus,
              sourceEventIds: [...new Set([String(event.eventId ?? event.sourceEventId ?? event.ts), ...(acceptedSourceId ? [acceptedSourceId] : [])])],
              observationIds: [observationId],
              ...(materialization ? {i5Materialization:{...materialization,digest:ruleEpisodeHash(materialization)}} : {}),
              sourceStreamName: source.sourceStreamName,
              sourceMessageId: source.sourceMessageId,
              review: evidenceNeedsReview
                ? {
                    note: 'Evidence needs review before this exception is acted on.',
                    evidenceNeedsReview: true,
                  }
                : {},
            });
          }
        }

        if (output.length > 0 || observations.length > 0) {
          const result = await this.withActiveTenantFence(tenantId, async session => {
            if(this.observationModel.db!==this.eventModel.db||this.outboxModel.db!==this.eventModel.db)throw new Error('ledger_models_require_same_mongo_connection');
            const admitted=new Set<string>();
            for(const accepted of acceptedForOutput){
              const rows=await this.outboxModel.find({tenantId,eventId:accepted.contract.eventId,status:'processing',
                $or:[{direction:'inbound'},{direction:{$exists:false}}]}).limit(2).session(session).lean().exec();
              const marker=rows[0]?.i5AcceptedSource;
              if(rows.length===1&&ruleEpisodeHash(rows[0].envelope)===accepted.digest&&marker?.version===1&&marker.sourceEventId===accepted.contract.sourceEventId&&marker.envelopeDigest===accepted.digest)admitted.add(accepted.digest);
            }
            const retainedObservations=new Set<string>();
            for(const observation of observations){
              const source=i5AcceptedSourceSchema.safeParse(observation.document.i5AcceptedSource);
              const document={...observation.document};
              if(!source.success||!admitted.has(source.data.envelopeDigest))delete document.i5AcceptedSource;
              await this.observationModel.updateOne(observation.filter,{$setOnInsert:document},{upsert:true,session});
              const stored=await this.observationModel.findOne(observation.filter).session(session).lean().exec();
              if(stored?.i5AcceptedSource&&document.i5AcceptedSource&&!isDeepStrictEqual(stored.i5AcceptedSource,document.i5AcceptedSource))throw new Error('ledger_observation_provenance_conflict');
              if(document.i5AcceptedSource&&isDeepStrictEqual(stored?.i5AcceptedSource,document.i5AcceptedSource)&&typeof stored?.id==='string')retainedObservations.add(stored.id);
            }
            if(!output.length)return {upsertedCount:0};
            const written=await this.eventModel.bulkWrite(
            output.map((event) => ({
              updateOne: {
                filter: {
                  tenantId: event.tenantId,
                  idempotencyKey: event.idempotencyKey,
                },
                update: { $setOnInsert: (()=>{
                  const materialization=i5MaterializationSchema.safeParse(event.i5Materialization);
                  if(materialization.success&&admitted.has(materialization.data.envelopeDigest)&&materialization.data.observationIds.every(id=>retainedObservations.has(id)))return event;
                  const {i5Materialization:_discard,...legacy}=event;
                  if(materialization.success)legacy.sourceEventIds=[materialization.data.acceptedEventId];
                  return legacy;
                })() },
                upsert: true,
              },
            })),
            { ordered: false, session });
            for(const candidate of output){
              const proof=i5MaterializationSchema.safeParse(candidate.i5Materialization);
              if(!proof.success||!admitted.has(proof.data.envelopeDigest)||!proof.data.observationIds.every(id=>retainedObservations.has(id)))continue;
              const stored=await this.eventModel.findOne({tenantId,idempotencyKey:candidate.idempotencyKey}).session(session).lean().exec();
              if(stored?.i5Materialization&&!isDeepStrictEqual(stored.i5Materialization,proof.data))throw new Error('ledger_materialization_provenance_conflict');
            }
            return written;
          });
          if (!result) throw new Error('operations_ledger_transaction_no_result');
          inserted += Number(result.upsertedCount ?? 0);
        }

        await this.markEventsProcessed(tenantId, tenantEvents);
      } catch (error) {
        deadLettered += await this.deadLetterEvents(
          tenantId,
          normalizedEvents.filter((event) => event.tenantId === tenantId),
          error,
        );
      }
    }

    return { inserted, deadLettered };
  }

  private normalizeAnalyticsLedgerEvent(event: Record<string, unknown>) {
    const contract = normalizeOperationsLedgerEventContract(event);
    if (!contract) return event;

    const payload = this.eventRecord(contract.payload);
    const provenance = this.eventRecord(contract.provenance);
    const measurement = this.eventRecord(contract.measurement);
    const evidence = this.eventRecord(contract.evidence);
    const evidenceRefs = this.eventRecord(evidence.refs);
    const occurredAt = Date.parse(contract.occurredAt);
    const normalized: Record<string, unknown> = {
      ...payload,
      tenantId: contract.tenantId,
      siteId: this.firstEventText(provenance.siteId, payload.siteId),
      cameraId: this.firstEventText(provenance.cameraId, payload.cameraId),
      registryId: this.firstEventText(provenance.registryId, payload.registryId),
      calibrationVersion: this.firstEventNumber(
        provenance.calibrationVersion,
        payload.calibrationVersion,
      ),
      topologyCursor: this.firstEventText(provenance.topologyCursor, payload.topologyCursor),
      lineId: this.firstEventText(provenance.lineId, payload.lineId),
      polygonId: this.firstEventText(provenance.polygonId, payload.polygonId),
      ruleId: this.firstEventText(provenance.ruleId, payload.ruleId),
      eventId: contract.eventId,
      sourceEventId: contract.sourceEventId,
      sourceStreamName: contract.sourceStreamName,
      sourceMessageId: contract.sourceMessageId,
      dedupeKey: contract.dedupeKey,
      idempotencyKey: contract.idempotencyKey,
      replayKey: contract.replayKey,
      type: this.analyticsTypeForEventContract(contract, payload.type),
      count: this.firstEventNumber(measurement.count, payload.count),
      countIn: this.firstEventNumber(measurement.countIn, payload.countIn),
      countOut: this.firstEventNumber(measurement.countOut, payload.countOut),
      occupancy: this.firstEventNumber(measurement.occupancy, payload.occupancy),
      ts: Number.isFinite(occurredAt) ? occurredAt : payload.ts,
      evidenceRefs,
    };

    return normalized;
  }

  private resolveAnalyticsCalibrationCorrelation(
    event: Record<string, unknown>,
    areas: OperationsAreaEntity[],
  ):
    | {
        accepted: true;
        area: OperationsAreaEntity;
        cameraId: string;
        registryId: string;
        calibrationVersion: number;
        topologyCursor: string;
        lineId?: string;
        polygonId?: string;
      }
    | { accepted: false; reason: string } {
    const cameraId = this.eventText(event.cameraId);
    if (!cameraId)
      return { accepted: false, reason: 'analytics calibration event missing cameraId' };

    const registryId = this.eventText(event.registryId);
    if (!registryId) {
      return { accepted: false, reason: 'analytics calibration event missing registryId' };
    }

    const calibrationVersion = this.eventPositiveInteger(event.calibrationVersion);
    if (!calibrationVersion) {
      return {
        accepted: false,
        reason: 'analytics calibration event missing calibrationVersion',
      };
    }

    const topologyCursor = this.eventText(event.topologyCursor);
    if (!topologyCursor) {
      return { accepted: false, reason: 'analytics calibration event missing topologyCursor' };
    }

    const lineId = this.eventText(event.lineId);
    const polygonId = this.eventText(event.polygonId);
    if (!lineId && !polygonId) {
      return {
        accepted: false,
        reason: 'analytics calibration event missing lineId or polygonId',
      };
    }

    const area = areas.find(
      (candidate) =>
        Array.isArray(candidate.cameraIds) &&
        candidate.cameraIds.includes(cameraId) &&
        Array.isArray(candidate.drawingRefs) &&
        candidate.drawingRefs.some((ref) => {
          const lineIds = this.eventStringList(ref.lineIds);
          const polygonIds = this.eventStringList(ref.polygonIds);
          return (
            ref.registryId === registryId &&
            ref.calibrationVersion === calibrationVersion &&
            ((lineId && lineIds.includes(lineId)) || (polygonId && polygonIds.includes(polygonId)))
          );
        }),
    );

    if (!area?.id) {
      return {
        accepted: false,
        reason:
          'analytics calibration event does not match an enabled operations area drawing reference',
      };
    }

    return {
      accepted: true,
      area,
      cameraId,
      registryId,
      calibrationVersion,
      topologyCursor,
      lineId,
      polygonId,
    };
  }

  private eventText(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  }

  private requiredEventText(value: unknown, fieldName: string): string {
    const text = this.eventText(value);
    if (!text) {
      throw new Error(`${fieldName} is required`);
    }
    return text;
  }

  private eventPositiveInteger(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
  }

  private eventNumber(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  }

  private firstEventText(...values: unknown[]): string | undefined {
    for (const value of values) {
      const text = this.eventText(value);
      if (text) return text;
    }
    return undefined;
  }

  private firstEventNumber(...values: unknown[]): number | undefined {
    for (const value of values) {
      const numberValue = this.eventNumber(value);
      if (numberValue !== undefined) return numberValue;
    }
    return undefined;
  }

  private eventRecord(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  private eventStringList(value: unknown): string[] {
    return Array.isArray(value)
      ? value.filter(
          (entry): entry is string => typeof entry === 'string' && entry.trim().length > 0,
        )
      : [];
  }

  private analyticsTypeForEventContract(
    contract: OperationsLedgerEventContractEnvelope,
    payloadType: unknown,
  ) {
    const explicitType = this.eventText(payloadType);
    if (explicitType) return explicitType;
    if (contract.eventType === 'analytics.queue_threshold_breached.v1') return 'queue_data';
    if (contract.eventType === 'analytics.restricted_zone_presence.v1') return 'restricted_zone';
    if (contract.eventType === 'lpr.plate_recognized.v1') return 'lpr_plate';
    if (contract.eventType === 'lpr.policy_matched.v1') return 'lpr_policy';
    return contract.eventType;
  }

  private statusForLprVisitDecision(decision: string): OperationsLedgerEventStatus {
    if (decision === 'authorized_once' || decision === 'authorized_by_manager') return 'authorized';
    if (decision === 'false_read') return 'false_positive';
    if (decision === 'resolved') return 'resolved';
    if (decision === 'escalated' || decision === 'denied_entry') return 'escalated';
    return 'reviewing';
  }

  private tenantSiteFilter(input: { tenantId: string; siteId?: string }) {
    const filter: Record<string, unknown> = { tenantId: input.tenantId };
    if (input.siteId) filter.siteId = input.siteId;
    return filter;
  }

  private buildEventSource(tenantId: string, event: Record<string, unknown>) {
    const sourceStreamName =
      typeof event.sourceStreamName === 'string' && event.sourceStreamName.trim()
        ? event.sourceStreamName.trim()
        : undefined;
    const sourceMessageId =
      typeof event.sourceMessageId === 'string' && event.sourceMessageId.trim()
        ? event.sourceMessageId.trim()
        : undefined;
    const eventId = String(
      event.eventId ??
        event.sourceEventId ??
        `${event.type ?? 'analytics'}:${event.cameraId ?? 'camera'}:${event.ts ?? 'ts'}`,
    );
    return {
      sourceStreamName,
      sourceMessageId,
      idempotencyKey:
        sourceStreamName && sourceMessageId
          ? `ops-ledger:${tenantId}:stream:${sourceStreamName}:${sourceMessageId}:${eventId}`
          : `ops-ledger:${tenantId}:event:${eventId}`,
    };
  }

  private async filterUnprocessedEvents(tenantId: string, events: Array<Record<string, unknown>>) {
    const result: Array<Record<string, unknown>> = [];
    const checked = new Map<string, boolean>();
    const seen = new Set<string>();
    for (const event of events) {
      const source = this.buildEventSource(tenantId, event);
      const replayKey =
        source.sourceStreamName && source.sourceMessageId
          ? `stream:${source.sourceStreamName}:${source.sourceMessageId}`
          : source.idempotencyKey;
      if (seen.has(replayKey)) {
        continue;
      }
      seen.add(replayKey);
      if (!source.sourceStreamName || !source.sourceMessageId) {
        result.push(event);
        continue;
      }
      const checkpointKey = `ops-ledger:${tenantId}:checkpoint:${source.sourceStreamName}:${source.sourceMessageId}`;
      let processed = checked.get(checkpointKey);
      if (processed === undefined) {
        const checkpoint = await this.ingestionCheckpointModel
          .findOne({
            tenantId,
            sourceStreamName: source.sourceStreamName,
            sourceMessageId: source.sourceMessageId,
          })
          .lean()
          .exec();
        processed = Boolean(checkpoint && !Array.isArray(checkpoint));
        checked.set(checkpointKey, processed);
      }
      if (!processed) {
        result.push(event);
      }
    }
    return result;
  }

  private async markEventsProcessed(tenantId: string, events: Array<Record<string, unknown>>) {
    const now = new Date();
    const seen = new Set<string>();
    for (const event of events) {
      const source = this.buildEventSource(tenantId, event);
      if (!source.sourceStreamName || !source.sourceMessageId) {
        continue;
      }
      const idempotencyKey = `ops-ledger:${tenantId}:checkpoint:${source.sourceStreamName}:${source.sourceMessageId}`;
      if (seen.has(idempotencyKey)) {
        continue;
      }
      seen.add(idempotencyKey);
      await this.ingestionCheckpointModel.updateOne(
        {
          tenantId,
          sourceStreamName: source.sourceStreamName,
          sourceMessageId: source.sourceMessageId,
        },
        {
          $setOnInsert: {
            tenantId,
            sourceStreamName: source.sourceStreamName,
            sourceMessageId: source.sourceMessageId,
            idempotencyKey,
            processedAt: now,
            retryCount: 0,
          },
        },
        { upsert: true },
      );
    }
  }

  private async deadLetterEvents(
    tenantId: string,
    events: Array<Record<string, unknown>>,
    error: unknown,
  ) {
    const message = error instanceof Error ? error.message : String(error);
    const now = new Date();
    for (const event of events) {
      const source = this.buildEventSource(tenantId, event);
      const payload = this.redactDeadLetterPayload(event) as Record<string, unknown>;
      const sourceStreamName = source.sourceStreamName ?? 'operations-ledger-ingress';
      const sourceMessageId =
        source.sourceMessageId ??
        String(
          event.eventId ?? event.sourceEventId ?? event.ts ?? this.deadLetterPayloadHash(payload),
        );
      const idempotencyKey = `operations-ledger:dead-letter:${tenantId}:${sourceStreamName}:${sourceMessageId}`;
      await this.deadLetterModel.updateOne(
        { tenantId, idempotencyKey },
        {
          $setOnInsert: {
            tenantId,
            sourceStreamName,
            sourceMessageId,
            idempotencyKey,
            payload,
            deadLetterReason: message,
            retryCount: 0,
            createdAt: now,
          },
        },
        { upsert: true },
      );
      this.logger.warn(
        JSON.stringify({
          service: 'operations-ledger',
          event: 'metric_event',
          metric: 'operations_ledger_dead_letters_total',
          source: 'analytics_ingest',
          reason: error instanceof Error ? error.name : typeof error,
          count: 1,
        }),
      );
    }
    return events.length;
  }

  private async deadLetterOutboxRow(
    row: OperationsLedgerOutboxEventEntity & { createdAt?: Date },
    error: unknown,
  ) {
    const tenantId = this.requiredEventText(row.tenantId, 'tenantId');
    const message = error instanceof Error ? error.message : String(error);
    const sourceStreamName = 'operations-ledger-outbox';
    const sourceMessageId =
      this.firstEventText(row.idempotencyKey, row.eventId, row.id) ?? randomUUID();
    const idempotencyKey = `operations-ledger:dead-letter:${tenantId}:${sourceStreamName}:${sourceMessageId}`;
    await this.deadLetterModel.updateOne(
      { tenantId, idempotencyKey },
      {
        $setOnInsert: {
          tenantId,
          sourceStreamName,
          sourceMessageId,
          idempotencyKey,
          payload: this.redactDeadLetterPayload(row.envelope) as Record<string, unknown>,
          deadLetterReason: message,
          retryCount: Number(row.attempts ?? 0),
          createdAt: new Date(),
        },
      },
      { upsert: true },
    );
    this.logger.warn(
      JSON.stringify({
        service: 'operations-ledger',
        event: 'metric_event',
        metric: 'operations_ledger_dead_letters_total',
        source: 'operations_ledger_outbox',
        reason: error instanceof Error ? error.name : typeof error,
        count: 1,
      }),
    );
  }

  private isPermanentOutboxEnvelopeError(error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return (
      message.includes('operations ledger outbox envelope is malformed') ||
      message.includes('payload kind is unsupported') ||
      message.includes(' is required')
    );
  }

  private redactDeadLetterPayload(value: unknown, depth = 0): unknown {
    if (depth > 8) return '[max-depth]';
    if (Array.isArray(value)) {
      return value.map((entry) => this.redactDeadLetterPayload(entry, depth + 1));
    }
    if (!value || typeof value !== 'object') return value;

    const output: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      output[key] = DEAD_LETTER_SENSITIVE_KEY_PATTERN.test(key)
        ? DEAD_LETTER_REDACTED_VALUE
        : this.redactDeadLetterPayload(entry, depth + 1);
    }
    return output;
  }

  private deadLetterPayloadHash(payload: Record<string, unknown>) {
    return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  }

  private tenantSiteAreaFilter(input: { tenantId: string; siteId?: string; areaId?: string }) {
    const filter = this.tenantSiteFilter(input);
    if (input.areaId) filter.areaId = input.areaId;
    return filter;
  }

  private applyAllowedCameraFilter(filter: Record<string, unknown>, allowedCameraIds?: string[]) {
    if (Array.isArray(allowedCameraIds)) {
      filter.cameraId = { $in: allowedCameraIds };
    }
  }

  private async resolveAllowedAreaIds(input: {
    tenantId: string;
    siteId?: string;
    areaId?: string;
    allowedCameraIds?: string[];
  }): Promise<string[] | undefined> {
    if (!Array.isArray(input.allowedCameraIds)) {
      return undefined;
    }
    if (input.allowedCameraIds.length === 0) {
      return [];
    }
    const filter = this.tenantSiteAreaFilter(input);
    this.applyAllowedCameraFilter(filter, input.allowedCameraIds);
    const mappings = (await this.mappingModel.find(filter).lean().exec()) as Array<{
      areaId?: string;
    }>;
    const areaFilter = this.tenantSiteFilter(input);
    if (input.areaId) areaFilter.id = input.areaId;
    areaFilter.cameraIds = { $in: input.allowedCameraIds };
    const areas = (await this.areaModel.find(areaFilter).lean().exec()) as Array<{
      id?: string;
    }>;
    return Array.from(
      new Set(
        [...mappings.map((mapping) => mapping.areaId), ...areas.map((area) => area.id)]
          .map((areaId) => areaId?.trim())
          .filter((areaId): areaId is string => Boolean(areaId)),
      ),
    );
  }

  private async assertAreaAllowed(input: {
    tenantId: string;
    siteId?: string;
    areaId?: string;
    allowedCameraIds?: string[];
  }) {
    if (!Array.isArray(input.allowedCameraIds)) {
      return;
    }
    if (!input.areaId || input.allowedCameraIds.length === 0) {
      throw new ForbiddenException('Operations scope does not allow this area.');
    }
    const allowedAreaIds = await this.resolveAllowedAreaIds(input);
    if (!allowedAreaIds?.includes(input.areaId)) {
      throw new ForbiddenException('Operations scope does not allow this area.');
    }
  }

  private async assertAllAreasAllowed(input: {
    tenantId: string;
    siteId?: string;
    areaIds: string[];
    allowedCameraIds?: string[];
  }) {
    if (!Array.isArray(input.allowedCameraIds)) {
      return;
    }
    if (input.allowedCameraIds.length === 0) {
      throw new ForbiddenException('Operations scope does not allow this area.');
    }
    const requestedAreaIds = input.areaIds.map((areaId) => areaId?.trim()).filter(Boolean);
    if (requestedAreaIds.length === 0) {
      throw new ForbiddenException('Operations scope requires at least one area.');
    }
    const allowedAreaIds = await this.resolveAllowedAreaIds({
      tenantId: input.tenantId,
      siteId: input.siteId,
      allowedCameraIds: input.allowedCameraIds,
    });
    if (!requestedAreaIds.every((areaId) => allowedAreaIds?.includes(areaId))) {
      throw new ForbiddenException('Operations scope does not allow this area.');
    }
  }

  private toRuleEngineRules(rules: OperationsRuleEntity[], areaId: string): OperationsRuleInput[] {
    const engineRules: OperationsRuleInput[] = [];
    for (const rule of rules) {
      if (rule.areaId !== areaId) continue;
      const parsedRulePack = OperationsRulePackIdSchema.safeParse(rule.rulePackId);
      if (!parsedRulePack.success) continue;
      engineRules.push({
        id: rule.id,
        rulePackId: parsedRulePack.data,
        areaId: rule.areaId,
        enabled: Boolean(rule.enabled),
        deployabilityStatus: String(rule.deployabilityStatus),
        financialBasisStatus: String(rule.financialBasisStatus),
        parameters: rule.parameters ?? {},
      });
    }
    return engineRules;
  }

  private toRuleEngineContexts(contexts: OperationsContextEntity[]): OperationsContextInput[] {
    return contexts.map((context) => ({
      id: context.id,
      type: context.type,
      areaIds: Array.isArray(context.areaIds) ? context.areaIds : [],
      startsAt: this.toIsoString(context.startsAt),
      endsAt: this.toIsoString(context.endsAt),
      label: context.label,
    }));
  }

  private toIsoString(value: unknown) {
    if (value instanceof Date) return value.toISOString();
    const date = new Date(String(value ?? ''));
    return Number.isFinite(date.getTime()) ? date.toISOString() : new Date(0).toISOString();
  }
}
