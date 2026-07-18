import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';

test('Topology exposes no Legal, Policy Audit, or identity compatibility commands', () => {
  const result = spawnSync(
    process.execPath,
    ['tools/architecture/check-topology-owner-boundary.mjs'],
    {
      encoding: 'utf8',
    },
  );
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /Topology owner boundary check passed/);
});
