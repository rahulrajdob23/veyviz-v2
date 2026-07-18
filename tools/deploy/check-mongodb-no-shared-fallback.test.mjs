import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';

test('all Mongo owners reject generic production fallback', () => {
  const result = spawnSync(
    process.execPath,
    ['tools/deploy/check-mongodb-no-shared-fallback.mjs'],
    {
      encoding: 'utf8',
    },
  );
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /13 owners fail closed/);
});
