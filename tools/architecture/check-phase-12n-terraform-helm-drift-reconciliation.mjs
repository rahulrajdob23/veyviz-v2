#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const SOURCE_ROOT = args.get('--source-root') ?? '.';
const ARTIFACT =
  args.get('--artifact') ??
  'artifacts/architecture/phase-12n-terraform-helm-drift-reconciliation.json';
const REPORT =
  args.get('--report') ?? 'docs/architecture/phase-12n-terraform-helm-drift-reconciliation.md';
const PLAN_SUMMARY =
  args.get('--plan-summary') ?? 'artifacts/deploy/terraform-plan-summary-veyviz-qa-final.json';

const FORBIDDEN = ['BEGIN PRIVATE KEY', 'Bearer ', 'Cookie:', '.eyJ'];
const errors = [];

function resolvePath(filePath) {
  return path.isAbsolute(filePath) ? filePath : path.join(SOURCE_ROOT, filePath);
}

function readRequired(filePath) {
  const resolved = resolvePath(filePath);
  if (!existsSync(resolved)) {
    errors.push(`Missing required file: ${filePath}`);
    return '';
  }
  return readFileSync(resolved, 'utf8');
}

function readJson(filePath) {
  const source = readRequired(filePath);
  if (!source) return undefined;
  try {
    return JSON.parse(source);
  } catch (error) {
    errors.push(`${filePath} is invalid JSON: ${error.message}`);
    return undefined;
  }
}

function requireValue(source, key, expected) {
  if (source?.[key] !== expected) {
    errors.push(`${key} must be ${JSON.stringify(expected)}.`);
  }
}

function requireFragment(filePath, source, fragment) {
  if (!source.includes(fragment)) errors.push(`${filePath} must include: ${fragment}`);
}

function rejectFragments(filePath, source) {
  for (const fragment of FORBIDDEN) {
    if (source.includes(fragment)) errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
  }
}

const artifactSource = readRequired(ARTIFACT);
const reportSource = readRequired(REPORT);
const qaTfvarsSource = readRequired('deploy/config/tenants/veyviz-qa.premium-cell.tfvars.json');
const tenantCellSource = readRequired('deploy/terraform/modules/tenant-cell/main.tf');
const rootMainSource = readRequired('deploy/terraform/envs/prod/main.tf');
const runnerSource = readRequired('tools/deploy/run-terraform-veyviz-qa-secret-env.ps1');
const importMapSource = readRequired('tools/deploy/terraform-import-map-veyviz-qa.mjs');
const classifierSource = readRequired('tools/deploy/terraform-plan-classify-veyviz-qa.mjs');

const artifact = readJson(ARTIFACT);
const planSummary = readJson(PLAN_SUMMARY);

if (artifact) {
  const required = {
    statusClass: 'production-gate-proof',
    liveProofPassed: true,
    terraformBacked: true,
    helmBacked: true,
    manualDriftRemaining: false,
    durableBackportRequired: false,
    blocker: '',
    liveMutationType: 'durable-source-backed-convergence',
    phase: '12N',
    objective: 'final-terraform-helm-drift-reconciliation',
    policyAuditTerraformHelmAppliedStateReconciled: true,
    operationsLedgerTerraformHelmAppliedStateReconciled: true,
    legalTerraformHelmAppliedStateReconciled: true,
    terraformBackendConfigured: true,
    terraformBackendCandidateBucketProvided: 'veyviz-tfstate-veyviz-qa',
    terraformBackendCandidateBucketListStatus: 'current-backend-converged-no-drift',
    terraformBackendCandidateSafeForQaPreonboarding: true,
    terraformBackendCandidateBlocker: '',
    terraformAdcAvailable: true,
    terraformInitPassed: true,
    terraformPlanPassed: true,
    terraformPlanBlocker: '',
    terraformPlanSafeToApply: true,
    terraformStateWorkspace: 'default',
    terraformStateResourceCount: 415,
    terraformPlanCreateActions: 0,
    terraformPlanUpdateActions: 0,
    terraformPlanDestroyActions: 0,
    terraformPlanReplaceActions: 0,
    terraformApplyAttempted: true,
    terraformApplyPassed: true,
    terraformApplyPartialConvergence: false,
    terraformApplyBlocker: '',
    finalDriftProofPassed: true,
    terraformPlanClassifiedExpectedCreates: 0,
    terraformPlanClassifiedSafeUpdates: 0,
    terraformPlanClassifiedCredentialMaterialCreates: 0,
    terraformPlanClassifiedDangerousChanges: 0,
    terraformPlanClassifiedSourceBugs: 0,
    helmReleasePresentInQa: true,
    helmReleaseAbsenceConfirmed: false,
    helmReleaseName: 'veyviz-qa',
    helmReleaseNamespace: 'veyviz-qa',
    helmReleaseRevision: 67,
    helmUpgradeApplied: true,
    helmReleaseStatus: 'deployed',
    helmRuntimeWorkloadsReady: true,
    secretSyncRuntimeReconciled: true,
    secretValuesPrinted: false,
    tokensPrinted: false,
    storageStatesCommitted: false,
    privateKeysCommitted: false,
    productionReady: false,
    productArchitectureReworkFullyComplete: false,
  };

  for (const [key, expected] of Object.entries(required)) requireValue(artifact, key, expected);

  if (!Array.isArray(artifact.remainingBlockers) || artifact.remainingBlockers.length !== 0) {
    errors.push('remainingBlockers must be an empty array for 12N final convergence.');
  }

  for (const key of [
    'terraformFinalNoChangesPlanPassed',
    'terraformSecretManagerWriteOnlyRunnerAdded',
    'terraformDeviceIdentitySqlUserSourceBacked',
    'terraformPolicyAuditSqlUserSourceBacked',
    'terraformStateNoDriftResourceCount415',
    'finalDriftProofPassed',
  ]) {
    if (artifact.sourceEvidence?.[key] !== true) {
      errors.push(`sourceEvidence.${key} must be true.`);
    }
  }
}

if (planSummary) {
  requireValue(planSummary, 'redactedSummary', true);
  requireValue(planSummary, 'terraformPlanExitCode', 0);
  requireValue(planSummary, 'terraformPlanOutput', 'No changes. Your infrastructure matches the configuration.');
  for (const [key, expected] of Object.entries({
    total: 0,
    create: 0,
    update: 0,
    replace: 0,
    destroy: 0,
    dangerous: 0,
    credentialMaterialCreates: 0,
  })) {
    if (planSummary.summary?.[key] !== expected) {
      errors.push(`planSummary.summary.${key} must be ${expected}.`);
    }
  }
}

for (const [filePath, source] of [
  [ARTIFACT, artifactSource],
  [REPORT, reportSource],
  [PLAN_SUMMARY, readRequired(PLAN_SUMMARY)],
]) {
  rejectFragments(filePath, source);
}

for (const fragment of [
  '"manage_secret_material": false',
  '"create_sql_users_with_external_passwords": true',
  '"device_identity_database_password_wo_version": 1',
  '"policy_audit_database_password_wo_version": 1',
  '"disk_type": "hyperdisk-balanced"',
]) {
  requireFragment('deploy/config/tenants/veyviz-qa.premium-cell.tfvars.json', qaTfvarsSource, fragment);
}

for (const fragment of [
  'variable "manage_secret_material"',
  'variable "create_sql_users_with_external_passwords"',
  'variable "device_identity_database_password_wo"',
  'variable "policy_audit_database_password_wo"',
]) {
  requireFragment('deploy/terraform/modules/tenant-cell/variables.tf', readRequired('deploy/terraform/modules/tenant-cell/variables.tf'), fragment);
  requireFragment('deploy/terraform/envs/prod/variables.tf', readRequired('deploy/terraform/envs/prod/variables.tf'), fragment);
}

for (const fragment of [
  'local.manage_secret_material',
  'password_wo',
  'google_sql_user" "device_identity"',
  'google_sql_user" "policy_audit"',
]) {
  requireFragment('deploy/terraform/modules/tenant-cell/main.tf', tenantCellSource, fragment);
}

for (const fragment of [
  'create_sql_users_with_external_passwords',
  'device_identity_database_password_wo',
  'policy_audit_database_password_wo',
]) {
  requireFragment('deploy/terraform/envs/prod/main.tf', rootMainSource, fragment);
}

for (const fragment of [
  'gcloud secrets versions access latest',
  'TF_VAR_device_identity_database_password_wo',
  'TF_VAR_policy_audit_database_password_wo',
  '[Environment]::SetEnvironmentVariable($key, $null, "Process")',
]) {
  requireFragment('tools/deploy/run-terraform-veyviz-qa-secret-env.ps1', runnerSource, fragment);
}

for (const fragment of [
  'safeToApply: true',
  'terraformStateResourceCount: 415',
  'terraformPlanCreateActionsAfterImport: 0',
  'terraformPlanCredentialMaterialCreatesAfterPartialApply: 0',
  'export const BLOCKERS = []',
]) {
  requireFragment('tools/deploy/terraform-import-map-veyviz-qa.mjs', importMapSource, fragment);
}

for (const fragment of ['total: 0', 'create: 0', 'update: 0', 'replace: 0', 'destroy: 0']) {
  requireFragment('tools/deploy/terraform-plan-classify-veyviz-qa.mjs', classifierSource, fragment);
}

for (const fragment of [
  'Status: `production-gate-proof`',
  'Terraform backend: `gs://veyviz-tfstate-veyviz-qa/preonboarding/premium-cell`',
  'Terraform state resource count: `415`',
  'Final plan: `No changes. Your infrastructure matches the configuration.`',
  'Secret Manager-backed write-only DB-user runner',
  '`productionReady=false`',
]) {
  requireFragment(REPORT, reportSource, fragment);
}

if (errors.length) {
  console.error('Phase 12N drift reconciliation check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 12N drift reconciliation check passed.');
