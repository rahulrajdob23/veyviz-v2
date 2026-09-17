import { Injectable, Logger } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import type { TenantPurgeResult } from '@veyviz/contracts';
import type { Connection, Model } from 'mongoose';
import { ReportSettingsEntity } from '../../models/report-settings.model';
import { requireInternalServiceToken, type InternalMessage } from '../internal-auth';

/**
 * `reports.tenant.purge`. Owned collections per `TENANT_PURGE_OWNED_COLLECTIONS['reports.tenant.purge']`:
 * `reportSettings`, `reports`, `reportRuns`.
 *
 * `reportSettings` is the one owned name with a real backing collection here (`report_settings`,
 * unique-indexed on `tenantId`). `reports` and `reportRuns` are declared owned in
 * `libs/data-authority/src/database-authority.ts` but this service has never had a collection under
 * either literal name. `analytics` carried an identical phantom, `analyticsRollups`, and on
 * 2026-08-19 it was CLOSED BY REMOVAL — deleted from `database-authority.ts`, from
 * `TENANT_PURGE_OWNED_COLLECTIONS` and from that handler's reply in one change (pack-14
 * ADR-009 decision 7), because a declared name nothing owns makes the reply-shape check pass on a
 * fiction. **The same remedy is available here and was deliberately NOT applied**, because
 * `reports`/`reportRuns` may be dead names OR may be the contract's intent for
 * `report_scheduled_ticks`/`report_delivery_event_outbox`, and only the owner of this contract can
 * say which. That is a declaration defect, not something a handler can fix without inventing a
 * mapping nobody approved (`report_scheduled_ticks` and `report_delivery_event_outbox` are the
 * closest real things, but the contract never said either counts as "reports" or "reportRuns").
 * So this reports the honest count for the literal names: `deleteMany` through the raw driver
 * against a collection that has never existed always answers zero, and zero here is a real answer,
 * not a stub — the driver looked, the same way it looked at `reportSettings`.
 */
const GHOST_COLLECTIONS = ['reports', 'reportRuns'] as const;

@Injectable()
export class ReportsTenantPurgeService {
  private readonly logger = new Logger(ReportsTenantPurgeService.name);

  constructor(
    @InjectModel(ReportSettingsEntity.name)
    private readonly reportSettings: Model<ReportSettingsEntity>,
    @InjectConnection()
    private readonly connection: Connection,
  ) {}

  async purgeTenant(payload: InternalMessage & { tenantId?: string }): Promise<TenantPurgeResult> {
    requireInternalServiceToken(payload, 'reports service');
    const tenantId = payload?.tenantId?.trim();
    if (!tenantId) return { ok: false, reason: 'reports_purge_tenant_id_required' };

    try {
      const deleted: Record<string, number> = {};
      const settings = await this.reportSettings.deleteMany({ tenantId }).exec();
      deleted.reportSettings = settings?.deletedCount ?? 0;
      for (const name of GHOST_COLLECTIONS) {
        const result = await this.connection.collection(name).deleteMany({ tenantId });
        deleted[name] = result?.deletedCount ?? 0;
      }
      return { ok: true, deleted };
    } catch (error) {
      this.logger.error(
        `reports.tenant.purge could not clear its collections for tenant ${tenantId}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
      return { ok: false, reason: 'reports_purge_store_unavailable' };
    }
  }
}
