import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { validateEvidencePackMarkdown } from './validate-execute-readiness-evidence.mjs';
import { EXECUTE_LANE_BLOCKERS } from './validate-phase3-readiness.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const validatorPath = path.join(repoRoot, 'tools', 'gke', 'validate-execute-readiness-evidence.mjs');

test('plan mode validates evidence pack and reports all readiness blockers', () => {
  const result = runValidator('--mode', 'plan');

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /BLOCKED execute-readiness evidence/);
  assert.match(result.stdout, /mode: plan; checked: \d+; skipped: \d+; blocked: \d+/);
  assert.match(result.stdout, /PASS: evidence pack exists/);
  assert.match(result.stdout, /PASS: all 12 readiness blockers represented/);
  for (const blocker of EXECUTE_LANE_BLOCKERS) {
    assert.match(result.stdout, new RegExp(`BLOCKED: ${escapeRegExp(blocker.name)}`));
  }
});

test('execute mode is refused in this lane', () => {
  const result = runValidator('--mode', 'execute');

  assert.equal(result.status, 1);
  assert.match(result.stderr, /Lane 9 refuses --mode execute/);
});

test('mode is required', () => {
  const result = runValidator();

  assert.equal(result.status, 1);
  assert.match(result.stderr, /mode must be plan for this lane/);
});

test('evidence validator fails when a blocked lane is missing required fields', () => {
  const markdown = [
    '# Test',
    '',
    '| Blocked lane | Required operator inputs | Required approvals | Plan-mode command generator | Later execute command category | Evidence artifact path | Rollback/safety check | PASS/FAIL gate before proceeding |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    '| real image push | operator input file | release owner approval | node tools/gke/generate-image-publish-commands.mjs <operator-inputs.yaml> --mode plan | image publish | artifacts/gke-execute-readiness/<YYYY-MM-DD>/image-push.md | rollback owner named | PASS only with evidence |',
  ].join('\\n');

  const result = validateEvidencePackMarkdown(markdown);

  assert.equal(result.ok, false);
  assert.match(result.issues.join('\\n'), /missing evidence row for real SBOM\/provenance\/signing/);
});

test('plan output avoids live values and production-ready claims', () => {
  const result = runValidator('--mode', 'plan');

  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /mongodb(?:\+srv)?:\/\//i);
  assert.doesNotMatch(result.stdout, /redis:\/\//i);
  assert.doesNotMatch(result.stdout, /postgres(?:ql)?:\/\//i);
  assert.doesNotMatch(result.stdout, /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.iam\.gserviceaccount\.com/);
  assert.doesNotMatch(result.stdout, /production ready|enterprise ready/i);
});

function runValidator(...args) {
  return spawnSync(process.execPath, [validatorPath, ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 1024 * 1024 * 10,
  });
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
