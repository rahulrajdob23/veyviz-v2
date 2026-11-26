import type { TicketingGroupRoutingPolicyV3 } from '@veyviz/contracts/dist/ticketing-group-routing-v3';
import { policyHash } from './response-policy.contract';
import {
  checkTicketingGroupRoutingPublish,
  checkTicketingGroupRoutingReadiness,
  type TicketingGroupRoutingReadinessInputs,
  type TicketingGroupRoutingRuleFacts,
} from './ticketing-group-routing-readiness';

const scope = { tenantId: 'tenant-a', siteId: 'site-a' };
const rule = {
  ruleId: 'rule-a',
  areaId: 'area-a', areaRevision: 'area-r2',
  alertTypeKey: 'staff_help', alertTypeRevision: 'a'.repeat(64),
  staffGroupId: 'group-a', staffGroupRevision: 3,
  workflowId: 'workflow-a', workflowRevision: 'workflow-r4',
  defaultPriority: 'medium',
} as const;
const policy = {
  ...scope, schemaVersion: 'ticketingGroupRoutingV3', policyId: 'policy-a',
  revision: 4, state: 'draft', rules: [rule],
} satisfies TicketingGroupRoutingPolicyV3;
const target = { ...scope, policyId: policy.policyId, revision: policy.revision, digest: policyHash(policy) };
const readiness = { draft: target };
const enabled = { ...scope, active: true };
const facts = {
  area: { ...enabled, id: rule.areaId, revision: rule.areaRevision },
  alertType: { ...enabled, id: rule.alertTypeKey, revision: rule.alertTypeRevision },
  staffGroup: { ...enabled, id: rule.staffGroupId, revision: rule.staffGroupRevision },
  workflow: { ...enabled, id: rule.workflowId, revision: rule.workflowRevision },
} satisfies TicketingGroupRoutingRuleFacts;
const inputs: TicketingGroupRoutingReadinessInputs = {
  enabled: true,
  authorizedScope: scope,
  persistedDraft: policy,
  currentRules: new Map([[rule.ruleId, facts]]),
};
const withFacts = (overrides: Partial<TicketingGroupRoutingRuleFacts>): TicketingGroupRoutingReadinessInputs => ({
  ...inputs, currentRules: new Map([[rule.ruleId, { ...facts, ...overrides }]]),
});

describe('Alerts Routing Matrix readiness', () => {
  it('binds current exact dependencies to canonical custody of the persisted draft', () => {
    const ready = checkTicketingGroupRoutingReadiness(readiness, inputs);
    expect(ready).toEqual({
      status: 'ready',
      draft: target,
      readinessDigest: policyHash(['ticketing-group-routing-readiness-v3', target]),
    });
    const { tenantId, ...otherFields } = policy;
    expect(checkTicketingGroupRoutingReadiness(readiness, { ...inputs, persistedDraft: { ...otherFields, tenantId } }))
      .toEqual(ready);
  });

  it('keeps readiness and publication preflight inactive when the feature is off', () => {
    const disabled = { ...inputs, enabled: false };
    expect(checkTicketingGroupRoutingReadiness(null, disabled)).toEqual({ status: 'blocked', code: 'feature_disabled' });
    expect(checkTicketingGroupRoutingPublish(null, disabled)).toEqual({ status: 'blocked', code: 'feature_disabled' });
  });

  it('does not read across the authorized tenant and site', () => {
    for (const authorizedScope of [null, { ...scope, tenantId: 'tenant-b' }, { ...scope, siteId: 'site-b' }]) {
      expect(checkTicketingGroupRoutingReadiness(readiness, { ...inputs, authorizedScope }))
        .toEqual({ status: 'blocked', code: 'scope_denied' });
    }
  });

  it('rejects missing or changed persisted drafts even with the same revision', () => {
    for (const persistedDraft of [
      null, { ...policy, state: 'published' }, { ...policy, siteId: 'site-b' },
      { ...policy, policyId: 'policy-b' }, { ...policy, revision: 5 },
      { ...policy, rules: [{ ...rule, defaultPriority: 'high' }] },
    ]) {
      expect(checkTicketingGroupRoutingReadiness(readiness, { ...inputs, persistedDraft }))
        .toEqual({ status: 'blocked', code: 'draft_conflict' });
    }
    expect(checkTicketingGroupRoutingReadiness({ draft: { ...target, digest: 'b'.repeat(64) } }, inputs))
      .toEqual({ status: 'blocked', code: 'draft_conflict' });
  });

  it('fails closed when current owner authority is unavailable', () => {
    expect(checkTicketingGroupRoutingReadiness(readiness, { ...inputs, currentRules: null }))
      .toEqual({ status: 'blocked', code: 'authority_unavailable' });
  });

  it('rejects stale area revisions and area facts from a different site', () => {
    for (const area of [{ ...facts.area, revision: 'area-r3' }, { ...facts.area, siteId: 'site-b' }]) {
      expect(checkTicketingGroupRoutingReadiness(readiness, withFacts({ area })))
        .toEqual({ status: 'blocked', code: 'rule_not_ready', ruleId: rule.ruleId, reason: 'area_unavailable' });
    }
  });

  it('rejects a stale alert-type catalog hash or a different exact type key', () => {
    for (const alertType of [
      { ...facts.alertType, revision: 'b'.repeat(64) }, { ...facts.alertType, id: 'other_type' },
    ]) {
      expect(checkTicketingGroupRoutingReadiness(readiness, withFacts({ alertType })))
        .toEqual({ status: 'blocked', code: 'rule_not_ready', ruleId: rule.ruleId, reason: 'alert_type_unavailable' });
    }
  });

  it('rejects archived, foreign or stale staff groups', () => {
    for (const staffGroup of [
      { ...facts.staffGroup, active: false }, { ...facts.staffGroup, tenantId: 'tenant-b' },
      { ...facts.staffGroup, revision: 4 },
    ]) {
      expect(checkTicketingGroupRoutingReadiness(readiness, withFacts({ staffGroup })))
        .toEqual({ status: 'blocked', code: 'rule_not_ready', ruleId: rule.ruleId, reason: 'staff_group_unavailable' });
    }
  });

  it('verifies each persisted rule before allowing publication preflight', () => {
    const second = { ...rule, ruleId: 'rule-b', areaId: 'area-b' };
    const persistedDraft = { ...policy, rules: [rule, second] };
    const draft = { ...target, digest: policyHash(persistedDraft) };
    const currentRules = new Map<string, TicketingGroupRoutingRuleFacts>([
      [rule.ruleId, facts], [second.ruleId, { ...facts, area: { ...facts.area, id: second.areaId }, workflow: null }],
    ]);
    const publication = { draft, commandId: 'publish-a', readinessDigest: policyHash(['ticketing-group-routing-readiness-v3', draft]) };
    expect(checkTicketingGroupRoutingPublish(publication, { ...inputs, persistedDraft, currentRules }))
      .toEqual({ status: 'blocked', code: 'rule_not_ready', ruleId: second.ruleId, reason: 'workflow_unavailable' });
  });

  it('rechecks current owner facts and readiness digest at publication preflight', () => {
    const ready = checkTicketingGroupRoutingReadiness(readiness, inputs);
    if (ready.status !== 'ready') throw new Error('fixture must be ready');
    const publish = { ...readiness, readinessDigest: ready.readinessDigest, commandId: 'publish-a' };
    expect(checkTicketingGroupRoutingPublish(publish, inputs)).toEqual(ready);
    expect(checkTicketingGroupRoutingPublish({ ...publish, readinessDigest: target.digest }, inputs))
      .toEqual({ status: 'blocked', code: 'readiness_conflict' });
    const changed = withFacts({ workflow: { ...facts.workflow, revision: 'workflow-r5' } });
    expect(checkTicketingGroupRoutingPublish(publish, changed))
      .toEqual({ status: 'blocked', code: 'rule_not_ready', ruleId: rule.ruleId, reason: 'workflow_unavailable' });
  });
});
