import { z } from 'zod';
import { createHash } from 'node:crypto';
import type { RuleCheckpointV1, RuleMilestoneV1 } from '@veyviz/contracts/dist/rule-milestone-v1';
import type { ClientSession } from 'mongoose';

export const ref = z.string().min(1).max(200).refine(value => value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value));
const time = z.number().int().nonnegative().safe();
const interval = z.number().int().positive().max(86_400_000);
const domainClass = z.enum(['operational', 'security', 'health']);
const location = z.object({ kind: z.enum(['drawing', 'camera', 'named_location', 'floor']), id: ref,
  siteId: ref, revision: ref }).strict();
const selector = z.object({ id: ref, kind: z.enum(['rule', 'external_alert', 'ledger_overdue']),
  sourceId: ref, domainClass, registryIds: z.array(ref).min(1).max(64),
  ruleRevisions: z.array(ref).max(32).optional(), predicateIndex: z.number().int().min(0).max(15).optional(),
}).strict();
const condition = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('duration'), selectorId: ref, minimumMs: interval }).strict(),
  z.object({ kind: z.literal('recurrences'), selectorId: ref, minimum: z.number().int().min(1).max(64) }).strict(),
  z.object({ kind: z.literal('occurrence'), selectorId: ref }).strict(),
  z.object({ kind: z.literal('corroboration'), selectorIds: z.array(ref).min(2).max(8),
    ordered: z.boolean(), independent: z.boolean(), withinMs: interval }).strict(),
]);
export const ResponsePolicyV1Schema = z.object({
  schemaVersion: z.literal('responsePolicyV1'), tenantId: ref, policyId: ref,
  revision: z.number().int().positive().safe(), state: z.enum(['draft', 'preview', 'published']),
  effectiveFrom: time, effectiveUntil: time.optional(), location,
  selectors: z.array(selector).min(1).max(8),
  windowMs: interval, freshnessMs: interval, maxGapMs: interval,
  maxClockErrorMs: z.number().int().min(0).max(120_000), allowedLatenessMs: interval,
  maxSources: z.number().int().min(1).max(64),
  crossClassReasons: z.array(z.object({ classes: z.tuple([domainClass, domainClass]), reason: ref }).strict()).max(6),
  stages: z.array(z.object({ id: ref, severity: z.enum(['low', 'medium', 'high', 'critical']),
    requires: z.array(ref).max(3), condition, routeRefs: z.array(ref).max(8),
    reminderMs: interval.optional(),
  }).strict()).min(1).max(4),
  clear: z.enum(['manual', 'all_closed_after_window']), acknowledgement: z.enum(['record_only', 'stop_reminders']),
  cooldownMs: z.number().int().nonnegative().max(86_400_000),
  inFlightRevision: z.literal('pinned_until_case_close'), withdrawal: z.literal('suppress_actions_retain_case'),
  staleEmergency: z.literal('history_only'),
}).strict().superRefine((policy, ctx) => {
  const selectors = new Set(policy.selectors.map(item => item.id));
  const stages = new Set<string>();
  if (selectors.size !== policy.selectors.length || policy.maxGapMs > policy.freshnessMs ||
    policy.effectiveUntil !== undefined && policy.effectiveUntil <= policy.effectiveFrom)
    ctx.addIssue({ code: 'custom', message: 'invalid policy scope, time or duplicate selector' });
  for (const stage of policy.stages) {
    const ids = stage.condition.kind === 'corroboration' ? stage.condition.selectorIds : [stage.condition.selectorId];
    if (stages.has(stage.id) || stage.requires.some(id => !stages.has(id)) ||
      new Set(ids).size !== ids.length || ids.some(id => !selectors.has(id)))
      ctx.addIssue({ code: 'custom', message: 'unknown, duplicate or cyclic stage/selector' });
    stages.add(stage.id);
  }
  if (Buffer.byteLength(JSON.stringify(policy)) > 65_536)
    ctx.addIssue({ code: 'custom', message: 'policy exceeds 64 KiB' });
});
export type ResponsePolicyV1 = z.infer<typeof ResponsePolicyV1Schema>;
export type Location = z.infer<typeof location>;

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

export const PolicyFactSchema = z.object({
  id: ref, sourceId: ref, kind: z.enum(['rule', 'external_alert', 'ledger_overdue']),
  tenantId: ref, registryId: ref, incidentId: ref, episodeId: ref,
  predecessorEpisodeId: ref.optional(), ruleRevisionId: ref.optional(), domainClass, location,
  predecessorClosedAt: time.optional(), qualifiedAtOpen: z.boolean(),
  occurredAt: time, firstSeenAt: time, status: z.enum(['active', 'closed', 'unknown']), closedAt: time.optional(),
  originalSeverity: z.enum(['low', 'medium', 'high', 'critical']),
  roots: z.array(ref).min(1).max(16), openingSourceId: ref, sourceRevision: ref,
  clockErrorMs: time, clockVerified: z.boolean(), simulation: z.boolean(),
  predicateIndex: z.number().int().min(0).max(15).optional(), predicateTrue: z.boolean().optional(),
  checkpoint: z.object({ id: ref, hash: ref, streamGeneration: time, decisionThrough: time, runGeneration: time }).strict().optional(),
  taskPolicyRevision: ref.optional(), taskCycleId: ref.optional(),
}).strict().refine(fact => fact.firstSeenAt <= fact.occurredAt && (fact.closedAt === undefined || fact.closedAt >= fact.firstSeenAt) &&
  (fact.kind !== 'ledger_overdue' || !!fact.taskPolicyRevision && !!fact.taskCycleId) &&
  (fact.status !== 'closed' || fact.closedAt !== undefined));
export type PolicyFact = z.infer<typeof PolicyFactSchema>;
export type Reason = { stageId: string; state: 'qualified' | 'unknown' | 'not_matched'; code: string; factIds: string[] };
export type ActionableFact = { id: string; tenantId: string; policyId: string; policyRevision: number;
  caseId: string; stageId: string; severity: string; occurredAt: number; factIds: string[]; incidentIds: string[];
  registryIds: string[]; routeRefs: string[]; reason: string; kind: 'stage' | 'reminder' };
export type CaseState = { id: string; policyId: string; revision: number; tenantId: string; locationKey: string;
  openedAt: number; updatedAt: number; status: 'active' | 'closed' | 'withdrawn'; version: number;
  facts: PolicyFact[]; stages: Record<string, { at: number; factIds: string[]; lastReminderAt: number }>;
  registryIds: string[];
  acknowledged: boolean; dueAt?: number; timerGeneration: number; closedAt?: number; cancelledAt?: number };
export type Head = { revision: number; publishedRevision?: number; enabled: boolean;
  withdrawnThroughRevision?: number; withdrawnAt?: number };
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
