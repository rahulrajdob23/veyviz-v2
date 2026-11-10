import assert from 'node:assert/strict';
import test from 'node:test';
import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { projectPolicyResults } = loadServiceModule('../redesign-v2/alerts/policyResultProjection.ts');
const fact = { id: 'fact-a', incidentId: 'incident-a', eventId: 'event-a', registryId: 'camera-a', eventName: 'Custom A', sourceAt: 1000, confirmedAt: 1000, originalSeverity: 'high' };
const result = { version: 1, decisionId: 'decision-a', tenantId: 'tenant-a', policyId: 'policy-a', policyRevision: 1, caseId: 'case-a', stageId: 'stage-a', state: 'active', severity: 'high', policyName: 'Custom pair', occurredAt: 2000, explanation: 'Response', registryIds: ['camera-a'], incidentIds: ['incident-a'], facts: [fact] };
const project = value => JSON.parse(JSON.stringify(projectPolicyResults(value, 'incident-a')));

test('absent results retain legacy detail and legacy values acquire no inferred timing authority', () => {
  assert.deepEqual(project({}), { results: [], unavailable: false });
  const legacy = project({ policyResponse: result });
  assert.equal(legacy.results[0].ownerDecision, false);
  assert.equal(legacy.results[0].facts[0].assurance, undefined);
});
test('retains owner response severity and notification separately from each source severity', () => {
  const row = { ...result, severity: 'medium', notification: { occasion: 'escalation', status: 'sent' } };
  const display = project({ policyResponse: row }).results[0];
  assert.equal(display.severity, 'medium'); assert.equal(display.facts[0].originalSeverity, 'high');
  assert.deepEqual(display.notification, { occasion: 'escalation', status: 'sent' });
  assert.equal('responseTypeKey' in display, false);
  for (const invalid of [{ ...row, severity: 'invented' }, { ...row, notification: { occasion: 'initial', status: 'unknown', recipient: 'private' } }, { ...row, facts: [{ ...fact, originalSeverity: 'invented' }] }])
    assert.equal(project({ policyResponse: invalid }).unavailable, true);
});
test('new owner-decision and producer time assurance are retained without inferring order', () => {
  const row = { ...result, occurredAtAuthority: 'owner_decision', facts: [{ ...fact, sourceTimeAssurance: 'producer_reported_unverified' }, { ...fact, id: 'fact-b', sourceTimeAssurance: 'producer_reported_bounded' }] };
  const display = project({ policyResponses: [row] }).results[0];
  assert.equal(display.ownerDecision, true);
  assert.deepEqual(display.facts.map(f => f.assurance), ['producer_reported_unverified', 'producer_reported_bounded']);
  assert.equal('order' in display, false);
});
test('foreign incident facts never appear in the current incident display', () => {
  const row = { ...result, incidentIds: ['incident-a', 'incident-b'], facts: [fact, { ...fact, id: 'fact-b', incidentId: 'incident-b', eventName: 'Foreign name' }] };
  assert.deepEqual(project({ policyResponses: [row] }).results[0].facts.map(f => f.eventName), ['Custom A']);
  assert.equal(project({ policyResponses: [{ ...row, incidentIds: ['incident-b'] }] }).unavailable, true);
});
test('malformed or unknown timing, duplicate identities and invalid dates fail closed', () => {
  for (const row of [
    { ...result, occurredAtAuthority: 'unknown' },
    { ...result, facts: [{ ...fact, sourceTimeAssurance: 'untrusted' }] },
    { ...result, facts: [{ ...fact, sourceAt: 9007199254740991 }] },
    { ...result, facts: [fact, fact] },
  ]) assert.deepEqual(project({ policyResponses: [row] }), { results: [], unavailable: true });
  assert.equal(project({ policyResponses: [result, result] }).unavailable, true);
});
