import { readCurrentStaffDecision, ResponsePolicyStaffOutboxDispatcher } from './response-policy-staff-outbox-dispatcher';
import { externalFact, policy, T0 } from './response-policy.test-fixtures';

it('requires one current committed rule decision and rejects withdrawn or unrelated references', async () => {
  const fact = externalFact({ id: 'fact', kind: 'rule', sourceId: 'crowd-rule', registryId: 'camera-a', incidentId: 'incident', episodeId: 'episode', openingSourceId: 'source' });
  const configured = { ...policy(), followUp: { workflow: 'operations_ledger' as const, workflowId: 'workflow', taskPolicyRevision: 'r1', ownerId: 'staff', verificationRequired: true } };
  const event = { version: 1 as const, tenantId: 'tenant', policyId: configured.policyId, policyRevision: 1, decisionId: 'decision', caseId: 'case', factId: 'fact', incidentId: 'incident', registryId: 'camera-a', ruleId: 'crowd-rule', episodeId: 'episode', sourceEventId: 'source', openingAlertId: 'alert' };
  const rows: Record<string, unknown> = {
    head: { enabled: true, revision: 1, publishedRevision: 1 },
    revision: configured,
    'verified-fact': fact,
    case: { tenantId: 'tenant', policyId: configured.policyId, id: 'case', status: 'active', revision: 1, facts: [fact], stages: { medium: { factIds: ['fact'] } } },
    actionable: { id: 'decision', tenantId: 'tenant', policyId: configured.policyId, policyRevision: 1, stageId: 'medium', kind: 'stage', caseId: 'case', factIds: ['fact'] },
    'response-result-decision': { version: 1, decisionId: 'decision', tenantId: 'tenant', policyId: configured.policyId, policyRevision: 1, caseId: 'case', stageId: 'medium', state: 'active', severity: 'low', occurredAt: T0, policyName: 'Response', explanation: 'Reason', registryIds: ['camera-a'], incidentIds: ['incident'], facts: [{ id: 'fact', incidentId: 'incident', eventId: 'alert', registryId: 'camera-a', eventName: 'Entry', sourceAt: T0, confirmedAt: T0, originalSeverity: 'low' }] },
  };
  const store = { transaction: async (_tenant: string, _policy: string, fn: (tx: unknown) => Promise<unknown>) => fn({ get: async (kind: string) => rows[kind] ?? null }) };
  await expect(readCurrentStaffDecision(store as never, event)).resolves.toMatchObject({ policyId: configured.policyId });
  await expect(readCurrentStaffDecision(store as never, { ...event, registryId: 'foreign' })).rejects.toThrow('staff_decision_unavailable');
  rows.head = { enabled: false, revision: 1, publishedRevision: 1 };
  await expect(readCurrentStaffDecision(store as never, event)).rejects.toThrow('staff_decision_unavailable');
});

it('keeps malformed staff work in the durable failure path without calling the owner', async () => {
  const outbox = { recoverStaleClaimsByEventType: jest.fn().mockResolvedValue(undefined), claimDueByEventType: jest.fn().mockResolvedValue([{ tenantId: 'tenant', aggregateId: 'decision', payload: { forged: true } }]), markFailed: jest.fn().mockResolvedValue({ modifiedCount: 1 }), markPublished: jest.fn() };
  const app = { verifiedRuleEpisodeOpening: jest.fn() }, connection = { model: jest.fn(() => ({})) };
  const dispatcher = new ResponsePolicyStaffOutboxDispatcher(outbox as never, app as never, connection as never);
  await expect(dispatcher.dispatchDue()).resolves.toEqual({ claimedCount: 1, publishedCount: 0, failedCount: 1 });
  expect(outbox.markFailed).toHaveBeenCalledTimes(1);
  expect(outbox.markPublished).not.toHaveBeenCalled();
  expect(app.verifiedRuleEpisodeOpening).not.toHaveBeenCalled();
});

it('dispatches a committed verified opening and acknowledges only after the Ledger receipt', async () => {
  const fact = externalFact({ id: 'fact', kind: 'rule', sourceId: 'crowd-rule', registryId: 'camera-a', incidentId: 'incident', episodeId: 'episode', openingSourceId: 'source' });
  const configured = { ...policy(), followUp: { workflow: 'operations_ledger' as const, workflowId: 'workflow', taskPolicyRevision: 'r1', ownerId: 'staff', verificationRequired: true } };
  const event = { version: 1, tenantId: 'tenant', policyId: configured.policyId, policyRevision: 1, decisionId: 'decision', caseId: 'case', factId: 'fact', incidentId: 'incident', registryId: 'camera-a', ruleId: 'crowd-rule', episodeId: 'episode', sourceEventId: 'source', openingAlertId: 'alert' };
  const rows: Record<string, unknown> = { head: { enabled: true, revision: 1, publishedRevision: 1 }, revision: configured, 'verified-fact': fact,
    case: { tenantId: 'tenant', policyId: configured.policyId, id: 'case', status: 'active', revision: 1, facts: [fact], stages: { medium: { factIds: ['fact'] } } },
    actionable: { id: 'decision', tenantId: 'tenant', policyId: configured.policyId, policyRevision: 1, stageId: 'medium', kind: 'stage', caseId: 'case', factIds: ['fact'] },
    'response-result-decision': { version: 1, decisionId: 'decision', tenantId: 'tenant', policyId: configured.policyId, policyRevision: 1, caseId: 'case', stageId: 'medium', state: 'active', severity: 'low', occurredAt: T0, policyName: 'Response', explanation: 'Reason', registryIds: ['camera-a'], incidentIds: ['incident'], facts: [{ id: 'fact', incidentId: 'incident', eventId: 'alert', registryId: 'camera-a', eventName: 'Entry', sourceAt: T0, confirmedAt: T0, originalSeverity: 'low' }] } };
  const store = { transaction: jest.fn(async (_tenant: string, _policy: string, fn: (tx: unknown) => Promise<unknown>) => fn({ get: async (kind: string) => rows[kind] ?? null })) };
  const outbox = { recoverStaleClaimsByEventType: jest.fn().mockResolvedValue(undefined), claimDueByEventType: jest.fn().mockResolvedValue([{ tenantId: 'tenant', aggregateId: 'decision', payload: event }]), markFailed: jest.fn(), markPublished: jest.fn().mockResolvedValue({ modifiedCount: 1 }) };
  const app = { verifiedRuleEpisodeOpening: jest.fn().mockResolvedValue({ incidentId: 'incident', openingAlertId: 'alert', cameraId: 'camera-a', sourceEventId: 'source' }) };
  const assign = jest.fn().mockResolvedValue({ eventId: 'ledger-event', taskCycleId: 'cycle', version: 2 });
  const dispatcher = new ResponsePolicyStaffOutboxDispatcher(outbox as never, app as never, { model: () => ({}) } as never);
  Object.assign(dispatcher, { store, dispatcher: { assign } });
  await expect(dispatcher.dispatchDue()).resolves.toEqual({ claimedCount: 1, publishedCount: 1, failedCount: 0 });
  expect(assign).toHaveBeenCalledWith(configured, 'decision', 'camera-a', 'source');
  expect(outbox.markPublished).toHaveBeenCalledTimes(1);
  expect(outbox.markFailed).not.toHaveBeenCalled();
});
