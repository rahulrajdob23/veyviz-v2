import { z } from 'zod';
import { createHash } from 'node:crypto';
import type { RuleCheckpointV1, RuleMilestoneV1 } from '@veyviz/contracts/dist/rule-milestone-v1';
import type { ClientSession } from 'mongoose';
import type {ResponseV2Progress} from './response-policy-evaluator';
import type {ResponsePolicyV2} from '@veyviz/contracts/dist/response-policy-v2';

import { ResponsePolicyV1Schema, ref, location, type ResponsePolicyV1, type Location } from '@veyviz/contracts/dist/response-policy-v1';
export { ResponsePolicyV1Schema, ref, location };
export type { ResponsePolicyV1, Location };

const time = z.number().int().nonnegative().safe();
const domainClass = z.enum(['operational', 'security', 'health']);

// Only a current owner port can return this proof. It is never accepted from a milestone sender.
export const CoverageProofV1Schema = z.object({
  contractVersion: z.literal('alerts.response.coverage-proof.v1'), issuerRef: ref,
  tenantId: ref, registryId: ref, ruleId: ref, ruleRevisionId: ref, episodeId: ref,
  checkpointId: ref, checkpointHash: z.string().regex(/^[a-f0-9]{64}$/),
  streamGeneration: time, decisionThrough: time, predicateIndex: z.number().int().min(0).max(15), runGeneration: time,
  positiveSince: time, confirmedThrough: time, maxGapMs: time, clockErrorMs: time,
  verifiedAt: time, validUntil: time,
}).strict().refine(proof => proof.positiveSince <= proof.confirmedThrough && proof.verifiedAt < proof.validUntil);
export type CoverageProofV1 = z.infer<typeof CoverageProofV1Schema>;

export const HistoricalCoverageReferenceSchema=z.object({openingObservationId:ref,openingCutHash:z.string().regex(/^[a-f0-9]{64}$/),
  terminalObservationId:ref,terminalCutHash:z.string().regex(/^[a-f0-9]{64}$/),monitorRevision:ref}).strict();
// Immutable observed evidence is distinct from current native coverage and carries no remote lease.
export const ExternalHistoricalCoverageProofSchema=HistoricalCoverageReferenceSchema.extend({
  contractVersion:z.literal('alerts.response.historical-coverage-proof.v1'),quality:z.literal('immutable_observed_interval'),
  tenantId:ref,registryId:ref,factId:ref,factHash:z.string().regex(/^[a-f0-9]{64}$/),
  positiveSince:time,confirmedThrough:time,maxGapMs:time,clockErrorMs:time,
}).strict().refine(proof=>proof.positiveSince<=proof.confirmedThrough);
export type ExternalHistoricalCoverageProof=z.infer<typeof ExternalHistoricalCoverageProofSchema>;
export const PolicyCoverageProofSchema=z.union([CoverageProofV1Schema,ExternalHistoricalCoverageProofSchema]);
export type PolicyCoverageProof=z.infer<typeof PolicyCoverageProofSchema>;


export const PolicyFactSchema = z.object({
  id: ref, sourceId: ref, kind: z.enum(['rule', 'external_alert', 'ledger_overdue']),
  tenantId: ref, registryId: ref, incidentId: ref, episodeId: ref,
  predecessorEpisodeId: ref.optional(), ruleRevisionId: ref.optional(), domainClass, location,
  predecessorClosedAt: time.optional(), qualifiedAtOpen: z.boolean(),
  occurredAt: time, firstSeenAt: time, status: z.enum(['active', 'closed', 'unknown', 'observed_interval', 'observed_occurrence']), historicalCoverage: HistoricalCoverageReferenceSchema.optional(), closedAt: time.optional(),
  originalSeverity: z.enum(['low', 'medium', 'high', 'critical']),
  roots: z.array(ref).max(16), openingSourceId: ref, sourceRevision: ref,
  clockErrorMs: time, clockVerified: z.boolean(), simulation: z.boolean(),
  display:z.object({eventName:z.string().min(1).max(200),locationName:z.string().max(200).optional(),value:z.number().finite().optional(),unit:z.string().max(80).optional(),receivedAt:time.optional()}).strict().optional(),
  predicateIndex: z.number().int().min(0).max(15).optional(), predicateTrue: z.boolean().optional(),
  predicateTransition:z.object({milestoneId:ref,milestoneHash:z.string().regex(/^[a-f0-9]{64}$/),checkpointId:ref,checkpointHash:z.string().regex(/^[a-f0-9]{64}$/),
    predicateIndex:z.number().int().min(0).max(15),runGeneration:z.number().int().positive().safe(),lowerAt:time,upperAt:time}).strict().optional(),
  historicalVisitOccurrence:z.object({receiptKey:ref,receiptHash:z.string().regex(/^[a-f0-9]{64}$/),deadlineAt:time,
    visitVersion:z.number().int().positive().safe(),visitCycleId:ref,bindingHash:z.string().regex(/^[a-f0-9]{64}$/)}).strict().optional(),
  checkpoint: z.object({ id: ref, hash: ref, streamGeneration: time, decisionThrough: time, runGeneration: time }).strict().optional(),
  taskPolicyRevision: ref.optional(), taskCycleId: ref.optional(),
  historicalOccurrence: z.object({receiptKey: ref, receiptHash: z.string().regex(/^[a-f0-9]{64}$/), deadlineAt: time, taskVersion: time}).strict().optional(),
}).strict().refine(fact => fact.firstSeenAt <= fact.occurredAt && (fact.closedAt === undefined || fact.closedAt >= fact.firstSeenAt) &&
  (fact.roots.length>0||fact.kind==='rule'&&fact.status==='unknown') &&
  (fact.kind !== 'ledger_overdue' || !!fact.taskPolicyRevision && !!fact.taskCycleId) &&
  (fact.status !== 'closed' || fact.closedAt !== undefined) &&
  (fact.status !== 'observed_occurrence' || fact.clockVerified && fact.closedAt===undefined &&
    (fact.kind==='ledger_overdue' && fact.historicalOccurrence!==undefined && fact.firstSeenAt===fact.occurredAt && fact.historicalOccurrence.deadlineAt<=fact.occurredAt ||
     fact.kind==='rule' && fact.predicateTransition!==undefined ||
     fact.kind==='external_alert' && fact.domainClass==='operational' && fact.historicalVisitOccurrence!==undefined && fact.firstSeenAt===fact.occurredAt && fact.historicalVisitOccurrence.deadlineAt<=fact.occurredAt)) &&
  (fact.predicateTransition===undefined || fact.kind==='rule' && fact.status==='observed_occurrence' && fact.predicateTrue===true &&
    fact.predicateIndex===fact.predicateTransition.predicateIndex && fact.checkpoint?.id===fact.predicateTransition.checkpointId &&
    fact.checkpoint.hash===fact.predicateTransition.checkpointHash && fact.checkpoint.runGeneration===fact.predicateTransition.runGeneration &&
    fact.predicateTransition.lowerAt<=fact.occurredAt && fact.occurredAt<=fact.predicateTransition.upperAt && fact.historicalOccurrence===undefined && fact.historicalCoverage===undefined && fact.historicalVisitOccurrence===undefined) &&
  (fact.historicalVisitOccurrence===undefined || fact.kind==='external_alert' && fact.domainClass==='operational' && fact.status==='observed_occurrence' &&
    fact.historicalOccurrence===undefined && fact.historicalCoverage===undefined && fact.predicateTransition===undefined && fact.taskCycleId===undefined && fact.taskPolicyRevision===undefined) &&
  (fact.historicalOccurrence===undefined || fact.kind==='ledger_overdue' && fact.status==='observed_occurrence') &&
  (fact.status !== 'observed_interval' || fact.kind==='external_alert' && fact.historicalCoverage!==undefined) &&
  (fact.historicalCoverage===undefined || fact.kind==='external_alert' && ['observed_interval','closed'].includes(fact.status)));
export type PolicyFact = z.infer<typeof PolicyFactSchema>;
/** Private reconstructed evidence; schema validation alone never grants runtime admission. */
export type PredicateTransitionProof={factId:string;factHash:string;evidenceHash:string;transition:NonNullable<PolicyFact['predicateTransition']>;originalSourceRoot:string;roots:string[]};
export const LedgerEffectiveRootsProofSchema=z.object({factId:ref,factHash:z.string().regex(/^[a-f0-9]{64}$/),
  originalParentId:ref,originalParentHash:z.string().regex(/^[a-f0-9]{64}$/),currentParentId:ref,currentParentHash:z.string().regex(/^[a-f0-9]{64}$/),
  roots:z.array(ref).min(1).max(16)}).strict().refine(value=>new Set(value.roots).size===value.roots.length);
export type LedgerEffectiveRootsProof=z.infer<typeof LedgerEffectiveRootsProofSchema>;

export type Reason = { stageId: string; state: 'qualified' | 'unknown' | 'not_matched'; code: string; factIds: string[] };
export type ResolutionClosureProof = { beforeCaseVersion:number; caseVersion:number; resultCaseHash:string; closedAt:number; closureKind:'human'|'automatic'|'ledger'; closureId:string; closureHash:string; parentActionableId:string; parentActionableHash:string };
export type ActionableFact = { id: string; tenantId: string; policyId: string; policyRevision: number;
  caseId: string; stageId: string; severity: string; occurredAt: number; factIds: string[]; incidentIds: string[];
  registryIds: string[]; routeRefs: string[]; reason: string; kind: 'stage' | 'reminder' | 'resolution'; resolution?:ResolutionClosureProof };
const hash256=z.string().regex(/^[a-f0-9]{64}$/),pathRef=z.string().min(1).max(1024);
const v2Bounds=z.object({lower:time,upper:time}).strict().refine(value=>value.lower<=value.upper);
export const ResponseV2SimulatedGrantRefSchema=z.object({tenantId:ref,registryId:ref,clientId:ref,iamGeneration:z.number().int().positive().safe(),deviceGeneration:z.number().int().positive().safe(),checkpointDigest:hash256}).strict();
export type ResponseV2SimulatedGrantRef=z.infer<typeof ResponseV2SimulatedGrantRefSchema>;
const v2WitnessBase=z.object({path:pathRef,nodePaths:z.array(pathRef).max(256),factIds:z.array(ref).max(256),factHashes:z.array(hash256).max(256),coverageOrigin:z.literal('simulated').optional(),simulatedGrantRefs:z.array(ResponseV2SimulatedGrantRefSchema).min(1).max(256).optional()});
const v2Witness=z.union([
  v2WitnessBase.extend({start:v2Bounds,completion:v2Bounds}).strict().refine(value=>value.start.lower<=value.completion.lower&&value.start.upper<=value.completion.upper),
  v2WitnessBase.extend({start:z.null(),completion:z.null(),timeKind:z.literal('unknown'),decisionAt:time}).strict(),
]).refine(value=>value.factIds.length>0&&value.factIds.length===value.factHashes.length&&value.factIds.length===value.nodePaths.length);
export const ResponseV2ProgressSchema=z.object({version:z.literal(2),policyRevision:z.number().int().positive().safe(),policyHash:hash256,
  acceptedFacts:z.array(z.object({id:ref,payloadHash:hash256}).strict()).max(256),contestedStages:z.array(ref).max(4),
  committedStages:z.record(ref,v2Witness).refine(value=>Object.keys(value).length<=4),
  absenceDeadlines:z.array(z.object({path:pathRef,stageId:ref,missingSelectorId:ref,triggerId:ref,triggerHash:hash256,
    lower:time,upper:time,dueAt:time,finalized:z.boolean().optional()}).strict().refine(value=>value.lower<=value.upper&&value.upper<=value.dueAt)).max(256),
}).strict().superRefine((value,ctx)=>{
  const facts=new Map(value.acceptedFacts.map(item=>[item.id,item.payloadHash]));
  if(facts.size!==value.acceptedFacts.length||new Set(value.contestedStages).size!==value.contestedStages.length)ctx.addIssue({code:'custom',message:'duplicate V2 progress identity'});
  const deadlines=new Set<string>();
  for(const witness of Object.values(value.committedStages)){
    if((witness.coverageOrigin==='simulated')!==!!witness.simulatedGrantRefs||witness.simulatedGrantRefs&&new Set(witness.simulatedGrantRefs.map(item=>policyHash(item))).size!==witness.simulatedGrantRefs.length)ctx.addIssue({code:'custom',message:'V2 simulated grant lineage is unavailable'});
    for(let index=0;index<witness.factIds.length;index++)if(facts.get(witness.factIds[index])!==witness.factHashes[index])ctx.addIssue({code:'custom',message:'V2 witness is not retained'});
  }
  for(const deadline of value.absenceDeadlines){
    const identity=JSON.stringify([deadline.path,deadline.triggerId]);if(deadlines.has(identity))ctx.addIssue({code:'custom',message:'duplicate V2 deadline identity'});deadlines.add(identity);
    if(facts.get(deadline.triggerId)!==deadline.triggerHash)ctx.addIssue({code:'custom',message:'V2 deadline trigger is not retained'});
    const witness=value.committedStages[deadline.stageId];
    if(deadline.finalized&&(!witness||!witness.factIds.some((id,index)=>id===deadline.triggerId&&witness.factHashes[index]===deadline.triggerHash&&witness.nodePaths[index]===deadline.path)))ctx.addIssue({code:'custom',message:'V2 finalized deadline lacks committed witness'});
  }
});
export type CaseState = { id: string; policyId: string; revision: number; tenantId: string; locationKey: string;
  openedAt: number; updatedAt: number; status: 'active' | 'closed' | 'withdrawn'; version: number;
  facts: PolicyFact[]; stages: Record<string, { at: number; factIds: string[]; lastReminderAt: number }>;
  registryIds: string[];
  acknowledged: boolean; dueAt?: number; timerGeneration: number; closedAt?: number; cancelledAt?: number; v2?:ResponseV2Progress };
export type Head = { revision: number; publishedRevision?: number; enabled: boolean;
  withdrawnThroughRevision?: number; withdrawnAt?: number };
export function policyWithdrawalCutoff(head:Head|null|undefined){
  // Pre-fence disabled published heads are existing withdrawals, never revived cases.
  return head?.withdrawnThroughRevision??(head&&!head.enabled&&head.publishedRevision!==undefined?head.revision:0);
}
export type OccurrenceCase = { identityHash: string; caseId: string };
export type InputReceipt = { hash: string; status: 'accepted' | 'held'; reason?: string; result: unknown };
export type Checkpoint = { received: number; applied: number; decisionThrough: number };

export interface PolicyTransaction {
  readonly session?: ClientSession;
  get<T>(kind: string, key: string): Promise<T | null>;
  put(kind: string, key: string, data: unknown): Promise<void>;
  append(kind: string, key: string, data: unknown): Promise<void>;
  latestCase(locationKey: string): Promise<CaseState | null>;
  activeCases(limit: number): Promise<CaseState[]>;
  dueCases(now: number, limit: number): Promise<CaseState[]>;
  heldInputs(afterId: string, limit: number): Promise<RuleMilestoneV1[]>;
}
export interface PolicyStore {
  transaction<T>(tenantId: string, policyId: string, work: (tx: PolicyTransaction) => Promise<T>): Promise<T>;
}
export type VerifiedInput = { fact: PolicyFact; authorityRef: string; validUntil: number };
export interface PolicyAuthority {
  verifyMilestone(input: RuleMilestoneV1, policy: ResponsePolicyV1): Promise<VerifiedInput[] | null>;
  verifyCheckpoint?(input: RuleCheckpointV1, policy: ResponsePolicyV1): Promise<VerifiedInput[] | null>;
  verifyRetainedFact?(input: PolicyFact, policy: ResponsePolicyV1): Promise<VerifiedInput | null>;
  verifyExternal(reference: string, policy: ResponsePolicyV1): Promise<VerifiedInput | null>;
  // Must fence the current owner-authorized projection in this same Alerts transaction.
  assertCurrent(tx: PolicyTransaction, input: VerifiedInput): Promise<boolean>;
  authorizePolicy(tx: PolicyTransaction, actorRef: string, policy: ResponsePolicyV1): Promise<boolean>;
  validateFollowUpPublication?(tx: PolicyTransaction, actorRef: string, policy: ResponsePolicyV1): Promise<boolean>;
  validateFollowUpChange?(tx: PolicyTransaction, actorRef: string, policy: ResponsePolicyV1): Promise<boolean>;
  validatePublication?(tx: PolicyTransaction, actorRef: string, policy: ResponsePolicyV1): Promise<boolean>;
  authorizePolicyV2?(tx:PolicyTransaction,actorRef:string,policy:ResponsePolicyV2):Promise<boolean>;
  validatePublicationV2?(tx:PolicyTransaction,actorRef:string,policy:ResponsePolicyV2):Promise<boolean>;
  validateFollowUpChangeV2?(tx:PolicyTransaction,actorRef:string,policy:ResponsePolicyV2):Promise<boolean>;
  validateFollowUpPublicationV2?(tx:PolicyTransaction,actorRef:string,policy:ResponsePolicyV2):Promise<boolean>;
}
export interface CoverageOwner {
  current(input: { policy: ResponsePolicyV1; fact: PolicyFact; now: number }): Promise<unknown>;
}
export interface CheckpointOwner {
  current(input: { tenantId: string; registryId: string; ruleId: string; episodeId: string }): Promise<unknown>;
}
export function policyHash(value: unknown): string {
  const ordered = (item: unknown): unknown => Array.isArray(item) ? item.map(ordered) : item && typeof item === 'object'
    ? Object.fromEntries(Object.entries(item).filter(([, entry]) => entry !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => [key, ordered(entry)])) : item;
  return createHash('sha256').update(JSON.stringify(ordered(value))).digest('hex');
}
export const locationKey = (value: Location) => policyHash([value.kind, value.id, value.siteId]);
