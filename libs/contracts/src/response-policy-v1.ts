import { z } from 'zod';

export const ref = z.string().min(1).max(200).refine(value => value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value));
const time = z.number().int().nonnegative().safe();
const interval = z.number().int().positive().max(86_400_000);
const domainClass = z.enum(['operational', 'security', 'health']);
export const location = z.object({ kind: z.enum(['drawing', 'camera', 'named_location', 'floor']), id: ref,
  siteId: ref, revision: ref }).strict();
const selector = z.object({ id: ref, kind: z.enum(['rule', 'external_alert', 'ledger_overdue']),
  sourceId: ref, domainClass, registryIds: z.array(ref).min(1).max(64),
  ruleRevisions: z.array(ref).max(32).optional(), predicateIndex: z.number().int().min(0).max(15).optional(),
}).strict();
const flatCondition = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('duration'), selectorId: ref, minimumMs: interval }).strict(),
  z.object({ kind: z.literal('recurrences'), selectorId: ref, minimum: z.number().int().min(1).max(64) }).strict(),
  z.object({ kind: z.literal('occurrence'), selectorId: ref }).strict(),
  z.object({ kind: z.literal('corroboration'), selectorIds: z.array(ref).min(2).max(8),
    ordered: z.boolean(), independent: z.boolean(), withinMs: interval }).strict(),
]);
const eventDelay = z.object({ kind: z.literal('event_delay'), firstSelectorId: ref, secondSelectorId: ref,
  minDelayMs: time.max(86_400_000), maxDelayMs: time.max(86_400_000), secondMinimumDurationMs: interval.optional() }).strict();
type FlatCondition = z.infer<typeof flatCondition>;
export type ResponseConditionNode = FlatCondition | z.infer<typeof eventDelay> |
  { kind: 'all' | 'any'; children: ResponseConditionNode[] } |
  { kind: 'sequence'; withinMs: number; children: ResponseConditionNode[] };
const node: z.ZodType<ResponseConditionNode> = z.lazy(() => z.union([
  flatCondition, eventDelay,
  z.object({ kind: z.enum(['all', 'any']), children: z.array(node).min(2).max(8) }).strict(),
  z.object({ kind: z.literal('sequence'), withinMs: interval, children: z.array(node).min(2).max(8) }).strict(),
]));
// Bound recursion before the recursive parser sees untrusted request data.
const boundedNode = z.unknown().superRefine((input, ctx) => {
  const stack: Array<{ value: unknown; depth: number }> = [{ value: input, depth: 1 }];
  const seen = new WeakSet<object>(); let count = 0;
  while (stack.length) {
    const { value, depth } = stack.pop()!;
    if (!value || typeof value !== 'object' || Array.isArray(value) || seen.has(value) || ++count > 31 || depth > 4) {
      ctx.addIssue({ code: 'custom', message: 'invalid or oversized condition expression' }); return;
    }
    seen.add(value);
    const item = value as { kind?: unknown; children?: unknown };
    if (item.kind === 'all' || item.kind === 'any' || item.kind === 'sequence') {
      if (!Array.isArray(item.children) || item.children.length < 2 || item.children.length > 8) {
        ctx.addIssue({ code: 'custom', message: 'invalid condition expression children' }); return;
      }
      for (const child of item.children) stack.push({ value: child, depth: depth + 1 });
    }
  }
}).pipe(node);
const condition = z.union([flatCondition, z.object({ kind: z.literal('expression'), version: z.literal(1), root: boundedNode }).strict()]);
export const ResponsePolicyFollowUpSchema = z.object({
  workflow: z.literal('operations_ledger'), workflowId: ref.optional(), taskPolicyRevision: ref, ownerId: ref, backupId: ref.optional(),
  acceptanceDueMs: interval.optional(), attendanceDueMs: interval.optional(), reminderMs: interval.optional(),
  verificationRequired: z.boolean(),
}).strict().refine(value => !value.backupId || value.backupId !== value.ownerId, 'backup must differ from owner');
export const ResponsePolicyNotificationsSchema = z.object({
  mode: z.enum(['alert_type_defaults', 'override', 'disabled']), responseTypeKey: ref,
  occasions: z.array(z.enum(['initial', 'escalation', 'reminder', 'resolution'])).min(1).max(4)
    .refine(values => new Set(values).size === values.length, 'duplicate notification occasion'),
}).strict();

export const ResponsePolicyV1Schema = z.object({
  schemaVersion: z.literal('responsePolicyV1'), tenantId: ref, policyId: ref,
  name: z.string().trim().min(1).max(120).optional(), staffInstruction: z.string().trim().max(2000).optional(),
  notifications: ResponsePolicyNotificationsSchema.optional(), followUp: ResponsePolicyFollowUpSchema.optional(),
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
    const leaves: Array<FlatCondition | z.infer<typeof eventDelay>> = [];
    const visit = (item: ResponseConditionNode) => {
      if ('children' in item) {
        if (item.kind === 'sequence' && item.withinMs > policy.windowMs)
          ctx.addIssue({ code: 'custom', message: 'sequence exceeds policy window' });
        item.children.forEach(visit);
      } else leaves.push(item);
    };
    if (stage.condition.kind === 'expression') visit(stage.condition.root); else leaves.push(stage.condition);
    const invalidSelectors = leaves.some(leaf => {
      if (leaf.kind === 'event_delay' && (leaf.minDelayMs > leaf.maxDelayMs || leaf.maxDelayMs > policy.windowMs))
        ctx.addIssue({ code: 'custom', message: 'event delay exceeds policy window or reverses bounds' });
      if (leaf.kind === 'event_delay' && leaf.secondMinimumDurationMs !== undefined && leaf.maxDelayMs + leaf.secondMinimumDurationMs > policy.windowMs)
        ctx.addIssue({ code: 'custom', message: 'event delay and confirmed duration exceed policy window' });
      const ids = leaf.kind === 'event_delay' ? [leaf.firstSelectorId, leaf.secondSelectorId]
        : leaf.kind === 'corroboration' ? leaf.selectorIds : [leaf.selectorId];
      return new Set(ids).size !== ids.length || ids.some(id => !selectors.has(id));
    });
    if (stages.has(stage.id) || stage.requires.some(id => !stages.has(id)) || invalidSelectors)
      ctx.addIssue({ code: 'custom', message: 'unknown, duplicate or cyclic stage/selector' });
    stages.add(stage.id);
  }
  if (new TextEncoder().encode(JSON.stringify(policy)).length > 65_536)
    ctx.addIssue({ code: 'custom', message: 'policy exceeds 64 KiB' });
});
export type ResponsePolicyV1 = z.infer<typeof ResponsePolicyV1Schema>;
export type Location = z.infer<typeof location>;
