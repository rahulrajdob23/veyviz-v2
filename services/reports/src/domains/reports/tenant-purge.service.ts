import { Injectable, Logger } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import type { TenantPurgeResult } from '@veyviz/contracts';
import type { Connection, Model } from 'mongoose';
import { ReportSettingsEntity } from '../../models/report-settings.model';
import { requireInternalServiceToken, type InternalMessage } from '../internal-auth';

// Both literal collections are Reports-owned and purged with tenant settings.
// reportRuns stores immutable report facts and the persisted explanation.
const OWNED_RAW_COLLECTIONS = ['reports', 'reportRuns'] as const;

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
      for (const name of OWNED_RAW_COLLECTIONS) {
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
