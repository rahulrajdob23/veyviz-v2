import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import type { ReportRunContext } from '../services/report-run-context';

/**
 * One row per (tenant, scheduled minute) that any replica has decided is due.
 *
 * The scheduling tick used to be de-duplicated by an in-memory Map, which is only
 * a lock while there is exactly one pod — which is why the chart pinned this
 * service to a single replica. This row is the durable version of that Map: the
 * unique index below is what makes two replicas deciding the same tenant is due
 * at the same minute resolve to one winner, and `claimExpiresAt` is what lets the
 * winner's crash be taken over rather than silently swallowing that minute's
 * report.
 *
 * Same mechanism as the delivery worker's claim on `notification_delivery_jobs`
 * and the analytics episode lease: an atomic conditional findOneAndUpdate with an
 * expiry, no new dependency and no external lock service.
 *
 * The lease is per tick, not per tenant, so a slow tick can only ever block its
 * own minute — the next minute is a different key and is claimed independently.
 */
@Schema({
  collection: 'report_scheduled_ticks',
  versionKey: false,
  timestamps: true,
})
export class ScheduledReportTickEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  /** cron expression | timezone | resolved local minute — the identity of one scheduled firing. */
  @Prop({ required: true })
  tickKey!: string;

  @Prop()
  scheduledAt?: Date;

  @Prop({ type: Object })
  executionContext?: ReportRunContext;

  @Prop()
  lastError?: string;

  @Prop()
  claimToken?: string;

  @Prop()
  claimedAt?: Date;

  @Prop()
  claimExpiresAt?: Date;

  @Prop()
  completedAt?: Date;

  @Prop({ required: true })
  expiresAt!: Date;

  createdAt?: Date;
  updatedAt?: Date;
}

export type ScheduledReportTickDocument = HydratedDocument<ScheduledReportTickEntity>;

export const ScheduledReportTickSchema = SchemaFactory.createForClass(ScheduledReportTickEntity);

// Tenant-scoped, like every unique index in this platform: the same minute in two
// tenants is two independent ticks. This index is the mutual exclusion — an upsert
// that loses the race fails with a duplicate key error instead of writing a second
// claim on the same firing.
ScheduledReportTickSchema.index(
  { tenantId: 1, tickKey: 1 },
  { name: 'report_scheduled_tick_tenant_key_unique', unique: true },
);
ScheduledReportTickSchema.index(
  { expiresAt: 1 },
  { name: 'report_scheduled_tick_expires_ttl', expireAfterSeconds: 0 },
);
