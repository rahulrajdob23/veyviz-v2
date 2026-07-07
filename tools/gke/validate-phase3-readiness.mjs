#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultRepoRoot = path.resolve(__dirname, '..', '..');

export const REQUIRED_DOCUMENTS = [
  'docs/k8s-handover-index.md',
  'docs/k8s-gke-readiness-gate.md',
  'docs/gke-image-build-push-plan.md',
  'docs/gke-image-release-and-digest-pinning.md',
  'docs/gke-external-image-approval-and-mirroring.md',
  'docs/gke-operator-input-contract.md',
  'docs/gke-artifact-registry-publish-command-plan.md',
  'docs/gke-bootstrap-command-plan.md',
  'docs/gke-wif-secret-manager-command-plan.md',
  'docs/gke-data-plane-command-plan.md',
  'docs/k8s-image-build-inventory.md',
  'docs/gke-vm-helper-container-elimination.md',
];

export const REQUIRED_SCRIPTS = [
  'tools/k8s/validate-all-kustomize.mjs',
  'tools/k8s/validate-service-pack-catalog.mjs',
  'tools/k8s/validate-image-inventory.mjs',
  'tools/k8s/validate-image-build-readiness.mjs',
  'tools/k8s/validate-image-release-policy.mjs',
  'tools/k8s/validate-external-image-policy.mjs',
  'tools/k8s/validate-vm-helper-elimination.mjs',
  'tools/gke/validate-operator-inputs.mjs',
  'tools/gke/generate-image-publish-commands.mjs',
  'tools/gke/generate-gke-bootstrap-commands.mjs',
  'tools/gke/generate-wif-secret-manager-commands.mjs',
  'tools/gke/generate-data-plane-commands.mjs',
];

export const NON_MUTATING_CHECKS = [
  {
    script: 'tools/k8s/validate-all-kustomize.mjs',
    description: 'kustomize render validation',
  },
  {
    script: 'tools/k8s/validate-service-pack-catalog.mjs',
    description: 'service-pack catalog validation',
  },
  {
    script: 'tools/k8s/validate-image-inventory.mjs',
    description: 'image inventory validation',
  },
  {
    script: 'tools/k8s/validate-image-build-readiness.mjs',
    description: 'image build readiness validation',
  },
  {
    script: 'tools/k8s/validate-image-release-policy.mjs',
    description: 'image release policy validation',
  },
  {
    script: 'tools/k8s/validate-external-image-policy.mjs',
    description: 'external image policy validation',
  },
  {
    script: 'tools/k8s/validate-vm-helper-elimination.mjs',
    description: 'VM helper container elimination validation',
  },
  {
    script: 'tools/gke/validate-operator-inputs.mjs',
    description: 'operator input validation',
    withOperatorInput: true,
  },
  {
    script: 'tools/gke/generate-image-publish-commands.mjs',
    description: 'Artifact Registry command-plan generation',
    withOperatorInput: true,
  },
  {
    script: 'tools/gke/generate-gke-bootstrap-commands.mjs',
    description: 'GKE bootstrap command-plan generation',
    withOperatorInput: true,
  },
  {
    script: 'tools/gke/generate-wif-secret-manager-commands.mjs',
    description: 'WIF and Secret Manager command-plan generation',
    withOperatorInput: true,
  },
  {
    script: 'tools/gke/generate-data-plane-commands.mjs',
    description: 'data-plane command-plan generation',
    withOperatorInput: true,
  },
];

export const EXECUTE_LANE_BLOCKERS = [
  {
    name: 'real image push',
    reason: 'operator registry host, auth, repository, and push approval are missing by design',
  },
  {
    name: 'real SBOM/provenance/signing',
    reason: 'tooling, signing identity, policy, and evidence owners are not approved yet',
  },
  {
    name: 'immutable digest capture',
    reason: 'no pushed images or approved external mirrors exist to capture immutable digests from',
  },
  {
    name: 'external image mirror/approval/digest evidence',
    reason: 'production external images still need owner approval, scans, license/security review, mirror evidence, and digest capture',
  },
  {
    name: 'real GKE bootstrap',
    reason: 'cluster, network, region, control-plane CIDR, node pool, and operator approvals are not supplied outside Git',
  },
  {
    name: 'real WIF/Secret Manager execution',
    reason: 'KSA/GSA mappings, IAM scopes, secret names, secret versions, and delivery owners are not approved for execution',
  },
  {
    name: 'real data-plane provisioning',
    reason: 'Cloud SQL, MongoDB, Redis, GCS, backup, PITR, and restore-test inputs are still operator-owned blockers',
  },
  {
    name: 'platform-core live deployment',
    reason: 'images, cluster, WIF, secrets, data-plane, ingress, smoke evidence, and rollback boundaries are incomplete',
  },
  {
    name: 'live media proof execution',
    reason: 'shared or disposable namespace, private media ingress, TURN, MQTT, RTSP, runtime config, and proof evidence are not approved',
  },
  {
    name: 'backup/restore verification',
    reason: 'Cloud SQL, MongoDB, GCS, Secret Manager, Kubernetes object, and Redis recreation drills have not produced evidence',
  },
  {
    name: 'rollback rehearsal',
    reason: 'rollback owner, target scope, cleanup list, no-traffic guarantee, and rehearsal evidence are not complete',
  },
  {
    name: 'pilot deployment',
    reason: 'execute-lane inputs, live smoke, media proof, backup/restore, rollback, and tenant approval evidence are not complete',
  },
];

export const PLAN_MODE_SKIPS = [
  'execute mode skipped in plan mode',
  'cloud mutation commands skipped by design',
  'real image push skipped by design',
  'live deployment and media proof skipped by design',
  'operator evidence attachment skipped until controlled artifacts exist',
];

export function parseReadinessArgs(argv) {
  const args = {
    inputPath: null,
    mode: null,
    errors: [],
  };

  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--mode') {
      args.mode = argv[index + 1] ?? null;
      index += 1;
      continue;
    }

    if (value.startsWith('--')) {
      args.errors.push(`unknown option ${value}`);
      continue;
    }

    if (args.inputPath) {
      args.errors.push(`unexpected extra input path ${value}`);
      continue;
    }

    args.inputPath = value;
  }

  if (!args.inputPath) {
    args.errors.push('explicit operator input YAML path is required');
  }

  if (args.mode === 'execute') {
    args.errors.push('Lane 8 refuses --mode execute; this lane validates plan-mode readiness only');
  } else if (args.mode !== 'plan') {
    args.errors.push('mode must be plan for this lane');
  }

  return args;
}

export async function validatePhase3Readiness(options) {
  const repoRoot = options.repoRoot ?? defaultRepoRoot;
  const inputPath = path.resolve(repoRoot, options.inputPath);
  const checked = [];
  const skipped = [];
  const blocked = [...EXECUTE_LANE_BLOCKERS];
  const failed = [];

  const documentCheck = await verifyRequiredPaths(repoRoot, REQUIRED_DOCUMENTS, 'document');
  checked.push(...documentCheck.checked);
  failed.push(...documentCheck.failed);

  const scriptCheck = await verifyRequiredPaths(repoRoot, REQUIRED_SCRIPTS, 'script');
  checked.push(...scriptCheck.checked);
  failed.push(...scriptCheck.failed);

  skipped.push(...PLAN_MODE_SKIPS);

  if (!(await pathExists(inputPath))) {
    failed.push({
      name: 'operator input file',
      reason: `missing explicit operator input YAML path ${inputPath}`,
    });
  } else {
    checked.push({ name: toRepoPath(repoRoot, inputPath), detail: 'operator input YAML exists' });
  }

  if (failed.length === 0) {
    const commandResults = runNonMutatingChecks({
      repoRoot,
      inputPath: toRepoPath(repoRoot, inputPath),
      checks: NON_MUTATING_CHECKS,
      runner: options.runner ?? runNodeScript,
    });
    checked.push(...commandResults.checked);
    failed.push(...commandResults.failed);
  }

  const status = failed.length > 0 ? 'FAIL' : blocked.length > 0 ? 'BLOCKED' : 'PASS';
  return {
    status,
    checked,
    skipped,
    blocked,
    failed,
  };
}

export function runNonMutatingChecks(options) {
  const checked = [];
  const failed = [];

  for (const check of options.checks) {
    const args = check.withOperatorInput ? [options.inputPath, '--mode', 'plan'] : [];
    const result = options.runner({
      repoRoot: options.repoRoot,
      script: check.script,
      args,
    });

    const detail = `${check.description}; exit ${result.status}`;
    if (result.status === 0) {
      checked.push({
        name: check.script,
        detail,
      });
      continue;
    }

    failed.push({
      name: check.script,
      reason: `${detail}; ${summarizeFailureOutput(result)}`,
    });
  }

  return { checked, failed };
}

export async function verifyRequiredPaths(repoRoot, entries, kind) {
  const checked = [];
  const failed = [];

  for (const entry of entries) {
    const filePath = path.join(repoRoot, entry);
    if (await pathExists(filePath)) {
      checked.push({ name: entry, detail: `${kind} exists` });
      continue;
    }

    failed.push({ name: entry, reason: `required ${kind} is missing` });
  }

  return { checked, failed };
}

export function formatReadinessResult(result) {
  if (result.status === 'FAIL') {
    return [
      'FAIL phase 3 readiness validation',
      `mode: plan; checked: ${result.checked.length}; skipped: ${result.skipped.length}; blocked: ${result.failed.length}`,
      '',
      '## Failed gates',
      ...result.failed.map((item) => `- FAIL: ${item.name} -- ${item.reason}`),
    ].join('\n');
  }

  return [
    `${result.status} phase 3 readiness`,
    `mode: plan; checked: ${result.checked.length}; skipped: ${result.skipped.length}; blocked: ${result.blocked.length}`,
    '',
    '# Phase 3 Readiness Aggregator',
    '',
    'This validator ran only local, non-mutating plan-mode checks. It did not execute cloud, registry, image push, IAM, Secret Manager, database, bucket, DNS, Terraform, Kubernetes apply, deployment, or media proof actions.',
    '',
    '## PASS gates',
    ...result.checked.map((item) => `- PASS: ${item.name} -- ${item.detail}`),
    '',
    '## BLOCKED execute-lane gates',
    ...result.blocked.map((item) => `- BLOCKED: ${item.name} -- ${item.reason}`),
    '',
    '## SKIPPED in plan mode',
    ...result.skipped.map((item) => `- SKIPPED: ${item}`),
    '',
    '## Execute-lane summary',
    '',
    '- Current status is BLOCKED until operator-owned inputs and external evidence exist outside Git.',
    '- A future execute lane must revalidate operator inputs in execute mode and obtain explicit approval for the exact target and action.',
    '- No production, tenant cutover, or enterprise-ready claim is supported by this gate yet.',
    '',
    '## Guardrails',
    '',
    '- Real project IDs, registry hosts, credentials, service-account keys/emails, private keys, DNS names, bucket names, database URLs, Redis URLs, Mongo URLs, Secret Manager paths/values, and secret values must remain outside Git.',
    '- Generated command-plan text is not authorization to execute.',
    '- Redis remains transient/cache/stream only; durable authorities and restore evidence must come from Mongo/Postgres/GCS and approved backup systems.',
  ].join('\n');
}

function runNodeScript({ repoRoot, script, args }) {
  const result = spawnSync(process.execPath, [path.join(repoRoot, script), ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 1024 * 1024 * 20,
    timeout: 120000,
  });

  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error,
  };
}

function summarizeFailureOutput(result) {
  if (result.error) {
    return result.error.message;
  }

  const output = `${result.stderr}\n${result.stdout}`.trim();
  if (!output) {
    return 'no output';
  }

  const normalized = output.replace(/\s+/g, ' ').trim();
  return normalized.length > 500 ? `${normalized.slice(0, 500)}...` : normalized;
}

async function pathExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function toRepoPath(repoRoot, filePath) {
  return path.relative(repoRoot, filePath).replaceAll(path.sep, '/');
}

function usage() {
  return [
    'Usage: node tools/gke/validate-phase3-readiness.mjs <operator-inputs.yaml> --mode plan',
    '',
    'This lane refuses execute mode and reports a PASS/BLOCKED readiness summary only.',
  ].join('\n');
}

async function main() {
  const args = parseReadinessArgs(process.argv.slice(2));
  if (args.errors.length > 0) {
    console.error('FAIL phase 3 readiness validation');
    for (const issue of args.errors) {
      console.error(`- ${issue}`);
    }
    console.error(usage());
    process.exitCode = 1;
    return;
  }

  const result = await validatePhase3Readiness({
    repoRoot: defaultRepoRoot,
    inputPath: args.inputPath,
  });
  const formatted = formatReadinessResult(result);

  if (result.status === 'FAIL') {
    console.error(formatted);
    process.exitCode = 1;
    return;
  }

  console.log(formatted);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.stack : String(error));
    process.exitCode = 1;
  });
}
