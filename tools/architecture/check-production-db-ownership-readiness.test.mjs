import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-production-db-ownership-readiness.mjs';
const schemaPath = 'libs/data-authority/src/service-database-config.ts';
const docs = [
  'docs/adr/ADR-observability-rollout.md',
  'docs/adr/ADR-database-ownership-roadmap.md',
  'docs/operations/production-observability-runbook.md',
  'docs/operations/production-observability-proof.md',
  'docs/operations/database-ownership-runbook.md',
  'docs/product-readiness/db-ownership-migration-production-proof.md',
];
const proofArtifacts = [
  'artifacts/ops-proof/observability-source-proof.json',
  'artifacts/ops-proof/db-ownership-migration-source-proof.json',
  'artifacts/ops-proof/BLOCKED-runtime-observability-proof.json',
  'artifacts/ops-proof/BLOCKED-db-restore-proof.json',
];

test('production DB ownership readiness checker exists and passes', () => {
  assert.equal(existsSync(checkerPath), true);
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /production DB ownership readiness check PASSED/);
  assert.match(result.stdout, /shared Mongo fallback inventory/);
});

test('service database config exposes strict production ownership validation', () => {
  const source = readFileSync(schemaPath, 'utf8');
  assert.match(source, /validateServiceDatabaseOwnershipEnvironment/);
  assert.match(source, /requireMountedSecretsInProduction/);
  assert.match(source, /requireExactProductionValue/);
  assert.match(source, /findInlineSecretAlternative/);
  assert.match(source, /logicalDatabaseName/);
  assert.match(source, /logicalUserName/);
});

test('production observability and DB ownership docs are present with guardrails', () => {
  for (const docPath of docs) {
    assert.equal(existsSync(docPath), true, `${docPath} must exist`);
    const source = readFileSync(docPath, 'utf8');
    assert.match(source, /No live migration/);
    assert.match(source, /No collector deployment/);
    assert.match(source, /No Helm or Terraform mutation/);
  }
});

test('production closure proof artifacts are parseable JSON with source-only posture', () => {
  for (const artifactPath of proofArtifacts) {
    assert.equal(existsSync(artifactPath), true, `${artifactPath} must exist`);
    const parsed = JSON.parse(readFileSync(artifactPath, 'utf8'));
    assert.equal(parsed.productionMutation, false, `${artifactPath} must not claim mutation`);
    assert.match(
      JSON.stringify(parsed),
      /source|blocked|No live migration|No collector deployment/i,
    );
  }
});
