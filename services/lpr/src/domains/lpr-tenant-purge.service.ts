import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { TenantPurgeResult } from '@veyviz/contracts';
import { markLprTenantPurged } from './lpr-tenant-fence';
import type { Model } from 'mongoose';
import { LPR_SNAPSHOT_ADMISSION_MODEL } from '../uploads/lpr-snapshot-upload.model';
import {
  LNPR_EVENT_MODEL,
  LPR_PURPOSE_MODEL,
  LPR_VEHICLE_POLICY_MODEL,
  LPR_VISIT_SESSION_MODEL,
} from './lpr-read.schemas';

type LprDoc = Record<string, unknown>;

/**
 * `lpr.tenant.purge` — deletes every LNPR event, visit session, vehicle policy and purpose-catalog
 * row scoped to one customer tenant. Plate text is personal data, so a filter that could ever reach
 * another tenant's rows would be the worst defect this product can ship — see `TenantPurgeRequest`'s
 * own header in `libs/contracts/src/tenancy-commands.ts`.
 *
 * All four collections are `strict:false` loose schemas (`lpr-read.schemas.ts`), so there is nothing
 * in Mongoose to lean on for correctness here — the reader code proves the field name is `tenantId`
 * (`lpr-read.service.ts:77` etc., `lpr-authority.service.ts:153`), and `deleteMany({tenantId})`
 * matches that. Restated here rather than imported so this file's own scoping is legible without a
 * cross-file jump.
 */
const PURGED_COLLECTIONS = [
  'lnprEvents',
  'lprVisitSessions',
  'lprVehiclePolicies',
  'lprPurposes',
] as const;

@Injectable()
export class LprTenantPurgeService {
  private readonly logger = new Logger(LprTenantPurgeService.name);

  constructor(
    @InjectModel(LNPR_EVENT_MODEL) private readonly lnprEvents: Model<LprDoc>,
    @InjectModel(LPR_VISIT_SESSION_MODEL) private readonly visitSessions: Model<LprDoc>,
    @InjectModel(LPR_VEHICLE_POLICY_MODEL) private readonly vehiclePolicies: Model<LprDoc>,
    @InjectModel(LPR_PURPOSE_MODEL) private readonly purposes: Model<LprDoc>,
    @Optional() @InjectModel(LPR_SNAPSHOT_ADMISSION_MODEL) private readonly snapshotAdmissions?: Model<LprDoc>,
  ) {}

  async purgeTenant(tenantId: string): Promise<TenantPurgeResult> {
    const scope = tenantId.trim();
    if (!scope) {
      return { ok: false, reason: 'lpr_purge_tenant_id_required' };
    }

    // PAIRED WITH `PURGED_COLLECTIONS`, and the pairing is asserted rather than trusted — same
    // shape iam's `tenant-purge.service.ts` uses, for the same reason: a collection named in the
    // report but never actually walked is how a purge quietly leaves rows behind.
    const models: ReadonlyArray<readonly [(typeof PURGED_COLLECTIONS)[number], Model<LprDoc>]> = [
      ['lnprEvents', this.lnprEvents],
      ['lprVisitSessions', this.visitSessions],
      ['lprVehiclePolicies', this.vehiclePolicies],
      ['lprPurposes', this.purposes],
    ];
    if (models.length !== PURGED_COLLECTIONS.length) {
      throw new Error('lpr purge collection list and model list disagree');
    }

    const deleted: Record<string, number> = {};
    try {
      // Retained owner-local tombstone commits before any collection deletion.
      await markLprTenantPurged(this.lnprEvents.db, scope);
      for (const [name, model] of models) {
        const result = await model.deleteMany({ tenantId: scope }).exec();
        deleted[name] = result?.deletedCount ?? 0;
      }
      if (this.snapshotAdmissions) {
        const result = await this.snapshotAdmissions.deleteMany({ tenantId: scope }).exec();
        deleted.lprSnapshotAdmissions = result.deletedCount;
      }
    } catch (error) {
      if (error instanceof Error && error.message === 'LPR_PRIVATE_MEDIA_RECONCILIATION_REQUIRED') {
        return { ok: false, reason: 'lpr_private_media_reconciliation_required' };
      }
      this.logger.error(
        `lpr.tenant.purge could not clear its own collections for tenant ${scope}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
      return { ok: false, reason: 'lpr_purge_store_unavailable' };
    }
    return { ok: true, deleted };
  }
}
