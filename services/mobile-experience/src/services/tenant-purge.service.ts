import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { TenantPurgeResult } from '@veyviz/contracts';
import type { Model } from 'mongoose';
import { MobileNotificationEntity } from '../models/mobile-notification.model';
import { MobileNotificationReceiptEntity } from '../models/mobile-notification-receipt.model';

/**
 * `mobile-experience.tenant.purge`.
 *
 * Both owned collections already carry a TTL index (`expiresAt` on each), so this purge is a
 * race-free acceleration of a cleanup Mongo performs on its own, not the only path to zero.
 *
 * `mobile_push_devices` (FCM tokens) is DELIBERATELY NOT TOUCHED HERE. `TENANT_PURGE_OWNED_COLLECTIONS`
 * names only `mobileNotifications` and `mobileNotificationReceipts` for this command — reaching
 * outside that declared set would report a purge that the contract's own coverage check cannot see
 * and that no `deleted` key accounts for. It is a real residue (device identifiers for a deleted
 * customer's staff survive), flagged for the owner separately; this handler's contract is these two.
 */
const PURGED_COLLECTIONS = ['mobileNotifications', 'mobileNotificationReceipts'] as const;

@Injectable()
export class MobileExperienceTenantPurgeService {
  private readonly logger = new Logger(MobileExperienceTenantPurgeService.name);

  constructor(
    @InjectModel(MobileNotificationEntity.name)
    private readonly notifications: Model<MobileNotificationEntity>,
    @InjectModel(MobileNotificationReceiptEntity.name)
    private readonly receipts: Model<MobileNotificationReceiptEntity>,
  ) {}

  async purgeTenant(tenantId: string): Promise<TenantPurgeResult> {
    const scope = tenantId.trim();
    if (!scope) {
      return { ok: false, reason: 'mobile_experience_purge_tenant_id_required' };
    }

    const deleted: Record<string, number> = {};
    try {
      for (const [collection, model] of this.tenantScopedModels()) {
        const result = await model.deleteMany({ tenantId: scope }).exec();
        deleted[collection] = result?.deletedCount ?? 0;
      }
    } catch (error) {
      this.logger.error(
        `mobile-experience.tenant.purge could not clear its own collections for tenant ${scope}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
      return { ok: false, reason: 'mobile_experience_purge_store_unavailable' };
    }
    return { ok: true, deleted };
  }

  /**
   * PAIRED WITH `PURGED_COLLECTIONS`, and the pairing is asserted rather than trusted — same shape
   * as `iam`'s reference implementation, for the same reason: two lists meant to agree that nothing
   * compares is how a collection quietly stops being purged while the reply still says `ok`.
   */
  private tenantScopedModels(): ReadonlyArray<readonly [string, Model<unknown>]> {
    const models = [this.notifications, this.receipts] as unknown as Model<unknown>[];
    if (models.length !== PURGED_COLLECTIONS.length) {
      throw new Error('mobile-experience purge collection list and model list disagree');
    }
    return PURGED_COLLECTIONS.map((collection, index) => [collection, models[index]] as const);
  }
}
