import { z } from 'zod';
import { MeasurementWorkFenceSchema, measurementWorkCanonical, type MeasurementWorkFence } from '@veyviz/contracts/dist/ai-measurement-work-v1';
import type { CanonicalCameraMeasurementFrameV2 } from '@veyviz/shared/dist/domain/measurement-v2';

export const CONFIGURED_EVALUATION_CONTRACT = 'analytics.configured-rule-evaluation.v1' as const;
export const CONFIGURED_EVALUATION_AUTHORITY = Symbol('CONFIGURED_EVALUATION_AUTHORITY');
const contextSchema = z.object({ contractVersion: z.literal(CONFIGURED_EVALUATION_CONTRACT), authorityRef: z.string().min(1).max(200) }).strict();
const proofSchema = z.object({ contractVersion: z.literal(CONFIGURED_EVALUATION_CONTRACT), capabilityVersion: z.literal(1),
  authorityRef: z.string().min(1).max(200), fence: MeasurementWorkFenceSchema,
  calibrationVersion: z.number().int().positive(), projectionSeq: z.number().int().positive(),
  expiresAt: z.string().max(64).datetime({ offset: true }),
}).strict();
export type ConfiguredEvaluationProof = z.infer<typeof proofSchema>;
export type ConfiguredEvaluationRequest = { tenantId: string; registryId: string; publisherId: string;
  fence: MeasurementWorkFence; calibrationVersion: number; projectionSeq: number };
export type ConfiguredEvaluationAuthorityPort = {
  resolveCurrent(request: ConfiguredEvaluationRequest & { context: z.infer<typeof contextSchema> }): Promise<unknown>;
  issueForAssignment?(request: ConfiguredEvaluationRequest): Promise<ConfiguredEvaluationProof>;
  inspectForAssignment?(request: ConfiguredEvaluationRequest, authorityRef: string): Promise<ConfiguredEvaluationProof>;
};
export class ConfiguredEvaluationUnavailable extends Error {
  constructor() { super('configured_evaluation_issued_authority_unavailable'); }
}

/** The runtime issuer derives current owner authority; an absent port still holds this seam. */
export async function resolveConfiguredEvaluation(port: ConfiguredEvaluationAuthorityPort | undefined, tenantId: string, publisherId: string,
  frame: CanonicalCameraMeasurementFrameV2, fence: MeasurementWorkFence, context: unknown): Promise<ConfiguredEvaluationProof> {
  if (!port) throw new ConfiguredEvaluationUnavailable();
  const parsed = contextSchema.safeParse(context);
  if (!parsed.success) throw new ConfiguredEvaluationUnavailable();
  const proof = proofSchema.safeParse(await port.resolveCurrent({ tenantId, registryId: frame.registryId, publisherId,
    context: parsed.data, fence, calibrationVersion: frame.calibrationVersion, projectionSeq: frame.projectionSeq! }));
  if (!proof.success || proof.data.authorityRef !== parsed.data.authorityRef ||
    measurementWorkCanonical(proof.data.fence) !== measurementWorkCanonical(fence) ||
    fence.tenantId !== tenantId || fence.publisherId !== publisherId || fence.registryId !== frame.registryId ||
    fence.sourceInstanceId !== frame.sourceInstanceId || fence.state !== 'active' || Date.parse(fence.expiresAt) <= Date.now() ||
    proof.data.calibrationVersion !== frame.calibrationVersion || proof.data.projectionSeq !== frame.projectionSeq ||
    Date.parse(proof.data.expiresAt) <= Date.now() || Date.parse(proof.data.expiresAt) > Date.parse(fence.expiresAt))
    throw new ConfiguredEvaluationUnavailable();
  return proof.data;
}
