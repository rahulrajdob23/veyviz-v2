import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Model } from 'mongoose';
import { HistoricalSessionEntity } from './historical-session.model';

export type HistoricalSessionRecord = HistoricalSessionEntity;
export type NewHistoricalSession = Omit<HistoricalSessionRecord, 'slot'>;

@Injectable()
export class HistoricalSessionStore {
  constructor(@InjectModel(HistoricalSessionEntity.name) private readonly model: Model<HistoricalSessionEntity>) {}

  find(tenantId: string, id: string) {
    return this.model.findOne({ tenantId, id }).lean<HistoricalSessionRecord>().exec();
  }

  findRequest(tenantId: string, principalBindingHash: string, idempotencyKeyHash: string) {
    return this.model.findOne({ tenantId, principalBindingHash, idempotencyKeyHash }).lean<HistoricalSessionRecord>().exec();
  }

  async reserve(row: NewHistoricalSession, capacity: number, session?: ClientSession) {
    if (session) {
      const [created] = await this.model.create([{ ...row, slot: 0 }], { session });
      return created.toObject() as HistoricalSessionRecord;
    }
    for (let slot = 0; slot < capacity; slot += 1) {
      try {
        const created = await this.model.create({ ...row, slot });
        return created.toObject() as HistoricalSessionRecord;
      } catch (error) {
        if ((error as { code?: number })?.code !== 11000) throw error;
        const sameRequest = await this.findRequest(row.tenantId, row.principalBindingHash, row.idempotencyKeyHash);
        if (sameRequest) return sameRequest;
      }
    }
    return null;
  }

  compareAndSet(row: HistoricalSessionRecord, patch: Partial<HistoricalSessionRecord>, now: number, session?: ClientSession) {
    const set = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));
    const unset = Object.fromEntries(Object.entries(patch).filter(([, value]) => value === undefined).map(([key]) => [key, 1]));
    return this.model.findOneAndUpdate({ tenantId: row.tenantId, id: row.id, revision: row.revision }, {
      $set: { ...set, revision: row.revision + 1, updatedAt: new Date(now) },
      ...(Object.keys(unset).length ? { $unset: unset } : {}),
    }, { new: true, ...(session ? { session } : {}) }).lean<HistoricalSessionRecord>().exec();
  }

  due(now: number, limit: number, tenantId?: string) {
    return this.model.find({ ...(tenantId ? { tenantId } : {}), capacityLeaseActive: true, $and: [
      { $or: [{ nextCleanupAt: { $exists: false } }, { nextCleanupAt: { $lte: new Date(now) } }] },
      { $or: [{ leaseExpiresAt: { $lte: new Date(now) } }, { state: 'opening', startupExpiresAt: { $lte: new Date(now) } }, { state: 'closing' }] },
    ] }).sort({ nextCleanupAt: 1, leaseExpiresAt: 1, id: 1 }).limit(limit).lean<HistoricalSessionRecord[]>().exec();
  }

  activeTenant(tenantId: string, limit = 100) {
    return this.model.find({ tenantId, capacityLeaseActive: true }).sort({ id: 1 }).limit(limit).lean<HistoricalSessionRecord[]>().exec();
  }

  activeConnector(tenantId: string, connectorId: string) {
    return this.model.find({ tenantId, connectorId, capacityLeaseActive: true }).sort({ id: 1 }).limit(32).lean<HistoricalSessionRecord[]>().exec();
  }

  async deleteClosedTenant(tenantId: string) {
    return (await this.model.deleteMany({ tenantId, state: 'closed', capacityLeaseActive: false }).exec()).deletedCount;
  }
}
