import { z } from 'zod';
import { ResponsePolicyV1Schema, ref } from './response-policy-v1';
import { ResponseConditionDeadlineV2Schema, ResponseConditionTimingV2Schema, type ResponseConditionTimingV2 } from './response-policy-timing-v2';

type GroupTiming = z.infer<typeof ResponseConditionDeadlineV2Schema>;
type SequenceTiming = Exclude<ResponseConditionTimingV2, { kind: 'active_for' }>;
type ActiveTiming = Extract<ResponseConditionTimingV2, { kind: 'unrestricted' | 'active_for' }>;

export type ResponseConditionNodeV2 =
  | { kind: 'occurrence'; selectorId: string }
  | { kind: 'duration'; selectorId: string; timing: ActiveTiming }
  | { kind: 'recurrences'; selectorId: string; minimum: number; timing: GroupTiming }
  | { kind: 'all'; timing: GroupTiming; children: ResponseConditionNodeV2[] }
  | { kind: 'any'; children: ResponseConditionNodeV2[] }
  | { kind: 'sequence'; timing: SequenceTiming; children: ResponseConditionNodeV2[] }
  | { kind: 'overlapping_states'; selectorIds: string[]; timing: GroupTiming }
  | { kind: 'absence'; triggerSelectorId: string; missingSelectorId: string; timing: GroupTiming };

const sequenceTiming = ResponseConditionTimingV2Schema.refine((value): value is SequenceTiming => value.kind !== 'active_for');
const activeTiming = ResponseConditionTimingV2Schema.refine((value): value is ActiveTiming => value.kind === 'unrestricted' || value.kind === 'active_for');
const node: z.ZodType<ResponseConditionNodeV2, z.ZodTypeDef, unknown> = z.lazy(() => z.union([
  z.object({ kind: z.literal('occurrence'), selectorId: ref }).strict(),
  z.object({ kind: z.literal('duration'), selectorId: ref, timing: activeTiming }).strict(),
  z.object({ kind: z.literal('recurrences'), selectorId: ref, minimum: z.number().int().min(1).max(64), timing: ResponseConditionDeadlineV2Schema }).strict(),
  z.object({ kind: z.literal('all'), timing: ResponseConditionDeadlineV2Schema, children: z.array(node).min(2).max(8) }).strict(),
  z.object({ kind: z.literal('any'), children: z.array(node).min(2).max(8) }).strict(),
  z.object({ kind: z.literal('sequence'), timing: sequenceTiming, children: z.array(node).min(2).max(8) }).strict(),
  z.object({ kind: z.literal('overlapping_states'), selectorIds: z.array(ref).min(2).max(8)
    .refine(ids => new Set(ids).size === ids.length, 'duplicate state selector'), timing: ResponseConditionDeadlineV2Schema }).strict(),
  z.object({ kind: z.literal('absence'), triggerSelectorId: ref, missingSelectorId: ref, timing: ResponseConditionDeadlineV2Schema }).strict(),
]));

// Bound untrusted recursion before parsing it.
export const ResponseConditionNodeV2Schema = z.unknown().superRefine((input, ctx) => {
  const stack = [{ value: input, depth: 1 }], seen = new WeakSet<object>();
  let count = 0;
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

const legacyShape = ResponsePolicyV1Schema.innerType();
const selector = legacyShape.shape.selectors.element.extend({
  // For alert_type, sourceId is the existing admin catalog key, not an approval ID.
  kind: z.enum(['rule', 'alert_type', 'external_alert', 'ledger_overdue']),
  sourceRevision: z.string().regex(/^[a-f0-9]{64}$/).optional(),
});
const stage = legacyShape.shape.stages.element.omit({ condition: true }).extend({
  condition: z.object({ kind: z.literal('expression'), version: z.literal(2), root: ResponseConditionNodeV2Schema }).strict(),
});

// V1 remains unchanged. V2 has no global business window; closure is explicit.
export const ResponsePolicyV2Schema = legacyShape.omit({ windowMs: true, stages: true, clear: true, selectors: true }).extend({
  schemaVersion: z.literal('responsePolicyV2'), selectors: z.array(selector).min(1).max(8),
  stages: z.array(stage).min(1).max(4), clear: z.literal('manual'),
}).strict().superRefine((policy, ctx) => {
  const selectors = new Set(policy.selectors.map(item => item.id)), stages = new Set<string>();
  if (selectors.size !== policy.selectors.length || policy.maxGapMs > policy.freshnessMs ||
      policy.effectiveUntil !== undefined && policy.effectiveUntil <= policy.effectiveFrom) {
    ctx.addIssue({ code: 'custom', message: 'invalid policy scope, time or duplicate selector' });
  }
  if (policy.selectors.some(item => item.kind !== 'rule' && (item.ruleRevisions !== undefined || item.predicateIndex !== undefined))) {
    ctx.addIssue({ code: 'custom', message: 'rule-only fields on a non-rule selector' });
  }
  if (policy.selectors.some(item => item.kind === 'alert_type' ? item.sourceRevision === undefined : item.sourceRevision !== undefined)) {
    ctx.addIssue({ code: 'custom', message: 'catalog semantic revision required only for an alert-type selector' });
  }
  for (const item of policy.stages) {
    const stack = [item.condition.root];
    while (stack.length) {
      const current = stack.pop()!;
      const ids = current.kind === 'overlapping_states' ? current.selectorIds
        : current.kind === 'absence' ? [current.triggerSelectorId, current.missingSelectorId]
        : 'selectorId' in current ? [current.selectorId] : [];
      if (ids.some(id => !selectors.has(id))) ctx.addIssue({ code: 'custom', message: 'unknown condition selector' });
      if ('children' in current) stack.push(...current.children);
    }
    if (stages.has(item.id) || item.requires.some(id => !stages.has(id))) {
      ctx.addIssue({ code: 'custom', message: 'unknown, duplicate or cyclic stage' });
    }
    stages.add(item.id);
  }
  if (new TextEncoder().encode(JSON.stringify(policy)).length > 65_536) ctx.addIssue({ code: 'custom', message: 'policy exceeds 64 KiB' });
});

export const ResponsePolicySchema = z.union([ResponsePolicyV1Schema, ResponsePolicyV2Schema]);
export type ResponsePolicyV2 = z.infer<typeof ResponsePolicyV2Schema>;
export type ResponsePolicy = z.infer<typeof ResponsePolicySchema>;
export const ResponsePolicySupportedSchemasSchema=z.array(z.enum(['responsePolicyV1','responsePolicyV2'])).min(1).max(2)
  .refine(values=>new Set(values).size===values.length,'duplicate policy schema');

export const ResponsePolicyCatalogAlertTypeV2Schema = z.object({
  kind: z.literal('alert_type'), sourceId: ref, sourceRevision: z.string().regex(/^[a-f0-9]{64}$/),
  name: z.string().trim().min(1), domainClass: z.enum(['operational', 'security']), siteId: ref,
  registryIds: z.array(ref).min(1).max(64).refine(ids => new Set(ids).size === ids.length, 'duplicate camera identity'),
  enabled: z.boolean(), providerAvailable: z.boolean(), unavailableReason: ref.optional(),
}).strict().superRefine((value, ctx) => {
  if (value.providerAvailable && (!value.enabled || value.unavailableReason !== undefined) ||
      !value.providerAvailable && value.unavailableReason === undefined) {
    ctx.addIssue({ code: 'custom', message: 'inconsistent alert-type capability' });
  }
});
