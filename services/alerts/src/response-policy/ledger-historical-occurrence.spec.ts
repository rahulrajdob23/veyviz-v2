import { PolicyFactSchema, policyHash, type CaseState } from './response-policy.contract';
import { evaluateResponsePolicy, verifiedPolicyCoverage } from './response-policy-evaluator';
import { coverageProof, externalFact, policy, T0 } from './response-policy.test-fixtures';
const fact = () => ({ ...externalFact(), kind: 'ledger_overdue' as const, status: 'observed_occurrence' as const,
  taskPolicyRevision: 'r1', taskCycleId: 'cycle', firstSeenAt: T0, occurredAt: T0, clockVerified: true, clockErrorMs: 1,
  historicalOccurrence: { receiptKey: 'receipt', receiptHash: 'a'.repeat(64), deadlineAt: T0 - 1000, taskVersion: 3 } });
function state(value: ReturnType<typeof fact>): CaseState { return { id: 'case', tenantId: 'tenant', policyId: 'east-policy', revision: 1,
  locationKey: 'east', openedAt: T0, updatedAt: T0, status: 'active', version: 0, facts: [value], registryIds: [value.registryId],
  stages: {}, acknowledged: false, timerGeneration: 0 }; }
it('admits a bounded historical point only with its immutable owner receipt and no invented closure', () => {
  const value = fact(); expect(PolicyFactSchema.safeParse(value).success).toBe(true);
  for (const bad of [{ ...value, clockVerified: false }, { ...value, historicalOccurrence: undefined },
    { ...value, kind: 'external_alert' }, { ...value, closedAt: T0 }, { ...value, occurredAt: T0 + 1 }])
    expect(PolicyFactSchema.safeParse(bad).success).toBe(false);
});
it('does not turn a point occurrence into continuous duration', () => {
  const value = fact(), p = policy(); p.selectors = [{ id: 'miss', kind: 'ledger_overdue', sourceId: value.sourceId,
    domainClass: value.domainClass, registryIds: [value.registryId] }];
  p.stages[0].condition = { kind: 'duration', selectorId: 'miss', minimumMs: 1000 };
  expect(evaluateResponsePolicy(p, state(value), T0 + 1000).decisions).toEqual([]);
});

it('rejects even an otherwise matching synthetic native coverage proof for a point', () => {
  const value = { ...fact(), ruleRevisionId: 'revision', predicateIndex: 0, predicateTrue: true,
    checkpoint: { id: 'checkpoint', hash: 'hash', streamGeneration: 1, decisionThrough: 1, runGeneration: 1 } };
  expect(verifiedPolicyCoverage(policy(), value, coverageProof(value, T0), T0)).toBe(false);
});

it('requires privately supplied current parent roots for independent corroboration', () => {
  const point=fact(), other=externalFact({id:'other',sourceId:'other',registryId:'camera-a',roots:['new-shared-root']}),p=policy();
  p.selectors=[{id:'miss',kind:'ledger_overdue',sourceId:point.sourceId,domainClass:point.domainClass,registryIds:[point.registryId]},
    {id:'other',kind:'external_alert',sourceId:'other',domainClass:other.domainClass,registryIds:['camera-a']}];
  p.stages[0].condition={kind:'corroboration',selectorIds:['miss','other'],ordered:false,independent:true,withinMs:10000};
  const both={...state(point),facts:[point,other],registryIds:[point.registryId,other.registryId]};
  const proof={factId:point.id,factHash:policyHash(point),originalParentId:'parent-n',originalParentHash:'a'.repeat(64),currentParentId:'parent-n1',currentParentHash:'b'.repeat(64),roots:[...point.roots,'new-shared-root']};
  expect(evaluateResponsePolicy(p,both,T0+1).decisions).toEqual([]);
  expect(evaluateResponsePolicy(p,both,T0+1,new Map(),new Map([[point.id,proof]])).decisions).toEqual([]);
  expect(evaluateResponsePolicy(p,{...both,facts:[point,{...other,roots:['truly-separate']}]},T0+1,new Map(),new Map([[point.id,proof]])).decisions).toHaveLength(1);
  expect(evaluateResponsePolicy(p,both,T0+1,new Map(),new Map([[point.id,{...proof,factHash:'c'.repeat(64)}]])).decisions).toEqual([]);
});
