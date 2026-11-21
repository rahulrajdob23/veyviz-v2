import assert from 'node:assert/strict';
import test from 'node:test';
import { ResponsePolicySchema } from '../dist/response-policy-v2.js';
import {
  TicketingGroupRoutingDraftSaveV3RequestSchema,
  TicketingGroupRoutingPolicyV3Schema,
  TicketingGroupRoutingPublishV3RequestSchema,
  TicketingGroupRoutingPublishV3ResultSchema,
  TicketingGroupRoutingReadinessV3RequestSchema,
  TicketingGroupRoutingReadinessV3ResultSchema,
  TicketingGroupRoutingRuleV3Schema,
} from '../dist/ticketing-group-routing-v3.js';

const scope = { tenantId: 'tenant-a', policyId: 'matrix-a', siteId: 'site-a' };
const rule = {
  ruleId: 'rule-a', areaId: 'area-a', areaRevision: 'area-rev-a', alertTypeKey: 'alert-a',
  alertTypeRevision: 'a'.repeat(64), staffGroupId: 'group-a', staffGroupRevision: 2,
  workflowId: 'workflow-a', workflowRevision: 'workflow-rev-a', defaultPriority: 'critical',
};
const policy = { schemaVersion: 'ticketingGroupRoutingV3', ...scope, revision: 1, state: 'draft', rules: [rule] };
const draft = { ...scope, revision: policy.revision, digest: 'b'.repeat(64) };
const readinessDigest = 'c'.repeat(64);

test('requires exact area and alert-type selectors with owner revision references', () => {
  assert.deepEqual(TicketingGroupRoutingRuleV3Schema.parse(rule), rule);
  for (const changed of [
    { areaId: '*' }, { areaId: 'All' }, { alertTypeKey: 'alert-*' }, { alertTypeKey: 'ANY' },
    { areaRevision: undefined }, { alertTypeRevision: 'unknown' }, { staffGroupRevision: 0 },
    { workflowRevision: undefined }, { siteId: 'site-b' }, { recipientIds: ['principal-a'] },
  ]) {
    assert.equal(TicketingGroupRoutingRuleV3Schema.safeParse({ ...rule, ...changed }).success, false);
  }
});

test('retains all four explicit ticket priority defaults including Critical', () => {
  for (const defaultPriority of ['low', 'medium', 'high', 'critical']) {
    assert.equal(TicketingGroupRoutingRuleV3Schema.parse({ ...rule, defaultPriority }).defaultPriority, defaultPriority);
  }
  for (const defaultPriority of ['normal', 'Critical', undefined]) {
    assert.equal(TicketingGroupRoutingRuleV3Schema.safeParse({ ...rule, defaultPriority }).success, false);
  }
});

test('refuses duplicate area and alert-type matches regardless of revisions or rule order', () => {
  const conflict = { ...rule, ruleId: 'rule-b', staffGroupId: 'group-b', alertTypeRevision: 'd'.repeat(64) };
  for (const rules of [[rule, conflict], [conflict, rule]]) {
    const result = TicketingGroupRoutingPolicyV3Schema.safeParse({ ...policy, rules });
    assert.equal(result.success, false);
    assert.ok(result.error.issues.some(issue => issue.message === 'Duplicate area and alert type selector'));
  }
  assert.equal(TicketingGroupRoutingPolicyV3Schema.safeParse({ ...policy, rules: [rule, { ...rule, areaId: 'area-b' }] }).success, false);
  assert.equal(TicketingGroupRoutingPolicyV3Schema.safeParse({ ...policy, rules: [rule, { ...conflict, alertTypeKey: 'alert-b' }] }).success, true);
});

test('bounds rule count and serialized UTF-8 policy size', () => {
  const rules = Array.from({ length: 64 }, (_, index) => ({ ...rule, ruleId: String(index), areaId: 'area-' + index }));
  assert.equal(TicketingGroupRoutingPolicyV3Schema.safeParse({ ...policy, rules }).success, true);
  assert.equal(TicketingGroupRoutingPolicyV3Schema.safeParse({ ...policy, rules: [...rules, { ...rule, ruleId: 'last' }] }).success, false);
  const utf8 = 'é'.repeat(200);
  const oversized = rules.map(item => ({ ...item, areaRevision: utf8, staffGroupId: utf8, workflowId: utf8 }));
  const result = TicketingGroupRoutingPolicyV3Schema.safeParse({ ...policy, rules: oversized });
  assert.equal(result.success, false);
  assert.ok(result.error.issues.some(issue => issue.message === 'Routing policy exceeds 64 KiB'));
});

test('keeps the v3 document outside the existing policy union and drafts cannot activate', () => {
  assert.equal(ResponsePolicySchema.safeParse(policy).success, false);
  const save = { policy, expectedRevision: 0, commandId: 'save-a' };
  assert.deepEqual(TicketingGroupRoutingDraftSaveV3RequestSchema.parse(save), save);
  assert.equal(TicketingGroupRoutingDraftSaveV3RequestSchema.safeParse({ ...save, expectedRevision: 1 }).success, false);
  assert.equal(TicketingGroupRoutingDraftSaveV3RequestSchema.safeParse({ ...save, policy: { ...policy, state: 'published' } }).success, false);
  assert.equal(TicketingGroupRoutingDraftSaveV3RequestSchema.safeParse({ ...save, policy: { ...policy, enabled: true } }).success, false);
});

test('binds readiness and publication to a persisted scope, revision and digest', () => {
  assert.deepEqual(TicketingGroupRoutingReadinessV3RequestSchema.parse({ draft }), { draft });
  const ready = { status: 'ready', draft, readinessDigest };
  const publish = { draft, readinessDigest, commandId: 'publish-a' };
  assert.deepEqual(TicketingGroupRoutingReadinessV3ResultSchema.parse(ready), ready);
  assert.deepEqual(TicketingGroupRoutingPublishV3RequestSchema.parse(publish), publish);
  for (const changed of [{ digest: undefined }, { digest: 'other' }, { siteId: '*' }, { revision: 0 }]) {
    assert.equal(TicketingGroupRoutingPublishV3RequestSchema.safeParse({ ...publish, draft: { ...draft, ...changed } }).success, false);
  }
  for (const changed of [{ readinessDigest: undefined }, { policy }, { enabled: true }, { commandId: undefined }]) {
    assert.equal(TicketingGroupRoutingPublishV3RequestSchema.safeParse({ ...publish, ...changed }).success, false);
  }
});

test('classifies blocked requests and retains rule detail only on authorized readiness failures', () => {
  const denied = { status: 'blocked', code: 'scope_denied' };
  assert.deepEqual(TicketingGroupRoutingReadinessV3ResultSchema.parse(denied), denied);
  assert.equal(TicketingGroupRoutingReadinessV3ResultSchema.safeParse({ ...denied, ruleId: rule.ruleId }).success, false);
  const ruleBlocked = { status: 'blocked', code: 'rule_not_ready', ruleId: rule.ruleId, reason: 'staff_group_unavailable' };
  assert.deepEqual(TicketingGroupRoutingReadinessV3ResultSchema.parse(ruleBlocked), ruleBlocked);
  assert.deepEqual(TicketingGroupRoutingPublishV3ResultSchema.parse(ruleBlocked), ruleBlocked);
  assert.equal(TicketingGroupRoutingPublishV3ResultSchema.safeParse({ status: 'blocked', code: 'readiness_conflict' }).success, true);
  assert.equal(TicketingGroupRoutingPublishV3ResultSchema.safeParse({ status: 'blocked', code: 'command_conflict' }).success, true);
  assert.equal(TicketingGroupRoutingReadinessV3ResultSchema.safeParse({ status: 'blocked', code: 'command_conflict' }).success, false);
});

test('publication receipt advances only the same tenant, policy and site by one revision', () => {
  const published = { ...draft, revision: 2, digest: 'd'.repeat(64) };
  const receipt = { status: 'published', draft, published, commandId: 'publish-a' };
  assert.deepEqual(TicketingGroupRoutingPublishV3ResultSchema.parse(receipt), receipt);
  for (const changed of [{ tenantId: 'tenant-b' }, { siteId: 'site-b' }, { policyId: 'other' }, { revision: 1 }, { revision: 3 }]) {
    assert.equal(TicketingGroupRoutingPublishV3ResultSchema.safeParse({ ...receipt, published: { ...published, ...changed } }).success, false);
  }
});
