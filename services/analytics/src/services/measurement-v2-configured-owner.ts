import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import type { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout } from 'rxjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { MeasurementWorkFenceSchema, measurementWorkCanonical } from '@veyviz/contracts/dist/ai-measurement-work-v1';
import { MeasurementCommercialAuthoritySchema, MeasurementPlanControlFenceSchema } from '@veyviz/contracts/dist/measurement-plan-control-v1';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { MeasurementConfigProjectionEntity } from '../models/measurement-v2.model';
import {touchMeasurementTenant} from './measurement-tenant-fence';
import { validateMeasurementProjection, canonical as canonicalProjection } from './measurement-config-projection.service';
import { CONFIGURED_EVALUATION_CONTRACT, ConfiguredEvaluationUnavailable,
  type ConfiguredEvaluationAuthorityPort, type ConfiguredEvaluationProof } from './measurement-v2-configured-authority';

type Request = Parameters<ConfiguredEvaluationAuthorityPort['resolveCurrent']>[0];
type IssueRequest = Omit<Request, 'context'>;
const currentWork = z.object({ data: z.object({ fence: MeasurementWorkFenceSchema,
  authorityEventId: z.string().min(1).max(200), projectionSeq: z.number().int().positive().safe(),
  calibrationVersion: z.number().int().positive().safe() }).strict() }).strict();
const hash = (value: unknown) => createHash('sha256').update(measurementWorkCanonical(value)).digest('hex');
function unavailable(): never { throw new ConfiguredEvaluationUnavailable(); }

/** Derives execution authority from current owner grants; never creates a measurement assignment. */
@Injectable()
export class MeasurementConfiguredEvaluationOwner implements ConfiguredEvaluationAuthorityPort, OnModuleDestroy {
  private client?: ClientProxy;
  constructor(@InjectConnection() private readonly connection: Connection) {}

  async resolveCurrent(request: Request): Promise<ConfiguredEvaluationProof> {
    if (request.context?.contractVersion !== CONFIGURED_EVALUATION_CONTRACT || !request.context.authorityRef) unavailable();
    return this.issue(request, request.context.authorityRef);
  }

  /** Only the trusted ingestion adapter calls this; body metadata never selects the configured seam. */
  async issueForAssignment(request: IssueRequest): Promise<ConfiguredEvaluationProof> {
    return this.issue(request);
  }

  async inspectForAssignment(request: IssueRequest, authorityRef: string): Promise<ConfiguredEvaluationProof> {
    if(!authorityRef)unavailable();
    const before=await this.resolveWork(request);
    const proof=await this.issue(request,authorityRef,true);
    const current=await this.resolveWork(request);
    if(current.authorityEventId!==before.authorityEventId||measurementWorkCanonical(current.fence)!==measurementWorkCanonical(before.fence)||
      measurementWorkCanonical(current.fence)!==measurementWorkCanonical(proof.fence)||
      current.projectionSeq!==proof.projectionSeq||current.calibrationVersion!==proof.calibrationVersion)unavailable();
    return proof;
  }

  private async resolveWork(request: IssueRequest) {
    const file = process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE?.trim();
    const internalToken = (file ? readFileSync(file, 'utf8') : process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN)?.trim();
    if (!internalToken) unavailable();
    this.client ??= createInternalTcpClient({ hostEnvKeys: ['DEVICE_IDENTITY_SERVICE_HOST'],
      portEnvKeys: ['DEVICE_IDENTITY_SERVICE_PORT'], defaultHost: 'device-identity-service', defaultPort: 7012 });
    const { fence } = request;
    return currentWork.parse(await firstValueFrom(this.client.send({ cmd: 'device_identity.ai-work.resolve.v1' }, {
      tenantId: request.tenantId, registryId: request.registryId, publisherId: request.publisherId,
      assignmentId: fence.assignmentId, measurementBindingIds: fence.measurementBindingIds,
      installationRef: fence.installationRef, sessionEpoch: fence.sessionEpoch, sourceInstanceId: fence.sourceInstanceId,
      internalToken,
    }).pipe(timeout(5000)))).data;
  }

  private async issue(request: IssueRequest, expectedRef?: string, inspectOnly=false): Promise<ConfiguredEvaluationProof> {
    const fence = MeasurementWorkFenceSchema.parse(request.fence);
    if (fence.tenantId !== request.tenantId || fence.registryId !== request.registryId || fence.publisherId !== request.publisherId ||
      fence.state !== 'active' || Date.parse(fence.expiresAt) <= Date.now()) unavailable();
    // Resolve remote identity before entering Mongo; only local fences participate in the transaction.
    const owner = await this.resolveWork({ ...request, fence });
    if (measurementWorkCanonical(owner.fence) !== measurementWorkCanonical(fence) ||
      owner.projectionSeq !== request.projectionSeq || owner.calibrationVersion !== request.calibrationVersion) unavailable();
    const config = this.connection.model<Record<string, any>>(MeasurementConfigProjectionEntity.name);
    const work = this.connection.model<Record<string, any>>('MeasurementWorkFence');
    const session = await this.connection.startSession();
    try {
      const proof = await session.withTransaction(async () => {
        if(!inspectOnly)await touchMeasurementTenant(this.connection,session,request.tenantId);
        const row = await config.findOne({ tenantId: request.tenantId, registryId: request.registryId }).session(session).lean().exec();
        if (!row || row.activeAvailable === false || row.handoffRequired === true && row.configHandoff?.phase !== 'complete') unavailable();
        const projection = validateMeasurementProjection(request.tenantId, row.projection);
        if (row.payloadHash !== createHash('sha256').update(canonicalProjection(projection)).digest('hex') || row.projectionSeq !== request.projectionSeq ||
          projection.projectionSeq !== request.projectionSeq || projection.calibrationVersion !== request.calibrationVersion ||
          projection.registryId !== request.registryId) unavailable();
        const enabled = projection.rules.filter(rule => rule.active && rule.enabled && rule.reviewStatus === 'approved' && rule.evaluationPolicy);
        if (!enabled.some(rule => rule.measurementBindingIds.some(id => fence.measurementBindingIds.includes(id))) ||
          fence.measurementBindingIds.some(id => !projection.bindings.some(binding => binding.measurementBindingId === id && binding.enabled))) unavailable();

        const tenant = await work.findOne({ kind: 'tenant_control', tenantId: request.tenantId }).session(session).lean().exec();
        const stamp = MeasurementCommercialAuthoritySchema.safeParse(tenant && { version: 1, planGeneration: tenant.planGeneration,
          authorityEventId: tenant.authorityEventId, payloadHash: tenant.payloadHash });
        const plan = MeasurementPlanControlFenceSchema.safeParse(tenant?.fence);
        if (!tenant || tenant.purgedAt || tenant.state !== 'enabled' || !stamp.success || !plan.success || plan.data.state !== 'enabled' ||
          plan.data.tenantId !== request.tenantId || plan.data.planGeneration !== stamp.data.planGeneration ||
          hash({ version: 1, authorityEventId: stamp.data.authorityEventId, expectedGeneration: stamp.data.planGeneration - 1, fence: plan.data }) !== stamp.data.payloadHash) unavailable();
        if(!inspectOnly){const heldPlan = await work.updateOne({ _id: tenant._id, kind: 'tenant_control', tenantId: request.tenantId,
          state: 'enabled', planGeneration: stamp.data.planGeneration, authorityEventId: stamp.data.authorityEventId,
          payloadHash: stamp.data.payloadHash }, { $inc: { usageFence: 1 } }, { session });
        if (heldPlan.matchedCount !== 1) unavailable();
        const heldConfig = await config.updateOne({ _id: row._id, tenantId: request.tenantId, registryId: request.registryId,
          projectionSeq: request.projectionSeq, payloadHash: row.payloadHash }, { $inc: { executionFence: 1 } }, { session });
        if (heldConfig.matchedCount !== 1) unavailable();}
        const authorityRef = 'configured:' + hash({ version: 1, workAuthorityEventId: owner.authorityEventId,
          fence, projectionHash: row.payloadHash, projectionSeq: projection.projectionSeq,
          calibrationVersion: projection.calibrationVersion, commercialAuthority: stamp.data });
        if (expectedRef !== undefined && expectedRef !== authorityRef) unavailable();
        for (const measurementBindingId of fence.measurementBindingIds) {
          const filter = { kind: 'binding', tenantId: request.tenantId, registryId: request.registryId, measurementBindingId };
          const binding = await work.findOne(filter).session(session).lean().exec();
          if (!binding || binding.authorityEventId !== owner.authorityEventId || !/^[a-f0-9]{64}$/.test(binding.payloadHash) ||
            measurementWorkCanonical(Object.fromEntries(Object.keys(fence).map(key => [key, binding[key]]))) !== measurementWorkCanonical(fence) ||
            measurementWorkCanonical(binding.commercialAuthority) !== measurementWorkCanonical(stamp.data)) unavailable();
          if(inspectOnly){
            if(binding.configuredEvaluationAuthorityRef!==authorityRef||binding.configuredEvaluationContract!==CONFIGURED_EVALUATION_CONTRACT||
              binding.configuredEvaluationProjectionHash!==row.payloadHash||binding.configuredEvaluationProjectionSeq!==projection.projectionSeq||
              binding.configuredEvaluationExpiresAt!==fence.expiresAt)unavailable();
            continue;
          }
          const changed = await work.updateOne({ ...filter, _id: binding._id, authorityEventId: owner.authorityEventId,
            payloadHash: binding.payloadHash, workGeneration: fence.workGeneration, state: 'active', expiresAt: fence.expiresAt,
            $expr: { $gt: [{ $toDate: '$expiresAt' }, '$$NOW'] } }, {
            $set: { configuredEvaluationAuthorityRef: authorityRef, configuredEvaluationContract: CONFIGURED_EVALUATION_CONTRACT,
              configuredEvaluationProjectionHash: row.payloadHash, configuredEvaluationProjectionSeq: projection.projectionSeq,
              configuredEvaluationExpiresAt: fence.expiresAt }, $inc: { usageFence: 1 },
          }, { session });
          if (changed.matchedCount !== 1) unavailable();
        }
        return { contractVersion: CONFIGURED_EVALUATION_CONTRACT, capabilityVersion: 1 as const, authorityRef, fence,
          calibrationVersion: projection.calibrationVersion, projectionSeq: projection.projectionSeq, expiresAt: fence.expiresAt };
      }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, maxCommitTimeMS: 10000 });
      return proof ?? unavailable();
    } finally { await session.endSession(); }
  }

  async onModuleDestroy() { await this.client?.close(); }
}
