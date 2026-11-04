import {withAlertTypeCatalogMutation} from '../notification-decisions/alert-type-catalog-fence';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { DEFAULT_ALERT_TYPES } from '@veyviz/shared/dist/domain/alert-type';
// Type-only, so it is erased at emit and costs nothing at runtime.
import type { AlertCategory } from '@veyviz/shared';

import { AlertDocument, AlertEntity } from '../models/alert.model';
import { AlertTypeDocument, AlertTypeEntity } from '../models/alert-type.model';
import { AlertTypesService } from './alert-types.service';
import {
  AlertsIncidentChangesService,
  alertIncidentDetectionFacts,
} from './alerts-incident-changes.service';

type BackfillOptions = {
  dryRun?: boolean;
};

type AlertRollup = {
  tenantId: string;
  cameraId: string;
  day: Date;
  total: number;
  byType: Record<string, number>;
  byCategory: Record<string, number>;
};

type BackfillTenantResult = {
  tenantId: string;
  dryRun: boolean;
  defaultsLoaded: number;
  alertTypesUpdated: number;
  alertsUpdated: number;
  rollupsUpdated: number;
  unresolvedAlertTypes: string[];
};

@Injectable()
export class AlertTaxonomyMaintenanceService {
  private readonly logger = new Logger(AlertTaxonomyMaintenanceService.name);

  constructor(
    @InjectModel(AlertTypeEntity.name)
    private readonly alertTypeModel: Model<AlertTypeDocument>,
    @InjectModel(AlertEntity.name)
    private readonly alertModel: Model<AlertDocument>,
    private readonly alertTypes: AlertTypesService,
    @Optional()
    private readonly incidentChanges?: AlertsIncidentChangesService,
  ) {}

  async loadDefaults(
    tenantId: string,
    category: AlertCategory | 'all' = 'all',
  ) {
    return this.alertTypes.loadDefaults(tenantId, category);
  }

  async backfillAllTenants(options: BackfillOptions = {}) {
    const tenantIds = await this.collectTenantIds();
    const results: BackfillTenantResult[] = [];
    for (const tenantId of tenantIds) {
      results.push(await this.backfillTenant(tenantId, options));
    }
    return {
      dryRun: options.dryRun ?? true,
      tenantCount: tenantIds.length,
      tenants: results,
    };
  }

  async backfillTenant(tenantId: string, options: BackfillOptions = {}) {
    const dryRun = options.dryRun ?? true;
    const defaultsLoaded = await this.bootstrapMissingDefaults(
      tenantId,
      dryRun,
    );
    const starterCategoryByKey = new Map(
      DEFAULT_ALERT_TYPES.map((entry) => [entry.key, entry.category]),
    );
    const existingTypes = await this.alertTypeModel.find({ tenantId }).lean();
    const effectiveTypeCategories = new Map<string, AlertCategory>();
    const typeUpdates: Array<Promise<unknown>> = [];
    let alertTypesUpdated = 0;

    for (const row of existingTypes) {
      const targetCategory =
        starterCategoryByKey.get(row.key) ??
        this.normalizeCategory(row.category) ??
        'operational';
      effectiveTypeCategories.set(row.key, targetCategory);
      if (!this.hasCategory(row.category) || row.category !== targetCategory) {
        alertTypesUpdated += 1;
        if (!dryRun) {
          typeUpdates.push(
            withAlertTypeCatalogMutation(this.alertTypeModel.db,tenantId,session=>this.alertTypeModel.updateOne(
              { tenantId, $or: [{ id: row.id }, { key: row.key }] },
              { $set: { category: targetCategory } },{session},
            ).exec()),
          );
        }
      }
    }

    if (typeUpdates.length > 0) {
      await Promise.all(typeUpdates);
    }

    const alerts = await this.alertModel
      .find({ tenantId })
      .sort({ ts: 1 })
      .lean();
    const alertUpdates: Array<Promise<unknown>> = [];
    const rollups = new Map<string, AlertRollup>();
    const unresolvedAlertTypes = new Set<string>();
    let alertsUpdated = 0;

    for (const alert of alerts) {
      const targetCategory = this.resolveAlertCategory({
        key: alert.type,
        storedCategory: alert.category,
        effectiveTypeCategories,
        starterCategoryByKey,
      });
      if (!effectiveTypeCategories.has(alert.type)) {
        unresolvedAlertTypes.add(alert.type);
      }

      const currentCategory =
        this.normalizeCategory(alert.category) ?? 'operational';
      if (currentCategory !== targetCategory) {
        alertsUpdated += 1;
        if (!dryRun) {
          alertUpdates.push(this.updateAlertCategory(alert, targetCategory));
        }
      }

      const day = this.toUtcDay(alert.ts);
      const bucketKey = `${alert.cameraId}|${day.toISOString()}`;
      const bucket =
        rollups.get(bucketKey) ??
        ({
          tenantId,
          cameraId: alert.cameraId,
          day,
          total: 0,
          byType: {},
          byCategory: {},
        } satisfies AlertRollup);
      bucket.total += 1;
      bucket.byType[alert.type] = (bucket.byType[alert.type] ?? 0) + 1;
      bucket.byCategory[targetCategory] =
        (bucket.byCategory[targetCategory] ?? 0) + 1;
      rollups.set(bucketKey, bucket);
    }

    if (!dryRun && alertUpdates.length > 0) {
      await Promise.all(alertUpdates);
    }

    const rollupsUpdated = dryRun
      ? 0
      : await this.rebuildDailyRollups(tenantId, Array.from(rollups.values()));

    this.logger.log(
      `Alert taxonomy backfill completed for tenant=${tenantId}, dryRun=${dryRun}, defaultsLoaded=${defaultsLoaded}, alertTypesUpdated=${alertTypesUpdated}, alertsUpdated=${alertsUpdated}, rollupsUpdated=${rollupsUpdated}`,
    );

    return {
      tenantId,
      dryRun,
      defaultsLoaded,
      alertTypesUpdated,
      alertsUpdated,
      rollupsUpdated,
      unresolvedAlertTypes: Array.from(unresolvedAlertTypes).sort(),
    };
  }

  private async updateAlertCategory(
    alert: Pick<
      AlertEntity,
      | 'id'
      | 'incidentId'
      | 'tenantId'
      | 'dedupeKey'
      | 'ts'
      | 'cameraId'
      | 'siteId'
      | 'floorId'
      | 'floorName'
      | 'zoneId'
      | 'zoneName'
      | 'type'
      | 'category'
      | 'severity'
    > & { _id?: { toString?: () => string } },
    targetCategory: AlertCategory,
  ) {
    const incidentId =
      typeof alert.incidentId === 'string' && alert.incidentId.trim()
        ? alert.incidentId.trim()
        : undefined;
    const sourceEventId =
      (typeof alert.id === 'string' && alert.id.trim()) ||
      alert._id?.toString?.();
    if (!incidentId || !sourceEventId) {
      return this.alertModel.updateOne(
        { tenantId: alert.tenantId, dedupeKey: alert.dedupeKey },
        { $set: { category: targetCategory } },
      );
    }

    const connection = (
      this.alertModel as unknown as {
        db?: { startSession?: () => Promise<import('mongoose').ClientSession> };
      }
    ).db;
    if (!connection?.startSession || !this.incidentChanges) {
      if (process.env.NODE_ENV === 'production') {
        throw new Error(
          'Taxonomy corrections require the Alerts change journal transaction',
        );
      }
      return this.alertModel.updateOne(
        { tenantId: alert.tenantId, dedupeKey: alert.dedupeKey },
        { $set: { category: targetCategory } },
      );
    }
    const session = await connection.startSession();
    try {
      await session.withTransaction(async () => {
        const result = await this.alertModel
          .updateOne(
            { tenantId: alert.tenantId, dedupeKey: alert.dedupeKey },
            { $set: { category: targetCategory } },
            { session },
          )
          .exec();
        if (result.modifiedCount === 0) return;
        await this.incidentChanges!.appendInSession(
          {
            tenantId: alert.tenantId,
            sourceEventId,
            operation: 'correct',
            before: alertIncidentDetectionFacts(
              alert,
              sourceEventId,
              incidentId,
            ),
            after: {
              ...alertIncidentDetectionFacts(alert, sourceEventId, incidentId),
              category: targetCategory,
            },
          },
          session,
        );
      });
    } finally {
      await session.endSession();
    }
    return undefined;
  }

  async collectTenantIds() {
    const [typeTenants, alertTenants] = await Promise.all([
      this.alertTypeModel.distinct('tenantId', {
        tenantId: { $exists: true, $ne: '' },
      }),
      this.alertModel.distinct('tenantId', {
        tenantId: { $exists: true, $ne: '' },
      }),
    ]);

    return Array.from(
      new Set(
        [...typeTenants, ...alertTenants]
          .map((tenantId) => String(tenantId).trim())
          .filter(Boolean),
      ),
    );
  }

  private async rebuildDailyRollups(tenantId: string, rollups: AlertRollup[]) {
    const collection = this.alertModel.db.collection('alerts_daily');
    const existing = await collection
      .find({ tenantId }, { projection: { cameraId: 1, day: 1 } })
      .toArray();
    const nextKeys = new Set<string>();
    const ops = rollups.map((bucket) => {
      const key = this.rollupKey(bucket.cameraId, bucket.day);
      nextKeys.add(key);
      return {
        updateOne: {
          filter: {
            tenantId,
            cameraId: bucket.cameraId,
            day: bucket.day,
          },
          update: {
            $set: {
              tenantId,
              cameraId: bucket.cameraId,
              day: bucket.day,
              total: bucket.total,
              byType: bucket.byType,
              byCategory: bucket.byCategory,
            },
          },
          upsert: true,
        },
      };
    });

    if (ops.length > 0) {
      await collection.bulkWrite(ops, { ordered: false });
    }

    const staleKeys = existing
      .map((doc) => ({
        cameraId: String(doc.cameraId),
        day: doc.day instanceof Date ? doc.day : new Date(doc.day),
      }))
      .filter((doc) => !nextKeys.has(this.rollupKey(doc.cameraId, doc.day)));

    if (staleKeys.length > 0) {
      await collection.deleteMany({
        tenantId,
        $or: staleKeys.map((doc) => ({
          cameraId: doc.cameraId,
          day: doc.day,
        })),
      });
    }

    return rollups.length;
  }

  private resolveAlertCategory(input: {
    key: string;
    storedCategory?: unknown;
    starterCategoryByKey: Map<string, AlertCategory>;
    effectiveTypeCategories: Map<string, AlertCategory>;
  }) {
    return (
      input.starterCategoryByKey.get(input.key) ??
      input.effectiveTypeCategories.get(input.key) ??
      this.normalizeCategory(input.storedCategory) ??
      'operational'
    );
  }

  private async bootstrapMissingDefaults(tenantId: string, dryRun: boolean) {
    const existingKeys = new Set(
      (await this.alertTypeModel.find({ tenantId }).select('key').lean()).map(
        (row) => String(row.key),
      ),
    );
    const missingDefaults = DEFAULT_ALERT_TYPES.filter(
      (entry) => !existingKeys.has(entry.key),
    );

    if (!dryRun && missingDefaults.length > 0) {
      await this.alertTypes.loadDefaults(tenantId, 'all');
    }

    return missingDefaults.length;
  }

  private normalizeCategory(value: unknown): AlertCategory | undefined {
    if (value === 'operational' || value === 'suspicious') {
      return value;
    }
    return undefined;
  }

  private hasCategory(value: unknown): value is AlertCategory {
    return this.normalizeCategory(value) !== undefined;
  }

  private toUtcDay(ts: number) {
    const date = new Date(ts);
    return new Date(
      Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
    );
  }

  private rollupKey(cameraId: string, day: Date) {
    return `${cameraId}|${day.toISOString()}`;
  }
}
