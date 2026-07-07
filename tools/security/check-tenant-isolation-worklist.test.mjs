import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { validateWorklist } from './check-tenant-isolation-worklist.mjs';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');
const currentWorklist = readFileSync(
  path.join(repoRoot, 'artifacts/tenant-isolation-audit-20260624-071102/WORKLIST.md'),
  'utf8',
);

test('current tenant isolation worklist has complete numbered closure coverage', () => {
  const result = validateWorklist(currentWorklist);

  assert.deepEqual(result.errors, []);
  assert.equal(result.rows.length, 26);
  assert.deepEqual(
    result.rows.map((row) => row.id),
    Array.from({ length: 26 }, (_, index) => `TI-${String(index + 1).padStart(3, '0')}`),
  );
});

test('worklist validation rejects missing or non-contiguous IDs', () => {
  const incompleteWorklist = currentWorklist.replace(/\n\| TI-026 \|[^\n]+/, '');
  const result = validateWorklist(incompleteWorklist);

  assert.match(result.errors.join('\n'), /expected 26 rows/i);
  assert.match(result.errors.join('\n'), /missing TI-026/i);
});

test('worklist validation rejects out-of-order IDs', () => {
  const ti001 = currentWorklist.match(/\| TI-001 \|[^\n]+/)?.[0];
  const ti002 = currentWorklist.match(/\| TI-002 \|[^\n]+/)?.[0];
  assert.ok(ti001);
  assert.ok(ti002);

  const outOfOrderWorklist = currentWorklist
    .replace(ti001, '__TI001__')
    .replace(ti002, ti001)
    .replace('__TI001__', ti002);
  const result = validateWorklist(outOfOrderWorklist);

  assert.match(result.errors.join('\n'), /TI-001 must appear at row 1/i);
});

test('worklist validation rejects unexplained deferred rows', () => {
  const vagueDeferredWorklist = currentWorklist.replace(
    /\| TI-025 \|([^\n]+)\| DEFERRED:[^\n]+\|/,
    '| TI-025 |$1| DEFERRED: until later. |',
  );
  const result = validateWorklist(vagueDeferredWorklist);

  assert.match(result.errors.join('\n'), /TI-025/i);
  assert.match(result.errors.join('\n'), /deferred status must name a concrete blocker/i);
});

test('worklist validation rejects extra cells that hide deferred evidence after a passing status', () => {
  const deceptiveWorklist = currentWorklist.replace(
    /\| TI-025 \|([^\n]+)\| DEFERRED:[^\n]+\|/,
    '| TI-025 |$1| PASS | DEFERRED: Docker missing. |',
  );
  const result = validateWorklist(deceptiveWorklist);

  assert.match(result.errors.join('\n'), /TI-025/i);
  assert.match(result.errors.join('\n'), /exactly 5 table cells/i);
});

test('worklist validation rejects closure rules without strict, load, UAT, and deferred criteria', () => {
  const weakClosureWorklist = currentWorklist.replace(
    /## Closure Rule[\s\S]+$/,
    '## Closure Rule\n\nDo not call the tenant-isolation goal complete until it looks good.\n',
  );
  const result = validateWorklist(weakClosureWorklist);

  assert.match(result.errors.join('\n'), /Closure Rule/i);
  assert.match(result.errors.join('\n'), /strict/i);
  assert.match(result.errors.join('\n'), /load/i);
  assert.match(result.errors.join('\n'), /UAT/i);
  assert.match(result.errors.join('\n'), /DEFERRED/i);
});

test('worklist validation rejects keyword-only closure rules without actual closure conditions', () => {
  const keywordOnlyClosureWorklist = currentWorklist.replace(
    /## Closure Rule[\s\S]+$/,
    [
      '## Closure Rule',
      '',
      'Do not call the tenant-isolation goal complete until someone mentions PARTIAL and DEFERRED rows, strict gate, load, and UAT.',
      '',
    ].join('\n'),
  );
  const result = validateWorklist(keywordOnlyClosureWorklist);

  assert.match(
    result.errors.join('\n'),
    /partial\/deferred rows must be closed or approved exception/i,
  );
  assert.match(result.errors.join('\n'), /strict gate must pass/i);
  assert.match(result.errors.join('\n'), /load-test/i);
  assert.match(result.errors.join('\n'), /operational tenant product UAT/i);
});

test('worklist validation requires trusted ingest edge proof in TI-006', () => {
  const weakenedWorklist = currentWorklist.replace(
    /`x-veyviz-ingest-edge-proof`/g,
    '`removed-edge-proof`',
  );
  const result = validateWorklist(weakenedWorklist);

  assert.match(result.errors.join('\n'), /TI-006/i);
  assert.match(result.errors.join('\n'), /x-veyviz-ingest-edge-proof/i);
});
