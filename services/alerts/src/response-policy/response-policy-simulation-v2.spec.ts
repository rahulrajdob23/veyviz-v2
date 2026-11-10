import { fixture, policy, T0 } from './response-policy.test-fixtures';
import { makeSimulationContext } from './response-policy-simulation-v2';
import type { ResponsePolicyV2 } from '@veyviz/contracts/dist/response-policy-v2';

const makePolicy = (): ResponsePolicyV2 => {
  const { windowMs: _window, ...base } = policy();
  void _window;
  return { ...base, schemaVersion: 'responsePolicyV2', effectiveFrom: T0 - 1, allowedLatenessMs: 0,
    selectors: ['alpha', 'beta'].map((sourceId, i) => ({ id: i ? 'b' : 'a', kind: 'alert_type' as const, sourceId, sourceRevision: 'a'.repeat(64), domainClass: 'operational' as const, registryIds: ['camera-a'] })),
    stages: [{ id: 'stage', severity: 'medium', requires: [], routeRefs: [], condition: { kind: 'expression', version: 2,
      root: { kind: 'absence', triggerSelectorId: 'a', missingSelectorId: 'b', timing: { kind: 'within', durationMs: 5000 } } } }], clear: 'manual' };
};
const sample = { version: 'responsePolicySimulationV2', samples: [{ id: 'a1', selectorId: 'a', registryId: 'camera-a', onsetMs: T0, kind: 'point' }], coverage: [], ordering: [] };

it('simulates pending, uncovered and covered deadline without operational writes', async () => {
  const f = fixture(), p = makePolicy();
  const pending = await f.service.preview(p, [], T0 + 1000, sample);
  expect(pending.reasons[0].code).toBe('absence_pending'); expect(pending.externalEffects).toBe(0);
  const unknown = await f.service.preview(p, [], T0 + 10000, sample);
  expect(unknown.reasons[0].code).toBe('negative_completeness_unavailable');
  const answered = { ...sample, samples: [...sample.samples, { id: 'b1', selectorId: 'b', registryId: 'camera-a', onsetMs: T0 + 2000, kind: 'point' }] };
  const response = await f.service.preview(p, [], T0 + 10000, answered);
  expect(response.reasons[0].code).toBe('absence_prevented'); expect(response.decisions).toHaveLength(0);
  const covered = { ...sample, coverage: [{ selectorId: 'b', registryId: 'camera-a', lowerMs: T0, upperMs: T0 + 10000 }] };
  const matched = await f.service.preview(p, [], T0 + 10000, covered);
  expect(matched.decisions).toHaveLength(1); expect(matched.decisions[0].hypothetical).toBe(true);
  expect(f.store.values('case')).toHaveLength(0); expect(f.store.values('actionable')).toHaveLength(0);
});
it('rejects foreign cameras, forged source fields and real V2 facts', async () => {
  const p = makePolicy(), f = fixture();
  expect(() => makeSimulationContext(p, { ...sample, samples: [{ ...sample.samples[0], registryId: 'foreign' }] }, T0 + 1000)).toThrow();
  expect(() => makeSimulationContext(p, { ...sample, samples: [{ ...sample.samples[0], sourceId: 'forged' }] }, T0 + 1000)).toThrow();
  await expect(f.service.preview(p, [{}], T0 + 1000, sample)).rejects.toThrow('response_policy_v2_preview_facts_unavailable');
});
it('requires current policy authorization before accepting a simulation', async () => {
  const f = fixture(), p = makePolicy();
  f.authority.authorizePolicyV2 = jest.fn(async () => false);
  await expect(f.service.previewForActor('viewer', p, [], T0 + 1000, sample)).rejects.toThrow('response_policy_denied');
  expect(f.store.values('case')).toHaveLength(0); expect(f.store.values('actionable')).toHaveLength(0);
});
it('rejects opposing or cyclic assumptions and unsupported source, camera, state and chronology', () => {
  const p = makePolicy();
  const point = (id: string) => ({ id, selectorId: 'a', registryId: 'camera-a', onsetMs: T0, kind: 'point' });
  const samples = [point('one'), point('two'), point('three')];
  const make = (ordering: Array<{beforeId: string; afterId: string}>, selected = samples) => ({ ...sample, samples: selected, ordering });
  const edge = (beforeId: string, afterId: string) => ({ beforeId, afterId });
  expect(() => makeSimulationContext(p, make([edge('one','two'),edge('two','one')]), T0 + 1)).toThrow('simulation_order_cycle');
  expect(() => makeSimulationContext(p, make([edge('one','two'),edge('two','three'),edge('three','one')]), T0 + 1)).toThrow('simulation_order_cycle');
  expect(() => makeSimulationContext(p, make([edge('two','one')], [point('one'), { ...point('two'), onsetMs: T0 + 1 }]), T0 + 2)).toThrow('simulation_order_unsupported');
  expect(() => makeSimulationContext(p, make([edge('one','two')], [point('one'), { ...point('two'), selectorId: 'b' }]), T0 + 1)).toThrow('simulation_order_unsupported');
  expect(() => makeSimulationContext(p, make([edge('one','two')], [point('one'), { ...point('two'), kind: 'state' }]), T0 + 1)).toThrow('simulation_order_unsupported');
  const otherCamera = { ...p, selectors: p.selectors.map(selector => ({ ...selector, registryIds: ['camera-a', 'camera-b'] })) };
  expect(() => makeSimulationContext(otherCamera, make([edge('one','two')], [point('one'), { ...point('two'), registryId: 'camera-b' }]), T0 + 1)).toThrow('simulation_order_unsupported');
});
it('uses a supported same-source equal-time ordering only in its specified direction', async () => {
  const p = makePolicy();
  p.stages[0].condition.root = { kind:'sequence', timing:{kind:'unrestricted'}, children:[{kind:'occurrence',selectorId:'a'},{kind:'occurrence',selectorId:'a'}] };
  const point = (id: string) => ({ id, selectorId: 'a', registryId: 'camera-a', onsetMs: T0, kind: 'point' });
  const input = { ...sample, samples:[point('one'),point('two')], ordering:[{beforeId:'one',afterId:'two'}] };
  const f = fixture(), forward = await f.service.preview(p, [], T0 + 1, input);
  expect(forward.decisions[0].factIds).toEqual(['one','two']);
  const reverse = await f.service.preview(p, [], T0 + 1, { ...input, ordering:[{beforeId:'two',afterId:'one'}] });
  expect(reverse.decisions[0].factIds).toEqual(['two','one']);
});
