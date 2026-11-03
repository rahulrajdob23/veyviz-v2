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
  if (new TextEncoder().encode(JSON.stringify(policy)).length > 65_536)
    ctx.addIssue({ code: 'custom', message: 'policy exceeds 64 KiB' });
});
export type ResponsePolicyV1 = z.infer<typeof ResponsePolicyV1Schema>;
export type Location = z.infer<typeof location>;
