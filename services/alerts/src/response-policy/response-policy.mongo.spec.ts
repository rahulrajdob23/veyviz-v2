// Cloud Build disposable replica fixture only. A missing URI is a skip, never owner proof.
import { randomUUID } from 'node:crypto';
import { createConnection, type Connection } from 'mongoose';
import { ActionableFact, CaseState } from './response-policy.contract';
import { MongoResponsePolicyStore, RESPONSE_POLICY_MODEL, ResponsePolicyRecordSchema } from './response-policy.store';
import { ResponsePolicyService } from './response-policy.service';
import { T0, externalFact, fixture, milestone, policy } from './response-policy.test-fixtures';

const uri = process.env.ALERTS_INTEGRATION_MONGO_URI;
(uri ? describe : describe.skip)('I3 policy owner transactions — real disposable Mongo', () => {
  let connection: Connection;
  let store: MongoResponsePolicyStore;
  beforeAll(async () => {
    connection = await createConnection(uri!, { dbName: `i3_policy_${randomUUID().replace(/-/g, '')}` }).asPromise();
    await connection.model(RESPONSE_POLICY_MODEL, ResponsePolicyRecordSchema).init();
    store = new MongoResponsePolicyStore(connection);
  });
  afterAll(async () => { if (connection) { await connection.dropDatabase(); await connection.close(); } });
  beforeEach(async () => { await connection.model(RESPONSE_POLICY_MODEL).deleteMany({}).exec(); });

  it('serializes two publishers at the same revision and stores one immutable revision/receipt', async () => {
    const f = fixture(), service = new ResponsePolicyService(store, f.authority, undefined, undefined, f.clock);
    const results = await Promise.allSettled([
      service.savePolicy(policy(), 0, 'admin-a', 'publish-a'),
      service.savePolicy({ ...policy(), stages: [{ ...policy().stages[0], severity: 'high' }] }, 0, 'admin-b', 'publish-b'),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(await connection.model(RESPONSE_POLICY_MODEL).countDocuments({ kind: 'revision' })).toBe(1);
    expect(await connection.model(RESPONSE_POLICY_MODEL).countDocuments({ kind: 'command' })).toBe(1);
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
    const model = connection.model(RESPONSE_POLICY_MODEL);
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
    const model = connection.model(RESPONSE_POLICY_MODEL);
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
    const rows = await connection.model(RESPONSE_POLICY_MODEL).find({ kind: 'actionable' }).lean().exec();
    expect(rows.length).toBeLessThanOrEqual(2);
    for (const row of rows) expect(await service.currentActionable('tenant', p.policyId, (row.data as ActionableFact).id, T0 + 200_000)).toBeNull();
  });
});
