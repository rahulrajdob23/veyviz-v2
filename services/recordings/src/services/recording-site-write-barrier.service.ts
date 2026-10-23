import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Model } from 'mongoose';
import { RecordingSiteWriteBarrierEntity } from '../models/recording-site-write-barrier.model';

@Injectable()
export class RecordingSiteWriteBarrierService {
  constructor(@InjectModel(RecordingSiteWriteBarrierEntity.name)
    private readonly barriers: Model<RecordingSiteWriteBarrierEntity>) {}

  async withActiveWrite<T>(tenantId: string, siteId: string, write: (session: ClientSession) => Promise<T>) {
    const scope = this.scope(tenantId, siteId);
    await this.ensure(scope);
    const session = await this.barriers.db.startSession();
    try {
      let result!: T;
      await session.withTransaction(async () => {
        const barrier = await this.barriers.findOneAndUpdate(
          { ...scope, archived: false }, { $inc: { activityVersion: 1 } }, { new: true, session },
        ).lean().exec();
        if (!barrier) throw new ForbiddenException('Site is archived; new recording activity is disabled');
        result = await write(session);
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

  private scope(tenantId: string, siteId: string) {
    for (const value of [tenantId, siteId]) {
      if (typeof value !== 'string' || !value.trim() || value !== value.trim())
        throw new BadRequestException('Canonical tenantId and siteId are required');
    }
    return { _id: JSON.stringify([tenantId, siteId]), tenantId, siteId };
  }

  private async ensure(scope: { _id: string; tenantId: string; siteId: string }) {
    try {
      await this.barriers.updateOne(scope, { $setOnInsert: { ...scope, archived: false, activityVersion: 0, uploadsExpireAt: 0 } }, { upsert: true, writeConcern: { w: 'majority' } }).exec();
    } catch (error) {
      if (!(error && typeof error === 'object' && (error as { code?: number }).code === 11000)) throw error;
      // Another request created the same unique owner barrier; never reopen it.
    }
  }
}
