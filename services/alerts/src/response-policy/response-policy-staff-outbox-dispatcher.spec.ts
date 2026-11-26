import {policyHash} from './response-policy.contract';
import { TICKETING_NATIVE_OPENING_EVENT } from './ticketing-native-opening.producer';
import { beginStaffDecision, readCurrentStaffDecision, ResponsePolicyStaffOutboxDispatcher } from './response-policy-staff-outbox-dispatcher';
import { externalFact, policy, T0 } from './response-policy.test-fixtures';
import {createHash} from 'node:crypto';
import {ruleEpisodeHash} from '@veyviz/contracts/dist/rule-episode-v1';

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
  const anchor={factId:'fact',originHash:'a'.repeat(64),joinHash:'b'.repeat(64),sourceCompletionHash:'c'.repeat(64)};rows['i4.staff-source-anchor']=anchor;let denySynthetic=false;
  const syntheticAnchorReader=async()=>{if(denySynthetic)throw new Error('staff_decision_unavailable');return anchor;};
  const store = { transaction: async (_tenant: string, _policy: string, fn: (tx: unknown) => Promise<unknown>) => fn({ get: async (kind: string, key: string) => kind === 'verified-fact' && key === 'health' ? rows.health : rows[kind] ?? null }) };
  await expect(readCurrentStaffDecision(store as never, event,syntheticAnchorReader)).resolves.toMatchObject({ policyId: configured.policyId });
  const health = externalFact({ id: 'health', registryId: 'camera-a', incidentId: 'incident', sourceId: 'camera-health', episodeId: 'health-episode' });
  rows.health = health;
  (rows.case as any).facts.push(health); (rows.case as any).stages.medium.factIds.push('health'); (rows.actionable as any).factIds.push('health');
  (rows['response-result-decision'] as any).facts.push({ id: 'health', incidentId: 'incident', eventId: 'health-alert', registryId: 'camera-a', eventName: 'Camera loss', sourceAt: T0, confirmedAt: T0, originalSeverity: 'low' });
  await expect(readCurrentStaffDecision(store as never, event,syntheticAnchorReader)).resolves.toMatchObject({ policyId: configured.policyId });
  denySynthetic=true;rows.health = { ...health, kind: 'rule' };
  (rows.case as any).facts[1] = rows.health;
  await expect(readCurrentStaffDecision(store as never, event,syntheticAnchorReader)).rejects.toThrow('staff_decision_unavailable');
  denySynthetic=false;rows.health = health; (rows.case as any).facts[1] = health;
  await expect(readCurrentStaffDecision(store as never, { ...event, registryId: 'foreign' },syntheticAnchorReader)).rejects.toThrow('staff_decision_unavailable');
  rows.head = { enabled: false, revision: 1, publishedRevision: 1 };
  await expect(readCurrentStaffDecision(store as never, event,syntheticAnchorReader)).rejects.toThrow('staff_decision_unavailable');
  rows.head = {enabled:true,revision:1,publishedRevision:1};
  const tx={session:{inTransaction:()=>true},get:async(kind:string,key:string)=>kind==='verified-fact'&&key==='health'?rows.health:rows[kind]??null,
    append:async(kind:string,_key:string,value:unknown)=>{rows[kind]=value;}};
  const writable={transaction:async(_tenant:string,_policy:string,fn:(value:unknown)=>Promise<unknown>)=>fn(tx)};
  const opening={siteId:'site-a',registryId:'camera-a',openingAlertId:'alert',sourceEventId:'source'};
  const attempt=await beginStaffDecision(writable as never,event,{verifiedRuleEpisodeForTriage:jest.fn().mockResolvedValue(opening)} as never,
    {validate:jest.fn().mockResolvedValue(true)} as never,{fence:jest.fn().mockResolvedValue(undefined)} as never,
    {currentForStaffHandoff:jest.fn().mockResolvedValue(true)} as never,syntheticAnchorReader);
  expect(attempt.version).toBe(2);expect(attempt.body?.opening).toMatchObject({incidentId:'incident',siteId:'site-a',ruleId:'crowd-rule',sourceEventId:'source'});
  expect(attempt.digest).toBe(ruleEpisodeHash({version:2,tenantId:'tenant',body:attempt.body}));
});

it('defers a blocked generic closure without consuming its retry budget',async()=>{
  const row={tenantId:'tenant',aggregateId:'fact',payload:{version:1,tenantId:'tenant',factId:'fact'},attemptCount:1,claimToken:'claim'};
  const outbox={recoverStaleClaimsByEventType:jest.fn(),claimDueByEventType:jest.fn(async(type:string)=>type==='response-policy.generic-task-closure.v1'?[row]:[]),
    deferClaim:jest.fn().mockResolvedValue({modifiedCount:1}),markFailed:jest.fn(),markPublished:jest.fn()};
  const dispatcher=new ResponsePolicyStaffOutboxDispatcher(outbox as never,{} as never,{model:()=>({})} as never,{} as never);
  Reflect.set(dispatcher,'genericClosure',{process:jest.fn().mockRejectedValue(new Error('camera blocked'))});
  await expect(dispatcher.dispatchDue()).resolves.toEqual({claimedCount:1,publishedCount:0,failedCount:1});
  expect(outbox.deferClaim).toHaveBeenCalledTimes(1);expect(outbox.markPublished).not.toHaveBeenCalled();expect(outbox.markFailed).not.toHaveBeenCalled();
});

it('keeps malformed staff work in the durable failure path without calling the owner', async () => {
  const outbox = { recoverStaleClaimsByEventType: jest.fn().mockResolvedValue(undefined), claimDueByEventType: jest.fn(async(type:string)=>type==='response-policy.generic-task-closure.v1'?[]:[{ tenantId: 'tenant', aggregateId: 'decision', payload: { forged: true } }]), markFailed: jest.fn().mockResolvedValue({ modifiedCount: 1 }), markPublished: jest.fn() };
  const app = { verifiedRuleEpisodeOpening: jest.fn() }, connection = { model: jest.fn(() => ({})) };
  const dispatcher = new ResponsePolicyStaffOutboxDispatcher(outbox as never, app as never, connection as never, {} as never);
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
  rows['incident-response'] = { incidentId: 'incident', view: rows['response-result-decision'] };
  const store = { transaction: jest.fn(async (_tenant: string, _policy: string, fn: (tx: unknown) => Promise<unknown>) => fn({ session: { inTransaction: () => true }, get: async (kind: string) => rows[kind] ?? null, append: async (kind: string, _key: string, data: unknown) => { rows[kind] = data; }, put: async (kind: string, _key: string, data: unknown) => { rows[kind] = data; } })) };
  const outbox = { recoverStaleClaimsByEventType: jest.fn().mockResolvedValue(undefined), claimDueByEventType: jest.fn(async(type:string)=>type==='response-policy.generic-task-closure.v1'?[]:[{ tenantId: 'tenant', aggregateId: 'decision', payload: event }]), markFailed: jest.fn(), markPublished: jest.fn().mockResolvedValue({ modifiedCount: 1 }) };
  const app = { verifiedRuleEpisodeForTriage: jest.fn().mockResolvedValue({ incidentId: 'incident', openingAlertId: 'alert', registryId: 'camera-a', sourceEventId: 'source' }) };
  const assign = jest.fn().mockResolvedValue({ eventId: 'ledger-event', taskCycleId: 'cycle', version: 2, state: 'assigned', assigneeId: 'staff' });
  const lookup = jest.fn(async (tenantId:string,decisionId:string,assignmentVersion:1|2,digest:string) => ({tenantId,decisionId,assignmentVersion,digest,
    commandId:`staff-task:${createHash('sha256').update(JSON.stringify([tenantId,decisionId])).digest('hex')}`,
    status:'committed',outcome:{eventId:'ledger-event',taskCycleId:'cycle',version:2,state:'assigned',assigneeId:'staff'}}));
  const dispatcher = new ResponsePolicyStaffOutboxDispatcher(outbox as never, app as never, { model: () => ({}) } as never, { currentForStaffHandoff: jest.fn().mockResolvedValue(true) } as never);
  const workspace = { fence: jest.fn().mockResolvedValue(undefined), changed: jest.fn().mockResolvedValue(undefined) };
  const authority = { validate: jest.fn().mockResolvedValue(true) };
  Object.assign(dispatcher, { store, authority, dispatcher: { readAssignment:lookup, assignV2:assign }, workspace });
  rows.head = { enabled: false, revision: 1, publishedRevision: 1 };
  await expect(dispatcher.dispatchDue()).resolves.toMatchObject({ publishedCount: 0, failedCount: 1 });
  expect(assign).not.toHaveBeenCalled();
  rows.head = { enabled: true, revision: 1, publishedRevision: 1 }; outbox.markFailed.mockClear();
  authority.validate.mockResolvedValueOnce(false);
  await expect(dispatcher.dispatchDue()).resolves.toMatchObject({ publishedCount: 0, failedCount: 1 });
  expect(assign).not.toHaveBeenCalled(); expect(rows['staff-follow-up-attempt']).toBeUndefined(); outbox.markFailed.mockClear();
  // Legacy attempts may recover their exact committed receipt; absence never resends them.
  rows['staff-follow-up-attempt']={version:1,state:'executing',event,policy:configured,stageId:'medium',requestHash:policyHash([event,configured,'medium'])};
  await expect(dispatcher.dispatchDue()).resolves.toEqual({ claimedCount: 1, publishedCount: 1, failedCount: 0 });
  expect(assign).not.toHaveBeenCalled();expect(lookup).toHaveBeenCalledTimes(1);
  expect(rows['staff-follow-up-receipt']).toMatchObject({ eventId: 'ledger-event', taskCycleId: 'cycle' });
  expect(rows['incident-response']).toMatchObject({ view: { task: { id: 'ledger-event', state: 'assigned' } } });
  expect(workspace.changed).toHaveBeenCalledTimes(1);
  expect(outbox.markPublished).toHaveBeenCalledTimes(1);
  expect(outbox.markFailed).not.toHaveBeenCalled();
  rows.head = { enabled: false, revision: 1, publishedRevision: 1 };
  await expect(dispatcher.dispatchDue()).resolves.toMatchObject({ publishedCount: 1 });
  expect(assign).not.toHaveBeenCalled();expect(lookup).toHaveBeenCalledTimes(2);
  expect(workspace.changed).toHaveBeenCalledTimes(1);
  lookup.mockImplementationOnce(async(tenantId,decisionId,assignmentVersion,digest)=>({tenantId,decisionId,assignmentVersion,digest,
    commandId:`staff-task:${createHash('sha256').update(JSON.stringify([tenantId,decisionId])).digest('hex')}`,status:'unavailable'} as never));
  await expect(dispatcher.dispatchDue()).resolves.toMatchObject({publishedCount:0,failedCount:1});
  expect(assign).not.toHaveBeenCalled();expect(workspace.changed).toHaveBeenCalledTimes(1);
});


it('polls only native work for the allowed tenant with legacy staff dispatch off and defers an unknown receipt', async () => {
  const env = process.env;
  process.env = { ...env, RESPONSE_POLICY_STAFF_DISPATCH_ENABLED: 'false',
    TICKETING_GROUP_ROUTING_ENABLED: 'true', TICKETING_GROUP_ROUTING_TENANTS: 'tenant, tenant' };
  try {
    const payload = { version: 3, tenantId: 'tenant', incidentId: 'incident', decisionId: 'decision',
      originDigest: 'a'.repeat(64) };
    const row = { tenantId: 'tenant', aggregateId: 'decision', payload };
    const foreign = { ...row, payload: { ...payload, tenantId: 'foreign' } };
    const outbox = {
      recoverStaleClaimsByEventType: jest.fn().mockResolvedValue(undefined),
      claimDueByEventType: jest.fn().mockResolvedValue([foreign, row]),
      deferClaim: jest.fn(), markFailed: jest.fn(), markPublished: jest.fn(),
    };
    const native = { processNative: jest.fn().mockResolvedValue('held') };
    const dispatcher = new ResponsePolicyStaffOutboxDispatcher(outbox as never, {} as never,
      { model: () => ({}) } as never, {} as never, undefined, undefined, undefined, native as never);
    const now = new Date();
    await expect(dispatcher.dispatchNativeDue(now)).resolves.toBe(true);
    expect(outbox.claimDueByEventType.mock.calls).toEqual([[TICKETING_NATIVE_OPENING_EVENT, 1, now, 'tenant']]);
    expect(outbox.recoverStaleClaimsByEventType.mock.calls).toEqual([[TICKETING_NATIVE_OPENING_EVENT, now, 60_000, 'tenant']]);
    expect(native.processNative.mock.calls).toEqual([[payload]]);
    expect(outbox.markFailed).toHaveBeenCalledWith(foreign, expect.any(Error), now);
    expect(outbox.deferClaim).toHaveBeenCalledWith(row, now);
    expect(outbox.markPublished).not.toHaveBeenCalled();
    process.env.TICKETING_GROUP_ROUTING_TENANTS = '';
    await expect(dispatcher.dispatchNativeDue(now)).resolves.toBe(false);
    expect(outbox.claimDueByEventType).toHaveBeenCalledTimes(1);
  } finally {
    process.env = env;
  }
});
