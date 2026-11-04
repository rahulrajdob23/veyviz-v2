// Cloud Build disposable replica fixture only. A missing URI is a skip, never owner proof.
import { randomUUID } from 'node:crypto';
import { createConnection, type Connection } from 'mongoose';
import { ActionableFact, CaseState, Head, OccurrenceCase, PolicyFact } from './response-policy.contract';
import { MongoResponsePolicyCatalog, MongoResponsePolicyStore, RESPONSE_POLICY_MODEL, ResponsePolicyRecordSchema, policyCatalogFenceScope } from './response-policy.store';
import { ResponsePolicyService } from './response-policy.service';
import { T0, externalFact, fixture, milestone, policy } from './response-policy.test-fixtures';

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
});
