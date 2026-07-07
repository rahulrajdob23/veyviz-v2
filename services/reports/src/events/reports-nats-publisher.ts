import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

const TRUTHY_VALUES = new Set(['1', 'true', 'yes', 'on']);
const QA_ENV_VALUES = new Set(['qa', 'test-qa', 'veyviz-qa']);

export const REPORTS_NATS_ENV_KEYS = {
  enabled: 'REPORTS_NATS_PUBLISH_ENABLED',
  environment: 'REPORTS_NATS_ENVIRONMENT',
  servers: 'REPORTS_NATS_SERVERS',
  subjectPrefix: 'REPORTS_NATS_SUBJECT_PREFIX',
  tenantSafe: 'REPORTS_NATS_TENANT_SAFE',
} as const;

export const REPORTS_NATS_APPROVED_EVENT_TYPES = ['report-generated', 'report-failed'] as const;

export const REPORTS_NATS_APPROVED_SUBJECTS = [
  'qa.tenant.<tenantId>.reports.report-generated.v1',
  'qa.tenant.<tenantId>.reports.report-failed.v1',
] as const;

const APPROVED_SUBJECT_PREFIX = 'qa.tenant';
const SOURCE_SERVICE = 'reports';
const EVENT_VERSION = 'v1';
const SCHEMA_VERSION = 'phase-6k-reports-core-nats-v1';

const FORBIDDEN_FIELD_PATTERNS = [
  /payload/i,
  /jwt/i,
  /bearer/i,
  /authorization/i,
  /credential/i,
  /secret/i,
  /private.?key/i,
  /mongo/i,
  /redis/i,
  /camera.?stream/i,
  /rtsp/i,
  /signed.?url/i,
  /raw.?report/i,
  /raw.?media/i,
  /password/i,
] as const;

export type ReportsNatsEventType = (typeof REPORTS_NATS_APPROVED_EVENT_TYPES)[number];

export type ReportsNatsTenantContext = {
  tenantId: string;
  source: 'authenticated-tenant-context';
};

export type ReportsNatsPublishInput = {
  tenantContext: ReportsNatsTenantContext;
  eventType: ReportsNatsEventType;
  correlationId: string;
  metadata?: Record<string, string | number | boolean | null | undefined>;
  occurredAt?: string;
};

export type ReportsNatsEnvelope = {
  eventId: string;
  eventType: ReportsNatsEventType;
  eventVersion: typeof EVENT_VERSION;
  tenantId: string;
  sourceService: typeof SOURCE_SERVICE;
  occurredAt: string;
  correlationId: string;
  schemaVersion: typeof SCHEMA_VERSION;
  metadata: Record<string, string | number | boolean | null>;
};

export type ReportsNatsPublisherConfig = {
  enabled: boolean;
  environment: string;
  serversConfigured: boolean;
  tenantSafe: boolean;
  subjectPrefix: typeof APPROVED_SUBJECT_PREFIX;
};

type CoreNatsConnection = {
  publish(subject: string, payload: Uint8Array): void;
  drain(): Promise<void>;
};

type CoreNatsModule = {
  connect(options: {
    servers: string | string[];
    user?: string;
    pass?: string;
  }): Promise<CoreNatsConnection>;
  StringCodec(): {
    encode(value: string): Uint8Array;
  };
};

export function resolveReportsNatsPublisherConfig(
  env: NodeJS.ProcessEnv = process.env,
): ReportsNatsPublisherConfig {
  const environment = env[REPORTS_NATS_ENV_KEYS.environment]?.trim().toLowerCase() || '';
  const subjectPrefix = env[REPORTS_NATS_ENV_KEYS.subjectPrefix]?.trim() || APPROVED_SUBJECT_PREFIX;
  const enabled =
    isTruthy(env[REPORTS_NATS_ENV_KEYS.enabled]) &&
    isTruthy(env[REPORTS_NATS_ENV_KEYS.tenantSafe]) &&
    QA_ENV_VALUES.has(environment) &&
    subjectPrefix === APPROVED_SUBJECT_PREFIX &&
    Boolean(env[REPORTS_NATS_ENV_KEYS.servers]?.trim());

  return {
    enabled,
    environment,
    serversConfigured: Boolean(env[REPORTS_NATS_ENV_KEYS.servers]?.trim()),
    tenantSafe: isTruthy(env[REPORTS_NATS_ENV_KEYS.tenantSafe]),
    subjectPrefix: APPROVED_SUBJECT_PREFIX,
  };
}

export function createReportsNatsTenantContextFromAuthenticatedTenant(
  tenantId: string,
): ReportsNatsTenantContext {
  return {
    tenantId,
    source: 'authenticated-tenant-context',
  };
}

export function buildReportsNatsSubject(input: {
  tenantContext: ReportsNatsTenantContext;
  eventType: ReportsNatsEventType;
}) {
  const tenantId = requireAuthenticatedTenantId(input.tenantContext);
  if (!REPORTS_NATS_APPROVED_EVENT_TYPES.includes(input.eventType)) {
    throw new Error('reports NATS event type is not approved for Phase 6K');
  }
  return `${APPROVED_SUBJECT_PREFIX}.${sanitizeTenantPartition(tenantId)}.reports.${input.eventType}.${EVENT_VERSION}`;
}

export function buildReportsNatsEnvelope(input: ReportsNatsPublishInput): ReportsNatsEnvelope {
  const tenantId = requireAuthenticatedTenantId(input.tenantContext);
  const metadata = sanitizeMetadata(input.metadata ?? {});
  const occurredAt = input.occurredAt ?? new Date().toISOString();
  if (Number.isNaN(Date.parse(occurredAt))) {
    throw new Error('reports NATS occurredAt must be an ISO timestamp');
  }
  return {
    eventId: randomUUID(),
    eventType: input.eventType,
    eventVersion: EVENT_VERSION,
    tenantId,
    sourceService: SOURCE_SERVICE,
    occurredAt,
    correlationId: requireNonEmptyString(input.correlationId, 'correlationId'),
    schemaVersion: SCHEMA_VERSION,
    metadata,
  };
}

export function validateReportsNatsEnvelope(envelope: ReportsNatsEnvelope) {
  requireAuthenticatedTenantId({
    tenantId: envelope.tenantId,
    source: 'authenticated-tenant-context',
  });
  if (!REPORTS_NATS_APPROVED_EVENT_TYPES.includes(envelope.eventType)) {
    throw new Error('reports NATS envelope event type is not approved');
  }
  if (envelope.eventVersion !== EVENT_VERSION) {
    throw new Error('reports NATS envelope event version is not approved');
  }
  if (envelope.sourceService !== SOURCE_SERVICE) {
    throw new Error('reports NATS envelope source service is not approved');
  }
  if (envelope.schemaVersion !== SCHEMA_VERSION) {
    throw new Error('reports NATS envelope schema version is not approved');
  }
  sanitizeMetadata(envelope.metadata);
  return envelope;
}

@Injectable()
export class ReportsNatsPublisher {
  private readonly logger = new Logger(ReportsNatsPublisher.name);
  private connection?: Promise<CoreNatsConnection>;

  isEnabled(env: NodeJS.ProcessEnv = process.env) {
    return resolveReportsNatsPublisherConfig(env).enabled;
  }

  async publish(input: ReportsNatsPublishInput, env: NodeJS.ProcessEnv = process.env) {
    const config = resolveReportsNatsPublisherConfig(env);
    if (!config.enabled) {
      return { published: false, reason: 'disabled' as const };
    }

    const subject = buildReportsNatsSubject(input);
    const envelope = validateReportsNatsEnvelope(buildReportsNatsEnvelope(input));
    const nats = await this.loadCoreNats();
    const connection = await this.getConnection(nats, env);
    connection.publish(subject, nats.StringCodec().encode(JSON.stringify(envelope)));
    return { published: true, subject, eventType: envelope.eventType };
  }

  async close() {
    if (!this.connection) return;
    const connection = await this.connection;
    await connection.drain();
    this.connection = undefined;
  }

  private async getConnection(nats: CoreNatsModule, env: NodeJS.ProcessEnv) {
    if (!this.connection) {
      const servers = requireNonEmptyString(
        env[REPORTS_NATS_ENV_KEYS.servers],
        REPORTS_NATS_ENV_KEYS.servers,
      );
      this.connection = nats.connect(buildCoreNatsConnectOptions(servers));
    }
    return this.connection;
  }

  private async loadCoreNats(): Promise<CoreNatsModule> {
    try {
      return (await import('nats')) as CoreNatsModule;
    } catch (error) {
      this.logger.warn(`Reports Core NATS publisher unavailable: ${(error as Error).message}`);
      throw error;
    }
  }
}

function isTruthy(value?: string) {
  return TRUTHY_VALUES.has(value?.trim().toLowerCase() ?? '');
}

function requireAuthenticatedTenantId(context: ReportsNatsTenantContext) {
  if (context?.source !== 'authenticated-tenant-context') {
    throw new Error('reports NATS tenant partition must come from authenticated tenant context');
  }
  return requireNonEmptyString(context.tenantId, 'tenantId');
}

function requireNonEmptyString(value: unknown, field: string) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${field} is required`);
  }
  return value.trim();
}

function sanitizeTenantPartition(tenantId: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(tenantId)) {
    throw new Error('reports NATS tenant partition contains unsupported characters');
  }
  return tenantId;
}

function sanitizeMetadata(metadata: Record<string, unknown>) {
  const sanitized: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(metadata)) {
    rejectForbiddenField(key);
    if (value === undefined) continue;
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) {
      sanitized[key] = value as string | number | boolean | null;
      continue;
    }
    throw new Error(`reports NATS metadata field ${key} must be scalar`);
  }
  return sanitized;
}

function rejectForbiddenField(field: string) {
  if (FORBIDDEN_FIELD_PATTERNS.some((pattern) => pattern.test(field))) {
    throw new Error(`reports NATS metadata field ${field} is forbidden`);
  }
}

export function buildCoreNatsConnectOptions(servers: string) {
  const parsed = new URL(servers);
  const sanitizedServer = `${parsed.protocol}//${parsed.host}`;
  if (!parsed.username && !parsed.password) {
    return { servers };
  }
  return {
    servers: sanitizedServer,
    user: decodeURIComponent(parsed.username),
    pass: decodeURIComponent(parsed.password),
  };
}
