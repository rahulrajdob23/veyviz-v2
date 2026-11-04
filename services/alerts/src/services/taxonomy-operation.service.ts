import {touchActiveAlertsTenant} from '../notification-decisions/alerts-tenant-fence';
import { BadRequestException, ConflictException, Injectable, ServiceUnavailableException, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { startAdaptivePoller, type AdaptivePoller } from '@veyviz/shared/dist/domain/adaptive-poller';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { Types } from 'mongoose';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout } from 'rxjs';
import { TaxonomyOperationEntity } from '../models/taxonomy-operation.model';
import { AlertTypeEntity, type AlertTypeDocument } from '../models/alert-type.model';
import { createInternalTcpClient } from '../common/internal-tcp-client';

/** Persist first, reserve in Topology, commit locally, then release. No lease can unlock an unknown commit. */
@Injectable()
export class TaxonomyOperationService implements OnApplicationBootstrap, OnModuleDestroy {
  private client?: ClientProxy;
  private poller?: AdaptivePoller;
  private draining = false;
  constructor(
    @InjectModel(TaxonomyOperationEntity.name) private readonly operations: Model<TaxonomyOperationEntity>,
    @InjectModel(AlertTypeEntity.name) private readonly types: Model<AlertTypeDocument>,
  ) {}

  onApplicationBootstrap() {
    this.poller = startAdaptivePoller({ activeIntervalMs: 5000, maxIdleIntervalMs: 30000 }, () => this.drain());
    void this.drain().catch(() => undefined);
  }
  async onModuleDestroy() { this.poller?.stop(); await this.client?.close(); }

  async mutate(tenantId: string, existing: Record<string, any>, kind: 'update' | 'delete', patch?: Record<string, unknown>) {
    if (kind === 'update') {
      if (patch && ('_id' in patch || (patch.tenantId !== undefined && patch.tenantId !== tenantId)))
        throw new BadRequestException('Taxonomy row identity cannot change');
      // A deterministic schema refusal must happen before a durable reservation exists.
      try { await new this.types({ ...existing, ...patch, tenantId, _id: existing._id }).validate(); }
      catch { throw new BadRequestException('Invalid Alert Type mutation'); }
    }
    const expected = {
      rowId: String(existing._id), key: existing.key,
      updatedAt: existing.updatedAt ? new Date(existing.updatedAt).toISOString() : null,
      enabled: existing.enabled ?? true, scope: existing.scope ?? null,
      policyOwner: existing.policyOwner ?? null,
    };
    const keys = [...new Set([String(existing.key), ...(typeof patch?.key === 'string' ? [patch.key] : [])])].sort();
    if (!tenantId?.trim() || keys.some((key) => !key.trim() || key.length > 200)) throw new BadRequestException('Invalid taxonomy mutation key');
    // The legacy caller need not supply a new token. Identical payload + observed row version retries one intent.
    let _id = createHash('sha256').update(JSON.stringify({ tenantId, expected, kind, patch: patch ?? null })).digest('hex');
    const previous = await this.operations.findById(_id).lean().exec();
    if (previous?.status === 'rejected' && previous.finishedAt) _id += `:${randomUUID()}`;
    await this.operations.updateOne({ _id }, { $setOnInsert: {
      tenantId, keys, kind, expected, patch, status: 'pending', nextAttemptAt: new Date(),
    } }, { upsert: true }).exec();
    try { await this.resume(_id); } catch {
      await this.retryLater(_id);
      throw new ServiceUnavailableException({ message: 'Taxonomy mutation outcome pending; owner recovery will resolve it', operationId: _id });
    }
    const operation = await this.operations.findById(_id).lean().exec();
    if (operation?.status === 'rejected') throw new ConflictException('Alert Type is referenced, reserved, or changed; reload before retrying');
    if (operation?.status !== 'applied') throw new ServiceUnavailableException('Taxonomy mutation outcome pending');
    return operation.result!;
  }

  async drain() {
    if (this.draining) return false;
    this.draining = true;
    try {
      const rows = await this.operations.find({ finishedAt: { $exists: false }, nextAttemptAt: { $lte: new Date() } }).sort({ nextAttemptAt: 1 }).limit(20).lean().exec();
      for (const row of rows) try { await this.resume(row._id); } catch { await this.retryLater(row._id); }
      return rows.length > 0;
    } finally { this.draining = false; }
  }

  async resume(id: string) {
    let operation = await this.operations.findById(id).lean().exec();
    if (!operation || operation.finishedAt) return;
    if (operation.status === 'pending') {
      const ack = await this.send('taxonomy.mutation.reserve', operation);
      if (!['reserved', 'rejected', 'finished'].includes(ack.status)) throw new Error('TAXONOMY_RESERVATION_ACK_INVALID');
      if (ack.status === 'finished') {
        // Another replica can finish while this request is awaiting its old reservation response.
        operation = await this.operations.findById(id).lean().exec();
        if (!operation || operation.status === 'pending') throw new Error('TAXONOMY_RECEIPT_NOT_TERMINAL');
      } else {
        const session = await this.operations.db.startSession();
        try {
          await session.withTransaction(async () => {
            const current = await this.operations.findById(id).session(session).lean().exec();
            if (!current || current.status !== 'pending') return;
            await touchActiveAlertsTenant(this.operations.db,session,current.tenantId);
            let result: Record<string, unknown> | null = null;
            if (ack.status === 'reserved') {
              const expected = current.expected;
              const filter = {
                _id: new Types.ObjectId(String(expected.rowId)), tenantId: current.tenantId,
                key: expected.key,
                enabled: expected.enabled === false ? false : { $ne: false },
                scope: expected.scope ?? null,
                updatedAt: expected.updatedAt ? new Date(String(expected.updatedAt)) : { $exists: false },
                ...(expected.policyOwner ? { policyOwner: expected.policyOwner } : { policyOwner: { $exists: false } }),
              };
              const row = current.kind === 'delete'
                ? await this.types.findOneAndDelete(filter, { session }).lean().exec()
                : await this.types.findOneAndUpdate(filter, { $set: current.patch }, { session, new: true }).lean().exec();
              if (row) result = current.kind === 'delete' ? { id: String(row.id ?? row._id), deleted: true } : JSON.parse(JSON.stringify(row));
            }
            await this.operations.updateOne({ _id: id, status: 'pending' }, { $set: {
              status: result ? 'applied' : 'rejected', ...(result ? { result } : {}),
            } }, { session }).exec();
          });
        } finally { await session.endSession(); }
      }
      operation = await this.operations.findById(id).lean().exec();
    }
    if (!operation || operation.status === 'pending') throw new Error('TAXONOMY_RECEIPT_NOT_TERMINAL');
    const ack = await this.send('taxonomy.mutation.finish', operation);
    if (!['finished', 'rejected'].includes(ack.status)) throw new Error('TAXONOMY_COMPLETION_ACK_INVALID');
    await this.operations.updateOne({ _id: id, status: operation.status }, { $set: { finishedAt: new Date() }, $unset: { nextAttemptAt: 1 } }).exec();
  }

  purgeTenant(tenantId: string) { return this.operations.deleteMany({ tenantId }).exec(); }

  async status(tenantId: string, operationId: string) {
    const operation = await this.operations.findOne({ _id: operationId, tenantId }).lean().exec();
    return operation ? { tenantId, operationId, keys: operation.keys, status: operation.status } : null;
  }

  private async retryLater(id: string) {
    await this.operations.updateOne({ _id: id, finishedAt: { $exists: false } }, {
      $set: { nextAttemptAt: new Date(Date.now() + 30000) }, $inc: { attempts: 1 },
    }).exec();
  }
  private async send(command: string, operation: TaxonomyOperationEntity) {
    const tokenFile = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
    const internalToken = tokenFile ? readFileSync(tokenFile, 'utf8').trim() : process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!internalToken) throw new Error('INTERNAL_SERVICE_TOKEN_REQUIRED');
    this.client ??= createInternalTcpClient({ hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'], portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'], defaultHost: 'topology-service' });
    const ack = await firstValueFrom(this.client.send<{ operationId: string; keys: string[]; status: string }>(
      { cmd: command }, { tenantId: operation.tenantId, operationId: operation._id, keys: operation.keys, internalToken },
    ).pipe(timeout(5000)));
    if (ack?.operationId !== operation._id || JSON.stringify(ack.keys) !== JSON.stringify(operation.keys)) throw new Error('TAXONOMY_ACK_MISMATCH');
    return ack;
  }
}
