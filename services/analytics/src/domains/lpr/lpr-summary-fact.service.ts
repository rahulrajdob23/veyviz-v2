import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { LprAnalyticsSummaryFactEntity } from '../../models/lpr-analytics-summary-fact.model';

type SummaryFact = Record<string, unknown> & {
  tenantId?: string;
  factId?: string;
  factType?: string;
  schemaVersion?: number;
  sourceService?: string;
  consumerService?: string;
  occurredAt?: string;
  causationEventId?: string;
  idempotencyKey?: string;
  aggregate?: Record<string, unknown>;
  summary?: Record<string, unknown>;
};

@Injectable()
export class LprSummaryFactService {
  constructor(
    @InjectModel(LprAnalyticsSummaryFactEntity.name)
    private readonly model: Model<LprAnalyticsSummaryFactEntity>,
  ) {}

  async ingest(authorizedTenantId: string, factLike: unknown) {
    const fact = this.validate(authorizedTenantId, factLike);
    const result = await this.model.updateOne(
      { tenantId: fact.tenantId, idempotencyKey: fact.idempotencyKey },
      { $setOnInsert: { ...fact, receivedAt: new Date() } },
      { upsert: true },
    );
    return {
      accepted: true,
      replayed: Number(result.upsertedCount ?? 0) === 0,
      factId: fact.factId,
      tenantId: fact.tenantId,
    };
  }

  async readStatus(tenantId: string) {
    const [factCount, latest] = await Promise.all([
      this.model.countDocuments({ tenantId }),
      this.model.findOne({ tenantId }).sort({ occurredAt: -1 }).select({ occurredAt: 1 }).lean(),
    ]);
    return {
      tenantId,
      factCount,
      latestOccurredAt:
        latest && typeof latest.occurredAt === 'string' ? latest.occurredAt : undefined,
    };
  }

  private validate(authorizedTenantId: string, factLike: unknown) {
    if (!factLike || typeof factLike !== 'object' || Array.isArray(factLike)) {
      throw new BadRequestException('fact is required');
    }
    const fact = factLike as SummaryFact;
    if (fact.tenantId !== authorizedTenantId) {
      throw new BadRequestException('summary fact tenant does not match authorized tenant');
    }
    if (
      fact.factType !== 'lpr.analytics-summary-fact.v1' ||
      fact.schemaVersion !== 1 ||
      fact.sourceService !== 'lpr-service' ||
      fact.consumerService !== 'analytics-service'
    ) {
      throw new BadRequestException('unsupported LPR analytics summary fact contract');
    }
    for (const field of ['factId', 'occurredAt', 'causationEventId', 'idempotencyKey'] as const) {
      if (typeof fact[field] !== 'string' || !fact[field]?.trim()) {
        throw new BadRequestException(`${field} is required`);
      }
    }
    if (!fact.aggregate || typeof fact.aggregate !== 'object' || Array.isArray(fact.aggregate)) {
      throw new BadRequestException('aggregate is required');
    }
    if (!fact.summary || typeof fact.summary !== 'object' || Array.isArray(fact.summary)) {
      throw new BadRequestException('summary is required');
    }
    return fact as Required<SummaryFact>;
  }
}
