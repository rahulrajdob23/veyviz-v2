import { ConflictException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { ReportRunEntity } from '../models/report-run.model';

@Injectable()
export class ReportSnapshotsService {
  private indexesReady?: Promise<unknown>;
  constructor(@InjectModel(ReportRunEntity.name) private readonly model: Model<ReportRunEntity>) {}

  async read(tenantId: string, reportRunId: string, scope: string) {
    const row = await this.model.findOne({ tenantId, reportRunId }).lean().exec();
    if (row && row.scope !== scope) {
      throw new ConflictException('Report retry key belongs to a different report scope');
    }
    return row;
  }

  async freeze(
    tenantId: string,
    reportRunId: string,
    scope: string,
    snapshot: Record<string, unknown>,
  ) {
    // The unique key and insert-only update let concurrent retries agree on one set of facts.
    await (this.indexesReady ??= this.model.createIndexes().catch((error) => {
      this.indexesReady = undefined;
      throw error;
    }));
    try {
      await this.model
        .updateOne(
          { tenantId, reportRunId },
          { $setOnInsert: { tenantId, reportRunId, scope, snapshot, frozenAt: new Date() } },
          { upsert: true },
        )
        .exec();
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
    }
    const row = await this.read(tenantId, reportRunId, scope);
    if (!row) throw new Error('Report snapshot could not be read after persistence');
    return row;
  }

  async saveSummary(tenantId: string, reportRunId: string, summary: string) {
    const row = await this.model
      .findOneAndUpdate(
        { tenantId, reportRunId, summary: { $exists: false } },
        { $set: { summary } },
        { new: true },
      )
      .lean()
      .exec();
    return row ?? this.model.findOne({ tenantId, reportRunId }).lean().exec();
  }
}
