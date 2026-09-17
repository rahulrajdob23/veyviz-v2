import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

// Contract request l4-1 §2, review finding P1-2. The other contract gates read source as strings;
// this one runs the type checker, because the thing being proven — that a serialized `Date`
// (i.e. a `string`) is assignable to the contract's readiness gate `at`, and a `Date` is not — is
// only visible to tsc. It compiles a committed positive fixture and a generated negative one.

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const require = createRequire(import.meta.url);
const tscJs = require.resolve('typescript/lib/tsc.js');
const positiveFixture = path.join(here, 'ai-integration-serialized-shape.assert.ts');
const contractsSource = path
  .join(repoRoot, 'libs/contracts/src/tenancy-commands')
  .replace(/\\/g, '/');

const BASE_OPTIONS = {
  strict: true,
  noEmit: true,
  skipLibCheck: true,
  target: 'ES2020',
  module: 'commonjs',
  moduleResolution: 'node',
  // No ambient @types (this repo has @types/node installed); the fixture needs none, and pinning
  // it keeps the check deterministic across machines.
  types: [],
};

function typecheck(files) {
  const dir = mkdtempSync(path.join(tmpdir(), 'l0-aiassert-'));
  try {
    const tsconfigPath = path.join(dir, 'tsconfig.json');
    writeFileSync(tsconfigPath, JSON.stringify({ compilerOptions: BASE_OPTIONS, files }, null, 2));
    const result = spawnSync(process.execPath, [tscJs, '--project', tsconfigPath], {
      encoding: 'utf8',
    });
    return { status: result.status, output: `${result.stdout ?? ''}${result.stderr ?? ''}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('the serialized (Date -> string) AiIntegration shape type-checks against the contract', () => {
  const { status, output } = typecheck([positiveFixture]);
  assert.equal(status, 0, `the serialized-shape fixture must compile clean:\n${output}`);
});

test('a Date at the wire boundary does NOT type-check — the compiler is really enforcing string', () => {
  // The built-in mutation proof. If tsc accepted this, the whole positive test above would be
  // meaningless (it would pass no matter what `at` was). A Date gate must fail to compile.
  const dir = mkdtempSync(path.join(tmpdir(), 'l0-aiassert-neg-'));
  try {
    const badFixture = path.join(dir, 'bad.ts');
    writeFileSync(
      badFixture,
      [
        `import type { AiIntegrationReadinessGate } from '${contractsSource}';`,
        'const badGate: AiIntegrationReadinessGate = {',
        "  stage: 'IDENTITY_ISSUED',",
        "  outcome: 'PENDING',",
        '  at: new Date(),',
        '};',
        'void badGate;',
        '',
      ].join('\n'),
    );
    const { status, output } = typecheck([badFixture]);
    assert.notEqual(status, 0, 'a Date `at` must be a type error against the ISO-string contract');
    assert.match(
      output,
      /not assignable|Date/,
      `expected a Date-not-assignable-to-string error, got:\n${output}`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
