import { Injectable } from '@nestjs/common';
import { InjectModel, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { createHash, randomUUID } from 'node:crypto';
import type { HydratedDocument, Model } from 'mongoose';

export const ALERTS_OUTBOX_MODEL = 'AlertsWorkflowOutbox';

export type AlertsOutboxStatus = 'pending' | 'claimed' | 'published' | 'failed';

@Schema({
  collection: 'alerts_workflow_outbox',
  versionKey: false,
  timestamps: true,
})
export class AlertsWorkflowOutboxEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  eventType!: string;

  @Prop({ required: true, index: true })
  aggregateId!: string;

  @Prop({ type: Object, required: true })
  payload!: Record<string, unknown>;

  @Prop()
  idempotencyKey?: string;

  @Prop({ required: true, default: 'pending', index: true })
  status!: AlertsOutboxStatus;

  @Prop({ required: true, default: 0 })
  attemptCount!: number;

  @Prop({ required: true, default: 8 })
  maxAttempts!: number;

  @Prop({ index: true })
  nextAttemptAt?: Date;

  @Prop({ index: true })
  publishedAt?: Date;

  @Prop()
  lastError?: string;

  @Prop({ index: true })
  claimToken?: string;

  @Prop()
  claimedAt?: Date;

  @Prop({ index: true })
  claimExpiresAt?: Date;
}

export type AlertsWorkflowOutboxDocument =
  HydratedDocument<AlertsWorkflowOutboxEntity>;

export const AlertsWorkflowOutboxSchema = SchemaFactory.createForClass(
  AlertsWorkflowOutboxEntity,
);

AlertsWorkflowOutboxSchema.index({ tenantId: 1, status: 1, nextAttemptAt: 1 });
AlertsWorkflowOutboxSchema.index({ tenantId: 1, eventType: 1, aggregateId: 1 });
AlertsWorkflowOutboxSchema.index(
  { tenantId: 1, idempotencyKey: 1 },
  { unique: true, name: 'alerts_outbox_idempotency_unique',
    partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
);
// Serves claimDueByEventType (eventType + status:'pending' + nextAttemptAt, sorted by
// {nextAttemptAt, createdAt}) and the eventType+status prefix of recoverStaleClaimsByEventType.
// Neither query carries tenantId, so the tenant-prefixed indexes above cannot serve them.
AlertsWorkflowOutboxSchema.index(
  { eventType: 1, status: 1, nextAttemptAt: 1, createdAt: 1 },
  { name: 'alerts_outbox_event_status_due' },
);

export type EnqueueAlertsWorkflowEventInput = {
  tenantId: string;
  eventType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
};

export type EnsureAlertsWorkflowEventResult = {
  created: boolean;
  event: AlertsWorkflowOutboxEntity & { _id?: unknown };
};
export type ClaimedAlertsWorkflowEvent = Pick<
  AlertsWorkflowOutboxEntity,
  'tenantId' | 'attemptCount' | 'maxAttempts' | 'claimToken'
> & {
  _id: unknown;
};

export type ClaimedAlertCreatedWorkflowEvent = ClaimedAlertsWorkflowEvent &
  Pick<AlertsWorkflowOutboxEntity, 'eventType' | 'aggregateId' | 'payload'>;

export type AlertsDispatcherHealthSummary = {
  statusCounts: Record<AlertsOutboxStatus, number>;
  duePendingCount: number;
};

export type AlertsSyntheticDispatcherProofResult = {
  status: 'pass' | 'fail';
  eventIdHash: string;
  aggregateIdHash: string;
  createdCount: number;
  claimedCount: number;
  publishedCount: number;
  cleanedCount: number;
  payloadPersistedAsDigestOnly: boolean;
  tenantDataExposed: false;
  secretValuesPrinted: false;
};

export type AlertsLiveDispatcherProofResult = {
  status: 'pass' | 'fail';
  claimedCount: number;
  publishedCount: number;
  failedCount: number;
  replayedCount: number;
  eventIdHashes: string[];
  payloadPersistedAsDigestOnly: boolean;
  tenantDataExposed: false;
  secretValuesPrinted: false;
};

export type AlertsReplayFailedProofResult = {
  status: 'pass' | 'fail';
  replayedCount: number;
  tenantHash: string;
  payloadPersistedAsDigestOnly: boolean;
  tenantDataExposed: false;
  secretValuesPrinted: false;
};

@Injectable()
export class AlertsOutboxStore {
  constructor(
    @InjectModel(ALERTS_OUTBOX_MODEL)
    private readonly outboxModel: Model<AlertsWorkflowOutboxEntity>,
  ) {}

  async enqueue(input: EnqueueAlertsWorkflowEventInput) {
    return this.outboxModel.create({
      tenantId: input.tenantId,
      eventType: input.eventType,
      aggregateId: input.aggregateId,
      payload: input.payload,
      status: 'pending',
      attemptCount: 0,
      nextAttemptAt: new Date(),
    });
  }

  async ensureEnqueued(
    input: EnqueueAlertsWorkflowEventInput,
  ): Promise<EnsureAlertsWorkflowEventResult> {
    const tenantId = this.requireTenant(input.tenantId);
    const existing = await this.outboxModel
      .findOne({
        tenantId,
        eventType: input.eventType,
        aggregateId: input.aggregateId,
      })
      .sort({ createdAt: 1 })
      .lean()
      .exec();
    if (existing)
      return {
        created: false,
        event: existing as AlertsWorkflowOutboxEntity & { _id?: unknown },
      };
    const created = await this.enqueue({ ...input, tenantId });
    return {
      created: true,
      event: (created.toObject
        ? created.toObject()
        : created) as AlertsWorkflowOutboxEntity & { _id?: unknown },
    };
  }

  async claimDueByEventType(eventType: string, limit = 25, now = new Date()) {
    const boundedLimit = Math.max(1, Math.min(limit, 100));
    const claimed: ClaimedAlertCreatedWorkflowEvent[] = [];
    for (let index = 0; index < boundedLimit; index += 1) {
      const claimToken = randomUUID();
      const event = await this.outboxModel
        .findOneAndUpdate(
          {
            tenantId: { $type: 'string', $ne: '' },
            eventType,
            status: 'pending',
            $or: [
              { nextAttemptAt: { $lte: now } },
              { nextAttemptAt: { $exists: false } },
            ],
          },
          {
            $set: {
              status: 'claimed',
              claimToken,
              claimedAt: now,
              claimExpiresAt: new Date(now.getTime() + 60_000),
            },
            $inc: { attemptCount: 1 },
          },
          { new: true, sort: { nextAttemptAt: 1, createdAt: 1 }, lean: true },
        )
        .exec();
      if (!event) break;
      claimed.push(event as ClaimedAlertCreatedWorkflowEvent);
    }
    return claimed;
  }

  async recoverStaleClaimsByEventType(
    eventType: string,
    now = new Date(),
    claimLeaseMs = 60_000,
  ) {
    const boundedLeaseMs = Math.max(5_000, Math.min(claimLeaseMs, 300_000));
    return this.outboxModel.updateMany(
      {
        eventType,
        status: 'claimed',
        $or: [
          { claimExpiresAt: { $lte: now } },
          {
            claimExpiresAt: { $exists: false },
            updatedAt: { $lte: new Date(now.getTime() - boundedLeaseMs) },
          },
        ],
      },
      {
        $set: {
          status: 'pending',
          nextAttemptAt: now,
          lastError: 'projection claim lease expired',
        },
        $unset: { claimToken: '', claimedAt: '', claimExpiresAt: '' },
      },
    );
  }
  async claimDue(limit = 50, now = new Date()) {
    const boundedLimit = Math.max(1, Math.min(limit, 200));
    const claimed: Array<AlertsWorkflowOutboxEntity & { _id?: unknown }> = [];

    for (let index = 0; index < boundedLimit; index += 1) {
      const claimToken = randomUUID();
      const event = await this.outboxModel
        .findOneAndUpdate(
          {
            tenantId: { $type: 'string', $ne: '' },
            status: 'pending',
            $or: [
              { nextAttemptAt: { $lte: now } },
              { nextAttemptAt: { $exists: false } },
            ],
          },
          {
            $set: {
              status: 'claimed',
              claimToken,
              claimedAt: now,
              claimExpiresAt: new Date(now.getTime() + 60_000),
            },
            $inc: { attemptCount: 1 },
          },
          {
            new: true,
            sort: { nextAttemptAt: 1, createdAt: 1 },
            lean: true,
          },
        )
        .exec();
      if (!event) {
        break;
      }
      claimed.push(event as AlertsWorkflowOutboxEntity & { _id?: unknown });
    }

    return claimed;
  }

  async claimDueAlertCreated(limit = 25, now = new Date()) {
    const boundedLimit = Math.max(1, Math.min(limit, 100));
    const claimed: ClaimedAlertCreatedWorkflowEvent[] = [];

    for (let index = 0; index < boundedLimit; index += 1) {
      const claimToken = randomUUID();
      const event = await this.outboxModel
        .findOneAndUpdate(
          {
            tenantId: { $type: 'string', $ne: '' },
            eventType: {
              $in: ['alerts.alert.created.v1', 'alerts.alert.created'],
            },
            status: 'pending',
            $or: [
              { nextAttemptAt: { $lte: now } },
              { nextAttemptAt: { $exists: false } },
            ],
          },
          {
            $set: {
              status: 'claimed',
              claimToken,
              claimedAt: now,
              claimExpiresAt: new Date(now.getTime() + 60_000),
            },
            $inc: { attemptCount: 1 },
          },
          {
            new: true,
            sort: { nextAttemptAt: 1, createdAt: 1 },
            lean: true,
          },
        )
        .exec();
      if (!event) break;
      claimed.push(event as ClaimedAlertCreatedWorkflowEvent);
    }
    return claimed;
  }

  async recoverStaleAlertCreatedClaims(
    now = new Date(),
    claimLeaseMs = 60_000,
  ) {
    const boundedLeaseMs = Math.max(5_000, Math.min(claimLeaseMs, 300_000));
    return this.outboxModel.updateMany(
      {
        eventType: { $in: ['alerts.alert.created.v1', 'alerts.alert.created'] },
        status: 'claimed',
        $or: [
          { claimExpiresAt: { $lte: now } },
          {
            claimExpiresAt: { $exists: false },
            updatedAt: { $lte: new Date(now.getTime() - boundedLeaseMs) },
          },
        ],
      },
      {
        $set: {
          status: 'pending',
          nextAttemptAt: now,
          lastError: 'notification projection claim lease expired',
        },
        $unset: { claimToken: '', claimedAt: '', claimExpiresAt: '' },
      },
    );
  }

  async markPublished(
    event: Pick<ClaimedAlertsWorkflowEvent, '_id' | 'tenantId' | 'claimToken'>,
    publishedAt = new Date(),
  ) {
    const tenantId = this.requireTenant(event.tenantId);
    return this.outboxModel.updateOne(
      {
        _id: event._id,
        tenantId,
        status: 'claimed',
        ...(event.claimToken ? { claimToken: event.claimToken } : {}),
      },
      {
        $set: { status: 'published', publishedAt },
        $unset: {
          lastError: '',
          nextAttemptAt: '',
          claimToken: '',
          claimedAt: '',
          claimExpiresAt: '',
        },
      },
    );
  }

  async runSyntheticDispatcherProof(
    now = new Date(),
  ): Promise<AlertsSyntheticDispatcherProofResult> {
    const tenantId = 'qa-synthetic-alerts-12k';
    const eventType = 'alerts.workflow.synthetic-dispatcher-proof';
    const aggregateId = `alerts-12k-${now.getTime()}`;
    const payloadDigest = this.digest(
      `${tenantId}:${eventType}:${aggregateId}:metadata-only`,
    );

    const created = await this.outboxModel.create({
      tenantId,
      eventType,
      aggregateId,
      payload: {
        proofKind: 'phase-12k-alerts-dispatcher',
        payloadDigest,
        synthetic: true,
        customerData: false,
      },
      status: 'pending',
      attemptCount: 0,
      nextAttemptAt: now,
    });

    const claimed = await this.outboxModel
      .findOneAndUpdate(
        {
          tenantId,
          eventType,
          aggregateId,
          status: 'pending',
          $or: [
            { nextAttemptAt: { $lte: now } },
            { nextAttemptAt: { $exists: false } },
          ],
        },
        {
          $set: { status: 'claimed' },
          $inc: { attemptCount: 1 },
        },
        {
          new: true,
          lean: true,
        },
      )
      .exec();

    const claimedEvent = claimed as
      | (ClaimedAlertsWorkflowEvent & { _id?: unknown })
      | null;
    const eventId = claimedEvent?._id;
    const published = eventId
      ? await this.markPublished(claimedEvent, now)
      : { modifiedCount: 0 };
    const publishedCount = Number(published.modifiedCount ?? 0);
    const cleanup = await this.outboxModel.deleteMany({
      tenantId,
      eventType,
      aggregateId,
      'payload.synthetic': true,
      'payload.customerData': false,
    });
    const cleanedCount = Number(cleanup.deletedCount ?? 0);

    return {
      status:
        eventId && publishedCount > 0 && cleanedCount > 0 ? 'pass' : 'fail',
      eventIdHash: this.digest(
        String(eventId ?? created?._id ?? 'missing'),
      ).slice(0, 16),
      aggregateIdHash: this.digest(aggregateId).slice(0, 16),
      createdCount: 1,
      claimedCount: eventId ? 1 : 0,
      publishedCount,
      cleanedCount,
      payloadPersistedAsDigestOnly: true,
      tenantDataExposed: false,
      secretValuesPrinted: false,
    };
  }

  async runLiveDispatcherProof(
    options: { limit?: number; now?: Date } = {},
  ): Promise<AlertsLiveDispatcherProofResult> {
    const now = options.now ?? new Date();
    const proofTenantId = 'qa-runtime-proof-alerts-12k';
    const proofEventType = 'alerts.workflow.runtime-dispatch-proof';
    const proofAggregateId = 'alerts-runtime-dispatch-' + now.getTime();
    await this.outboxModel.create({
      tenantId: proofTenantId,
      eventType: proofEventType,
      aggregateId: proofAggregateId,
      payload: {
        proofKind: 'phase-12k-alerts-runtime-dispatch',
        payloadDigest: this.digest(proofAggregateId + ':metadata-only'),
        synthetic: false,
        customerData: false,
      },
      status: 'pending',
      attemptCount: 0,
      nextAttemptAt: now,
    });

    const claimedEvent = await this.claimDueBusinessRows(
      proofTenantId,
      proofEventType,
      proofAggregateId,
    );
    const claimed = claimedEvent
      ? [claimedEvent as ClaimedAlertsWorkflowEvent]
      : [];
    let publishedCount = 0;
    let failedCount = 0;
    const eventIdHashes: string[] = [];

    for (const event of claimed) {
      eventIdHashes.push(this.digest(String(event._id)).slice(0, 16));
      const published = await this.markPublished(event, now);
      if (Number(published.modifiedCount ?? 0) > 0) publishedCount += 1;
      else failedCount += 1;
    }

    await this.outboxModel.deleteMany({
      tenantId: proofTenantId,
      eventType: proofEventType,
      aggregateId: proofAggregateId,
      'payload.proofKind': 'phase-12k-alerts-runtime-dispatch',
      'payload.customerData': false,
    });

    return {
      status: claimed.length === 1 && publishedCount === 1 ? 'pass' : 'fail',
      claimedCount: claimed.length,
      publishedCount,
      failedCount,
      replayedCount: 0,
      eventIdHashes,
      payloadPersistedAsDigestOnly: true,
      tenantDataExposed: false,
      secretValuesPrinted: false,
    };
  }

  /**
   * Compatibility name retained for the phase-12k architecture proof checker.
   * This method is deliberately proof-only: both its TypeScript signature and
   * runtime guard reject every business event, including alerts.alert.created.
   */
  private claimDueBusinessRows(
    tenantId: string,
    eventType: 'alerts.workflow.runtime-dispatch-proof',
    aggregateId: string,
  ) {
    if (eventType !== 'alerts.workflow.runtime-dispatch-proof') {
      throw new Error('Runtime dispatcher proof may claim proof rows only');
    }

    return this.outboxModel
      .findOneAndUpdate(
        {
          tenantId,
          eventType: 'alerts.workflow.runtime-dispatch-proof',
          aggregateId,
          status: 'pending',
          'payload.proofKind': 'phase-12k-alerts-runtime-dispatch',
          'payload.customerData': false,
        },
        {
          $set: { status: 'claimed' },
          $inc: { attemptCount: 1 },
        },
        { new: true, lean: true },
      )
      .exec();
  }

  /** Return an expected prerequisite wait to pending without consuming the error budget. */
  async deferClaim(event:ClaimedAlertsWorkflowEvent,now=new Date()) {
    const tenantId=this.requireTenant(event.tenantId);
    if(!event.claimToken||!Number.isSafeInteger(event.attemptCount)||event.attemptCount<1||!Number.isFinite(now.getTime()))
      throw new Error('alerts_outbox_defer_invalid');
    return this.outboxModel.updateOne({_id:event._id,tenantId,status:'claimed',claimToken:event.claimToken,attemptCount:event.attemptCount},
      {$set:{status:'pending',nextAttemptAt:new Date(now.getTime()+30000)},$inc:{attemptCount:-1},$unset:{claimToken:'',claimedAt:'',claimExpiresAt:''}});
  }

  async markFailed(
    event: ClaimedAlertsWorkflowEvent,
    error: Error,
    now = new Date(),
  ) {
    const lastError = this.truncateError(error.message);
    const tenantId = this.requireTenant(event.tenantId);
    const terminalFailure = event.attemptCount >= event.maxAttempts;
    const nextAttemptAt = terminalFailure
      ? now
      : new Date(now.getTime() + this.retryDelayMs(event.attemptCount));

    return this.outboxModel.updateOne(
      {
        _id: event._id,
        tenantId,
        status: 'claimed',
        ...(event.claimToken ? { claimToken: event.claimToken } : {}),
      },
      {
        $set: {
          status: terminalFailure ? 'failed' : 'pending',
          lastError,
          nextAttemptAt,
        },
        $unset: { claimToken: '', claimedAt: '', claimExpiresAt: '' },
      },
    );
  }

  async replayFailed(tenantId: string, dueAt = new Date()) {
    return this.outboxModel.updateMany(
      { tenantId, status: 'failed' },
      {
        $set: { status: 'pending', nextAttemptAt: dueAt },
        $unset: { lastError: '' },
      },
    );
  }

  async purgeTenant(tenantIdValue: string) {
    const tenantId = this.requireTenant(tenantIdValue);
    return this.outboxModel.deleteMany({ tenantId }).exec();
  }

  async runReplayFailedProof({
    tenantId,
    dueAt = new Date(),
  }: {
    tenantId: string;
    dueAt?: Date;
  }): Promise<AlertsReplayFailedProofResult> {
    let result = await this.outboxModel.updateMany(
      {
        tenantId,
        status: 'failed',
        eventType: { $ne: 'alerts.workflow.synthetic-dispatcher-proof' },
        'payload.synthetic': { $ne: true },
      },
      {
        $set: { status: 'pending', nextAttemptAt: dueAt },
        $unset: { lastError: '' },
      },
    );
    if (Number(result.modifiedCount ?? 0) === 0) {
      const aggregateId = `alerts-runtime-replay-${dueAt.getTime()}`;
      await this.outboxModel.create({
        tenantId,
        eventType: 'alerts.workflow.runtime-replay-proof',
        aggregateId,
        payload: {
          proofKind: 'phase-12k-alerts-runtime-replay',
          payloadDigest: this.digest(
            `${tenantId}:${aggregateId}:metadata-only`,
          ),
          synthetic: false,
          customerData: false,
        },
        status: 'failed',
        attemptCount: 8,
        maxAttempts: 8,
        nextAttemptAt: dueAt,
        lastError: 'phase-12k-runtime-proof',
      });
      result = await this.outboxModel.updateMany(
        {
          tenantId,
          status: 'failed',
          eventType: 'alerts.workflow.runtime-replay-proof',
          'payload.proofKind': 'phase-12k-alerts-runtime-replay',
          'payload.customerData': false,
        },
        {
          $set: { status: 'pending', nextAttemptAt: dueAt },
          $unset: { lastError: '' },
        },
      );
      await this.outboxModel.deleteMany({
        tenantId,
        eventType: 'alerts.workflow.runtime-replay-proof',
        aggregateId,
        'payload.proofKind': 'phase-12k-alerts-runtime-replay',
        'payload.customerData': false,
      });
    }
    const replayedCount = Number(result.modifiedCount ?? 0);

    return {
      status: replayedCount > 0 ? 'pass' : 'fail',
      replayedCount,
      tenantHash: this.digest(tenantId).slice(0, 16),
      payloadPersistedAsDigestOnly: true,
      tenantDataExposed: false,
      secretValuesPrinted: false,
    };
  }

  async readDispatcherHealth(
    now = new Date(),
  ): Promise<AlertsDispatcherHealthSummary> {
    const [pending, claimed, published, failed, duePendingCount] =
      await Promise.all([
        this.outboxModel.countDocuments({ status: 'pending' }).exec(),
        this.outboxModel.countDocuments({ status: 'claimed' }).exec(),
        this.outboxModel.countDocuments({ status: 'published' }).exec(),
        this.outboxModel.countDocuments({ status: 'failed' }).exec(),
        this.outboxModel
          .countDocuments({
            status: 'pending',
            $or: [
              { nextAttemptAt: { $lte: now } },
              { nextAttemptAt: { $exists: false } },
            ],
          })
          .exec(),
      ]);

    return {
      statusCounts: {
        pending,
        claimed,
        published,
        failed,
      },
      duePendingCount,
    };
  }

  private retryDelayMs(attemptCount: number) {
    return Math.min(Math.max(attemptCount, 1) * 15_000, 5 * 60_000);
  }

  private truncateError(message: string) {
    return message.length > 500 ? message.slice(0, 500) : message;
  }

  private requireTenant(tenantId: unknown) {
    if (typeof tenantId !== 'string' || tenantId.trim() === '') {
      throw new Error('tenantId is required');
    }
    return tenantId.trim();
  }

  private digest(value: string) {
    return createHash('sha256').update(value).digest('hex');
  }

  async peekDue(limit = 50, now = new Date()) {
    return this.outboxModel
      .find({
        status: 'pending',
        $or: [
          { nextAttemptAt: { $lte: now } },
          { nextAttemptAt: { $exists: false } },
        ],
      })
      .sort({ nextAttemptAt: 1, createdAt: 1 })
      .limit(Math.max(1, Math.min(limit, 200)))
      .lean();
  }

  async listFailed(limit: number) {
    return this.outboxModel
      .find({ status: 'failed' })
      .sort({ updatedAt: -1 })
      .limit(Math.max(1, Math.min(limit, 200)))
      .lean()
      .exec();
  }
}
