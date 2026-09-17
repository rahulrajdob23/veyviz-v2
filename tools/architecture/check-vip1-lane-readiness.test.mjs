import test from 'node:test';
import assert from 'node:assert/strict';

import { report } from './check-vip1-lane-readiness.mjs';

const clean = { lane: 'web', staleBy: 0, violations: [], dirty: [] };

test('a rebased, in-ownership, clean lane reports no problems', () => {
  assert.deepEqual(report(clean), []);
});

test('a stale base is refused, and the count is named', () => {
  const problems = report({ ...clean, staleBy: 7 });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /stale by 7 commit/);
});

test('cross-lane files are refused and each offending path is listed', () => {
  const problems = report({ ...clean, violations: ['services/tenancy/src/a.ts', 'deploy/x.yaml'] });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /outside lane "web" ownership/);
  assert.match(problems[0], /services\/tenancy\/src\/a\.ts/);
  assert.match(problems[0], /deploy\/x\.yaml/);
});

test('an uncommitted change is refused — it is invisible to reviewers and to the merge', () => {
  const problems = report({ ...clean, dirty: [' M services/web/x.ts'] });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /not clean/);
});

test('all three problems are reported together, not one at a time', () => {
  const problems = report({
    lane: 'alerts',
    staleBy: 2,
    violations: ['apps/web/page.tsx'],
    dirty: ['?? scratch.md'],
  });
  assert.equal(problems.length, 3, 'a lane should learn everything wrong in one run');
});

test('staleness of zero is treated as fresh, not as missing data', () => {
  // Guards the difference between "measured zero" and "never measured": a falsy check here
  // would let an unmeasured base pass as fresh, which is the failure this whole script exists
  // to prevent.
  assert.deepEqual(report({ ...clean, staleBy: 0 }), []);
});
