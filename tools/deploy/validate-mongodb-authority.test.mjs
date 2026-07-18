import assert from 'node:assert/strict';
import test from 'node:test';

import { validateMongoAuthority } from './validate-mongodb-authority.mjs';

test('production Mongo authority is least-privilege and two-phase', () => {
  const result = validateMongoAuthority();

  assert.equal(result.ok, true);
  assert.equal(result.project, 'vevyiz-tenants');
  assert.equal(result.mongoServiceAuthorities, 14);
  assert.deepEqual(result.phasesValidated, ['bootstrap', 'enforced']);
});
