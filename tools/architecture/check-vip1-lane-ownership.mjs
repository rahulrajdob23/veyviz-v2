#!/usr/bin/env node
/**
 * VIP1 lane-file-ownership validator (Veyviz Intelligence Program, Pack 00).
 *
 * Refuses a lane's changes when they touch a path outside its exclusive ownership, per
 * `docs/platform/veyviz-intelligence-program/Veyviz_Intelligence_Architecture_and_Execution_Packs.md`
 * section 13.3. That table is the one authority for who owns what; it is encoded as data below
 * and nowhere else, so a future lane addition or boundary change only ever needs one edit.
 *
 * Usage:
 *   node tools/architecture/check-vip1-lane-ownership.mjs --lane <name> [--base <ref>]
 *   node tools/architecture/check-vip1-lane-ownership.mjs --lane <name> --files a.ts,b.ts
 *   node tools/architecture/check-vip1-lane-ownership.mjs --lane <name> --files-from list.txt
 *
 * Exit codes: 0 = every changed file is owned by the lane (or globally open); 1 = at least one
 * cross-lane file; 2 = usage error (unknown lane, missing --lane, `git diff` failed).
 */
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Paths every lane may touch regardless of ownership: the program's own planning docs, and the
// repo's changing-task-state directory (context/CURRENT_TASK.md et al).
const OPEN_TO_ALL = ['docs/platform/veyviz-intelligence-program/**', 'context/**'];

// Section 13.3's table, lane by lane. A pattern is either a glob string (supporting `**` and
// `*`, matched against the repo-relative, forward-slash path) or `{ type: 'substring', prefix,
// needle }` for the handful of rows the plan describes by content rather than by a clean
// directory (e.g. "new observation/intelligence contracts under libs/shared/**", "notification
// mobile backend adapters"). needle matching is case-insensitive.
export const LANE_OWNERSHIP = {
  contracts: [
    'libs/contracts/**',
    'libs/data-authority/**',
    { type: 'substring', prefix: 'libs/shared/', needle: 'observation' },
    { type: 'substring', prefix: 'libs/shared/', needle: 'intelligence' },
    '**/*.contract.test.*',
    '**/*.contract.spec.*',
    'docs/adr/**',
    'package.json',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
  ],
  commerce: [
    'services/tenancy/**',
    'services/integration-hub/**',
    'services/api-gateway/src/api/commerce/**',
  ],
  topology: [
    'services/topology/**',
    'services/api-gateway/src/api/topology/**',
    { type: 'substring', prefix: 'services/runtime-config-controller/', needle: 'topology' },
    { type: 'substring', prefix: 'libs/runtime-config/', needle: 'topology' },
  ],
  analytics: ['services/analytics/**', 'services/api-gateway/src/api/analytics/**'],
  alerts: [
    'services/alerts/**',
    'services/api-gateway/src/api/alerts/**',
    'services/api-gateway/src/api/alert-types/**',
    { type: 'substring', prefix: 'services/mobile-experience/', needle: 'notification' },
    { type: 'substring', prefix: 'services/api-gateway/src/api/mobile/', needle: 'notification' },
  ],
  intelligence: ['services/intelligence/**', 'services/api-gateway/src/api/intelligence/**'],
  web: ['apps/web/**'],
  'reports-forensics': [
    'services/reports/**',
    'services/forensics/**',
    'services/api-gateway/src/api/reports/**',
    'services/api-gateway/src/api/forensics/**',
  ],
  deploy: ['deploy/**', 'cloudbuild*.yaml', 'tools/deploy/**', 'tools/k8s/**'],
  // Test/spec files anywhere, plus the repo's certification-artifact convention
  // (artifacts/architecture/**, artifacts/tenant-isolation-audit-*/**, ...). A non-test
  // implementation file belongs to the owning lane, never to certification.
  certification: [{ type: 'testfile' }, 'artifacts/**'],
  // Section 13.3's Integration Steward row, held by the orchestrator: shared module
  // registration, the gateway's root bundle where every lane's route module is wired together,
  // and conflict resolution. Root package/lock are NOT here — section 13.3 names them
  // explicitly under the Contract Steward, and one owner per file is the point of this table.
  'integration-steward': [
    'services/api-gateway/src/app.module.ts',
    'services/api-gateway/src/main.ts',
    'tools/architecture/check-vip1-lane-ownership.mjs',
    'tools/architecture/check-vip1-lane-ownership.test.mjs',
  ],
};

function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        if (glob[i + 2] === '/') {
          re += '(?:.*/)?';
          i += 2;
        } else {
          re += '.*';
          i += 1;
        }
      } else {
        re += '[^/]*';
      }
    } else if ('.+^${}()|[]\\'.includes(c)) {
      re += `\\${c}`;
    } else {
      re += c;
    }
  }
  return new RegExp(`^${re}$`);
}

const TEST_FILE_RE = /\.(spec|test)\.(ts|tsx|mjs|js|cjs)$/i;

function matchesPattern(file, pattern) {
  if (typeof pattern === 'string') {
    return globToRegExp(pattern).test(file);
  }
  if (pattern.type === 'substring') {
    return (
      file.startsWith(pattern.prefix) && file.toLowerCase().includes(pattern.needle.toLowerCase())
    );
  }
  if (pattern.type === 'testfile') {
    return TEST_FILE_RE.test(file);
  }
  throw new Error(`unrecognised ownership pattern: ${JSON.stringify(pattern)}`);
}

export function isOwned(file, lane) {
  const owned = LANE_OWNERSHIP[lane];
  if (!owned) throw new Error(`unknown lane: ${lane}`);
  return [...owned, ...OPEN_TO_ALL].some((pattern) => matchesPattern(file, pattern));
}

export function findViolations(files, lane) {
  return files.filter((file) => file && !isOwned(file, lane));
}

function parseArgs(argv) {
  const args = new Map();
  for (let i = 0; i < argv.length; i += 2) args.set(argv[i], argv[i + 1]);
  return args;
}

function gitChangedFiles(base) {
  const result = spawnSync('git', ['diff', '--name-only', `${base}...HEAD`], { encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(
      `git diff --name-only ${base}...HEAD failed: ${result.stderr || result.error || 'unknown error'}`,
    );
  }
  return result.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const lane = args.get('--lane');
  if (!lane) {
    console.error('Usage: --lane <name> [--base <ref> | --files a,b | --files-from <path>]');
    process.exitCode = 2;
    return;
  }
  if (!LANE_OWNERSHIP[lane]) {
    console.error(`Unknown lane "${lane}". Known lanes: ${Object.keys(LANE_OWNERSHIP).join(', ')}`);
    process.exitCode = 2;
    return;
  }

  let files;
  try {
    if (args.has('--files')) {
      files = args
        .get('--files')
        .split(',')
        .map((f) => f.trim())
        .filter(Boolean);
    } else if (args.has('--files-from')) {
      files = readFileSync(args.get('--files-from'), 'utf8')
        .split('\n')
        .map((f) => f.trim())
        .filter(Boolean);
    } else {
      files = gitChangedFiles(args.get('--base') ?? 'origin/mtp/vip1-integration');
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
    return;
  }

  const violations = findViolations(files, lane);

  console.log(
    `Lane "${lane}": ${files.length} changed file(s), ${violations.length} out of ownership.`,
  );
  if (violations.length) {
    console.error(`\nLane "${lane}" changed files it does not own:`);
    for (const file of violations) console.error(`- ${file}`);
    console.error(
      '\nA required cross-lane change becomes a written contract request (see section 14).',
    );
    process.exitCode = 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main();
}
