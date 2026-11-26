import {
  TicketingGroupRoutingPolicyV3Schema,
  TicketingGroupRoutingPublishV3RequestSchema,
  TicketingGroupRoutingReadinessV3RequestSchema,
  TicketingGroupRoutingReadinessV3ResultSchema,
} from '@veyviz/contracts/dist/ticketing-group-routing-v3';
import { policyHash } from './response-policy.contract';

type Scope = { tenantId: string; siteId: string };
type CurrentIdentity = Scope & { id: string; revision: string | number; active: boolean };
export type TicketingGroupRoutingRuleFacts = {
  area: CurrentIdentity | null;
  alertType: CurrentIdentity | null;
  staffGroup: CurrentIdentity | null;
  workflow: CurrentIdentity | null;
};

export type TicketingGroupRoutingReadinessInputs = {
  enabled: boolean;
  authorizedScope: Scope | null;
  persistedDraft: unknown;
  // Owner-verified current facts, keyed by the persisted rule ID. Null means the authority is unavailable.
  currentRules: ReadonlyMap<string, TicketingGroupRoutingRuleFacts> | null;
};

type DraftCustody = ReturnType<typeof TicketingGroupRoutingReadinessV3RequestSchema.parse>['draft'];
type Readiness = ReturnType<typeof TicketingGroupRoutingReadinessV3ResultSchema.parse>;
type PublishPreflight = Readiness | { status: 'blocked'; code: 'readiness_conflict' };

function current(fact: CurrentIdentity | null | undefined, scope: Scope, id: string, revision: string | number) {
  return fact?.active === true && fact.tenantId === scope.tenantId && fact.siteId === scope.siteId &&
    fact.id === id && fact.revision === revision;
}

function verify(draft: DraftCustody, inputs: TicketingGroupRoutingReadinessInputs): Readiness {
  const scope = inputs.authorizedScope;
  if (!scope || scope.tenantId !== draft.tenantId || scope.siteId !== draft.siteId) {
    return { status: 'blocked', code: 'scope_denied' };
  }

  const persisted = TicketingGroupRoutingPolicyV3Schema.safeParse(inputs.persistedDraft);
  if (!persisted.success) return { status: 'blocked', code: 'draft_conflict' };
  const policy = persisted.data;
  if (policy.state !== 'draft' || policy.tenantId !== draft.tenantId || policy.siteId !== draft.siteId ||
    policy.policyId !== draft.policyId || policy.revision !== draft.revision || policyHash(policy) !== draft.digest) {
    return { status: 'blocked', code: 'draft_conflict' };
  }
  if (!inputs.currentRules) return { status: 'blocked', code: 'authority_unavailable' };

  for (const rule of policy.rules) {
    const facts = inputs.currentRules.get(rule.ruleId);
    const blocked = { status: 'blocked', code: 'rule_not_ready', ruleId: rule.ruleId } as const;
    if (!current(facts?.area, scope, rule.areaId, rule.areaRevision)) {
      return { ...blocked, reason: 'area_unavailable' };
    }
    if (!current(facts?.alertType, scope, rule.alertTypeKey, rule.alertTypeRevision)) {
      return { ...blocked, reason: 'alert_type_unavailable' };
    }
    if (!current(facts?.staffGroup, scope, rule.staffGroupId, rule.staffGroupRevision)) {
      return { ...blocked, reason: 'staff_group_unavailable' };
    }
    if (!current(facts?.workflow, scope, rule.workflowId, rule.workflowRevision)) {
      return { ...blocked, reason: 'workflow_unavailable' };
    }
  }

  // The verified draft digest already binds every exact dependency identity and revision.
  const readinessDigest = policyHash(['ticketing-group-routing-readiness-v3', draft]);
  return { status: 'ready', draft, readinessDigest };
}

export function checkTicketingGroupRoutingReadiness(raw: unknown, inputs: TicketingGroupRoutingReadinessInputs): Readiness {
  if (inputs.enabled !== true) return { status: 'blocked', code: 'feature_disabled' };
  return verify(TicketingGroupRoutingReadinessV3RequestSchema.parse(raw).draft, inputs);
}

// A publication caller must recheck inside the existing owner transaction and fence its current authority reads.
export function checkTicketingGroupRoutingPublish(raw: unknown, inputs: TicketingGroupRoutingReadinessInputs): PublishPreflight {
  if (inputs.enabled !== true) return { status: 'blocked', code: 'feature_disabled' };
  const request = TicketingGroupRoutingPublishV3RequestSchema.parse(raw);
  const result = verify(request.draft, inputs);
  if (result.status === 'ready' && result.readinessDigest !== request.readinessDigest) {
    return { status: 'blocked', code: 'readiness_conflict' };
  }
  return result;
}
