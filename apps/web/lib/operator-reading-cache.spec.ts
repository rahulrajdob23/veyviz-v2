import {
  activateOperatorReadingScope, clearOperatorReadingSnapshots, operatorReadingEpoch, operatorReadingPolicy,
  readOperatorSnapshot, removeOperatorSnapshot, writeOperatorSnapshot,
} from './operator-reading-cache';
import type { EffectiveAccessSummary } from './access-control';

describe('authorized navigation snapshots', () => {
  beforeEach(() => { clearOperatorReadingSnapshots(); activateOperatorReadingScope('tenant:actor:session', 'policy-a'); });
  const write = (key: string, value: unknown, epoch = operatorReadingEpoch()) =>
    writeOperatorSnapshot('tenant:actor:session', 'policy-a', key, value, epoch);

  it('keeps an original zero and timestamp without manufacturing freshness', () => {
    const saved = { value: 0, observedAt: '2026-10-30T00:00:00Z', quality: { state: 'stale' } };
    write('site-a:day', saved);
    expect(readOperatorSnapshot('tenant:actor:session', 'policy-a', 'site-a:day')).toBe(saved);
    expect(readOperatorSnapshot('tenant:actor:session', 'policy-a', 'site-b:day')).toBeNull();
  });

  it.each(['other-tenant:actor:session', 'tenant:other-actor:session', 'tenant:actor:other-session', null])('clears snapshots for scope %s and fences late writes', (scope) => {
    const oldEpoch = operatorReadingEpoch(); write('site-a', 3);
    activateOperatorReadingScope(scope, 'policy-a');
    write('site-a', 4, oldEpoch);
    activateOperatorReadingScope('tenant:actor:session', 'policy-a');
    expect(readOperatorSnapshot('tenant:actor:session', 'policy-a', 'site-a')).toBeNull();
  });

  it('evicts the former access policy so returning to it cannot revive protected data', () => {
    write('site-a', 3); const oldEpoch = operatorReadingEpoch();
    activateOperatorReadingScope('tenant:actor:session', 'policy-b');
    activateOperatorReadingScope('tenant:actor:session', 'policy-a');
    write('site-a', 4, oldEpoch);
    expect(readOperatorSnapshot('tenant:actor:session', 'policy-a', 'site-a')).toBeNull();
  });

  it('bounds stored selections and removes denied selections', () => {
    for (let index = 0; index < 33; index++) write(`site-${index}`, index);
    expect(readOperatorSnapshot('tenant:actor:session', 'policy-a', 'site-0')).toBeNull();
    expect(readOperatorSnapshot('tenant:actor:session', 'policy-a', 'site-32')).toBe(32);
    removeOperatorSnapshot('site-32');
    expect(readOperatorSnapshot('tenant:actor:session', 'policy-a', 'site-32')).toBeNull();
  });

  it('uses semantic permission sets and includes site capability configuration', () => {
    const access: EffectiveAccessSummary = { tenant: { realm: 'demo', displayName: 'Demo' }, principalType: 'user',
      principalIds: ['actor'], roles: ['viewer'], permissions: ['analytics.history.read', 'analytics.perimeters.read'] };
    expect(operatorReadingPolicy(access)).toBe(operatorReadingPolicy({ ...access, permissions: [...access.permissions].reverse() }));
    expect(operatorReadingPolicy(access)).not.toBe(operatorReadingPolicy({ ...access,
      runtimeCapabilities: { dashboardStatsSiteId: 'other-site' } }));
  });
});
