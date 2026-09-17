import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { TenantPurgeResult } from '@veyviz/contracts';
import type { Model } from 'mongoose';
import { WatchlistMatchEntity } from '../../models/watchlist-match.model';
import { WatchlistPersonEntity } from '../../models/watchlist-person.model';
import { WatchlistPolicyEntity } from '../../models/watchlist-policy.model';
import { WatchlistSubscriberEntity } from '../../models/watchlist-subscriber.model';
import { WatchlistSyncConfigEntity } from '../../models/watchlist-sync-config.model';
import { StorageService } from '../../services/storage.service';

/**
 * `watchlist.tenant.purge` — the contract owns
 * `['watchlists','watchlistPeople','watchlistChanges','watchlistMatches','watchlistSyncConfig']`
 * (`TENANT_PURGE_OWNED_COLLECTIONS['watchlist.tenant.purge']`).
 *
 * `watchlists` AND `watchlistChanges` HAVE NO BACKING COLLECTION. A "watchlist" is just the
 * tenant's whole set of people — there is no separate document — and `watchlist.changes` is a
 * projection computed over people/matches at read time, never stored. Reported as a hard `0`
 * rather than dropped: the driver refuses a `deleted` map that does not cover every declared key,
 * and omitting one reads as "never looked" forever.
 *
 * TWO REAL COLLECTIONS THE CONTRACT DOES NOT NAME — `watchlist_policies` and
 * `watchlist_subscribers` — are purged and reported anyway. Extra keys are allowed on the reply,
 * and leaving live tenant rows behind because the contract never named the collection is not a
 * defensible reading of "purged".
 */
const NO_BACKING_COLLECTION_KEYS = ['watchlists', 'watchlistChanges'] as const;

/**
 * PACING FOR THE ONE PART OF THIS PURGE THAT IS NOT A `deleteMany`.
 *
 * Four of the five collections are a single indexed `deleteMany` and are bounded by the database.
 * The people are not: each person carries face images in GCS, and an object delete is a network
 * round trip. The driver allows 30 s (`TENANCY_PURGE_RPC_TIMEOUT_MS`) on the premise its own
 * comment states -- "a purge is a bounded set of deleteMany calls, not a scan" -- which is false
 * here. Scanning every person, deleting every face one at a time and only then deleting the rows
 * meant a tenant with a few thousand enrolled faces timed out having deleted nothing, and each of
 * the eight attempts repeated the same scan from the start: the purge could never complete.
 *
 * So the people are paged, and each page's ROWS are deleted as soon as its objects are. That is the
 * whole point -- not speed, RECORDED PROGRESS: a run that stops on the deadline leaves a strictly
 * smaller set for the next attempt, and the next page is just the next `find` because the rows
 * behind it are gone. A run that does not finish reports a retryable refusal rather than `ok`.
 */
const WATCHLIST_PURGE_PAGE_SIZE = 250;
const WATCHLIST_PURGE_OBJECT_CONCURRENCY = 16;
const WATCHLIST_PURGE_SOFT_DEADLINE_MS = 20_000;

type StoredFaceRef = { storageKey?: string; storageBucket?: string };

@Injectable()
export class WatchlistTenantPurgeService {
  private readonly logger = new Logger(WatchlistTenantPurgeService.name);

  constructor(
    @InjectModel(WatchlistPersonEntity.name)
    private readonly people: Model<WatchlistPersonEntity>,
    @InjectModel(WatchlistMatchEntity.name)
    private readonly matches: Model<WatchlistMatchEntity>,
    @InjectModel(WatchlistPolicyEntity.name)
    private readonly policies: Model<WatchlistPolicyEntity>,
    @InjectModel(WatchlistSubscriberEntity.name)
    private readonly subscribers: Model<WatchlistSubscriberEntity>,
    @InjectModel(WatchlistSyncConfigEntity.name)
    private readonly syncConfigs: Model<WatchlistSyncConfigEntity>,
    private readonly storage: StorageService,
  ) {}

  /**
   * Every delete below filters on the indexed `tenantId` field the models declare — the one
   * invariant this contract exists to protect. Idempotent: a re-drive after a partial or complete
   * purge finds nothing left and reports honest zeros, which is a success.
   */
  async purgeTenant(tenantId: string): Promise<TenantPurgeResult> {
    // Validated here rather than trusted from the caller. `watchlist.service.ts` does refuse a
    // blank tenantId before reaching this method, so this is defence in depth — but it is the one
    // place where a future caller plus Mongoose's undefined-key stripping turns
    // `deleteMany({tenantId})` into `deleteMany({})`, which is every tenant's watchlist.
    const scope = typeof tenantId === 'string' ? tenantId.trim() : '';
    if (!scope) {
      this.logger.error('watchlist.tenant.purge called with no tenantId; refusing');
      return { ok: false, reason: 'watchlist_purge_tenant_required' };
    }

    try {
      // Face images are biometric personal data (standing constraint: never render an internal
      // key, and this repo already treats faces as the most sensitive residue any owner holds).
      // Best effort and deliberately so — `StorageService.deleteObject` already swallows its own
      // failures (ignoreNotFound, catch-and-warn), so a bucket outage never blocks the row delete
      // that follows; the row is the tenant-facing truth and a stray object is a logged residue,
      // not a purge that quietly reports success while a customer's data still exists.
      //
      // The people rows go with their faces, page by page, so an attempt that runs out of time has
      // still made progress. Everything after this line is a bounded indexed deleteMany.
      const people = await this.purgePeopleAndFaces(scope);
      if (!people.complete) {
        // NOT `ok`. `ok` means this owner holds nothing more for this tenant and the driver
        // advances the whole fan-out on it — answering it mid-way is a customer's enrolled faces
        // surviving a deletion the console called complete. Retryable and cheap: the rows this run
        // deleted are gone, so the next attempt starts against a strictly smaller set.
        this.logger.warn(
          `watchlist.tenant.purge removed ${people.deleted} people for tenant ${scope} and has more to do; answering retryable`,
        );
        return { ok: false, reason: 'watchlist_purge_incomplete', retryable: true };
      }

      const [matchResult, policyResult, subscriberResult, syncResult] = await Promise.all([
        this.matches.deleteMany({ tenantId: scope }).exec(),
        this.policies.deleteMany({ tenantId: scope }).exec(),
        this.subscribers.deleteMany({ tenantId: scope }).exec(),
        this.syncConfigs.deleteMany({ tenantId: scope }).exec(),
      ]);

      const deleted: Record<string, number> = {
        watchlistPeople: people.deleted,
        watchlistMatches: matchResult.deletedCount ?? 0,
        watchlistSyncConfig: syncResult.deletedCount ?? 0,
        watchlistPolicies: policyResult.deletedCount ?? 0,
        watchlistSubscribers: subscriberResult.deletedCount ?? 0,
      };
      for (const key of NO_BACKING_COLLECTION_KEYS) deleted[key] = 0;
      return { ok: true, deleted };
    } catch (error) {
      // Terminal, not retryable: a `deleteMany` that throws is either a database this service
      // cannot reach — in which case every other watchlist command is failing too and an operator
      // needs to see that — or a malformed filter, which no retry fixes.
      this.logger.error(
        `watchlist.tenant.purge failed for tenant ${scope}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
      return { ok: false, reason: 'watchlist_purge_store_unavailable' };
    }
  }

  /**
   * Delete this tenant's people a page at a time, each page's face objects first and then its rows,
   * until the tenant has none left or the soft deadline passes.
   *
   * NO CURSOR AND NO SKIP. The next page is simply the next `find`, because the rows behind it have
   * already been deleted — which is also what makes an interrupted run resumable by a plain
   * re-drive rather than by state carried between attempts.
   */
  private async purgePeopleAndFaces(
    tenantId: string,
  ): Promise<{ deleted: number; complete: boolean }> {
    const deadline = Date.now() + WATCHLIST_PURGE_SOFT_DEADLINE_MS;
    let deleted = 0;

    for (;;) {
      const rows = await this.people
        .find({ tenantId }, { faces: 1 })
        .limit(WATCHLIST_PURGE_PAGE_SIZE)
        .lean<Array<{ _id?: unknown; faces?: StoredFaceRef[] }>>()
        .exec();
      if (rows.length === 0) return { deleted, complete: true };

      const objects = rows.flatMap((row) => row.faces ?? []);
      for (let start = 0; start < objects.length; start += WATCHLIST_PURGE_OBJECT_CONCURRENCY) {
        await Promise.all(
          objects
            .slice(start, start + WATCHLIST_PURGE_OBJECT_CONCURRENCY)
            .map((face) => this.deleteFaceObject(tenantId, face)),
        );
      }

      // Scoped to the tenant AND this page's ids. The tenant term alone would be correct and is
      // kept anyway: it is the invariant, and an `_id` list can only ever narrow it.
      const result = await this.people
        .deleteMany({ tenantId, _id: { $in: rows.map((row) => row._id) } })
        .exec();
      deleted += result.deletedCount ?? 0;

      if (rows.length < WATCHLIST_PURGE_PAGE_SIZE) return { deleted, complete: true };
      if (Date.now() >= deadline) return { deleted, complete: false };
    }
  }

  /**
   * THE TENANT PREFIX IS RE-ASSERTED HERE, NOT TRUSTED FROM THE ROW.
   *
   * `watchlist.store.ts` enforces `tenant/<id>/watchlist/<person>/` when a face is WRITTEN, so
   * every key this service has ever persisted is already in scope — but a purge is the one caller
   * that turns a stored string straight into a delete, and a legacy or hand-written row would make
   * a tenant-scoped purge delete an object belonging to somebody else. `recordings` re-asserts its
   * own prefix through `requireTenantScopedObjectKey` for exactly this reason; this is the same
   * check, in the same shape, on the more sensitive data.
   *
   * The person segment is deliberately NOT required: this runs from a projection that does not
   * carry `personId`, and the tenant segment is what the cross-tenant invariant needs.
   */
  private async deleteFaceObject(tenantId: string, face: StoredFaceRef): Promise<void> {
    const objectKey = face.storageKey?.trim();
    const bucket = face.storageBucket?.trim() || process.env.GCS_WATCHLIST_BUCKET?.trim();
    if (!objectKey || !bucket) return;
    if (!objectKey.startsWith(`tenant/${encodeURIComponent(tenantId)}/watchlist/`)) {
      this.logger.error(
        `watchlist.tenant.purge: refusing to delete a face object outside tenant ${tenantId}'s scope`,
      );
      return;
    }
    await this.storage.deleteObject(bucket, objectKey);
  }
}
