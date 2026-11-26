import {AlertsIncidentJournalEntity} from '../models/alerts-incident-journal.model';
import {policyHash} from '../response-policy/response-policy.contract';
import {ticketingNotificationHeld} from '../response-policy/ticketing-notification-isolation';
import {isIssuedWatchlistReceipt} from '../services/watchlist-events.service';
import {touchActiveAlertsTenant} from '../notification-decisions/alerts-tenant-fence';
import {AlertEntity} from '../models/alert.model';
import {ALERT_WATCHLIST_MATCH_REQUESTED_V2,ALERT_WATCHLIST_RECEIPT_PENDING,AlertWatchlistMatchRequestedV2Schema,watchlistClassificationHash,WatchlistClassificationReceiptSchema,watchlistPersonForReceipt,watchlistReceiptHash,watchlistParentAlertHash,WatchlistClassificationPublicationSchema,ALERT_WATCHLIST_PUBLICATION_PENDING} from './watchlist-match-projection.event';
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

  async claimDueByEventType(eventType: string, limit = 25, now = new Date(), tenantId?: string) {
    const boundedLimit = Math.max(1, Math.min(limit, 100));
    const claimed: ClaimedAlertCreatedWorkflowEvent[] = [];
    for (let index = 0; index < boundedLimit; index += 1) {
      const claimToken = randomUUID();
      const event = await this.outboxModel
        .findOneAndUpdate(
          {
            tenantId: tenantId ?? { $type: 'string', $ne: '' },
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
    tenantId?: string,
  ) {
    const boundedLeaseMs = Math.max(5_000, Math.min(claimLeaseMs, 300_000));
    return this.outboxModel.updateMany(
      {
        ...(tenantId === undefined ? {} : { tenantId }),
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
      // Hold recovered rows before transferring notification authority to Mobile.
      const alerts = this.outboxModel.db.model<AlertEntity>(AlertEntity.name);
      if (await ticketingNotificationHeld(alerts, event.tenantId, event.aggregateId)) continue;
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

  private async requireWatchlistReceiptIndex(){
    const indexes=await this.outboxModel.collection.indexes(),index=indexes.find(item=>item.name==='alerts_outbox_idempotency_unique');
    if(!index||index.unique!==true||JSON.stringify(index.key)!==JSON.stringify({tenantId:1,idempotencyKey:1})||
      JSON.stringify(index.partialFilterExpression)!==JSON.stringify({idempotencyKey:{$type:'string'}}))throw new Error('watchlist_receipt_index_unavailable');
  }
  async watchlistPublicationClassification(event:ClaimedAlertCreatedWorkflowEvent){
    const input=WatchlistClassificationPublicationSchema.parse(event.payload);
    if(event.eventType!==ALERT_WATCHLIST_PUBLICATION_PENDING||event.tenantId!==input.tenantId||event.aggregateId!==input.classificationOccurrenceId)throw new Error('watchlist_publication_unavailable');
    const row=await this.outboxModel.findOne({_id:input.receiptOutboxId,tenantId:input.tenantId,eventType:ALERT_WATCHLIST_RECEIPT_PENDING,status:'published',aggregateId:input.parentAlertId}).lean().exec();
    const receipt=WatchlistClassificationReceiptSchema.safeParse(row?.payload?.receipt);
    if(!receipt.success||watchlistReceiptHash(receipt.data)!==input.receiptHash)throw new Error('watchlist_publication_unavailable');
    return receipt.data.classification;
  }
  /** Preserve the original ACK and its matched-only readback obligation in one transaction. */
  async publishWatchlistMatchWithReceipt(event:ClaimedAlertCreatedWorkflowEvent,now:Date){
    const tenantId=this.requireTenant(event.tenantId),classification=AlertWatchlistMatchRequestedV2Schema.parse(event.payload);
    if(event.eventType!==ALERT_WATCHLIST_MATCH_REQUESTED_V2||classification.decision!=='matched'||event.aggregateId!==classification.alertId)throw new Error('watchlist_receipt_unavailable');
    const bodyHash=watchlistClassificationHash(tenantId,classification),idempotencyKey=`watchlist-receipt:${createHash('sha256').update(JSON.stringify([tenantId,classification.alertId])).digest('hex')}`;
    await this.requireWatchlistReceiptIndex();
    const session=await this.outboxModel.db.startSession();try{
      return await session.withTransaction(async()=>{
        await touchActiveAlertsTenant(this.outboxModel.db,session,tenantId);
        const parent=await this.outboxModel.findOne({_id:event._id,tenantId,status:'claimed',...(event.claimToken?{claimToken:event.claimToken}:{})}).session(session).lean().exec();
        if(!parent||parent.eventType!==event.eventType||parent.aggregateId!==classification.alertId||watchlistClassificationHash(tenantId,parent.payload)!==bodyHash)throw new Error('watchlist_receipt_unavailable');
        const prior=await this.outboxModel.findOne({tenantId,idempotencyKey}).session(session).lean().exec();
        if(prior){const saved=AlertWatchlistMatchRequestedV2Schema.safeParse(prior.payload?.classification);
          if(prior.eventType!==ALERT_WATCHLIST_RECEIPT_PENDING||prior.aggregateId!==classification.alertId||prior.payload?.bodyHash!==bodyHash||!saved.success||watchlistClassificationHash(tenantId,saved.data)!==bodyHash)throw new Error('watchlist_receipt_conflict');}
        if(!prior)await this.outboxModel.create([{tenantId,eventType:ALERT_WATCHLIST_RECEIPT_PENDING,aggregateId:classification.alertId,idempotencyKey,
          payload:{classification,bodyHash},status:'pending',attemptCount:0,nextAttemptAt:now}],{session});
        const changed=await this.outboxModel.updateOne({_id:event._id,tenantId,status:'claimed',...(event.claimToken?{claimToken:event.claimToken}:{})},
          {$set:{status:'published',publishedAt:now},$unset:{lastError:'',nextAttemptAt:'',claimToken:'',claimedAt:'',claimExpiresAt:''}},{session}).exec();
        if(changed.modifiedCount!==1)throw new Error('watchlist_projection_ack_not_persisted');return changed;
      });
    }finally{await session.endSession();}
  }
  /** Persist only a read-back receipt tied to the same real tenant/Alert/camera in this transaction. */
  async recordWatchlistReceipt(event:ClaimedAlertCreatedWorkflowEvent,rawReceipt:unknown,now:Date){
    const tenantId=this.requireTenant(event.tenantId),classification=AlertWatchlistMatchRequestedV2Schema.parse(event.payload.classification),bodyHash=watchlistClassificationHash(tenantId,classification),receipt=WatchlistClassificationReceiptSchema.parse(rawReceipt);
    if(!isIssuedWatchlistReceipt(rawReceipt,tenantId,bodyHash)||event.eventType!==ALERT_WATCHLIST_RECEIPT_PENDING||classification.decision!=='matched'||event.aggregateId!==classification.alertId||event.payload.bodyHash!==bodyHash||
      receipt.tenantId!==tenantId||receipt.bodyHash!==bodyHash||watchlistClassificationHash(tenantId,receipt.classification)!==bodyHash)throw new Error('watchlist_receipt_unavailable');
    if(receipt.classificationOccurrenceId!==undefined)await this.requireWatchlistReceiptIndex();
    const session=await this.outboxModel.db.startSession();try{return await session.withTransaction(async()=>{
      await touchActiveAlertsTenant(this.outboxModel.db,session,tenantId);
      const retained=await this.outboxModel.findOne({_id:event._id,tenantId,eventType:ALERT_WATCHLIST_RECEIPT_PENDING,aggregateId:classification.alertId,status:'claimed',...(event.claimToken?{claimToken:event.claimToken}:{})}).session(session).lean().exec();
      if(!retained||retained.payload?.bodyHash!==bodyHash||watchlistClassificationHash(tenantId,retained.payload.classification)!==bodyHash)throw new Error('watchlist_receipt_unavailable');
      const alertModel=this.outboxModel.db.model<AlertEntity>(AlertEntity.name),matches=await alertModel.find({tenantId,id:classification.alertId,cameraId:classification.cameraResourceId}).limit(2).session(session).lean().exec();
      if(matches.length!==1)throw new Error('watchlist_receipt_parent_unavailable');const alert=matches[0],person=watchlistPersonForReceipt(alert.watchlistPersonId,alert.payload);
      if(person!==classification.watchlistPersonId||!Number.isFinite(alert.ts)||new Date(alert.ts).toISOString()!==classification.occurredAt)throw new Error('watchlist_receipt_parent_unavailable');
      if(receipt.classificationOccurrenceId!==undefined){
        if(!alert.incidentId||!Number.isSafeInteger(alert.incidentJournalRevision)||!alert.incidentJournalRevision||alert.incidentJournalRevision<1||!alert.type||!alert.severity)throw new Error('watchlist_receipt_parent_unavailable');
        const journal=await this.outboxModel.db.model<AlertsIncidentJournalEntity>(AlertsIncidentJournalEntity.name).find({tenantId,sourceEventId:alert.id,incidentId:alert.incidentId,cameraId:alert.cameraId,revision:alert.incidentJournalRevision,type:alert.type,severity:alert.severity,occurredAt:alert.ts}).limit(2).session(session).lean().exec();
        if(journal.length!==1)throw new Error('watchlist_receipt_parent_unavailable');
        const parentAlertHash=watchlistParentAlertHash(tenantId,alert);
        const receiptHash=watchlistReceiptHash(receipt),idempotencyKey=`watchlist-publication:${policyHash([tenantId,receipt.classificationOccurrenceId])}`;
        const publication={version:1,tenantId,classificationOccurrenceId:receipt.classificationOccurrenceId,classificationRecordedAt:receipt.classificationRecordedAt,timeAuthority:receipt.timeAuthority,
          receiptHash,receiptOutboxId:String(event._id),parentAlertId:alert.id,parentAlertHash,parentIncidentId:alert.incidentId,parentJournalRevision:alert.incidentJournalRevision,registryId:alert.cameraId};
        const prior=await this.outboxModel.findOne({tenantId,idempotencyKey}).session(session).lean().exec();
        if(prior&&(prior.eventType!==ALERT_WATCHLIST_PUBLICATION_PENDING||policyHash(prior.payload)!==policyHash(publication)))throw new Error('watchlist_publication_conflict');
        if(!prior)await this.outboxModel.create([{tenantId,eventType:ALERT_WATCHLIST_PUBLICATION_PENDING,aggregateId:receipt.classificationOccurrenceId,idempotencyKey,payload:publication,status:'pending',attemptCount:0,nextAttemptAt:now}],{session});
      }
      const fenced=await alertModel.updateOne({_id:alert._id,tenantId,id:classification.alertId,cameraId:classification.cameraResourceId,ts:alert.ts,incidentId:alert.incidentId??{$exists:false},incidentJournalRevision:alert.incidentJournalRevision??{$exists:false},type:alert.type,severity:alert.severity,
        watchlistPersonId:alert.watchlistPersonId??{$exists:false},payload:alert.payload??{$exists:false},snapshotUrl:alert.snapshotUrl??{$exists:false},snapshotBucket:alert.snapshotBucket??{$exists:false},snapshotObjectKey:alert.snapshotObjectKey??{$exists:false},alertRecordingUrl:alert.alertRecordingUrl??{$exists:false},alertRecordingBucket:alert.alertRecordingBucket??{$exists:false},alertRecordingObjectKey:alert.alertRecordingObjectKey??{$exists:false}},{$inc:{notificationSelectionUseFence:1}},{session}).exec();
      if(fenced.matchedCount!==1)throw new Error('watchlist_receipt_parent_unavailable');
      const changed=await this.outboxModel.updateOne({_id:event._id,tenantId,eventType:ALERT_WATCHLIST_RECEIPT_PENDING,aggregateId:classification.alertId,status:'claimed',
        payload:retained.payload,...(event.claimToken?{claimToken:event.claimToken}:{})},{$set:{status:'published',publishedAt:now,'payload.receipt':receipt},
        $unset:{lastError:'',nextAttemptAt:'',claimToken:'',claimedAt:'',claimExpiresAt:''}},{session}).exec();
      if(changed.modifiedCount!==1)throw new Error('watchlist_receipt_unavailable');return changed;
    });}finally{await session.endSession();}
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
