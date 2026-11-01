import { Injectable, Logger } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import type { TenantPurgeResult } from '@veyviz/contracts';
import type { Connection, Model } from 'mongoose';
import { ReportSettingsEntity } from '../../models/report-settings.model';
import { requireInternalServiceToken, type InternalMessage } from '../internal-auth';

// Physical projection collections are grouped under the existing logical reportRuns purge key,
// preserving the cross-service tenant-purge contract while clearing every Reports-owned fact.
const OWNED_RAW_COLLECTION_GROUPS = {
  reports: ['reports'],
  reportRuns: [
    'reportRuns',
    'report_generation_requests',
    'report_incident_projection_cursors',
    'report_incident_detections',
    'report_incident_mutations',
    'report_incident_bucket_summaries',
    'report_incident_time_buckets',
    'report_incident_time_bucket_cursors',
    'report_incident_projection_cursors_v2',
    'report_incident_detections_v2',
    'report_incident_mutations_v2',
    'report_incident_time_buckets_v2',
    'report_incident_time_bucket_cursors_v2',
  ],
} as const;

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
      for (const [logicalName, physicalNames] of Object.entries(OWNED_RAW_COLLECTION_GROUPS)) {
        let count = 0;
        for (const physicalName of physicalNames) {
          const result = await this.connection.collection(physicalName).deleteMany({ tenantId });
          count += result?.deletedCount ?? 0;
        }
        deleted[logicalName] = count;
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
