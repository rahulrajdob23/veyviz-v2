import { z } from 'zod';
import { ref } from './response-policy-v1';

const revision = z.number().int().positive().safe();
const expectedRevision = z.number().int().nonnegative().safe();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const exactSelector = ref.refine(value => !/[*?]/.test(value) && !/^(all|any)$/i.test(value));

export const TicketingGroupRoutingPriorityV3Schema = z.enum(['low', 'medium', 'high', 'critical']);

export const TicketingGroupRoutingRuleV3Schema = z.object({
  ruleId: ref,
  areaId: exactSelector,
  areaRevision: ref,
  alertTypeKey: exactSelector,
  alertTypeRevision: digest,
  staffGroupId: ref,
  staffGroupRevision: revision,
  workflowId: ref,
  workflowRevision: ref,
  defaultPriority: TicketingGroupRoutingPriorityV3Schema,
}).strict();

const policyScope = { tenantId: ref, policyId: ref, siteId: exactSelector };

export const TicketingGroupRoutingPolicyV3Schema = z.object({
  schemaVersion: z.literal('ticketingGroupRoutingV3'),
  ...policyScope,
  revision,
  state: z.enum(['draft', 'published']),
  rules: z.array(TicketingGroupRoutingRuleV3Schema).min(1).max(64),
}).strict().superRefine((policy, ctx) => {
  const ids = new Set<string>();
  const selectors = new Set<string>();
  // Two rules cannot own the same area and alert type, even across different dependency revisions.
  for (const [index, rule] of policy.rules.entries()) {
    const selector = JSON.stringify([rule.areaId, rule.alertTypeKey]);
    if (ids.has(rule.ruleId)) {
      ctx.addIssue({ code: 'custom', path: ['rules', index, 'ruleId'], message: 'Duplicate routing rule ID' });
    }
    if (selectors.has(selector)) {
      ctx.addIssue({ code: 'custom', path: ['rules', index], message: 'Duplicate area and alert type selector' });
    }
    ids.add(rule.ruleId);
    selectors.add(selector);
  }
  if (new TextEncoder().encode(JSON.stringify(policy)).length > 65_536) {
    ctx.addIssue({ code: 'custom', path: ['rules'], message: 'Routing policy exceeds 64 KiB' });
  }
});
export type TicketingGroupRoutingRuleV3 = z.infer<typeof TicketingGroupRoutingRuleV3Schema>;
export type TicketingGroupRoutingPolicyV3 = z.infer<typeof TicketingGroupRoutingPolicyV3Schema>;

export const TicketingGroupRoutingDraftSaveV3RequestSchema = z.object({
  policy: TicketingGroupRoutingPolicyV3Schema,
  expectedRevision,
  commandId: ref,
}).strict().superRefine((request, ctx) => {
  if (request.policy.state !== 'draft') {
    ctx.addIssue({ code: 'custom', path: ['policy', 'state'], message: 'Use verified readiness to publish a persisted draft' });
  }
  if (request.policy.revision !== request.expectedRevision + 1) {
    ctx.addIssue({ code: 'custom', path: ['expectedRevision'], message: 'Routing draft requires the preceding revision' });
  }
});

const custody = z.object({ ...policyScope, revision, digest }).strict();

export const TicketingGroupRoutingReadinessV3RequestSchema = z.object({ draft: custody }).strict();

// Every rule in a scoped request is checked against a caller-selected canonical camera by the owner.
export const TicketingGroupRoutingCameraSelectionsV3Schema = z.array(z.object({ ruleId: ref, registryId: exactSelector }).strict()).min(1).max(64)
  .refine(items => new Set(items.map(item => item.ruleId)).size === items.length, 'Duplicate camera selection per rule');
export const TicketingGroupRoutingScopedReadinessV3RequestSchema = TicketingGroupRoutingReadinessV3RequestSchema.extend({
  cameraSelections: TicketingGroupRoutingCameraSelectionsV3Schema,
}).strict();

const blocked = z.object({
  status: z.literal('blocked'),
  code: z.enum(['feature_disabled', 'scope_denied', 'draft_conflict', 'authority_unavailable']),
}).strict();

const ruleBlocked = z.object({
  status: z.literal('blocked'),
  code: z.literal('rule_not_ready'),
  ruleId: ref,
  reason: z.enum(['area_unavailable', 'alert_type_unavailable', 'staff_group_unavailable', 'workflow_unavailable']),
}).strict();

export const TicketingGroupRoutingReadinessV3ResultSchema = z.union([
  z.object({ status: z.literal('ready'), draft: custody, readinessDigest: digest }).strict(),
  blocked,
  ruleBlocked,
]);

// A readiness digest refers to the owner's verified draft and dependencies, never to caller-submitted policy bytes.
export const TicketingGroupRoutingPublishV3RequestSchema = TicketingGroupRoutingReadinessV3RequestSchema.extend({
  readinessDigest: digest,
  commandId: ref,
}).strict();

export const TicketingGroupRoutingScopedPublishV3RequestSchema = TicketingGroupRoutingPublishV3RequestSchema.extend({
  cameraSelections: TicketingGroupRoutingCameraSelectionsV3Schema,
}).strict();

export const TicketingGroupRoutingPublishV3ResultSchema = z.union([
  z.object({ status: z.literal('published'), draft: custody, published: custody, commandId: ref }).strict()
    .refine(({ draft, published }) => published.tenantId === draft.tenantId && published.siteId === draft.siteId &&
      published.policyId === draft.policyId && published.revision === draft.revision + 1,
    { path: ['published'], message: 'Publication must advance the same policy and site by one revision' }),
  blocked,
  ruleBlocked,
  z.object({ status: z.literal('blocked'), code: z.enum(['readiness_conflict', 'command_conflict']) }).strict(),
]);
