import { ConflictException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomUUID } from 'node:crypto';
import { Model, mongo, type UpdateQuery } from 'mongoose';
import { z } from 'zod';
import { ReportGenerationRequestEntity } from '../models/report-generation-request.model';
import { ReportIncidentProjectionService } from './report-incident-projection.service';

const id = z.string().trim().min(1).max(200);
export const reportGenerationRequestSchema = z.object({
  tenantId: id, reportRunId: id, actorId: id,
  scope: z.object({ siteId: id, cameraIds: z.array(id).max(500).refine(ids => new Set(ids).size === ids.length),
    cameraAliases: z.array(z.object({ registryId: id, aliases: z.array(id).min(1).max(50) }).strict()).max(500),
    tenantWideAuthority: z.boolean(), from: z.number().finite(), to: z.number().finite(), timezone: id }).strict(),
  targetRevision: z.number().int().nonnegative().safe(), locale: z.enum(['en', 'ar']),
  generatedAt: z.string().datetime(), deadlineAt: z.string().datetime(),
}).strict().refine(value => value.scope.from < value.scope.to, 'Report time range must increase')
  .refine(value => {
    const ids = value.scope.cameraAliases.map(camera => camera.registryId);
    const aliases = value.scope.cameraAliases.flatMap(camera => camera.aliases);
    return ids.length === value.scope.cameraIds.length && new Set(ids).size === ids.length &&
      ids.every(id => value.scope.cameraIds.includes(id)) && new Set(aliases).size === aliases.length && aliases.length <= 10_000;
  }, 'Report camera alias scope is inconsistent');
export type GenerationRequest = z.infer<typeof reportGenerationRequestSchema>;
const eventSchema = z.object({ tenantId: id, sourceEventId: id, sourceKind: z.literal('manual').optional(), incidentId: id, occurredAt: z.number().finite(), cameraId: id,
  siteId: id.optional(), floorId: id.optional(), floorName: z.string().optional(), zoneId: id.optional(), zoneName: z.string().optional(),
  type: id, category: z.string().optional(), severity: id, testReplay: z.boolean().optional() }).strict()
  .refine(value => (value.sourceKind === 'manual') === (value.type === 'manual_incident'), 'Manual source type mismatch');
export const reportFixedCutSchema = z.object({
  scope: z.object({ tenantId: id, siteId: id, cameraIds: z.array(id).max(10_000), from: z.number().finite(),
    to: z.number().finite(), timezone: id }).strict(),
  ownerRevision: z.number().int().nonnegative().safe(), baselineRevision: z.number().int().nonnegative().safe(),
  capturedAt: z.string().datetime().optional(), events: z.array(eventSchema).max(50_000),
}).strict();
export type ReportFixedCut = z.infer<typeof reportFixedCutSchema>;
export type ReportFixedCutInput = { requestHash: string; targetRevision: number; cut: ReportFixedCut };


@Injectable()
export class ReportGenerationRequestsService {
  private indexesReady?: Promise<unknown>;

  constructor(
    @InjectModel(ReportGenerationRequestEntity.name) private readonly requests: Model<ReportGenerationRequestEntity>,
    private readonly projection: ReportIncidentProjectionService,
  ) {}

  async enqueue(input: GenerationRequest) {
    const value = reportGenerationRequestSchema.parse(input);
    const request = { ...value, scope: { ...value.scope, cameraIds: [...value.scope.cameraIds].sort(),
      cameraAliases: value.scope.cameraAliases.map(camera => ({ ...camera, aliases: [...camera.aliases].sort() }))
        .sort((a, b) => a.registryId.localeCompare(b.registryId)) } };
    const requestHash = createHash('sha256').update(JSON.stringify(request)).digest('hex');
    await (this.indexesReady ??= this.requests.createIndexes().catch((error) => {
      this.indexesReady = undefined;
      throw error;
    }));
    try {
      await this.requests.updateOne({ tenantId: value.tenantId, reportRunId: value.reportRunId },
        { $setOnInsert: { tenantId: value.tenantId, reportRunId: value.reportRunId, actorId: value.actorId,
          requestHash, request, state: 'waiting', deadlineAt: new Date(value.deadlineAt) } }, { upsert: true }).exec();
    } catch (error) { if ((error as { code?: number }).code !== 11000) throw error; }
    const row = await this.requests.findOne({ tenantId: value.tenantId, reportRunId: value.reportRunId }).lean().exec();
    if (!row || row.actorId !== value.actorId || row.requestHash !== requestHash) {
      throw new ConflictException('Report request belongs to a different actor or scope');
    }
    return row;
  }

  async enqueueInteractive(input: GenerationRequest) {
    const value = reportGenerationRequestSchema.parse(input);
    const request = { ...value, scope: { ...value.scope, cameraIds: [...value.scope.cameraIds].sort(),
      cameraAliases: value.scope.cameraAliases.map(camera => ({ ...camera, aliases: [...camera.aliases].sort() }))
        .sort((a, b) => a.registryId.localeCompare(b.registryId)) } };
    const sameInput = (row: ReportGenerationRequestEntity) => {
      const prior = reportGenerationRequestSchema.parse(row.request);
      const { generatedAt: _generated, deadlineAt: _deadline, ...existing } = prior;
      const { generatedAt: _newGenerated, deadlineAt: _newDeadline, ...incoming } = request;
      if (row.actorId !== request.actorId || JSON.stringify(existing) !== JSON.stringify(incoming)) {
        throw new ConflictException('Report request belongs to a different actor or scope');
      }
      return row;
    };
    await (this.indexesReady ??= this.requests.createIndexes().catch(error => {
      this.indexesReady = undefined; throw error;
    }));
    const session = await this.requests.db.startSession();
    try {
      let result!: { row: ReportGenerationRequestEntity; created: boolean };
      await session.withTransaction(async () => {
        const existing = await this.requests.findOne({ tenantId: request.tenantId, reportRunId: request.reportRunId }).session(session).lean().exec();
        if (existing) { result = { row: sameInput(existing), created: false }; return; }
        // This cursor write serializes admissions for the same tenant across concurrent transactions.
        await this.projection.requestRefresh(request.tenantId, session);
        const active = await this.requests.countDocuments({ tenantId: request.tenantId,
          state: { $in: ['waiting', 'captured'] } }).limit(100).session(session).exec();
        if (active >= 100) throw new HttpException('Report generation queue is full', 429);
        const requestHash = createHash('sha256').update(JSON.stringify(request)).digest('hex');
        await this.requests.create([{ tenantId: request.tenantId, reportRunId: request.reportRunId, actorId: request.actorId,
          requestHash, request, state: 'waiting', nextAttemptAt: new Date(), deadlineAt: new Date(request.deadlineAt) }], { session });
        const row = await this.requests.findOne({ tenantId: request.tenantId, reportRunId: request.reportRunId }).session(session).lean().exec();
        if (!row) throw new Error('Report request could not be read after insertion');
        result = { row: sameInput(row), created: true };
      }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
      return result;
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      const existing = await this.requests.findOne({ tenantId: request.tenantId, reportRunId: request.reportRunId }).lean().exec();
      if (!existing) throw error;
      return { row: sameInput(existing), created: false };
    } finally { await session.endSession(); }
  }

  async expireForActor(tenantId: string, reportRunId: string, actorId: string) {
    return this.requests.findOneAndUpdate({ tenantId, reportRunId, actorId, state: 'waiting', deadlineAt: { $lte: new Date() } },
      { $set: { state: 'expired', failureReason: 'deadline_expired' }, $unset: { leaseToken: '', leaseUntil: '' } },
      { new: true }).lean().exec();
  }

  async claimCapturedForActor(tenantId: string, reportRunId: string, actorId: string) {
    const now = new Date();
    return this.requests.findOneAndUpdate({ tenantId, reportRunId, actorId, state: 'captured',
      $or: [{ leaseUntil: { $exists: false } }, { leaseUntil: { $lte: now } }] },
      { $set: { leaseToken: randomUUID(), leaseUntil: new Date(now.getTime() + 30_000) } }, { new: true }).lean().exec();
  }

  async read(tenantId: string, reportRunId: string, actorId: string) {
    const row = await this.requests.findOne({ tenantId, reportRunId, actorId }).lean().exec();
    if (!row) throw new NotFoundException('Report request is unavailable');
    return row;
  }

  async claim() {
    return this.claimDue(['waiting']);
  }

  // The worker calls this first; selecting both states by oldest due time prevents class starvation.
  async claimCaptured() {
    return this.claimDue(['waiting', 'captured']);
  }

  private async claimDue(states: Array<'waiting' | 'captured'>) {
    const now = new Date();
    return this.requests.findOneAndUpdate({ state: { $in: states }, deadlineAt: { $gt: now },
      $and: [
        { $or: [{ nextAttemptAt: { $exists: false } }, { nextAttemptAt: { $lte: now } }] },
        { $or: [{ leaseUntil: { $exists: false } }, { leaseUntil: { $lte: now } }] },
      ] }, { $set: { leaseToken: randomUUID(), leaseUntil: new Date(now.getTime() + 30_000),
        nextAttemptAt: new Date(now.getTime() + 15_000) } },
      { new: true, sort: { nextAttemptAt: 1, createdAt: 1 } }).lean().exec();
  }

  async releaseWaiting(claim: ReportGenerationRequestEntity): Promise<void> {
    await this.requests.updateOne({ tenantId: claim.tenantId, reportRunId: claim.reportRunId,
      actorId: claim.actorId, requestHash: claim.requestHash, state: 'waiting', leaseToken: claim.leaseToken },
      { $unset: { leaseToken: '', leaseUntil: '' } }).exec();
  }

  async finishAssembly(claim: ReportGenerationRequestEntity, complete: boolean): Promise<void> {
    const updated = await this.requests.updateOne({ tenantId: claim.tenantId, reportRunId: claim.reportRunId,
      actorId: claim.actorId, requestHash: claim.requestHash, state: 'captured', leaseToken: claim.leaseToken,
      leaseUntil: { $gt: new Date() } }, { ...(complete ? { $set: { state: 'completed' } } : {}),
      $unset: { leaseToken: '', leaseUntil: '' } }).exec();
    if (updated.modifiedCount !== 1) throw new Error('report_request_claim_lost');
  }

  async expireDue(): Promise<boolean> {
    const expired = await this.requests.findOneAndUpdate({ state: 'waiting', deadlineAt: { $lte: new Date() } },
      { $set: { state: 'expired', failureReason: 'deadline_expired' },
        $unset: { leaseToken: '', leaseUntil: '' } }, { new: true, sort: { deadlineAt: 1 } }).lean().exec();
    return Boolean(expired);
  }

  async capture(claim: ReportGenerationRequestEntity) {
    const value = reportGenerationRequestSchema.parse(claim.request);
    if (value.tenantId !== claim.tenantId || value.reportRunId !== claim.reportRunId || value.actorId !== claim.actorId || !claim.leaseToken) {
      throw new ConflictException('Report request claim binding mismatch');
    }
    if (createHash('sha256').update(JSON.stringify(value)).digest('hex') !== claim.requestHash) {
      throw new ConflictException('Report request hash mismatch');
    }
    const fence = () => ({ tenantId: claim.tenantId, reportRunId: claim.reportRunId, actorId: claim.actorId,
      requestHash: claim.requestHash, state: 'waiting', leaseToken: claim.leaseToken,
      leaseUntil: { $gt: new Date() }, deadlineAt: { $gt: new Date() } });
    const release = async (update: UpdateQuery<ReportGenerationRequestEntity>) => {
      const result = await this.requests.updateOne(fence(), update).exec();
      if (result.modifiedCount !== 1) throw new Error('report_request_claim_lost');
    };
    try {
      const { tenantWideAuthority: _authority, cameraAliases, cameraIds: _cameraIds, ...scope } = value.scope;
      await this.projection.captureFixedCut({ tenantId: value.tenantId, ...scope,
        cameraIds: cameraAliases.flatMap(camera => camera.aliases).sort() }, value.targetRevision,
        async (session, cut) => {
          if (mongo.BSON.serialize(cut).byteLength > 8 * 1024 * 1024) throw new Error('fixed_cut_size_exceeded');
          const updated = await this.requests.updateOne(fence(),
            { $set: { state: 'captured', incidentCut: cut }, $unset: { leaseToken: '', leaseUntil: '' } }, { session }).exec();
          if (updated.modifiedCount !== 1) throw new Error('report_request_claim_lost');
        });
      return 'captured' as const;
    } catch (error) {
      const reason = error instanceof Error ? error.message : '';
      if (reason === 'watermark_pending') {
        await release({ $unset: { leaseToken: '', leaseUntil: '' } });
        return 'waiting' as const;
      }
      if ((error as { code?: unknown })?.code === 50 || reason === 'fixed_cut_size_exceeded' || reason === 'Reports incident cached read exceeds its safe limit' ||
          reason === 'Reports incident projection is not synchronized' || reason === 'Fixed report watermark baseline is incomplete' ||
          reason === 'Fixed report watermark as-of is unavailable') {
        await release({ $set: { state: 'cut_unavailable', failureReason: 'projection_or_size_unavailable' },
          $unset: { leaseToken: '', leaseUntil: '' } });
        return 'cut_unavailable' as const;
      }
      if (reason === 'watermark_unavailable') {
        await release({ $set: { state: 'watermark_unavailable' },
          $unset: { leaseToken: '', leaseUntil: '' } });
        return 'watermark_unavailable' as const;
      }
      throw error;
    }
  }
}
