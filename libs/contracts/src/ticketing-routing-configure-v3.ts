import { createHash } from 'node:crypto';
import { z } from 'zod';
import { ref } from './response-policy-v1';
import {
  TicketingGroupRoutingCameraSelectionsV3Schema,
  TicketingGroupRoutingRuleV3Schema,
  TicketingGroupRoutingDraftSaveV3RequestSchema,
  TicketingGroupRoutingReadinessV3RequestSchema,
  TicketingGroupRoutingReadinessV3ResultSchema,
  TicketingGroupRoutingScopedPublishV3RequestSchema,
  TicketingGroupRoutingScopedReadinessV3RequestSchema,
  TicketingGroupRoutingPublishV3ResultSchema,
} from './ticketing-group-routing-v3';

export const TICKETING_ROUTING_CONFIGURE_V3 = 'alerts.ticketing.routing.configure.v3';

const custody = TicketingGroupRoutingReadinessV3RequestSchema.shape.draft;
const draftSave = TicketingGroupRoutingDraftSaveV3RequestSchema;
const bindingDigest = custody.shape.digest;
const bindingRequest = custody.pick({ tenantId: true, siteId: true }).extend({
  registryId: TicketingGroupRoutingCameraSelectionsV3Schema.innerType().element.shape.registryId,
  areaId: TicketingGroupRoutingRuleV3Schema.shape.areaId,
  alertTypeKey: TicketingGroupRoutingRuleV3Schema.shape.alertTypeKey,
  published: custody,
  expectedBindingDigest: bindingDigest.nullable(),
}).strict().refine(request => request.published.tenantId === request.tenantId && request.published.siteId === request.siteId,
  { path: ['published'], message: 'The published policy must belong to the same tenant and site' });


export const TicketingRoutingConfigureV3RequestSchema = z.discriminatedUnion('operation', [
  z.object({
    operation: z.literal('saveDraft'),
    request: draftSave,
    cameraSelections: TicketingGroupRoutingCameraSelectionsV3Schema,
  }).strict(),
  z.object({ operation: z.literal('readiness'), request: TicketingGroupRoutingScopedReadinessV3RequestSchema }).strict(),
  z.object({ operation: z.literal('publish'), request: TicketingGroupRoutingScopedPublishV3RequestSchema }).strict(),
  z.object({ operation: z.literal('bindSource'), request: bindingRequest }).strict(),
]).superRefine((value, ctx) => {
  if (value.operation !== 'saveDraft') return;
  const ruleIds = new Set(value.request.policy.rules.map(rule => rule.ruleId));
  if (value.cameraSelections.length !== ruleIds.size ||
      value.cameraSelections.some(selection => !ruleIds.has(selection.ruleId))) {
    ctx.addIssue({ code: 'custom', path: ['cameraSelections'], message: 'Select the camera for every rule' });
  }
});

export type TicketingRoutingConfigureV3Request = z.infer<typeof TicketingRoutingConfigureV3RequestSchema>;

export function ticketingRoutingConfigureV3Target(value: TicketingRoutingConfigureV3Request) {
  if (value.operation === 'bindSource') {
    const { tenantId, siteId, registryId, published } = value.request;
    return { tenantId, siteId, policyId: published.policyId, revision: published.revision, registryIds: [registryId] };
  }
  const scope = value.operation === 'saveDraft' ? value.request.policy : value.request.draft;
  const selections = value.operation === 'saveDraft' ? value.cameraSelections : value.request.cameraSelections;
  return {
    tenantId: scope.tenantId, siteId: scope.siteId, policyId: scope.policyId, revision: scope.revision,
    registryIds: [...new Set(selections.map(selection => selection.registryId))],
  };
}

export const TicketingRoutingConfigureV3CommandSchema = z.object({
  actorId: ref,
  nonce: z.string().uuid(),
  body: TicketingRoutingConfigureV3RequestSchema,
}).strict();

export type TicketingRoutingConfigureV3Command = z.infer<typeof TicketingRoutingConfigureV3CommandSchema>;

export function ticketingRoutingConfigureV3Audience(command: TicketingRoutingConfigureV3Command) {
  const digest = createHash('sha256').update(JSON.stringify(command)).digest('hex');
  return 'https://alerts-service.veyviz.internal/ticketing/configure/v3/' + digest;
}

const draftResult = z.union([
  z.object({ status: z.literal('saved'), draft: custody }).strict(),
  z.object({
    status: z.literal('blocked'),
    code: z.enum(['feature_disabled', 'scope_denied', 'draft_conflict', 'authority_unavailable', 'command_conflict']),
  }).strict(),
]);

const bindingResult = z.union([
  z.object({ status: z.literal('bound'), bindingDigest }).strict(),
  z.object({
    status: z.literal('blocked'),
    code: z.enum(['feature_disabled', 'scope_denied', 'authority_unavailable', 'selector_invalid', 'source_binding_conflict']),
  }).strict(),
]);

export function parseTicketingRoutingConfigureV3Result(body: TicketingRoutingConfigureV3Request, raw: unknown) {
  if (body.operation === 'bindSource') {
    const parsed = bindingResult.safeParse(raw);
    return parsed.success ? parsed.data : null;
  }
  const schema = body.operation === 'saveDraft' ? draftResult :
    body.operation === 'readiness' ? TicketingGroupRoutingReadinessV3ResultSchema : TicketingGroupRoutingPublishV3ResultSchema;
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return null;
  const result = parsed.data;
  if (result.status === 'blocked') return result;
  const target = ticketingRoutingConfigureV3Target(body);
  if (target.tenantId !== result.draft.tenantId || target.siteId !== result.draft.siteId ||
      target.policyId !== result.draft.policyId || target.revision !== result.draft.revision) return null;
  if (body.operation !== 'saveDraft' && result.draft.digest !== body.request.draft.digest) return null;
  if (result.status === 'published' &&
      (body.operation !== 'publish' || result.commandId !== body.request.commandId)) return null;
  return result;
}
