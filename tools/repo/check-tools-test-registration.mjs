#!/usr/bin/env node
// Gate: every tools/**/*.test.mjs must be reachable from something that actually runs.
//
// T4-9: 233 of 344 tool tests were referenced by no root package.json script, no GitHub
// workflow and no cloudbuild config. A test nobody runs is not a gate - it is a green light
// wired to nothing. validate-mongodb-authority.test.mjs was one of them, and the hardcoded 14
// its subject carried took staging down.
//
// A test counts as REGISTERED when its repo-relative POSIX path appears verbatim in something
// that is REACHED. Verbatim, because a basename or directory match would let a stale reference
// or a same-named file elsewhere vouch for a file nothing runs.
//
// Reached is the load-bearing word, and it is not the same as "mentioned somewhere". The entry
// points are the automated ones - .github/workflows/*.yml and root cloudbuild*.yaml, with YAML
// comments stripped first. From there the root package.json scripts are followed transitively:
// a script counts only if a reached entry point, or another reached script, actually invokes it.
//
// Without that, this gate had the very defect it exists to stop. Measured, both ways: moving a
// test out of `architecture:tools:test` into a new `zz:orphan:never:run` script that nothing
// calls left the gate at `referenced by NOTHING: 0`, exit 0; so did deleting the reference
// entirely and leaving the filename in a `# TODO(someday):` comment in a workflow. A script
// nobody runs is exactly as dead as a test nobody runs.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

// THE ONLY ESCAPE, AND IT IS NOT A SKIP LIST.
//
// Every entry here is a test that FAILS TODAY for a reason that cannot be fixed inside tools/,
// and that cannot be deleted either, because something green still depends on it. Each carries
// the file that has to change. An entry whose file no longer exists FAILS this gate, so the
// register cannot rot into a graveyard, and nothing may be added without a reason string.
//
// The 24 phase-9/11/12 entries are completed-migration proofs. They assert the repository shape
// at the moment one phase of a service extraction finished, and the NEXT phase deliberately
// destroyed that shape: services/legal, services/lpr and services/operations-ledger are real
// services now, and the scaffolding they were extracted from is gone. Making them pass would
// mean restoring deleted code. Deleting them would break things that pass:
// check-phase-8s-final-production-onboarding-gate.mjs reads six of them, 11h-t/11h-u read
// 11h-q, 12i-r reads 12i-admin-secret-delivery-source, and docs/architecture/** documents them.
// They need a phase-closure decision, which is not a tools change.
export const CLOSED_REGISTER = new Map([
  // --- completed service-extraction phases: subject shape deliberately removed by a later phase
  ...[
    'check-phase-11a-analytics-lpr-ledger-split-foundation',
    'check-phase-11b-lpr-extraction-foundation',
    'check-phase-11c-lpr-service-package-skeleton',
    'check-phase-11d-lpr-runtime-package-integration',
    'check-phase-11g-direct-lpr-traffic-switch',
    'check-phase-11h-l-operations-ledger-terraform-helm-reconciliation',
    'check-phase-11h-m-operations-ledger-private-db-runtime-ownership',
    'check-phase-11h-n-operations-ledger-migration-rollback-proof-harness',
    'check-phase-11h-p-operations-ledger-outbox-source-adoption',
    'check-phase-11h-q-operations-ledger-outbox-runtime-proof',
    'check-phase-11h-r-operations-ledger-owner-routing',
    'check-phase-11h-s-operations-ledger-source-owner-package',
    'check-phase-11i-analytics-dashboard-read-model-ownership',
    'check-phase-12a-topology-split-foundation',
    'check-phase-12b-legal-service-extraction-foundation',
    'check-phase-12c-legal-service-package-skeleton',
    'check-phase-12d-legal-runtime-package-integration',
    'check-phase-12g-s-legal-service-source-traffic-switch',
    'check-phase-12i-admin-secret-delivery-source',
    'check-phase-12j-runtime-config-private-db-execution',
    'check-phase-12k-r-runtime-outbox-readmodel-proof',
    'check-phase-9b-api-gateway-thinning-continuation',
    'check-production-db-ownership-readiness',
    'generate-phase-12n-terraform-import-inventory',
  ].map((name) => [
    `tools/architecture/${name}.test.mjs`,
    'completed-migration phase proof: a later phase deliberately deleted the shape it asserts. Needs a phase-closure decision, not a tools change.',
  ]),

  // --- the fix lives in a file this lane does not own
  [
    'tools/architecture/check-reports-db-opt-in-validation-pack.test.mjs',
    'asserts ten case names in services/reports/src/config/mongo.module.spec.ts. The opt-in mechanism was replaced by the mounted-authority-URI model and the spec now proves three different rules. Fix: services/reports.',
  ],
  [
    'tools/k8s/render-tenant-deployment-output.test.mjs',
    'deploy/k8s/profiles/env/prod.yaml clusterRef is veyviz-gke-prod-asia-south1 and the tenant profiles still expect gke-prod-asia-south1-placeholder. Fix: deploy/k8s/profiles.',
  ],
  [
    'tools/k8s/runtime-config-controller-rbac.validation.test.mjs',
    'SECURITY, not stale: the deployed RBAC role now lets runtime-config-controller WRITE ConfigMap/runtime-config-request, which this test exists to forbid. Fix: deploy/k8s RBAC.',
  ],
  [
    'tools/k8s/media-proof/check-turn-signaling.test.mjs',
    'drives the live TURN/signalling media proof against a cluster; there is no cluster in a static gate.',
  ],
  [
    'tools/gke/validate-phase3-readiness.test.mjs',
    'live readiness probe, ~25s per case against real project state.',
  ],
  [
    'tools/quality/forensics-processor-mock-canary.test.mjs',
    'callback receiver no longer matches the configured callback client id. Fix: services/forensics.',
  ],
  [
    'tools/quality/native-lpr-cutover-source-proof.test.mjs',
    'source proof over services/lpr; the cutover source moved. Fix: services/lpr.',
  ],
  [
    'tools/security/check-tenant-isolation-evidence.test.mjs',
    'red on purpose, and .github/workflows/guardrails.yml says so in its own comment: nine checked-in Helm image digests no longer match artifacts/tenant-isolation-audit-20260624-071102/EVIDENCE.json. Refreshing them needs real Cloud Build output and must never be faked in source, so this belongs to a release gate. Fix: a fresh audit bundle against veyviz-staging.',
  ],
  [
    'tools/quality/settings-ux-contract.test.mjs',
    'expects INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS in the rendered api-gateway config and the chart no longer sets it. Fix: deploy/helm.',
  ],
]);

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function posixRelative(root, absolutePath) {
  return relative(root, absolutePath).split('\\').join('/');
}

export function collectToolTests(root = repoRoot) {
  return walk(join(root, 'tools'))
    .filter((file) => file.endsWith('.test.mjs'))
    .map((file) => posixRelative(root, file))
    .sort();
}

// A filename inside a `# TODO(someday): wire up ...` comment is not a registration. Stripping is
// the strict direction: it can only ever remove a reference, never invent one. `run:` blocks are
// shell, so a `#` comment inside one is a comment there too.
export function stripYamlComments(text) {
  return text
    .split('\n')
    .map((line) => line.replace(/(^|\s)#.*$/, '$1'))
    .join('\n');
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

// `pnpm run x`, `pnpm x`, `pnpm -r run x`, `npm run x`. Deliberately NOT a bare mention of the
// name: a script named in prose, in a comment or in its own definition does not invoke it.
export function scriptsInvokedIn(text, scriptNames) {
  const invoked = new Set();
  for (const name of scriptNames) {
    const pattern = new RegExp(
      `(?:pnpm|npm|yarn)(?:\\s+(?:-{1,2}[\\w-]+(?:=\\S+)?|run))*\\s+${escapeRegExp(name)}(?![\\w:@./-])`,
      'u',
    );
    if (pattern.test(text)) invoked.add(name);
  }
  return invoked;
}

export function collectEntryPoints(root = repoRoot) {
  const entries = [];

  const workflowDir = join(root, '.github', 'workflows');
  let workflowEntries = [];
  try {
    workflowEntries = readdirSync(workflowDir);
  } catch {
    workflowEntries = [];
  }
  for (const entry of workflowEntries) {
    if (!entry.endsWith('.yml') && !entry.endsWith('.yaml')) continue;
    entries.push({
      origin: `.github/workflows/${entry}`,
      text: stripYamlComments(readFileSync(join(workflowDir, entry), 'utf8')),
    });
  }

  for (const entry of readdirSync(root)) {
    if (!entry.startsWith('cloudbuild') || !entry.endsWith('.yaml')) continue;
    if (!statSync(join(root, entry)).isFile()) continue;
    entries.push({
      origin: entry,
      text: stripYamlComments(readFileSync(join(root, entry), 'utf8')),
    });
  }

  return entries;
}

export function collectRegistrationSources(root = repoRoot) {
  const entryPoints = collectEntryPoints(root);
  const scripts = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts ?? {};
  const names = Object.keys(scripts);

  const reached = new Set();
  const queue = [];
  const admit = (name) => {
    if (reached.has(name)) return;
    reached.add(name);
    queue.push(name);
  };

  for (const entry of entryPoints) {
    for (const name of scriptsInvokedIn(entry.text, names)) admit(name);
  }
  while (queue.length > 0) {
    for (const name of scriptsInvokedIn(String(scripts[queue.shift()] ?? ''), names)) {
      admit(name);
    }
  }

  return [
    ...entryPoints,
    ...[...reached].sort().map((name) => ({
      origin: `package.json#scripts.${name}`,
      text: String(scripts[name] ?? ''),
    })),
  ];
}

export function sweep({ root = repoRoot, closedRegister = CLOSED_REGISTER } = {}) {
  const tests = collectToolTests(root);
  const sources = collectRegistrationSources(root);
  const registered = [];
  const unregistered = [];
  const closed = [];

  for (const test of tests) {
    const hits = sources.filter((source) => source.text.includes(test)).map((s) => s.origin);
    if (hits.length > 0) registered.push({ test, hits });
    else if (closedRegister.has(test)) closed.push(test);
    else unregistered.push(test);
  }

  // A register entry naming a file that is gone, or a file that has since been registered
  // properly, is a stale exemption. Both fail: the escape hatch has to shrink on its own.
  const staleRegister = [];
  for (const [path, reason] of closedRegister) {
    if (!existsSync(join(root, path))) {
      staleRegister.push(`${path} - listed as closed but the file does not exist`);
    } else if (registered.some((entry) => entry.test === path)) {
      staleRegister.push(`${path} - listed as closed but it is registered and running; drop it`);
    } else if (typeof reason !== 'string' || reason.trim().length < 20) {
      staleRegister.push(`${path} - closed-register entries need a reason naming the real fix`);
    }
  }

  return { total: tests.length, registered, unregistered, closed, staleRegister };
}

function byDirectory(paths) {
  const counts = new Map();
  for (const path of paths) {
    const dir = path.slice(0, path.lastIndexOf('/'));
    counts.set(dir, (counts.get(dir) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}

function main() {
  const result = sweep();
  const asJson = process.argv.includes('--json');

  if (asJson) {
    console.log(
      JSON.stringify(
        {
          total: result.total,
          registered: result.registered.length,
          unregistered: result.unregistered.length,
          closed: result.closed.length,
          unregisteredPaths: result.unregistered,
          closedPaths: result.closed,
          staleRegister: result.staleRegister,
          unregisteredByDirectory: Object.fromEntries(byDirectory(result.unregistered)),
        },
        null,
        2,
      ),
    );
  } else {
    console.log(`tools/**/*.test.mjs total:        ${result.total}`);
    console.log(`referenced by a runnable script: ${result.registered.length}`);
    console.log(`declared closed, with a reason:  ${result.closed.length}`);
    console.log(`referenced by NOTHING:           ${result.unregistered.length}`);
    if (result.unregistered.length > 0) {
      console.log('\nUnregistered by directory:');
      for (const [dir, count] of byDirectory(result.unregistered)) {
        console.log(`  ${count.toString().padStart(4)}  ${dir}`);
      }
      console.log('\nUnregistered files:');
      for (const path of result.unregistered) console.log(`  ${path}`);
      console.log(
        '\nA test nobody runs is not a gate. Add each file above to a root package.json script\n' +
          '(or a workflow / cloudbuild step) that actually executes it, or delete it if its subject\n' +
          'no longer exists. CLOSED_REGISTER is not a dumping ground: an entry needs a written\n' +
          'reason naming the file outside tools/ that has to change before the test can run.',
      );
    }
    for (const problem of result.staleRegister) console.log(`STALE REGISTER: ${problem}`);
  }

  if (result.unregistered.length > 0 || result.staleRegister.length > 0) process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
