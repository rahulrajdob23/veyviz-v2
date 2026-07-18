import { BadRequestException } from '@nestjs/common';
import { createHash } from 'node:crypto';

export const LPR_ANALYTICS_SUMMARY_FACT_TYPE = 'lpr.analytics-summary-fact.v1' as const;
export const LPR_ANALYTICS_SUMMARY_FACT_SCHEMA_VERSION = 1 as const;

export type LprAnalyticsSummaryFact = {
  factId: string;
  factType: typeof LPR_ANALYTICS_SUMMARY_FACT_TYPE;
  schemaVersion: typeof LPR_ANALYTICS_SUMMARY_FACT_SCHEMA_VERSION;
  tenantId: string;
  sourceService: 'lpr-service';
  consumerService: 'analytics-service';
  occurredAt: string;
  causationEventId: string;
  idempotencyKey: string;
  aggregate: {
    type: string;
    id: string;
  };
  summary: Record<string, unknown>;
};

export function buildLprAnalyticsSummaryFact(input: {
  tenantId: string;
  command: string;
  aggregateType: string;
  aggregateId: string;
  causationEventId: string;
  summary: Record<string, unknown>;
  occurredAt?: Date;
}): LprAnalyticsSummaryFact {
  const tenantId = requireNonEmpty(input.tenantId, 'tenantId');
  const command = requireNonEmpty(input.command, 'command');
  const aggregateType = requireNonEmpty(input.aggregateType, 'aggregateType');
  const aggregateId = requireNonEmpty(input.aggregateId, 'aggregateId');
  const causationEventId = requireNonEmpty(input.causationEventId, 'causationEventId');
  if (!input.summary || typeof input.summary !== 'object' || Array.isArray(input.summary)) {
    throw new BadRequestException('summary is required');
  }

  const idempotencyKey = `lpr:analytics-summary:v1:${tenantId}:${causationEventId}`;
  const factId = createHash('sha256').update(idempotencyKey).digest('hex');
  return {
    factId,
    factType: LPR_ANALYTICS_SUMMARY_FACT_TYPE,
    schemaVersion: LPR_ANALYTICS_SUMMARY_FACT_SCHEMA_VERSION,
    tenantId,
    sourceService: 'lpr-service',
    consumerService: 'analytics-service',
    occurredAt: (input.occurredAt ?? new Date()).toISOString(),
    causationEventId,
    idempotencyKey,
    aggregate: {
      type: aggregateType,
      id: aggregateId,
    },
    summary: {
      command,
      ...input.summary,
    },
  };
}

function requireNonEmpty(value: string | undefined, field: string) {
  const normalized = value?.trim();
  if (!normalized) {
    throw new BadRequestException(`${field} is required`);
  }
  return normalized;
}
