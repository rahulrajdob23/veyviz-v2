// Cloud Build disposable replica fixture only. A missing URI is a skip, never owner proof.
import { randomUUID } from 'node:crypto';
import { createConnection, type Connection } from 'mongoose';
import { ActionableFact, CaseState, Head, OccurrenceCase, PolicyFact } from './response-policy.contract';
import { MongoResponsePolicyCatalog, MongoResponsePolicyStore, RESPONSE_POLICY_MODEL, ResponsePolicyRecordSchema, policyCatalogFenceScope } from './response-policy.store';
import { ResponsePolicyService } from './response-policy.service';
import { T0, externalFact, fixture, milestone, milestoneFacts, policy } from './response-policy.test-fixtures';
import {ruleActionableOperationHash,type RuleActionableTimerOperationV1} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import {policyHash} from './response-policy.contract';
import {beginStaffDecision,recordStaffReceipt} from './response-policy-staff-outbox-dispatcher';

const uri = process.env.ALERTS_INTEGRATION_MONGO_URI;
type PolicyRecordRow = { tenantId: string; policyId: string; kind: string; key: string; data: unknown; fence?: number };
(uri ? describe : describe.skip)('I3 policy owner transactions — real disposable Mongo', () => {
  let connection: Connection;
  let store: MongoResponsePolicyStore;
  beforeAll(async () => {
    connection = await createConnection(uri!, { dbName: `i3_policy_${randomUUID().replace(/-/g, '')}` }).asPromise();
    await connection.model(RESPONSE_POLICY_MODEL, ResponsePolicyRecordSchema).init();
    store = new MongoResponsePolicyStore(connection);
  });
  afterAll(async () => { if (connection) { await connection.dropDatabase(); await connection.close(); } });
  beforeEach(async () => { await connection.model<PolicyRecordRow>(RESPONSE_POLICY_MODEL).deleteMany({}).exec(); });

  it('serializes staff handoff against withdrawal and replays an already committed attempt', async () => {
    const p = { ...policy(), followUp: { workflow: 'operations_ledger' as const, workflowId: 'workflow', taskPolicyRevision: 'r1', ownerId: 'staff', verificationRequired: true } };
    const fact = externalFact({ id: 'fact', kind: 'rule', sourceId: 'crowd-rule', registryId: 'camera-a', incidentId: 'incident', episodeId: 'episode', openingSourceId: 'source' });
    const state: CaseState = { id: 'case', tenantId: p.tenantId, policyId: p.policyId, revision: 1, locationKey: 'location', openedAt: T0, updatedAt: T0, status: 'active', version: 1, facts: [fact], stages: { medium: { at: T0, factIds: ['fact'], lastReminderAt: T0 } }, registryIds: ['camera-a'], acknowledged: false, timerGeneration: 1 };
    const action: ActionableFact = { id: 'decision', tenantId: p.tenantId, policyId: p.policyId, policyRevision: 1, caseId: 'case', stageId: 'medium', severity: 'low', occurredAt: T0, factIds: ['fact'], incidentIds: ['incident'], registryIds: ['camera-a'], routeRefs: [], reason: 'fixture', kind: 'stage' };
    const event = { version: 1 as const, tenantId: p.tenantId, policyId: p.policyId, policyRevision: 1, decisionId: 'decision', caseId: 'case', factId: 'fact', incidentId: 'incident', registryId: 'camera-a', ruleId: 'crowd-rule', episodeId: 'episode', sourceEventId: 'source', openingAlertId: 'alert' };
    const view = { version: 1, decisionId: 'decision', tenantId: p.tenantId, policyId: p.policyId, policyRevision: 1, caseId: 'case', stageId: 'medium', state: 'active', severity: 'low', occurredAt: T0, policyName: 'Response', explanation: 'Reason', registryIds: ['camera-a'], incidentIds: ['incident'], facts: [{ id: 'fact', incidentId: 'incident', eventId: 'alert', registryId: 'camera-a', eventName: 'Entry', sourceAt: T0, confirmedAt: T0, originalSeverity: 'low' }] };
    await store.transaction(p.tenantId, p.policyId, async tx => { await tx.put('head', 'head', { revision: 1, publishedRevision: 1, enabled: true }); await tx.put('revision', '1', p); await tx.put('case', 'case', state); await tx.append('verified-fact', 'fact', fact); await tx.append('actionable', 'decision', action); await tx.append('response-result-decision', 'decision', view); });
    const app = { verifiedRuleEpisodeForTriage: jest.fn().mockResolvedValue({ registryId: 'camera-a', openingAlertId: 'alert', sourceEventId: 'source' }) }, authority = { validate: jest.fn().mockResolvedValue(true) }, workspace = { fence: jest.fn().mockResolvedValue(undefined), changed: jest.fn().mockResolvedValue(undefined) };
    const syntheticAnchor={factId:'fact',originHash:'a'.repeat(64),joinHash:'b'.repeat(64),sourceCompletionHash:'c'.repeat(64)},syntheticAnchorReader=async()=>syntheticAnchor;
    await store.transaction(p.tenantId,p.policyId,tx=>tx.append('i4.staff-source-anchor','decision',syntheticAnchor));
    await store.transaction(p.tenantId, p.policyId, tx => tx.put('head', 'head', { revision: 1, publishedRevision: 1, enabled: false }));
    await expect(beginStaffDecision(store, event, app as never, authority as never, workspace, { currentForStaffHandoff: async () => true },syntheticAnchorReader)).rejects.toThrow('staff_decision_unavailable');
    expect(app.verifiedRuleEpisodeForTriage).not.toHaveBeenCalled();
    await store.transaction(p.tenantId, p.policyId, tx => tx.put('head', 'head', { revision: 1, publishedRevision: 1, enabled: true }));
    let entered!: () => void, release!: () => void;
    const inside = new Promise<void>(resolve => { entered = resolve; }), barrier = new Promise<void>(resolve => { release = resolve; });
    const handoff = { currentForStaffHandoff: jest.fn(async () => { entered(); await barrier; return true; }) };
    const begun = beginStaffDecision(store, event, app as never, authority as never, workspace, handoff,syntheticAnchorReader);
    await inside;
    const withdrawal = store.transaction(p.tenantId, p.policyId, tx => tx.put('head', 'head', { revision: 1, publishedRevision: 1, enabled: false }));
    release(); const attempt = await begun; await withdrawal;
    expect(attempt.state).toBe('executing');
    expect(await beginStaffDecision(store, event, app as never, authority as never, workspace, handoff,syntheticAnchorReader)).toEqual(attempt);
    expect(app.verifiedRuleEpisodeForTriage).toHaveBeenCalledTimes(1);
  });

  it('projects one assigned staff receipt to every decision incident atomically and preserves closed replay',async()=>{
    const p={...policy(),followUp:{workflow:'operations_ledger' as const,workflowId:'workflow',taskPolicyRevision:'r1',ownerId:'staff',verificationRequired:true}};
    const event={version:1 as const,tenantId:p.tenantId,policyId:p.policyId,policyRevision:1,decisionId:'decision',caseId:'case',factId:'fact-a',incidentId:'incident-a',registryId:'camera-a',ruleId:'rule',episodeId:'episode',sourceEventId:'source',openingAlertId:'alert'};
    const attempt={version:1 as const,state:'executing' as const,event,policy:p,stageId:'medium',requestHash:policyHash([event,p,'medium'])};
    const receipt={eventId:'ledger-event',taskCycleId:'cycle',version:2,state:'assigned' as const,assigneeId:'staff'};
    const view={version:1,decisionId:'decision',tenantId:p.tenantId,policyId:p.policyId,policyRevision:1,caseId:'case',stageId:'medium',state:'active',severity:'low',occurredAt:T0,policyName:'Response',explanation:'Reason',registryIds:['camera-a','camera-b'],incidentIds:['incident-a','incident-b'],facts:[{id:'fact-a',incidentId:'incident-a',eventId:'alert',registryId:'camera-a',eventName:'Entry',sourceAt:T0,confirmedAt:T0,originalSeverity:'low'},{id:'fact-b',incidentId:'incident-b',eventId:'alert-b',registryId:'camera-b',eventName:'Entry',sourceAt:T0,confirmedAt:T0,originalSeverity:'low'}]};
    const keys=['incident-a','incident-b'].map(id=>policyHash([id,'case','medium'])),rows=connection.model<PolicyRecordRow>(RESPONSE_POLICY_MODEL),workspace={fence:jest.fn().mockResolvedValue(undefined),changed:jest.fn(async(_tx:import('./response-policy.contract').PolicyTransaction,_event:unknown,_incidentId:string,_registryIds:string[])=>undefined)};
    await store.transaction(p.tenantId,p.policyId,async tx=>{await tx.append('staff-follow-up-attempt','decision',attempt);await tx.append('response-result-decision','decision',view);for(const [index,id] of ['incident-a','incident-b'].entries())await tx.append('incident-response',keys[index],{incidentId:id,view});});
    expect(await recordStaffReceipt(store,attempt,receipt,workspace)).toEqual({receipt,projected:true});
    const snapshots=await Promise.all(keys.map(key=>rows.findOne({tenantId:p.tenantId,policyId:p.policyId,kind:'incident-response',key}).lean().exec()));
    expect(snapshots[0]?.data).toMatchObject({view:{task:{id:'ledger-event',state:'assigned'}}});expect(snapshots[1]?.data).toMatchObject({view:{task:{id:'ledger-event',state:'assigned'}}});
    expect((snapshots[0]?.data as {view:unknown}).view).toEqual((snapshots[1]?.data as {view:unknown}).view);
    expect(workspace.changed.mock.calls.map(call=>call[2]).sort()).toEqual(['incident-a','incident-b']);expect(await rows.countDocuments({tenantId:p.tenantId,policyId:p.policyId,kind:'response-result-history'})).toBe(1);
    await recordStaffReceipt(store,attempt,receipt,workspace);expect(workspace.changed).toHaveBeenCalledTimes(2);
    await rows.deleteOne({tenantId:p.tenantId,policyId:p.policyId,kind:'incident-response',key:keys[1]}).exec();
    await expect(recordStaffReceipt(store,attempt,receipt,workspace)).rejects.toThrow('staff_receipt_unavailable');expect(workspace.changed).toHaveBeenCalledTimes(2);
    expect((await rows.findOne({tenantId:p.tenantId,policyId:p.policyId,kind:'incident-response',key:keys[0]}).lean().exec())?.data).toEqual(snapshots[0]?.data);
    await rows.create({tenantId:p.tenantId,policyId:p.policyId,kind:'incident-response',key:keys[1],data:snapshots[1]!.data});await recordStaffReceipt(store,attempt,receipt,workspace);
    await rows.updateOne({tenantId:p.tenantId,policyId:p.policyId,kind:'incident-response',key:keys[0]},{$set:{'data.view.caseId':'foreign'}}).exec();
    await expect(recordStaffReceipt(store,attempt,receipt,workspace)).rejects.toThrow('staff_receipt_unavailable');expect(workspace.changed).toHaveBeenCalledTimes(2);
    await rows.updateOne({tenantId:p.tenantId,policyId:p.policyId,kind:'incident-response',key:keys[0]},{$set:{data:snapshots[0]!.data}}).exec();
    // Fresh attempts prove failure occurs before the first receipt, history, view or notice write.
    const seedFresh=async(suffix:string,mode:'missing'|'stale'|'withdrawn')=>{
      const freshEvent={...event,decisionId:`decision-${suffix}`,caseId:`case-${suffix}`},freshAttempt={...attempt,event:freshEvent,requestHash:policyHash([freshEvent,p,'medium'])};
      const decision={...view,decisionId:freshEvent.decisionId,caseId:freshEvent.caseId},freshKeys=['incident-a','incident-b'].map(id=>policyHash([id,freshEvent.caseId,'medium']));
      await store.transaction(p.tenantId,p.policyId,async tx=>{await tx.append('staff-follow-up-attempt',freshEvent.decisionId,freshAttempt);await tx.append('response-result-decision',freshEvent.decisionId,decision);
        await tx.append('incident-response',freshKeys[0],{incidentId:'incident-a',view:{...decision,state:mode==='withdrawn'?'withdrawn':'active'}});
        if(mode!=='missing')await tx.append('incident-response',freshKeys[1],{incidentId:'incident-b',view:{...decision,state:mode==='withdrawn'?'withdrawn':'active',...(mode==='stale'?{explanation:'stale'}:{})}});});
      return {freshEvent,freshAttempt,freshKeys};
    };
    for(const mode of ['missing','stale'] as const){const fresh=await seedFresh(mode,mode);
      await expect(recordStaffReceipt(store,fresh.freshAttempt,receipt,workspace)).rejects.toThrow('staff_receipt_unavailable');
      expect(await rows.countDocuments({tenantId:p.tenantId,policyId:p.policyId,kind:'staff-follow-up-receipt',key:fresh.freshEvent.decisionId})).toBe(0);
      expect(await rows.countDocuments({tenantId:p.tenantId,policyId:p.policyId,kind:'response-result-history',key:policyHash([fresh.freshEvent.decisionId,'staff-follow-up',receipt])})).toBe(0);
      const first=await rows.findOne({tenantId:p.tenantId,policyId:p.policyId,kind:'incident-response',key:fresh.freshKeys[0]}).lean().exec();expect((first?.data as {view:{task?:unknown}}).view.task).toBeUndefined();expect(workspace.changed).toHaveBeenCalledTimes(2);
    }
    const withdrawn=await seedFresh('withdrawn','withdrawn');await recordStaffReceipt(store,withdrawn.freshAttempt,receipt,workspace);
    expect(await rows.countDocuments({tenantId:p.tenantId,policyId:p.policyId,kind:'incident-response',key:{$in:withdrawn.freshKeys},'data.view.state':'withdrawn','data.view.task.id':'ledger-event'})).toBe(2);
    expect(workspace.changed).toHaveBeenCalledTimes(4);await recordStaffReceipt(store,withdrawn.freshAttempt,receipt,workspace);expect(workspace.changed).toHaveBeenCalledTimes(4);
    await rows.updateMany({tenantId:p.tenantId,policyId:p.policyId,kind:'incident-response',key:{$in:keys}},{$set:{'data.view.state':'resolved'}}).exec();
    await recordStaffReceipt(store,attempt,receipt,workspace);expect(workspace.changed).toHaveBeenCalledTimes(4);
    expect(await rows.countDocuments({tenantId:p.tenantId,policyId:p.policyId,kind:'incident-response','data.view.state':'resolved'})).toBe(2);
  });

  it('enumerates only bounded tenant policy heads for subsequent authorization', async () => {
    const model = connection.model<PolicyRecordRow>(RESPONSE_POLICY_MODEL);
    await model.create([
      { tenantId: 'tenant-a', policyId: 'b', kind: 'head', key: 'head', data: {} },
      { tenantId: 'tenant-a', policyId: 'a', kind: 'head', key: 'head', data: {} },
      { tenantId: 'tenant-a', policyId: 'a', kind: 'revision', key: '1', data: {} },
      { tenantId: 'tenant-b', policyId: 'secret', kind: 'head', key: 'head', data: {} },
    ]);
    const catalog = new MongoResponsePolicyCatalog(connection);
    await expect(catalog.listCandidates('tenant-a')).resolves.toEqual(['a', 'b']);
    await expect(catalog.listCandidates('tenant-b')).resolves.toEqual(['secret']);
    await model.insertMany(Array.from({ length: 999 }, (_, index) => ({ tenantId: 'tenant-a',
      policyId: `extra-${index}`, kind: 'head', key: 'head', data: {} })));
    await expect(catalog.listCandidates('tenant-a')).rejects.toThrow('response_policy_unavailable');
  });

  it('prevents a stale candidate snapshot from committing across a concurrent policy publication', async () => {
    const model=connection.model<PolicyRecordRow>(RESPONSE_POLICY_MODEL);
    await model.create({tenantId:'tenant',policyId:'original',kind:'head',key:'head',data:{enabled:true}});
    await model.create({...policyCatalogFenceScope('tenant'),data:{},fence:0});
    let entered!:()=>void,release!:()=>void;
    const reached=new Promise<void>(resolve=>{entered=resolve;});
    const resume=new Promise<void>(resolve=>{release=resolve;});
    const publishing=store.transaction('tenant','published',async tx=>{
      await tx.put('head','head',{enabled:true});entered();await resume;
    });
    const session=await connection.startSession();
    try{
      await reached;session.startTransaction({readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
      const before=await model.find({tenantId:'tenant',kind:'head'}).session(session).lean().exec();
      expect(before.map(row=>row.policyId)).toEqual(['original']);
      await expect(model.updateOne(policyCatalogFenceScope('tenant'),{$inc:{fence:1}}).session(session).exec())
        .rejects.toMatchObject({errorLabels:expect.arrayContaining(['TransientTransactionError'])});
    }finally{
      if(session.inTransaction())await session.abortTransaction();release();await publishing;await session.endSession();
    }
    const current=await store.transaction('tenant','candidate-reader',async tx=>
      model.find({tenantId:'tenant',kind:'head'}).sort({policyId:1}).session(tx.session!).lean().exec());
    expect(current.map(row=>row.policyId)).toEqual(['original','published']);
    expect(await model.countDocuments({...policyCatalogFenceScope('other-tenant')})).toBe(0);
  });

  it('previews without actionable outputs while retaining the owner transaction fence', async () => {
    const f = fixture(), service = new ResponsePolicyService(store, f.authority, undefined, undefined, f.clock);
    await service.savePolicy(policy(), 0, 'admin', 'publish');
    const model = connection.model<PolicyRecordRow>(RESPONSE_POLICY_MODEL);
    const before = await model.findOne({ tenantId: 'tenant', policyId: 'east-policy', kind: 'fence' }).lean().exec();
    const result = await service.previewForActor('admin', policy(), [], T0);
    const after = await model.findOne({ tenantId: 'tenant', policyId: 'east-policy', kind: 'fence' }).lean().exec();
    expect(result.externalEffects).toBe(0);
    expect(await model.countDocuments({ tenantId: 'tenant', policyId: 'east-policy', kind: { $in: ['case', 'actionable', 'receipt'] } })).toBe(0);
    expect(after!.fence).toBe((before!.fence ?? 0) + 1);
  });

  it('confirms committed void callbacks separately from an aborted transaction and retains the exact owner row after reconnect', async () => {
    const data = { source: 'committed-void-callback', revision: 1 };
    await expect(store.transaction('tenant', 'void-callback', async tx => {
      await tx.append('void-callback-proof', 'original', data);
    })).resolves.toBeUndefined();
    const recovered = new MongoResponsePolicyStore(connection);
    expect(await recovered.transaction('tenant', 'void-callback', tx => tx.get('void-callback-proof', 'original'))).toEqual(data);
    await expect(store.transaction('tenant', 'void-callback', async tx => {
      await tx.append('void-callback-proof', 'uncommitted', { source: 'aborted' });
      throw new Error('abort-void-callback');
    })).rejects.toThrow('abort-void-callback');
    expect(await recovered.transaction('tenant', 'void-callback', tx => tx.get('void-callback-proof', 'uncommitted'))).toBeNull();
    await expect(store.transaction('tenant', 'void-callback', async tx => {
      await tx.append('void-callback-proof', 'explicitly-aborted', { source: 'explicitly-aborted' });
      await tx.session!.abortTransaction();
    })).rejects.toThrow('response_policy_transaction_ended_by_callback');
    expect(await recovered.transaction('tenant', 'void-callback', tx => tx.get('void-callback-proof', 'explicitly-aborted'))).toBeNull();
  });

  it('serializes two publishers at the same revision and stores one immutable revision/receipt', async () => {
    const f = fixture(), service = new ResponsePolicyService(store, f.authority, undefined, undefined, f.clock);
    const results = await Promise.allSettled([
      service.savePolicy(policy(), 0, 'admin-a', 'publish-a'),
      service.savePolicy({ ...policy(), stages: [{ ...policy().stages[0], severity: 'high' }] }, 0, 'admin-b', 'publish-b'),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(await connection.model<PolicyRecordRow>(RESPONSE_POLICY_MODEL).countDocuments({ kind: 'revision' })).toBe(1);
    expect(await connection.model<PolicyRecordRow>(RESPONSE_POLICY_MODEL).countDocuments({ kind: 'command' })).toBe(1);
  });

  it('replays concurrent intake once and exposes a complete atomic case/receipt/actionable cut after reconnect', async () => {
    const f = fixture(true), service = new ResponsePolicyService(store, f.authority, f.coverageOwner, undefined, f.clock);
    await service.savePolicy(policy(), 0, 'admin', 'publish');
    await service.acceptMilestone('east-policy', milestone(), T0);
    const event = milestone(2, T0 + 300_000);
    const results = await Promise.all([service.acceptMilestone('east-policy', event, T0 + 300_000), service.acceptMilestone('east-policy', event, T0 + 300_000)]);
    expect(results.map(result => result.data.status).sort()).toEqual(['accepted', 'duplicate']);
    const fresh = new ResponsePolicyService(new MongoResponsePolicyStore(connection), f.authority, f.coverageOwner, undefined, f.clock);
    expect((await fresh.acceptMilestone('east-policy', event, T0 + 300_000)).data.status).toBe('duplicate');
    const model = connection.model<PolicyRecordRow>(RESPONSE_POLICY_MODEL);
    expect(await model.countDocuments({ kind: 'actionable' })).toBe(1);
    const state = (await model.findOne({ kind: 'case' }).lean().exec())!.data as CaseState;
    expect(state.stages.medium.factIds).toEqual(['milestone-2:0']);
    expect(await model.countDocuments({ kind: 'receipt', 'data.status': 'accepted' })).toBe(2);
  });

  it('aborts state plus immutable output on an injected commit-boundary failure and permits exact retry', async () => {
    const f = fixture(true), service = new ResponsePolicyService(store, f.authority, f.coverageOwner, undefined, f.clock);
    await service.savePolicy(policy(), 0, 'admin', 'publish');
    await service.acceptMilestone('east-policy', milestone(), T0);
    await expect(store.transaction('tenant', 'east-policy', async tx => {
      const state = (await tx.activeCases(1))[0];
      state.stages.medium = { at: T0, factIds: ['uncommitted'], lastReminderAt: T0 };
      await tx.put('case', state.id, state);
      await tx.append('actionable', 'uncommitted', { source: 'uncommitted' });
      throw new Error('simulated_process_death_before_commit');
    })).rejects.toThrow('simulated_process_death_before_commit');
    const model = connection.model<PolicyRecordRow>(RESPONSE_POLICY_MODEL);
    expect(await model.countDocuments({ kind: 'actionable' })).toBe(0);
    expect(((await model.findOne({ kind: 'case' }).lean().exec())!.data as CaseState).stages).toEqual({});
    await service.acceptMilestone('east-policy', milestone(2, T0 + 300_000), T0 + 300_000);
    expect(await model.countDocuments({ kind: 'actionable' })).toBe(1);
  });

  it('fences withdrawal against a due reminder with one bounded internal occurrence and no provider send', async () => {
    const f = fixture(), p = policy();
    p.selectors = [{ id: 'obstruction', kind: 'external_alert', sourceId: 'obstruction', domainClass: 'operational', registryIds: ['camera-b'] }];
    p.stages[0] = { ...p.stages[0], condition: { kind: 'occurrence', selectorId: 'obstruction' }, reminderMs: 1_000 };
    const fact = externalFact(); f.external.set(fact.id, fact);
    const service = new ResponsePolicyService(store, f.authority, undefined, undefined, f.clock);
    await service.savePolicy(p, 0, 'admin', 'publish');
    await service.consumeExternalFact('tenant', p.policyId, fact.id, T0);
    await Promise.all([service.runDue('tenant', p.policyId, T0 + 180_001), service.withdraw('tenant', p.policyId, 'admin', 1)]);
    expect((await service.runDue('tenant', p.policyId, T0 + 200_000)).reason).toBe('policy_disabled');
    const rows = await connection.model<PolicyRecordRow>(RESPONSE_POLICY_MODEL).find({ kind: 'actionable' }).lean().exec();
    expect(rows.length).toBeLessThanOrEqual(2);
    for (const row of rows) expect(await service.currentActionable('tenant', p.policyId, (row.data as ActionableFact).id, T0 + 200_000)).toBeNull();
  });

  it('persists withdrawal across republish/reconnect and serializes new intake against old due work', async () => {
    const f = fixture(), p = policy();
    p.selectors = [{ id: 'source', kind: 'external_alert', sourceId: 'obstruction', domainClass: 'operational', registryIds: ['camera-b'] }];
    p.stages[0] = { ...p.stages[0], condition: { kind: 'occurrence', selectorId: 'source' }, reminderMs: 1_000 };
    const service = new ResponsePolicyService(store, f.authority, undefined, undefined, f.clock);
    const old = externalFact(); f.external.set(old.id, old);
    await service.savePolicy(p, 0, 'admin', 'publish-1');
    await service.consumeExternalFact('tenant', p.policyId, old.id, T0);
    const model = connection.model<PolicyRecordRow>(RESPONSE_POLICY_MODEL);
    const original = (await model.findOne({ kind: 'case' }).lean().exec())!.data as CaseState;
    const action = (await model.findOne({ kind: 'actionable' }).lean().exec())!.data as ActionableFact;
    f.setClock(T0 + 100);
    await service.withdraw('tenant', p.policyId, 'admin', 1);
    await service.savePolicy({ ...p, revision: 2, state: 'draft' }, 1, 'admin', 'draft');
    await service.savePolicy({ ...p, revision: 3 }, 2, 'admin', 'publish-3');
    const recovered = new ResponsePolicyService(new MongoResponsePolicyStore(connection), f.authority, undefined, undefined, f.clock);
    const fresh = externalFact({ id: 'fresh', episodeId: 'fresh-episode', incidentId: 'fresh-incident',
      openingSourceId: 'fresh-opening', firstSeenAt: T0 + 1_100, occurredAt: T0 + 1_100 });
    f.external.set(fresh.id, fresh);
    await Promise.all([recovered.runDue('tenant', p.policyId, T0 + 1_000), recovered.consumeExternalFact('tenant', p.policyId, fresh.id, T0 + 1_100)]);
    const states = (await model.find({ kind: 'case' }).lean().exec()).map(row => row.data as CaseState);
    expect(states).toHaveLength(2);
    expect(states.find(state => state.id === original.id)).toMatchObject({ status: 'withdrawn', stages: original.stages });
    expect(states.find(state => state.id === original.id)!.dueAt).toBeUndefined();
    expect(states.find(state => state.id !== original.id)!.revision).toBe(3);
    expect((await model.findOne({ kind: 'head' }).lean().exec())!.data as Head).toMatchObject({ enabled: true, withdrawnThroughRevision: 1 });
    expect(await model.countDocuments({ kind: 'actionable', 'data.policyRevision': 1 })).toBe(1);
    expect(await model.countDocuments({ kind: 'actionable', 'data.policyRevision': 3 })).toBe(1);
    expect(await recovered.currentActionable('tenant', p.policyId, action.id, T0 + 1_100)).toBeNull();
  });

  it('retains occurrence-to-case ownership after resolve, newer cases and receiver reconnect', async () => {
    const f = fixture(), p = policy();
    p.selectors = [{ id: 'source', kind: 'external_alert', sourceId: 'obstruction', domainClass: 'operational', registryIds: ['camera-b'] }];
    p.stages[0].condition = { kind: 'occurrence', selectorId: 'source' };
    const service = new ResponsePolicyService(store, f.authority, undefined, undefined, f.clock);
    await service.savePolicy(p, 0, 'admin', 'publish');
    const originals: PolicyFact[] = [];
    for (let index = 0; index < 3; index++) {
      const fact = externalFact({ id: `source-${index}`, episodeId: `episode-${index}`, incidentId: `incident-${index}`,
        openingSourceId: `opening-${index}`, firstSeenAt: T0 + index * 1_000, occurredAt: T0 + index * 1_000 });
      originals.push(fact); f.external.set(fact.id, fact);
      await service.consumeExternalFact('tenant', p.policyId, fact.id, fact.occurredAt);
      if (index < 2) {
        const current = (await connection.model<PolicyRecordRow>(RESPONSE_POLICY_MODEL).findOne({ kind: 'case', 'data.status': 'active' }).lean().exec())!.data as CaseState;
        await service.humanAction('tenant', p.policyId, current.id, 'admin', 'resolve', current.version, `resolve-${index}`, fact.occurredAt + 100);
      }
    }
    const recovered = new ResponsePolicyService(new MongoResponsePolicyStore(connection), f.authority, undefined, undefined, f.clock);
    for (let index = 0; index < 2; index++) {
      const sample = { ...originals[index], id: `late-new-id-${index}`, occurredAt: T0 + 4_000 + index };
      f.external.set(sample.id, sample);
      expect((await recovered.consumeExternalFact('tenant', p.policyId, sample.id, sample.occurredAt)).status).toBe('accepted');
    }
    const model = connection.model<PolicyRecordRow>(RESPONSE_POLICY_MODEL);
    expect(await model.countDocuments({ kind: 'case' })).toBe(3);
    expect(await model.countDocuments({ kind: 'actionable' })).toBe(3);
    expect(await model.countDocuments({ kind: 'occurrence_disposition' })).toBe(2);
    const owners = (await model.find({ kind: 'occurrence_case' }).lean().exec()).map(row => row.data as OccurrenceCase);
    expect(new Set(owners.map(owner => owner.caseId)).size).toBe(3);
    expect(((await model.findOne({ kind: 'case', 'data.status': 'active' }).lean().exec())!.data as CaseState).facts.map(fact => fact.episodeId)).toEqual(['episode-2']);
  });

  it('rolls the new occurrence association back when current authority fails before commit', async () => {
    const f = fixture(), p = policy();
    p.selectors = [{ id: 'source', kind: 'external_alert', sourceId: 'obstruction', domainClass: 'operational', registryIds: ['camera-b'] }];
    p.stages[0].condition = { kind: 'occurrence', selectorId: 'source' };
    const service = new ResponsePolicyService(store, f.authority, undefined, undefined, f.clock);
    await service.savePolicy(p, 0, 'admin', 'publish');
    const fact = externalFact(); f.external.set(fact.id, fact);
    jest.mocked(f.authority.assertCurrent).mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await expect(service.consumeExternalFact('tenant', p.policyId, fact.id, T0)).rejects.toThrow('authority_changed');
    const model = connection.model<PolicyRecordRow>(RESPONSE_POLICY_MODEL);
    for (const kind of ['case', 'occurrence_case', 'actionable', 'external-receipt']) expect(await model.countDocuments({ kind })).toBe(0);
    jest.mocked(f.authority.assertCurrent).mockResolvedValue(true);
    await service.consumeExternalFact('tenant', p.policyId, fact.id, T0);
    for (const kind of ['case', 'occurrence_case', 'actionable', 'external-receipt']) expect(await model.countDocuments({ kind })).toBe(1);
  });
  it('maintains an indexed timer obligation atomically with every due case write', async () => {
    const f=fixture(),service=new ResponsePolicyService(store,f.authority,undefined,undefined,f.clock),selected=policy();
    selected.stages[0].condition={kind:'occurrence',selectorId:'crowd'};selected.stages[0].reminderMs=1000;
    await service.savePolicy(selected,0,'admin','publish');await service.acceptMilestone(selected.policyId,milestone(),T0);
    const model=connection.model<PolicyRecordRow>(RESPONSE_POLICY_MODEL);
    const cases=await model.find({tenantId:'tenant',policyId:selected.policyId,kind:'case'}).lean().exec();
    expect(cases).toHaveLength(1);const state=cases[0].data as CaseState;
    const scope={tenantId:'tenant',policyId:selected.policyId,kind:'i3.timer-due',key:state.id};
    const first=await model.findOne(scope).lean().exec();
    expect(first?.data).toMatchObject({caseId:state.id,caseVersion:state.version,timerGeneration:state.timerGeneration,attemptGeneration:0,status:'pending',dueAt:state.dueAt,nextAttemptAt:state.dueAt});
    await expect(store.transaction('tenant',selected.policyId,async tx=>{
      await tx.put('case',state.id,{...state,version:state.version+1,timerGeneration:state.timerGeneration+1,dueAt:T0+5000});
      throw new Error('fixture_abort');
    })).rejects.toThrow('fixture_abort');
    expect((await model.findOne(scope).lean().exec())?.data).toEqual(first?.data);
    await store.transaction('tenant',selected.policyId,tx=>tx.put('case',state.id,{...state,version:state.version+1,timerGeneration:state.timerGeneration+1,dueAt:T0+5000}));
    expect((await model.findOne(scope).lean().exec())?.data).toMatchObject({caseVersion:state.version+1,timerGeneration:state.timerGeneration+1,nextAttemptAt:T0+5000});
    await store.transaction('tenant',selected.policyId,tx=>tx.put('case',state.id,{...state,version:state.version+2,timerGeneration:state.timerGeneration+2,status:'closed',dueAt:undefined}));
    const closed=(await model.findOne(scope).lean().exec())?.data as Record<string,unknown>;
    expect(closed.status).toBe('complete');expect(closed.nextAttemptAt).toBeUndefined();
    await expect(store.transaction('tenant',selected.policyId,tx=>tx.put('case',state.id,{...state,tenantId:'foreign'}))).rejects.toThrow('response_policy_case_invalid');
    expect((await model.findOne(scope).lean().exec())?.data).toEqual(closed);
  });

  it('uses the caller session for both owner fences and case obligation writes',async()=>{
    const session=await connection.startSession(),model=connection.model<PolicyRecordRow>(RESPONSE_POLICY_MODEL);
    try{
      await expect(store.inSession('tenant','east-policy',session,async()=>undefined)).rejects.toThrow('response_policy_transaction_required');
      session.startTransaction({readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
      await store.inSession('tenant','east-policy',session,tx=>tx.put('case','case-a',{id:'case-a',tenantId:'tenant',policyId:'east-policy',revision:1,
        status:'active',version:1,timerGeneration:1,dueAt:T0,facts:[],stages:{},registryIds:[],acknowledged:false,locationKey:'location',openedAt:T0,updatedAt:T0}));
      expect(await model.countDocuments({tenantId:'tenant',policyId:'east-policy',kind:'i3.timer-due'}).session(session)).toBe(1);
      await session.abortTransaction();
      expect(await model.countDocuments({tenantId:'tenant',policyId:'east-policy',kind:'i3.timer-due'})).toBe(0);
      expect(await model.countDocuments(policyCatalogFenceScope('tenant'))).toBe(0);
    }finally{if(session.inTransaction())await session.abortTransaction();await session.endSession();}
  });

  it('rejects a stale active native fact at the window boundary while retaining a valid controlled owner lease',async()=>{
    const f=fixture(),selected=policy();selected.windowMs=10000;selected.stages[0].condition={kind:'occurrence',selectorId:'crowd'};selected.stages[0].reminderMs=1000;
    await new ResponsePolicyService(store,f.authority,undefined,undefined,f.clock).savePolicy(selected,0,'admin','publish');
    await new ResponsePolicyService(store,f.authority,undefined,undefined,f.clock).acceptMilestone(selected.policyId,milestone(),T0);
    const model=connection.model<PolicyRecordRow>(RESPONSE_POLICY_MODEL),row=await model.findOne({tenantId:'tenant',policyId:selected.policyId,kind:'case'}).lean().exec();
    const state=row!.data as CaseState,proof=milestoneFacts(milestone(),selected),fact=proof[0].fact,cut=fact.checkpoint!,staleAt=fact.occurredAt+selected.windowMs+1;
    const partial={version:1 as const,purpose:'policy_timer' as const,tenantId:'tenant',operationId:'timer-active-window-fixture',inputHash:'0'.repeat(64),
      policyId:selected.policyId,policyRevision:1,policyHash:policyHash(selected),caseId:state.id,caseVersion:state.version,
      timerGeneration:state.timerGeneration,dueAt:state.dueAt!,attemptGeneration:0,factSnapshotHash:policyHash(state.facts),heads:[{tenantId:'tenant',registryId:'camera-a',ruleId:'crowd-rule',
        episodeId:fact.episodeId,streamGeneration:cut.streamGeneration,decisionThrough:cut.decisionThrough,checkpointId:cut.id,checkpointHash:cut.hash}]};
    const operation:RuleActionableTimerOperationV1={...partial,inputHash:ruleActionableOperationHash(partial)};
    const prepared=new ResponsePolicyService(store,f.authority,undefined,undefined,()=>T0+1000);let validReached=false;
    expect(fact.status).toBe('active');expect(proof[0].validUntil).toBeGreaterThan(staleAt);expect(staleAt).toBeGreaterThan(operation.dueAt);
    await expect(store.transaction('tenant',selected.policyId,async tx=>{await prepared.runPreparedTimerInSession(tx,operation,proof,T0+1000,new Map());validReached=true;throw new Error('fixture_valid_rollback');})).rejects.toThrow('fixture_valid_rollback');
    expect(validReached).toBe(true);expect((await model.findById(row!._id).lean().exec())?.data).toEqual(state);
    jest.mocked(f.authority.assertCurrent).mockClear();
    await expect(store.transaction('tenant',selected.policyId,tx=>prepared.runPreparedTimerInSession(tx,operation,proof,staleAt,new Map()))).rejects.toThrow('response_policy_timer_unavailable');
    expect(f.authority.assertCurrent).not.toHaveBeenCalled();expect((await model.findById(row!._id).lean().exec())?.data).toEqual(state);
    await store.transaction('tenant',selected.policyId,tx=>prepared.runPreparedTimerInSession(tx,operation,proof,T0+1000,new Map()));
    expect(await model.countDocuments({tenantId:'tenant',policyId:selected.policyId,kind:'actionable','data.kind':'reminder'})).toBe(1);
    await expect(store.transaction('tenant',selected.policyId,tx=>prepared.runPreparedTimerInSession(tx,operation,proof,T0+1000,new Map()))).rejects.toThrow('response_policy_timer_unavailable');
  });

  it('evaluates one exact prepared due case without checkpoint or retained-fact RPC inside its transaction',async()=>{
    const f=fixture(),selected=policy();selected.stages[0].condition={kind:'occurrence',selectorId:'crowd'};selected.stages[0].reminderMs=1000;
    await new ResponsePolicyService(store,f.authority,undefined,undefined,f.clock).savePolicy(selected,0,'admin','publish');
    await new ResponsePolicyService(store,f.authority,undefined,undefined,f.clock).acceptMilestone(selected.policyId,milestone(),T0);
    const model=connection.model<PolicyRecordRow>(RESPONSE_POLICY_MODEL),row=await model.findOne({tenantId:'tenant',policyId:selected.policyId,kind:'case'}).lean().exec();
    const state=row!.data as CaseState,proof=milestoneFacts(milestone(),selected),cut=proof[0].fact.checkpoint!;
    const partial={version:1 as const,purpose:'policy_timer' as const,tenantId:'tenant',operationId:'timer-fixture',inputHash:'0'.repeat(64),
      policyId:selected.policyId,policyRevision:1,policyHash:policyHash(selected),caseId:state.id,caseVersion:state.version,
      timerGeneration:state.timerGeneration,dueAt:state.dueAt!,attemptGeneration:0,factSnapshotHash:policyHash(state.facts),heads:[{tenantId:'tenant',registryId:'camera-a',ruleId:'crowd-rule',
        episodeId:proof[0].fact.episodeId,streamGeneration:cut.streamGeneration,decisionThrough:cut.decisionThrough,checkpointId:cut.id,checkpointHash:cut.hash}]};
    const operation:RuleActionableTimerOperationV1={...partial,inputHash:ruleActionableOperationHash(partial)};
    const authority={...f.authority,verifyRetainedFact:async()=>{throw new Error('unexpected_owner_rpc');}};
    const prepared=new ResponsePolicyService(store,authority,undefined,undefined,()=>T0+1000);
    await expect(store.transaction('tenant',selected.policyId,tx=>prepared.runPreparedTimerInSession(tx,operation,proof,T0+selected.freshnessMs+1)))
      .rejects.toThrow('response_policy_timer_unavailable');
    expect((await model.findOne({tenantId:'tenant',policyId:selected.policyId,kind:'case',key:state.id}).lean().exec())?.data).toEqual(state);
    const session=await connection.startSession();try{
      await session.withTransaction(async()=>store.inSession('tenant',selected.policyId,session,tx=>prepared.runPreparedTimerInSession(tx,operation,proof,T0+1000)));
    }finally{await session.endSession();}
    const reminder=await model.findOne({tenantId:'tenant',policyId:selected.policyId,kind:'actionable','data.kind':'reminder'}).lean().exec();
    expect((reminder?.data as ActionableFact).occurredAt).toBe(T0+1000);
    await expect(store.transaction('tenant',selected.policyId,tx=>prepared.runPreparedTimerInSession(tx,operation,proof,T0+1000))).rejects.toThrow('response_policy_timer_unavailable');
  });

});
