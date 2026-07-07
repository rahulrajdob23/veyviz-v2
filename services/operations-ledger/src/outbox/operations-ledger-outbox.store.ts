import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { randomUUID } from 'node:crypto';
import type { Collection, Connection } from 'mongoose';
import type { OperationsLedgerCommand } from '../contracts/operations-ledger-command-contracts';

export const OPERATIONS_LEDGER_OUTBOX_COLLECTION = 'operation_outbox';
export const OPERATIONS_LEDGER_OUTBOX_SCHEMA_VERSION = 1;

export type OperationsLedgerOutboxStatus = 'pending' | 'publishing' | 'published' | 'failed';

export type OperationsLedgerOutboxEvent = {
  _id: string;
  tenantId: string;
  command: OperationsLedgerCommand;
  eventType: string;
  payloadDigest: string;
  status: OperationsLedgerOutboxStatus;
  attempts: number;
  availableAt: Date;
  createdAt: Date;
  updatedAt: Date;
  schemaVersion: number;
  publishedAt?: Date;
  failedAt?: Date;
  lastErrorCode?: string;
};

const TENANT_SCOPED_OUTBOX_FILTER = {
  tenantId: { $type: 'string', $ne: '' },
} as const;

type OperationsLedgerOutboxReplayFilter = {
  tenantId: { $type: 'string'; $ne: string };
  status: { $in: Array<'pending' | 'failed'> };
  availableAt: { $lte: Date };
};

@Injectable()
export class OperationsLedgerOutboxStore {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  async enqueue(input: {
    tenantId: string;
    command: OperationsLedgerCommand;
    eventType: string;
    payloadDigest: string;
    availableAt?: Date;
  }) {
    const now = new Date();
    const event: OperationsLedgerOutboxEvent = {
      _id: randomUUID(),
      tenantId: this.requireTenant(input.tenantId),
      command: input.command,
      eventType: input.eventType,
      payloadDigest: input.payloadDigest,
      status: 'pending',
      attempts: 0,
      availableAt: input.availableAt ?? now,
      createdAt: now,
      updatedAt: now,
      schemaVersion: OPERATIONS_LEDGER_OUTBOX_SCHEMA_VERSION,
    };
    await this.collection().insertOne(event);
    return event;
  }

  async claimDue(limit = 10, now = new Date()) {
    const boundedLimit = Math.max(1, Math.min(limit, 100));
    const claimed: OperationsLedgerOutboxEvent[] = [];

    for (let index = 0; index < boundedLimit; index += 1) {
      const result = await this.collection().findOneAndUpdate(
        {
          ...TENANT_SCOPED_OUTBOX_FILTER,
          status: { $in: ['pending', 'failed'] },
          availableAt: { $lte: now },
        },
        {
          $set: {
            status: 'publishing',
            updatedAt: now,
          },
          $inc: { attempts: 1 },
        },
        {
          returnDocument: 'after',
          sort: { availableAt: 1, createdAt: 1 },
        },
      );
      if (!result) break;
      claimed.push(result);
    }

    return claimed;
  }

  async markPublished(
    event: Pick<OperationsLedgerOutboxEvent, '_id' | 'tenantId'>,
    now = new Date(),
  ) {
    await this.collection().updateOne(
      { _id: event._id, tenantId: event.tenantId, status: 'publishing' },
      {
        $set: {
          status: 'published',
          publishedAt: now,
          updatedAt: now,
        },
        $unset: { lastErrorCode: '' },
      },
    );
  }

  async markFailed(
    event: Pick<OperationsLedgerOutboxEvent, '_id' | 'tenantId'>,
    errorCode: string,
    retryAt: Date,
  ) {
    const now = new Date();
    await this.collection().updateOne(
      { _id: event._id, tenantId: event.tenantId, status: 'publishing' },
      {
        $set: {
          status: 'failed',
          failedAt: now,
          updatedAt: now,
          availableAt: retryAt,
          lastErrorCode: errorCode,
        },
      },
    );
  }

  async countByStatus() {
    const rows = await this.collection()
      .aggregate<{ _id: OperationsLedgerOutboxStatus; count: number }>([
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ])
      .toArray();
    return Object.fromEntries(rows.map((row) => [row._id, row.count]));
  }

  private collection(): Collection<OperationsLedgerOutboxEvent> {
    return this.connection.collection<OperationsLedgerOutboxEvent>(
      OPERATIONS_LEDGER_OUTBOX_COLLECTION,
    );
  }

  private requireTenant(tenantId: string) {
    const normalizedTenantId = tenantId.trim();
    if (!normalizedTenantId) {
      throw new Error('tenantId is required');
    }
    return normalizedTenantId;
  }
}

export function buildOperationsLedgerOutboxReplayFilter(now = new Date()) {
  return {
    ...TENANT_SCOPED_OUTBOX_FILTER,
    status: { $in: ['pending', 'failed'] },
    availableAt: { $lte: now },
  } satisfies OperationsLedgerOutboxReplayFilter;
}
