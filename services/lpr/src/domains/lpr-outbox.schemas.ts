import { Schema } from 'mongoose';

export const LPR_OUTBOX_EVENT_MODEL = 'LprOutboxEvent';

export type LprOutboxEventStatus = 'pending' | 'processing' | 'published' | 'dead' | 'unknown';

export type LprOutboxEventDocument = {
  eventId: string;
  tenantId: string;
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  schemaVersion: number;
  status: LprOutboxEventStatus;
  attemptCount: number;
  maxAttempts: number;
  occurredAt: Date;
  nextAttemptAt: Date;
  publishedAt?: Date;
  lastError?: string;
  payload: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  idempotencyKey?: string;
};

export const LprOutboxEventSchema = new Schema<LprOutboxEventDocument>(
  {
    eventId: { type: String, required: true, unique: true, index: true },
    tenantId: { type: String, required: true, index: true },
    eventType: { type: String, required: true, index: true },
    aggregateType: { type: String, required: true, index: true },
    aggregateId: { type: String, required: true, index: true },
    schemaVersion: { type: Number, required: true, default: 1 },
    status: { type: String, required: true, default: 'pending', index: true },
    attemptCount: { type: Number, required: true, default: 0 },
    maxAttempts: { type: Number, required: true, default: 5 },
    occurredAt: { type: Date, required: true, index: true },
    nextAttemptAt: { type: Date, required: true, index: true },
    publishedAt: { type: Date },
    lastError: { type: String },
    payload: { type: Object, required: true },
    metadata: { type: Object },
    idempotencyKey: { type: String, index: true },
  },
  { collection: 'lpr_outbox_events', versionKey: false },
);

LprOutboxEventSchema.index({ tenantId: 1, status: 1, nextAttemptAt: 1, occurredAt: 1 });
LprOutboxEventSchema.index({ tenantId: 1, aggregateType: 1, aggregateId: 1, occurredAt: -1 });
LprOutboxEventSchema.index({ tenantId: 1, idempotencyKey: 1 }, { unique: true, sparse: true });
// Serves claimPendingAnalyticsSummaryFact, which filters on eventType + status + nextAttemptAt
// with no tenantId, so the tenant-prefixed index above cannot serve it.
LprOutboxEventSchema.index(
  { eventType: 1, status: 1, nextAttemptAt: 1, occurredAt: 1 },
  { name: 'lpr_outbox_event_status_due' },
);
