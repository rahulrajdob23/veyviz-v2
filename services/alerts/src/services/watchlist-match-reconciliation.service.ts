import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash } from 'node:crypto';
import type { Model } from 'mongoose';
import { AlertEntity } from '../models/alert.model';
import { WatchlistEventsService } from './watchlist-events.service';

export type WatchlistReconciliationReport = {
  tenantHash: string;
  eligibleCount: number;
  projectedCount: number;
  missingCount: number;
  missingAlertHashes: string[];
  dryRun: true;
  writesPerformed: 0;
};

@Injectable()
export class WatchlistMatchReconciliationService {
  constructor(
    @InjectModel(AlertEntity.name)
    private readonly alertModel: Model<AlertEntity>,
    private readonly watchlist: WatchlistEventsService,
  ) {}

  async inspectTenant(
    tenantId: string,
    limit = 500,
  ): Promise<WatchlistReconciliationReport> {
    const normalizedTenant = tenantId.trim();
    if (!normalizedTenant) throw new Error('tenantId is required');
    const boundedLimit = Math.max(1, Math.min(500, Math.trunc(limit) || 500));
    const alerts = await this.alertModel
      .find({
        tenantId: normalizedTenant,
        watchlistPersonId: { $type: 'string', $ne: '' },
      })
      .sort({ ts: -1 })
      .limit(boundedLimit)
      .lean()
      .exec();
    const projected = new Set(
      await this.watchlist.listAlertMatchIds(normalizedTenant, boundedLimit),
    );
    const eligibleIds = alerts
      .map((alert) => alert.id)
      .filter((id): id is string => Boolean(id));
    const missing = eligibleIds.filter((id) => !projected.has(id));
    return {
      tenantHash: digest(normalizedTenant),
      eligibleCount: eligibleIds.length,
      projectedCount: eligibleIds.length - missing.length,
      missingCount: missing.length,
      missingAlertHashes: missing.map(digest),
      dryRun: true,
      writesPerformed: 0,
    };
  }
}

function digest(value: string) {
  return createHash('sha256').update(value).digest('hex').slice(0, 16);
}
