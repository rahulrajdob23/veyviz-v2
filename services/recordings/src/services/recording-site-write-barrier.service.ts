import { BadRequestException, ConflictException, ForbiddenException, Injectable, Optional, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Model } from 'mongoose';
import { RecordingSiteWriteBarrierEntity } from '../models/recording-site-write-barrier.model';
import { RecordingCleanupAuthorizer } from '../retention/recording-cleanup-authorizer.service';

const TENANT_FENCE = '__tenant_write_fence__';

@Injectable()
export class RecordingSiteWriteBarrierService {
  constructor(@InjectModel(RecordingSiteWriteBarrierEntity.name)
    private readonly barriers: Model<RecordingSiteWriteBarrierEntity>,
    @Optional() private readonly authorizer?: RecordingCleanupAuthorizer) {}

  async withActiveWrite<T>(tenantId: string, siteId: string, write: (session: ClientSession) => Promise<T>) {
    const scope = this.scope(tenantId, siteId);
    if (siteId === TENANT_FENCE) throw new BadRequestException('Reserved recording site scope');
    if (!this.authorizer) throw new ServiceUnavailableException('Recording tenant lifecycle authority unavailable');
    await this.authorizer.assertTenantWriteAllowed(tenantId);
    const session = await this.barriers.db.startSession();
    try {
      let result!: T;
      await session.withTransaction(async () => {
        const tenantScope = this.scope(tenantId, TENANT_FENCE);
        await this.ensure(tenantScope, session);
        await this.ensure(scope, session);
        const tenant = await this.barriers.findOneAndUpdate({ ...tenantScope, archived: false },
          { $inc: { activityVersion: 1 } }, { new: true, session }).lean().exec();
        if (!tenant) throw new ForbiddenException('Tenant recording writes are fenced');
        const barrier = await this.barriers.findOneAndUpdate(
          { ...scope, archived: false }, { $inc: { activityVersion: 1 } }, { new: true, session },
        ).lean().exec();
        if (!barrier) throw new ForbiddenException('Site is archived; new recording activity is disabled');
        result = await write(session);
        // Any tenant-fence removal races with this transaction's write. A fresh lifecycle
        // check before commit prevents a removed fence from recreating a deleted tenant.
        await this.authorizer!.assertTenantWriteAllowed(tenantId);
      }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
      return result;
    } finally { await session.endSession(); }
  }

  async reserveUpload(tenantId: string, siteId: string, expiresAt: number) {
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now() || expiresAt > Date.now() + 900_000)
      throw new BadRequestException('Invalid recording upload reservation expiry');
    await this.withActiveWrite(tenantId, siteId, async (session) => {
      await this.barriers.updateOne(this.scope(tenantId, siteId), { $max: { uploadsExpireAt: expiresAt } }, { session }).exec();
    });
  }

  async archive(tenantId: string, siteId: string) {
    const scope = this.scope(tenantId, siteId);
    await this.ensure(scope);
    const barrier = await this.barriers.findOneAndUpdate(scope, { $set: { archived: true } }, { new: true, writeConcern: { w: 'majority' } }).lean().exec();
    if (!barrier) throw new Error('Recording archive barrier is unavailable');
    const uploadsExpireAt = barrier.uploadsExpireAt ?? 0;
    return { tenantId, siteId, state: uploadsExpireAt > Date.now() ? 'pending' as const : 'applied' as const, uploadsExpireAt };
  }

  /** Legacy signed capabilities are not revoked by an ingest or a consumed grant. */
  async hasOutstandingUploadCapability(tenantId: string, siteId?: string, now = Date.now()) {
    if (typeof tenantId !== 'string' || !tenantId.trim() || tenantId !== tenantId.trim()) throw new BadRequestException('Canonical tenantId is required');
    if (siteId !== undefined) this.scope(tenantId, siteId);
    return Boolean(await this.barriers.exists({ tenantId, ...(siteId ? { siteId } : {}), uploadsExpireAt: { $gt: now } }));
  }

  async beginTenantPurge(tenantId: string, purgeId?: string) {
    if (!this.authorizer) throw new ServiceUnavailableException('Recording purge authority unavailable');
    await this.authorizer.assertPurgeAllowed(tenantId, purgeId);
    const tenantScope = this.scope(tenantId, TENANT_FENCE);
    await this.ensure(tenantScope);
    await this.barriers.updateOne(tenantScope, { $set: { archived: true }, $inc: { activityVersion: 1 } }, { writeConcern: { w: 'majority' } }).exec();
    await this.authorizer.assertPurgeAllowed(tenantId, purgeId);
    await this.barriers.updateMany({ tenantId }, { $set: { archived: true }, $inc: { activityVersion: 1 } }, { writeConcern: { w: 'majority' } }).exec();
    if (await this.barriers.exists({ tenantId, uploadsExpireAt: { $gt: Date.now() } })) throw new ConflictException('Recording upload capability drain pending');
  }

  async finishTenantPurge(tenantId: string, purgeId?: string) {
    if (!this.authorizer) throw new ServiceUnavailableException('Recording purge authority unavailable');
    await this.authorizer.assertPurgeAllowed(tenantId, purgeId);
    if (await this.barriers.exists({ tenantId, $or: [{ archived: { $ne: true } }, { uploadsExpireAt: { $gt: Date.now() } }] })) throw new ConflictException('Recording write drain pending');
    await this.authorizer.assertPurgeAllowed(tenantId, purgeId);
    const result = await this.barriers.deleteMany({ tenantId, archived: true, uploadsExpireAt: { $lte: Date.now() } }).exec();
    return result.deletedCount;
  }

  private scope(tenantId: string, siteId: string) {
    for (const value of [tenantId, siteId]) {
      if (typeof value !== 'string' || !value.trim() || value !== value.trim())
        throw new BadRequestException('Canonical tenantId and siteId are required');
    }
    return { _id: JSON.stringify([tenantId, siteId]), tenantId, siteId };
  }

  private async ensure(scope: { _id: string; tenantId: string; siteId: string }, session?: ClientSession) {
    try {
      await this.barriers.updateOne(scope, { $setOnInsert: { ...scope, archived: false, activityVersion: 0, uploadsExpireAt: 0 } }, { upsert: true, ...(session ? { session } : { writeConcern: { w: 'majority' as const } }) }).exec();
    } catch (error) {
      if (!(error && typeof error === 'object' && (error as { code?: number }).code === 11000)) throw error;
      // Another request created the same unique owner barrier; never reopen it.
    }
  }
}
