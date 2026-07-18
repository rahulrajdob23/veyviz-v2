#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function parseArgs(argv) {
  const parsed = {
    mode: process.env.CI_GATES_MODE || 'pr',
    runtime: process.env.CI_RUNTIME_GATES !== 'false',
    hardeningProfile: process.env.HARDENING_PROFILE || '',
  };

  for (const arg of argv) {
    if (arg === '--with-runtime') parsed.runtime = true;
    if (arg.startsWith('--mode=')) parsed.mode = arg.split('=')[1] || parsed.mode;
    if (arg.startsWith('--hardening-profile=')) {
      parsed.hardeningProfile = arg.split('=')[1] || parsed.hardeningProfile;
    }
  }

  return parsed;
}

function runStep(step) {
  console.log(`\n==> ${step.name}`);
  console.log(`$ ${step.command}`);
  const result = spawnSync(step.command, {
    stdio: 'inherit',
    shell: true,
    env: process.env,
  });
  if (result.status !== 0) {
    throw new Error(`Step failed: ${step.name}`);
  }
}

export function buildSteps(options) {
  const hardeningProfile =
    options.hardeningProfile || (options.mode === 'release' ? 'prod' : 'local');

  const steps = [
    { name: 'repo hygiene', command: 'pnpm run check:lean' },
    { name: 'secret hygiene', command: 'pnpm run check:secret-hygiene' },
    { name: 'docker build context hygiene', command: 'pnpm run check:docker-build-context' },
    { name: 'software bill of materials', command: 'pnpm run check:sbom' },
    { name: 'workspace lint', command: 'pnpm run lint' },
    { name: 'workspace test', command: 'pnpm run test' },
    { name: 'react type major isolation', command: 'pnpm run check:react-type-isolation' },
    { name: 'domain boundary regression', command: 'pnpm run check:domain-boundaries' },
    {
      name: 'tenant isolation static gate',
      command: 'pnpm run check:tenant-isolation:static-gate',
    },
    { name: 'swagger coverage', command: 'pnpm run check:swagger-coverage' },
    {
      name: `hardening profile (${hardeningProfile})`,
      command: `pnpm run check:hardening -- --profile=${hardeningProfile}`,
    },
  ];

  if (options.mode === 'release') {
    steps.push({
      name: 'billing integration readiness',
      command: 'pnpm run check:billing-integration -- --mode=release',
    });
    steps.push({
      name: 'vendor integration readiness',
      command: 'pnpm run check:vendor-integration:strict-readiness-report',
    });
    steps.push({
      name: 'tenant uniqueness hygiene',
      command: 'pnpm run check:tenant-uniqueness',
    });
    steps.push({ name: 'workspace build', command: 'pnpm run build' });
  }

  if (options.runtime || options.mode === 'release') {
    steps.push({
      name: 'asvs verification',
      command: 'pnpm run check:asvs:full',
    });
    steps.push({
      name: 'runtime slo + security smoke',
      command: 'pnpm run check:runtime-slo-security',
    });
    steps.push({
      name: 'runbook end-to-end suite',
      command: 'pnpm run test:e2e:runbook',
    });
  }

  return steps;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const steps = buildSteps(options);
  console.log(
    `ci-release-gates starting mode=${options.mode} runtime=${options.runtime ? 'on' : 'off'}`,
  );

  for (const step of steps) {
    runStep(step);
  }

  console.log('ci-release-gates PASSED');
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`ci-release-gates FAILED: ${error.message}`);
    process.exit(1);
  }
}
