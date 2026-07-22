#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_WORKLIST_PATH,
  summarizeRows,
  validateWorklist,
} from './check-tenant-isolation-worklist.mjs';

const args = new Set(process.argv.slice(2));

if (args.has('--help') || args.has('-h')) {
  console.log(`Tenant isolation release gate

Usage:
  node tools/security/run-tenant-isolation-release-gate.mjs [options]

Options:
  --live                 Run live Kubernetes/Mongo/runtime tenant audit.
  --require-operational  Fail if any expected tenant lacks operational device/camera topology.
  --runtime-smoke        Run runtime SLO/security smoke. Uses RUNTIME_* env vars.
  --load-preflight       Validate k6 load-test launch path. Requires Docker or local k6.
  --all                  Equivalent to --live --runtime-smoke --load-preflight.

Examples:
  pnpm check:tenant-isolation:release-gate
  pnpm check:tenant-isolation:release-gate:strict
`);
  process.exit(0);
}

const runAll = args.has('--all');
const shouldRunLive = runAll || args.has('--live');
const shouldRunRuntimeSmoke = runAll || args.has('--runtime-smoke');
const shouldRunLoadPreflight = runAll || args.has('--load-preflight');
const requireOperational = args.has('--require-operational');

const steps = [
  {
    name: 'tenant isolation worklist closure gate',
    command: 'node',
    args: ['tools/security/check-tenant-isolation-worklist.mjs'],
  },
  {
    name: 'tenant isolation evidence consistency gate',
    command: 'node',
    args: ['tools/security/check-tenant-isolation-evidence.mjs'],
  },
  {
    name: 'tenant isolation source gate',
    command: 'node',
    args: ['tools/security/check-tenant-isolation-source.mjs'],
  },
  {
    name: 'tenant isolation boundary audit',
    command: 'node',
    args: ['tools/security/audit-tenant-isolation-boundary.mjs'],
  },
  {
    name: 'Sparemate active/retired tenant contract',
    command: 'node',
    args: ['tools/security/check-sparemate-tenant-isolation.mjs'],
  },
  {
    name: 'tenant data-plane boundary manifest gate',
    command: 'node',
    args: ['tools/security/check-tenant-data-plane-boundary.mjs'],
  },
];

if (shouldRunLive) {
  steps.push({
    name: requireOperational
      ? 'live tenant isolation audit with operational topology requirement'
      : 'live tenant isolation audit',
    command: 'node',
    args: [
      'tools/security/audit-live-tenant-isolation.mjs',
      ...(requireOperational ? ['--require-operational'] : []),
    ],
  });
}

if (shouldRunRuntimeSmoke) {
  steps.push({
    name: 'runtime SLO/security smoke',
    command: 'node',
    args: ['tools/quality/runtime-slo-security-check.mjs'],
  });
}

if (shouldRunLoadPreflight) {
  steps.push(
    {
      name: 'anonymous load-test preflight',
      command: 'pnpm',
      args: ['loadtest:validate'],
    },
    {
      name: 'authenticated load-test preflight',
      command: 'pnpm',
      args: ['loadtest:auth:validate'],
    },
  );
}

for (const step of steps) {
  console.log(`\n==> ${step.name}`);
  const command =
    process.platform === 'win32' && step.command === 'pnpm' ? 'cmd.exe' : step.command;
  const args =
    process.platform === 'win32' && step.command === 'pnpm'
      ? ['/d', '/s', '/c', 'pnpm', ...step.args]
      : step.args;
  const result = spawnSync(command, args, {
    env: process.env,
    stdio: 'inherit',
  });
  if (result.error) {
    console.error(`Failed to start ${step.name}: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`${step.name} failed with exit code ${result.status}`);
    process.exit(result.status ?? 1);
  }
}

console.log('\nTenant isolation release gate passed.');

const worklist = validateWorklist(readFileSync(DEFAULT_WORKLIST_PATH, 'utf8'));
const worklistSummary = summarizeRows(worklist.rows);
if (worklistSummary.partial || worklistSummary.deferred) {
  console.warn(
    `Production-complete caveat: ${worklistSummary.partial} partial and ${worklistSummary.deferred} deferred tenant-isolation worklist rows remain open. Non-strict gate success is not four-tenant production proof.`,
  );
}
