import {z} from 'zod';
import {PolicyCoverageScopeSchema} from './policy-coverage-observation-v1';
const ref=z.string().min(1).max(200),digest=z.string().regex(/^[a-f0-9]{64}$/),time=z.number().int().nonnegative().safe();
export const PolicyCoverageApprovalEpochSchema=z.object({sourceId:ref,sourceRevision:z.number().int().positive().safe(),monitorRevision:digest}).strict();
export const POLICY_COVERAGE_IMMUTABLE_READ='analytics.policy-coverage.immutable-interval.read.v1' as const;
export const POLICY_COVERAGE_TRANSITION_READ='analytics.policy-coverage.immutable-transition.read.v1' as const;
export const PolicyCoverageImmutableRequestSchema=z.object({tenantId:ref,registryId:ref,episodeId:z.string().uuid(),openingObservationId:z.string().uuid(),openingCutHash:digest,
 terminalObservationId:z.string().uuid(),terminalCutHash:digest,approvalEpoch:PolicyCoverageApprovalEpochSchema}).strict();
export const PolicyCoverageImmutableIntervalSchema=z.object({quality:z.literal('immutable_observed_interval'),tenantId:ref,registryId:ref,episodeId:z.string().uuid(),
 openingObservationId:z.string().uuid(),openingCutHash:digest,terminalObservationId:z.string().uuid(),terminalCutHash:digest,approvalEpoch:PolicyCoverageApprovalEpochSchema,scope:PolicyCoverageScopeSchema,
 onsetLowerAt:time,onsetUpperAt:time,firstBadLowerAt:time,positiveSince:time,confirmedLowerAt:time,confirmedUpperAt:time,confirmedThrough:time,clockErrorMs:time,maxGapMs:time}).strict().refine(v=>
 v.tenantId===v.scope.tenantId&&v.registryId===v.scope.registryId&&v.onsetLowerAt<=v.firstBadLowerAt&&v.firstBadLowerAt<=v.onsetUpperAt&&v.positiveSince===v.onsetUpperAt&&v.confirmedThrough===v.confirmedLowerAt&&v.confirmedLowerAt<=v.confirmedUpperAt);
export const PolicyCoverageImmutableResultSchema=z.object({data:PolicyCoverageImmutableIntervalSchema.nullable()}).strict();
export type PolicyCoverageImmutableInterval=z.infer<typeof PolicyCoverageImmutableIntervalSchema>;
export const PolicyCoverageTransitionRequestSchema=PolicyCoverageImmutableRequestSchema.extend({transitionObservationId:z.string().uuid(),transitionCutHash:digest}).strict();
export const PolicyCoverageTransitionSchema=z.object({interval:PolicyCoverageImmutableIntervalSchema,transitionObservationId:z.string().uuid(),transitionCutHash:digest,
 sequence:z.number().int().positive().safe(),state:z.enum(['ready','unknown']),observedLowerAt:time.optional(),observedUpperAt:time.optional()}).strict().refine(v=>
 v.state==='unknown'&&v.observedLowerAt===undefined&&v.observedUpperAt===undefined||v.state==='ready'&&v.observedLowerAt!==undefined&&v.observedUpperAt!==undefined&&v.observedLowerAt<=v.observedUpperAt);
export const PolicyCoverageTransitionResultSchema=z.object({data:PolicyCoverageTransitionSchema.nullable()}).strict();
