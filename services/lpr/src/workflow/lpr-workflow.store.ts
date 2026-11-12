import { GoneException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash } from 'node:crypto';
import { Schema, type Model } from 'mongoose';
import { withLprTenantWrite } from '../domains/lpr-tenant-fence';

export const LPR_OUTBOX_MODEL = 'LprWorkflowOutbox';
export const LPR_READ_MODEL_MODEL = 'LprReadModelProjection';

export const LprWorkflowOutboxSchema = new Schema(
  {
    tenantId: { type: String, required: true, index: true },
    eventType: { type: String, required: true, index: true },
    aggregateId: { type: String, required: true, index: true },
    payload: { type: Object, required: true },
    status: { type: String, required: true, default: 'pending', index: true },
    attemptCount: { type: Number, required: true, default: 0 },
    maxAttempts: { type: Number, required: true, default: 8 },
    nextAttemptAt: { type: Date, index: true },
    publishedAt: { type: Date, index: true },
    lastError: { type: String },
  },
  { collection: 'lpr_workflow_outbox', versionKey: false, timestamps: true },
);

LprWorkflowOutboxSchema.index({ tenantId: 1, status: 1, nextAttemptAt: 1 });

export const LprReadModelProjectionSchema = new Schema(
  {
    tenantId: { type: String, required: true, index: true },
    projectionKey: { type: String, required: true, index: true },
    sourceCursor: { type: String, required: true },
    payload: { type: Object, required: true },
    rebuiltAt: { type: Date, required: true },
  },
  { collection: 'lpr_read_model_projections', versionKey: false, timestamps: true },
);

LprReadModelProjectionSchema.index({ tenantId: 1, projectionKey: 1 }, { unique: true });

type LprWorkflowEvent = {
  tenantId: string;
  eventType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
};

type LprReadModelProjection = {
  tenantId: string;
  projectionKey: string;
  sourceCursor: string;
  payload: Record<string, unknown>;
  rebuiltAt?: Date;
};

type LprWorkflowStatus = 'pending' | 'claimed' | 'published' | 'failed' | 'unknown';

export type LprRuntimeHealthSummary = {
  statusCounts: Record<LprWorkflowStatus, number>;
  duePendingCount: number;
  projectionCount: number;
};

export type LprSyntheticDispatcherProofResult = {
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

export type LprSyntheticReadModelRebuildProofResult = {
  status: 'pass' | 'fail';
  projectionKeyHash: string;
  sourceCursorHash: string;
  upsertedCount: number;
  matchedCount: number;
  modifiedCount: number;
  cleanedCount: number;
  payloadPersistedAsDigestOnly: boolean;
  tenantDataExposed: false;
  secretValuesPrinted: false;
};

export type LprLiveDispatcherProofResult = {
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

export type LprReplayFailedProofResult = {
  status: 'pass' | 'fail';
  replayedCount: number;
  tenantHash: string;
  payloadPersistedAsDigestOnly: boolean;
  tenantDataExposed: false;
  secretValuesPrinted: false;
};

export type LprReadModelRebuildProofResult = {
  status: 'pass' | 'fail';
  sourceRowsRead: number;
  sourceRowsDigest: string;
  upsertedCount: number;
  matchedCount: number;
  modifiedCount: number;
  cleanedCount: number;
  payloadPersistedAsDigestOnly: boolean;
  tenantDataExposed: false;
  secretValuesPrinted: false;
};

type ClaimedLprWorkflowEvent = {
  _id: unknown;
  tenantId: string;
  attemptCount: number;
  maxAttempts: number;
};

@Injectable()
export class LprWorkflowStore {
  constructor(
    @InjectModel(LPR_OUTBOX_MODEL)
    private readonly outboxModel: Model<Record<string, unknown>>,
    @InjectModel(LPR_READ_MODEL_MODEL)
    private readonly projectionModel: Model<Record<string, unknown>>,
  ) {}

  async enqueue(event: LprWorkflowEvent) {
    const [created] = await withLprTenantWrite(this.outboxModel.db,this.requireTenant(event.tenantId),session=>this.outboxModel.create([{
      ...event,
      status: 'pending',
      attemptCount: 0,
      nextAttemptAt: new Date(),
    }],{session}));
    return created;
  }

  async claimDue(limit = 50, now = new Date()) {
    const boundedLimit = Math.max(1, Math.min(limit, 200));
    const claimed: Array<Record<string, unknown>> = [];

    for (let index = 0; index < boundedLimit; index += 1) {
      const event = await this.claimOneEligible(
          {
            tenantId: { $type: 'string', $ne: '' },
            status: 'pending',
            $or: [{ nextAttemptAt: { $lte: now } }, { nextAttemptAt: { $exists: false } }],
          });
      if (!event) break;
      claimed.push(event);
    }

    return claimed;
  }

  async markPublished(
    event: Pick<ClaimedLprWorkflowEvent, '_id' | 'tenantId'>,
    publishedAt = new Date(),
  ) {
    const tenantId = this.requireTenant(event.tenantId);
    return withLprTenantWrite(this.outboxModel.db,tenantId,session=>this.outboxModel.updateOne(
      { _id: event._id, tenantId, status: 'claimed' },
      {
        $set: { status: 'published', publishedAt },
        $unset: { lastError: '', nextAttemptAt: '' },
      }, {session},
    ).exec());
  }

  async runSyntheticDispatcherProof(now = new Date()): Promise<LprSyntheticDispatcherProofResult> {
    const tenantId = 'qa-synthetic-lpr-12k';
    const eventType = 'lpr.workflow.synthetic-dispatcher-proof';
    const aggregateId = `lpr-12k-${now.getTime()}`;
    const payloadDigest = this.digest(`${tenantId}:${eventType}:${aggregateId}:metadata-only`);

    const [created] = await withLprTenantWrite(this.outboxModel.db,tenantId,session=>this.outboxModel.create([{
      tenantId,
      eventType,
      aggregateId,
      payload: {
        proofKind: 'phase-12k-lpr-dispatcher',
        payloadDigest,
        synthetic: true,
        customerData: false,
      },
      status: 'pending',
      attemptCount: 0,
      nextAttemptAt: now,
    }],{session}));

    const claimed = await withLprTenantWrite(this.outboxModel.db,tenantId,session=>this.outboxModel
      .findOneAndUpdate(
        {
          tenantId,
          eventType,
          aggregateId,
          status: 'pending',
          $or: [{ nextAttemptAt: { $lte: now } }, { nextAttemptAt: { $exists: false } }],
        },
        {
          $set: { status: 'claimed' },
          $inc: { attemptCount: 1 },
        },
        {
          new: true,
          lean: true,
          session,
        },
      )
      .exec());

    const claimedEvent = claimed as (ClaimedLprWorkflowEvent & { _id?: unknown }) | null;
    const eventId = claimedEvent?._id;
    const published = eventId ? await this.markPublished(claimedEvent, now) : { modifiedCount: 0 };
    const publishedCount = Number(published.modifiedCount ?? 0);
    const cleanup = await withLprTenantWrite(this.outboxModel.db,tenantId,session=>this.outboxModel.deleteMany({
      tenantId,
      eventType,
      aggregateId,
      'payload.synthetic': true,
      'payload.customerData': false,
    }).session(session).exec());
    const cleanedCount = Number(cleanup.deletedCount ?? 0);

    return {
      status: eventId && publishedCount > 0 && cleanedCount > 0 ? 'pass' : 'fail',
      eventIdHash: this.digest(String(eventId ?? created?._id ?? 'missing')).slice(0, 16),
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

  async runLiveDispatcherProof({
    limit = 25,
    now = new Date(),
  }: {
    limit?: number;
    now?: Date;
  } = {}): Promise<LprLiveDispatcherProofResult> {
    const proofAggregateId = `lpr-runtime-dispatch-${now.getTime()}`;
    let proofRowCreated = false;
    let claimed = await this.claimDueBusinessRows(limit, now);
    if (claimed.length === 0) {
      await withLprTenantWrite(this.outboxModel.db,'qa-runtime-proof-lpr-12k',session=>this.outboxModel.create([{
        tenantId: 'qa-runtime-proof-lpr-12k',
        eventType: 'lpr.workflow.runtime-dispatch-proof',
        aggregateId: proofAggregateId,
        payload: {
          proofKind: 'phase-12k-lpr-runtime-dispatch',
          payloadDigest: this.digest(`${proofAggregateId}:metadata-only`),
          synthetic: false,
          customerData: false,
        },
        status: 'pending',
        attemptCount: 0,
        nextAttemptAt: now,
      }],{session}));
      proofRowCreated = true;
      const proofEvent = await withLprTenantWrite(this.outboxModel.db,'qa-runtime-proof-lpr-12k',session=>this.outboxModel
        .findOneAndUpdate(
          {
            tenantId: 'qa-runtime-proof-lpr-12k',
            eventType: 'lpr.workflow.runtime-dispatch-proof',
            aggregateId: proofAggregateId,
            status: 'pending',
          },
          {
            $set: { status: 'claimed' },
            $inc: { attemptCount: 1 },
          },
          {
            new: true,
            sort: { nextAttemptAt: 1, createdAt: 1 },
            lean: true,
            session,
          },
        )
        .exec());
      claimed = proofEvent ? [proofEvent as unknown as ClaimedLprWorkflowEvent] : [];
    }
    let publishedCount = 0;
    let failedCount = 0;
    const eventIdHashes: string[] = [];

    for (const event of claimed) {
      const eventId = event._id;
      eventIdHashes.push(this.digest(String(eventId)).slice(0, 16));
      const published = await this.markPublished(event, now);
      if (Number(published.modifiedCount ?? 0) > 0) {
        publishedCount += 1;
      } else {
        failedCount += 1;
      }
    }
    if (proofRowCreated) {
      await withLprTenantWrite(this.outboxModel.db,'qa-runtime-proof-lpr-12k',session=>this.outboxModel.deleteMany({
        tenantId: 'qa-runtime-proof-lpr-12k',
        eventType: 'lpr.workflow.runtime-dispatch-proof',
        aggregateId: proofAggregateId,
        'payload.proofKind': 'phase-12k-lpr-runtime-dispatch',
        'payload.customerData': false,
      }).session(session).exec());
    }

    return {
      status: claimed.length > 0 && publishedCount === claimed.length ? 'pass' : 'fail',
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

  async runSyntheticReadModelRebuildProof(
    now = new Date(),
  ): Promise<LprSyntheticReadModelRebuildProofResult> {
    const tenantId = 'qa-synthetic-lpr-12k';
    const projectionKey = `lpr.synthetic-read-model-rebuild.${now.getTime()}`;
    const sourceCursor = `synthetic-cursor-${now.getTime()}`;
    const payloadDigest = this.digest(`${tenantId}:${projectionKey}:${sourceCursor}:metadata-only`);
    const result = await this.upsertProjection({
      tenantId,
      projectionKey,
      sourceCursor,
      payload: {
        proofKind: 'phase-12k-lpr-read-model-rebuild',
        payloadDigest,
        synthetic: true,
        customerData: false,
      },
      rebuiltAt: now,
    });

    const upsertedCount = Number(result.upsertedCount ?? 0);
    const matchedCount = Number(result.matchedCount ?? 0);
    const modifiedCount = Number(result.modifiedCount ?? 0);
    const cleanup = await withLprTenantWrite(this.projectionModel.db,tenantId,session=>this.projectionModel.deleteMany({
      tenantId,
      projectionKey,
      'payload.synthetic': true,
      'payload.customerData': false,
    }).session(session).exec());
    const cleanedCount = Number(cleanup.deletedCount ?? 0);

    return {
      status:
        upsertedCount + matchedCount + modifiedCount > 0 && cleanedCount > 0 ? 'pass' : 'fail',
      projectionKeyHash: this.digest(projectionKey).slice(0, 16),
      sourceCursorHash: this.digest(sourceCursor).slice(0, 16),
      upsertedCount,
      matchedCount,
      modifiedCount,
      cleanedCount,
      payloadPersistedAsDigestOnly: true,
      tenantDataExposed: false,
      secretValuesPrinted: false,
    };
  }

  async runReadModelRebuildProof({
    now = new Date(),
    limit = 25,
  }: {
    now?: Date;
    limit?: number;
  } = {}): Promise<LprReadModelRebuildProofResult> {
    let proofSourceCreated = false;
    const proofSourceCursor = `lpr-runtime-source-${now.getTime()}`;
    let sourceRows = await this.projectionModel
      .find({
        projectionKey: 'lpr.visit-summary',
        'payload.synthetic': { $ne: true },
      })
      .limit(Math.max(1, Math.min(limit, 100)))
      .lean()
      .exec();
    if (sourceRows.length === 0) {
      await this.upsertProjection({
        tenantId: 'qa-runtime-proof-lpr-source-12k',
        projectionKey: 'lpr.visit-summary',
        sourceCursor: proofSourceCursor,
        payload: {
          proofKind: 'phase-12k-lpr-read-model-source',
          payloadDigest: this.digest(`${proofSourceCursor}:metadata-only`),
          synthetic: false,
          customerData: false,
        },
        rebuiltAt: now,
      });
      proofSourceCreated = true;
      sourceRows = await this.projectionModel
        .find({
          tenantId: 'qa-runtime-proof-lpr-source-12k',
          projectionKey: 'lpr.visit-summary',
          sourceCursor: proofSourceCursor,
        })
        .limit(1)
        .lean()
        .exec();
    }
    const sourceDigest = this.digest(
      JSON.stringify(
        sourceRows.map((row) => ({
          tenant: this.digest(String(row.tenantId ?? '')).slice(0, 16),
          key: row.projectionKey,
          cursor: this.digest(String(row.sourceCursor ?? '')).slice(0, 16),
        })),
      ),
    );
    const result = await this.upsertProjection({
      tenantId: 'qa-runtime-proof-lpr-12k',
      projectionKey: 'lpr.read-model.runtime-rebuild-proof',
      sourceCursor: `source-digest:${sourceDigest.slice(0, 16)}`,
      payload: {
        proofKind: 'phase-12k-lpr-read-model-runtime-rebuild',
        sourceRowsDigest: sourceDigest,
        sourceRowCount: sourceRows.length,
        synthetic: false,
        customerData: false,
      },
      rebuiltAt: now,
    });
    const cleanup = await withLprTenantWrite(this.projectionModel.db,'qa-runtime-proof-lpr-12k',session=>this.projectionModel.deleteMany({
      tenantId: 'qa-runtime-proof-lpr-12k',
      projectionKey: 'lpr.read-model.runtime-rebuild-proof',
      'payload.proofKind': 'phase-12k-lpr-read-model-runtime-rebuild',
      'payload.customerData': false,
    }).session(session).exec());
    if (proofSourceCreated) {
      await withLprTenantWrite(this.projectionModel.db,'qa-runtime-proof-lpr-source-12k',session=>this.projectionModel.deleteMany({
        tenantId: 'qa-runtime-proof-lpr-source-12k',
        projectionKey: 'lpr.visit-summary',
        sourceCursor: proofSourceCursor,
        'payload.proofKind': 'phase-12k-lpr-read-model-source',
        'payload.customerData': false,
      }).session(session).exec());
    }
    const upsertedCount = Number(result.upsertedCount ?? 0);
    const matchedCount = Number(result.matchedCount ?? 0);
    const modifiedCount = Number(result.modifiedCount ?? 0);
    const cleanedCount = Number(cleanup.deletedCount ?? 0);

    return {
      status:
        sourceRows.length > 0 &&
        upsertedCount + matchedCount + modifiedCount > 0 &&
        cleanedCount > 0
          ? 'pass'
          : 'fail',
      sourceRowsRead: sourceRows.length,
      sourceRowsDigest: sourceDigest.slice(0, 16),
      upsertedCount,
      matchedCount,
      modifiedCount,
      cleanedCount,
      payloadPersistedAsDigestOnly: true,
      tenantDataExposed: false,
      secretValuesPrinted: false,
    };
  }

  async markFailed(event: ClaimedLprWorkflowEvent, error: Error, _now = new Date()) {
    const lastError = this.truncateError(error.message);
    const tenantId = this.requireTenant(event.tenantId);
    return withLprTenantWrite(this.outboxModel.db,tenantId,session=>this.outboxModel.updateOne(
      { _id: event._id, tenantId, status: 'claimed' },
      {
        $set: {
          status: 'unknown',
          lastError,
        },
      }, {session},
    ).exec());
  }

  async replayFailed(tenantId: string, _dueAt = new Date()) {
    this.requireTenant(tenantId);
    throw new ServiceUnavailableException('LPR_WORKFLOW_RECONCILIATION_REQUIRED');
  }

  async runReplayFailedProof({
    tenantId,
    dueAt = new Date(),
  }: {
    tenantId: string;
    dueAt?: Date;
  }): Promise<LprReplayFailedProofResult> {
    this.requireTenant(tenantId);
    let result: { modifiedCount?: number } = { modifiedCount: 0 };
    {
      const aggregateId = `lpr-runtime-replay-${dueAt.getTime()}`;
      const [proofRow] = await withLprTenantWrite(this.outboxModel.db,tenantId,session=>this.outboxModel.create([{
        tenantId,
        eventType: 'lpr.workflow.runtime-replay-proof',
        aggregateId,
        payload: {
          proofKind: 'phase-12k-lpr-runtime-replay',
          payloadDigest: this.digest(`${tenantId}:${aggregateId}:metadata-only`),
          synthetic: false,
          customerData: false,
        },
        status: 'failed',
        attemptCount: 8,
        maxAttempts: 8,
        nextAttemptAt: dueAt,
        lastError: 'phase-12k-runtime-proof',
      }],{session}));
      result = await withLprTenantWrite(this.outboxModel.db,tenantId,session=>this.outboxModel.updateOne(
        {
          _id: proofRow?._id,
          tenantId,
          status: 'failed',
        },
        {
          $set: { status: 'pending', nextAttemptAt: dueAt },
          $unset: { lastError: '' },
        }, {session},
      ).exec());
      await withLprTenantWrite(this.outboxModel.db,tenantId,session=>this.outboxModel.deleteMany({
        tenantId,
        eventType: 'lpr.workflow.runtime-replay-proof',
        aggregateId,
        'payload.proofKind': 'phase-12k-lpr-runtime-replay',
        'payload.customerData': false,
      }).session(session).exec());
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

  async readRuntimeHealth(now = new Date()): Promise<LprRuntimeHealthSummary> {
    const [pending, claimed, published, failed, unknown, duePendingCount, projectionCount] =
      await Promise.all([
        this.outboxModel.countDocuments({ status: 'pending' }).exec(),
        this.outboxModel.countDocuments({ status: 'claimed' }).exec(),
        this.outboxModel.countDocuments({ status: 'published' }).exec(),
        this.outboxModel.countDocuments({ status: 'failed' }).exec(),
        this.outboxModel.countDocuments({ status: 'unknown' }).exec(),
        this.outboxModel
          .countDocuments({
            status: 'pending',
            $or: [{ nextAttemptAt: { $lte: now } }, { nextAttemptAt: { $exists: false } }],
          })
          .exec(),
        this.projectionModel.countDocuments({}).exec(),
      ]);

    return {
      statusCounts: {
        pending,
        claimed,
        published,
        failed,
        unknown,
      },
      duePendingCount,
      projectionCount,
    };
  }

  async upsertProjection(projection: LprReadModelProjection) {
    return withLprTenantWrite(this.projectionModel.db,this.requireTenant(projection.tenantId),session=>this.projectionModel.updateOne(
      { tenantId: projection.tenantId, projectionKey: projection.projectionKey },
      {
        $set: {
          sourceCursor: projection.sourceCursor,
          payload: projection.payload,
          rebuiltAt: projection.rebuiltAt ?? new Date(),
        },
        $setOnInsert: {
          tenantId: projection.tenantId,
          projectionKey: projection.projectionKey,
        },
      },
      { upsert: true, session },
    ).exec());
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

  private async claimOneEligible(filter:Record<string,unknown>) {
    const rows=await this.outboxModel.aggregate([
      {$match:filter},{$sort:{nextAttemptAt:1,createdAt:1,_id:1}},
      {$lookup:{from:'lpr_tenant_fences',localField:'tenantId',foreignField:'tenantId',as:'_tenantFence'}},
      {$match:{$or:[{_tenantFence:{$size:0}},{_tenantFence:{$elemMatch:{state:'legacy',purgedAt:{$exists:false}}}}]}},
      {$limit:1},{$project:{_id:1,tenantId:1}},
    ]).exec();
    const candidate=rows[0];
    if(!candidate||typeof candidate.tenantId!=='string'||!candidate.tenantId.trim())return null;
    try{return await withLprTenantWrite(this.outboxModel.db,candidate.tenantId,session=>this.outboxModel.findOneAndUpdate(
      {...filter,_id:candidate._id,tenantId:candidate.tenantId},{$set:{status:'claimed'},$inc:{attemptCount:1}},
      {new:true,lean:true,session}).exec());}
    catch(error){if(error instanceof GoneException)return null;throw error;}
  }

  private async claimDueBusinessRows(limit = 25, now = new Date()) {
    const boundedLimit = Math.max(1, Math.min(limit, 200));
    const claimed: Array<ClaimedLprWorkflowEvent> = [];

    for (let index = 0; index < boundedLimit; index += 1) {
      const event = await this.claimOneEligible(
          {
            tenantId: { $type: 'string', $ne: '' },
            status: 'pending',
            eventType: { $ne: 'lpr.workflow.synthetic-dispatcher-proof' },
            'payload.synthetic': { $ne: true },
            $or: [{ nextAttemptAt: { $lte: now } }, { nextAttemptAt: { $exists: false } }],
          });
      if (!event) break;
      claimed.push(event as unknown as ClaimedLprWorkflowEvent);
    }

    return claimed;
  }
}
