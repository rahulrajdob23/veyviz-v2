import assert from 'node:assert/strict';
import test from 'node:test';
import { AUTHORIZED_BRANCH, validateBuildProvenance } from './check-build-provenance.mjs';

const head = 'a'.repeat(40);

test('accepts the exact immutable trigger commit on the sole release branch', () => {
  const result = validateBuildProvenance({
    head,
    expectedCommit: head,
    expectedBranch: AUTHORIZED_BRANCH,
  });
  assert.deepEqual(result.failures, []);
});

test('rejects a different checkout, abbreviated SHA, or unauthorized branch', () => {
  assert.match(
    validateBuildProvenance({ head, expectedCommit: 'b'.repeat(40) }).failures.join(' '),
    /does not match/u,
  );
  assert.match(validateBuildProvenance({ head: 'abc1234' }).failures.join(' '), /full immutable/u);
  assert.match(
    validateBuildProvenance({ head, expectedBranch: 'main' }).failures.join(' '),
    /must be codex\/mobile-release-closure-integration-v1/u,
  );
});
