import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { RecordingRetentionPolicyEntity } from '../models/recording-retention-policy.model';
import { RecordingCleanupAuthorizer, type RecordingManualActionActor } from './recording-cleanup-authorizer.service';

@Injectable()
export class RecordingRetentionPolicyService {
  constructor(@InjectModel(RecordingRetentionPolicyEntity.name) private readonly policies: Model<RecordingRetentionPolicyEntity>,
    private readonly authorizer: RecordingCleanupAuthorizer) {}

  async configure(tenantId: string, cameraId: string, input: { expectedRevision: number; enabled: boolean; retentionMs?: number }, actor: RecordingManualActionActor) {
    if (!tenantId?.trim() || !cameraId?.trim() || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0 ||
      typeof input.enabled !== 'boolean' || (input.enabled && (!Number.isSafeInteger(input.retentionMs) || input.retentionMs! <= 0 || input.retentionMs! > 10 * 366 * 86400_000))) {
      throw new BadRequestException('Invalid future recording retention policy');
    }
    await this.authorizer.assertAllowed(tenantId, cameraId, actor, 'recording.retention.configure');
    const current = await this.policies.findOne({ tenantId, cameraId }).sort({ revision: -1 }).lean().exec();
    if ((current?.revision ?? 0) !== input.expectedRevision) throw new ConflictException('Recording retention policy changed');
    await this.authorizer.assertAllowed(tenantId, cameraId, actor, 'recording.retention.configure');
    // Immutable revisions and their unique index serialize competing writers. No existing footage or holds are changed.
    try {
      const policy = await this.policies.create({ tenantId, cameraId, revision: input.expectedRevision + 1,
        enabled: input.enabled, ...(input.enabled ? { retentionMs: input.retentionMs } : {}),
        effectiveFrom: new Date(), configuredBy: actor.principalId });
      return { revision: policy.revision, effectiveFrom: policy.effectiveFrom.toISOString(), enabled: policy.enabled, retentionMs: policy.retentionMs, appliesTo: 'future_captures' as const };
    } catch (error) {
      if ((error as { code?: number })?.code === 11000) throw new ConflictException('Recording retention policy changed');
      throw error;
    }
  }

  async bindNewCapture(tenantId: string, cameraId: string, tStart: number, tEnd: number) {
    if (!Number.isSafeInteger(tStart) || !Number.isSafeInteger(tEnd) || tStart < 0 || tEnd < tStart || tEnd > Date.now()) return {};
    const policy = await this.policies.findOne({ tenantId, cameraId }).sort({ revision: -1 }).lean().exec();
    if (!policy?.enabled || !Number.isSafeInteger(policy.retentionMs) || policy.retentionMs! <= 0 || tStart < new Date(policy.effectiveFrom).getTime()) return {};
    const retainUntil = tEnd + policy.retentionMs!;
    if (!Number.isSafeInteger(retainUntil) || retainUntil > 8.64e15) return {};
    return { retentionPolicyRevision: policy.revision, retentionBoundAt: new Date(), retainUntil: new Date(retainUntil) };
  }
}
