import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
// The outbox status vocabulary is owned by the shared operations-ledger contract; this model used
// to keep a hand-written copy of the same five values, which could silently disagree with it.
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules.
import type { OperationsLedgerOutboxStatus } from '@veyviz/shared/dist/domain/operations-ledger';

export type { OperationsLedgerOutboxStatus };

@Schema({ collection: 'operations_ledger_outbox_events', versionKey: false, timestamps: true })
export class OperationsLedgerOutboxEventEntity {
  @Prop({ required: true, index: true })
  id!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  eventId!: string;

  @Prop({ required: true, index: true })
  eventType!: string;

  @Prop({ required: true, index: true })
  sourceService!: string;

  @Prop({ enum: ['inbound', 'outbound'] })
  direction?: 'inbound' | 'outbound';

  @Prop({ required: true, index: true })
  idempotencyKey!: string;

  @Prop({ index: true })
  replayKey?: string;

  @Prop({ required: true, index: true, default: 'pending' })
  status!: OperationsLedgerOutboxStatus;

  @Prop({ type: Object, required: true })
  envelope!: Record<string, unknown>;

  @Prop({ type: Object })
  i5AcceptedSource?: { version: 1; sourceEventId: string; envelopeDigest: string };

  @Prop({ type: Object })
  ledgerFactDelivery?: { state: 'reserved' | 'accepted'; body: Record<string, any> };

  @Prop({ required: true, default: 0 })
  attempts!: number;

  @Prop({ required: true, index: true })
  availableAt!: Date;

  @Prop()
  processingStartedAt?: Date;

  @Prop()
  processedAt?: Date;

  @Prop()
  deadLetteredAt?: Date;

  @Prop()
  failedAt?: Date;

  @Prop()
  lastErrorCode?: string;

  @Prop()
  lastErrorMessage?: string;
}


export const OperationsLedgerOutboxEventSchema = SchemaFactory.createForClass(
  OperationsLedgerOutboxEventEntity,
);

OperationsLedgerOutboxEventSchema.index(
  { tenantId: 1, idempotencyKey: 1 },
  { unique: true, name: 'operations_ledger_outbox_tenant_idempotency_unique' },
);
OperationsLedgerOutboxEventSchema.index(
  { tenantId: 1, status: 1, availableAt: 1 },
  { name: 'operations_ledger_outbox_replay_due' },
);
OperationsLedgerOutboxEventSchema.index(
  { tenantId: 1, eventType: 1, status: 1 },
  { name: 'operations_ledger_outbox_visibility' },
);
OperationsLedgerOutboxEventSchema.index(
  { tenantId: 1, 'ledgerFactDelivery.body.cameraId': 1, 'ledgerFactDelivery.body.sourceEventIds': 1 },
  { name: 'operations_ledger_fact_reservation_lookup', partialFilterExpression: { 'ledgerFactDelivery.body.cameraId': { $exists: true } } },
);
OperationsLedgerOutboxEventSchema.index(
  { tenantId: 1, 'ledgerFactDelivery.state': 1 },
  { name: 'operations_ledger_fact_reservation_state', partialFilterExpression: { 'ledgerFactDelivery.state': { $exists: true } } },
);
