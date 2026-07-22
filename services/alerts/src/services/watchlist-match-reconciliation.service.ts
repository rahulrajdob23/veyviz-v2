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
  classificationCounts: {
    missing_projection: number;
    missing_person: number;
    threshold_unavailable: number;
  };
  reconciliationItems: Array<{
    alertHash: string;
    classification:
      | 'missing_projection'
      | 'missing_person'
      | 'threshold_unavailable';
  }>;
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
        $or: [
          { type: 'watchlist_match' },
          { 'payload.watchlistHit': true },
          { 'payload.watchlist_match': true },
        ],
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
    const reconciliationItems = alerts.flatMap((alert) => {
      if (!alert.id || projected.has(alert.id)) return [];
      const payload = toRecord(alert.payload);
      const personId =
        clean(alert.watchlistPersonId) ?? clean(payload.watchlistPersonId);
      const threshold = payload.watchlistThresholdApplied;
      const source = clean(payload.watchlistThresholdSource);
      const classification = !personId
        ? ('missing_person' as const)
        : typeof threshold !== 'number' ||
            !Number.isFinite(threshold) ||
            source === 'unknown'
          ? ('threshold_unavailable' as const)
          : ('missing_projection' as const);
      return [{ alertHash: digest(alert.id), classification }];
    });
    const classificationCounts = {
      missing_projection: reconciliationItems.filter(
        (item) => item.classification === 'missing_projection',
      ).length,
      missing_person: reconciliationItems.filter(
        (item) => item.classification === 'missing_person',
      ).length,
      threshold_unavailable: reconciliationItems.filter(
        (item) => item.classification === 'threshold_unavailable',
      ).length,
    };
    return {
      tenantHash: digest(normalizedTenant),
      eligibleCount: eligibleIds.length,
      projectedCount: eligibleIds.filter((id) => projected.has(id)).length,
      missingCount: reconciliationItems.length,
      missingAlertHashes: reconciliationItems.map((item) => item.alertHash),
      classificationCounts,
      reconciliationItems,
      dryRun: true,
      writesPerformed: 0,
    };
  }
}

function toRecord(value: unknown): Record<string, unknown> {
  if (value instanceof Map) return Object.fromEntries(value.entries());
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
}

function clean(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function digest(value: string) {
  return createHash('sha256').update(value).digest('hex').slice(0, 16);
}
