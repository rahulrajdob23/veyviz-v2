#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

const checker = 'tools/architecture/check-phase-12n-terraform-helm-drift-reconciliation.mjs';
const importMapPath = 'tools/deploy/terraform-import-map-veyviz-qa.mjs';
const planClassifierPath = 'tools/deploy/terraform-plan-classify-veyviz-qa.mjs';
const runnerPath = 'tools/deploy/run-terraform-veyviz-qa-secret-env.ps1';
const artifactPath = 'artifacts/architecture/phase-12n-terraform-helm-drift-reconciliation.json';
const reportPath = 'docs/architecture/phase-12n-terraform-helm-drift-reconciliation.md';
const planSummaryPath = 'artifacts/deploy/terraform-plan-summary-veyviz-qa-final.json';

const sourceFiles = [
  checker,
  artifactPath,
  reportPath,
  planSummaryPath,
  importMapPath,
  planClassifierPath,
  runnerPath,
  'deploy/config/tenants/veyviz-qa.premium-cell.tfvars.json',
  'deploy/terraform/envs/prod/main.tf',
  'deploy/terraform/envs/prod/variables.tf',
  'deploy/terraform/modules/tenant-cell/main.tf',
  'deploy/terraform/modules/tenant-cell/variables.tf',
];

function artifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function makeSourceRoot() {
  const root = join(tmpdir(), `phase-12n-source-${process.pid}-${Date.now()}`);
  for (const filePath of sourceFiles) {
    const target = join(root, filePath);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(filePath, target);
  }
  return root;
}

test('Phase 12N files exist', () => {
  for (const file of sourceFiles) assert.equal(existsSync(file), true, file);
});

test('checker passes current 12N final convergence evidence', () => {
  const result = spawnSync(process.execPath, [checker], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 12N drift reconciliation check passed/);
});

test('artifact records Terraform and Helm no-drift proof without final product readiness', () => {
  const data = artifact();
  assert.equal(data.statusClass, 'production-gate-proof');
  assert.equal(data.liveProofPassed, true);
  assert.equal(data.manualDriftRemaining, false);
  assert.equal(data.durableBackportRequired, false);
  assert.equal(data.terraformBackendCandidateBucketProvided, 'veyviz-tfstate-veyviz-qa');
  assert.equal(data.terraformBackendCandidateBucketListStatus, 'current-backend-converged-no-drift');
  assert.equal(data.terraformStateResourceCount, 415);
  assert.equal(data.terraformPlanCreateActions, 0);
  assert.equal(data.terraformPlanUpdateActions, 0);
  assert.equal(data.terraformPlanDestroyActions, 0);
  assert.equal(data.terraformPlanReplaceActions, 0);
  assert.equal(data.terraformApplyPassed, true);
  assert.equal(data.finalDriftProofPassed, true);
  assert.deepEqual(data.remainingBlockers, []);
  assert.equal(data.productionReady, false);
  assert.equal(data.productArchitectureReworkFullyComplete, false);
});

test('import map marks current backend safe after final no-op plan', async () => {
  const { BLOCKERS, metadata } = await import(
    `../deploy/terraform-import-map-veyviz-qa.mjs?cacheBust=${Date.now()}`
  );
  assert.equal(metadata.backend.bucket, 'veyviz-tfstate-veyviz-qa');
  assert.equal(metadata.safeToApply, true);
  assert.equal(metadata.terraformStateResourceCount, 415);
  assert.equal(metadata.terraformPlanCreateActionsAfterImport, 0);
  assert.equal(metadata.terraformPlanCredentialMaterialCreatesAfterPartialApply, 0);
  assert.deepEqual(BLOCKERS, []);
});

test('plan classifier accepts redacted no-op summary', () => {
  const result = spawnSync(process.execPath, [planClassifierPath, planSummaryPath], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /"total": 0/);
  assert.match(result.stdout, /"create": 0/);
});

test('checker rejects stale drift blocker language', () => {
  const root = makeSourceRoot();
  try {
    const copy = join(root, artifactPath);
    const data = JSON.parse(readFileSync(copy, 'utf8'));
    data.statusClass = 'blocked';
    data.manualDriftRemaining = true;
    data.remainingBlockers = ['old broad Terraform plan still blocked'];
    writeFileSync(copy, `${JSON.stringify(data, null, 2)}\n`);

    const result = spawnSync(process.execPath, [checker, '--source-root', root], {
      encoding: 'utf8',
    });
    assert.notEqual(result.status, 0);
    assert.match(`${result.stdout}\n${result.stderr}`, /statusClass|manualDriftRemaining|remainingBlockers/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('checker rejects QA tfvars that would drop externally managed SQL users', () => {
  const root = makeSourceRoot();
  try {
    const tfvarsPath = join(root, 'deploy/config/tenants/veyviz-qa.premium-cell.tfvars.json');
    const source = readFileSync(tfvarsPath, 'utf8').replace(
      '"create_sql_users_with_external_passwords": true',
      '"create_sql_users_with_external_passwords": false',
    );
    writeFileSync(tfvarsPath, source);

    const result = spawnSync(process.execPath, [checker, '--source-root', root], {
      encoding: 'utf8',
    });
    assert.notEqual(result.status, 0);
    assert.match(`${result.stdout}\n${result.stderr}`, /create_sql_users_with_external_passwords/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('checker rejects unsafe plan summary with creates or secret material creates', () => {
  const root = makeSourceRoot();
  try {
    const summaryPath = join(root, planSummaryPath);
    const summary = JSON.parse(readFileSync(summaryPath, 'utf8'));
    summary.summary.create = 1;
    summary.summary.credentialMaterialCreates = 1;
    writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);

    const result = spawnSync(process.execPath, [checker, '--source-root', root], {
      encoding: 'utf8',
    });
    assert.notEqual(result.status, 0);
    assert.match(`${result.stdout}\n${result.stderr}`, /planSummary/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
