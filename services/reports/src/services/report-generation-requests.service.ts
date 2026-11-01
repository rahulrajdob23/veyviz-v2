import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomUUID } from 'node:crypto';
import { Model, mongo, type UpdateQuery } from 'mongoose';
import { z } from 'zod';
import { ReportGenerationRequestEntity } from '../models/report-generation-request.model';
import { ReportIncidentProjectionService } from './report-incident-projection.service';

const id = z.string().trim().min(1).max(200);
const requestSchema = z.object({
  tenantId: id, reportRunId: id, actorId: id,
  scope: z.object({ siteId: id, cameraIds: z.array(id).max(500).refine(ids => new Set(ids).size === ids.length),
    tenantWideAuthority: z.boolean(), from: z.number().finite(), to: z.number().finite(), timezone: id }).strict(),
  targetRevision: z.number().int().nonnegative().safe(), deadlineAt: z.string().datetime(),
}).strict().refine(value => value.scope.from < value.scope.to, 'Report time range must increase');
type GenerationRequest = z.infer<typeof requestSchema>;

@Injectable()
export class ReportGenerationRequestsService {
  private indexesReady?: Promise<unknown>;

  constructor(
    @InjectModel(ReportGenerationRequestEntity.name) private readonly requests: Model<ReportGenerationRequestEntity>,
    private readonly projection: ReportIncidentProjectionService,
  ) {}

  async enqueue(input: GenerationRequest) {
    const value = requestSchema.parse(input);
    const request = { ...value, scope: { ...value.scope, cameraIds: [...value.scope.cameraIds].sort() } };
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

  async read(tenantId: string, reportRunId: string, actorId: string) {
    const row = await this.requests.findOne({ tenantId, reportRunId, actorId }).lean().exec();
    if (!row) throw new NotFoundException('Report request is unavailable');
    return row;
  }

  async claim() {
    const now = new Date();
    return this.requests.findOneAndUpdate({ state: 'waiting', deadlineAt: { $gt: now },
      $or: [{ leaseUntil: { $exists: false } }, { leaseUntil: { $lte: now } }] },
      { $set: { leaseToken: randomUUID(), leaseUntil: new Date(now.getTime() + 30_000) } },
      { new: true, sort: { createdAt: 1 } }).lean().exec();
  }

  async expireDue(): Promise<boolean> {
    const expired = await this.requests.findOneAndUpdate({ state: 'waiting', deadlineAt: { $lte: new Date() } },
      { $set: { state: 'expired', failureReason: 'deadline_expired' },
        $unset: { leaseToken: '', leaseUntil: '' } }, { new: true, sort: { deadlineAt: 1 } }).lean().exec();
    return Boolean(expired);
  }

  async capture(claim: ReportGenerationRequestEntity) {
    const value = requestSchema.parse(claim.request);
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
      const { tenantWideAuthority: _authority, ...scope } = value.scope;
      await this.projection.captureFixedCut({ tenantId: value.tenantId, ...scope }, value.targetRevision,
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
          reason === 'Reports incident projection is not synchronized' || reason === 'Fixed report watermark baseline is incomplete') {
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
