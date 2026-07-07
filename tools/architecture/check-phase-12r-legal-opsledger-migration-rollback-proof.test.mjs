#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

const checker = 'tools/architecture/check-phase-12r-legal-opsledger-migration-rollback-proof.mjs';
const artifactPath =
  'artifacts/architecture/phase-12r-legal-opsledger-migration-rollback-proof.json';
const reportPath = 'docs/architecture/phase-12r-legal-opsledger-migration-rollback-proof.md';
const opsRecoveryPath =
  'artifacts/architecture/phase-11h-u-operations-ledger-data-recovery-rehearsal.json';
const phase12nPath = 'artifacts/architecture/phase-12n-terraform-helm-drift-reconciliation.json';
const legalProofSource = 'services/legal/src/migration-rollback-proof.ts';
const opsProofSource = 'services/operations-ledger/src/migration-rollback-proof.ts';
const legalProofInput = 'artifacts/docs/phase-12g-legal-migration-rollback-no-data-input.json';
const opsProofInput =
  'artifacts/docs/phase-11h-n-operations-ledger-migration-rollback-no-data-input.json';

function artifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

test('Phase 12R files exist', () => {
  assert.equal(existsSync(checker), true);
  assert.equal(existsSync(artifactPath), true);
  assert.equal(existsSync(reportPath), true);
});

test('checker passes current 12R evidence', () => {
  const result = spawnSync(process.execPath, [checker], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 12R migration rollback proof check passed/);
});

test('artifact carries production-gate-proof rollback/recovery closure without final production readiness', () => {
  const data = artifact();
  assert.equal(data.statusClass, 'production-gate-proof');
  assert.equal(data.liveProofPassed, true);
  assert.equal(data.manualDriftRemaining, false);
  assert.equal(data.durableBackportRequired, false);
  assert.equal(data.blocker, '');
  assert.equal(data.operationsLedgerRollbackRehearsed, true);
  assert.equal(data.operationsLedgerDataRecoveryRehearsed, true);
  assert.equal(data.legalRollbackRehearsed, true);
  assert.equal(data.legalDataRecoveryRehearsed, true);
  assert.equal(data.legalNoCustomerDataInventoryProofPresent, true);
  assert.equal(
    data.legalNoCustomerDataInventoryProofSource,
    'artifacts/docs/phase-12g-legal-migration-rollback-no-data-input.json',
  );
  assert.equal(data.legalCustomerDataMigrationRequired, false);
  assert.equal(data.legalCustomerDataInventoryTotalRows, 0);
  assert.equal(data.legalRollbackOwner, 'Stream B legal data owner');
  assert.equal(data.legalRecoveryOwner, 'Stream B legal data owner');
  assert.equal(data.legalTerraformHelmAppliedStateReconciled, true);
  assert.equal(data.legalTerraformHelmAppliedStateReconciledVia, phase12nPath);
  assert.equal(data.legalHelmSourceBackported, false);
  assert.equal(data.legalHelmBackportRequirementClosedVia12N, true);
  assert.equal(
    data.legalHelmSourceDigest,
    'sha256:11598b27fcf46d9073726e690f11bea8718d0e15977acdca2b31dc5d793c59b9',
  );
  assert.equal(data.legalHelmAppliedProofPassed, true);
  assert.equal(data.operationsLedgerRollbackOwner, 'Stream B platform data owner');
  assert.equal(data.operationsLedgerRecoveryOwner, 'Stream B platform data owner');
  assert.equal(data.operationsLedgerNoCustomerDataInventoryProofPresent, true);
  assert.equal(
    data.operationsLedgerNoCustomerDataInventoryProofSource,
    'artifacts/architecture/phase-11h-o-operations-ledger-live-no-data-migration-proof.json',
  );
  assert.equal(data.operationsLedgerCustomerDataMigrationRequired, false);
  assert.equal(data.operationsLedgerCustomerDataInventoryTotalRows, 0);
  assert.equal(data.operationsLedgerTerraformHelmAppliedStateReconciled, true);
  assert.equal(data.operationsLedgerTerraformHelmAppliedStateReconciledVia, phase12nPath);
  assert.equal(data.operationsLedgerHelmSourceBackported, true);
  assert.equal(
    data.operationsLedgerHelmSourceDigest,
    'sha256:5923f117445a75da8017cc16d1d904248a6cade90ff75b79c17ddd185225b5bd',
  );
  assert.equal(data.operationsLedgerHelmAppliedProofPassed, true);
  assert.equal(
    data.reconciliationTable.some(
      (row) =>
        row.item === 'Terraform state/backend and Helm applied-state reconciliation' &&
        row.appliedProven === 'proven by canonical Phase 12N Terraform/Helm drift reconciliation',
    ),
    true,
  );
  assert.deepEqual(data.remainingBlockers, []);
  assert.equal(data.productionReady, false);
});

test('checker rejects stale applied-state reconciliation closure when Phase 12N is not canonical', () => {
  const dir = join(tmpdir(), `phase-12r-12n-${process.pid}-${Date.now()}`);
  mkdirSync(dir, { recursive: true });
  const copy = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  const data = artifact();
  data.legalTerraformHelmAppliedStateReconciledVia = 'manual-note';
  writeFileSync(copy, `${JSON.stringify(data, null, 2)}\n`);
  writeFileSync(report, readFileSync(reportPath, 'utf8'));
  const result = spawnSync(process.execPath, [checker, '--artifact', copy, '--report', report], {
    encoding: 'utf8',
  });
  rmSync(dir, { recursive: true, force: true });
  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}\n${result.stderr}`, /legalTerraformHelmAppliedStateReconciledVia/);
});

test('checker rejects fake legal regression or completion', () => {
  const dir = join(tmpdir(), `phase-12r-${process.pid}-${Date.now()}`);
  mkdirSync(dir, { recursive: true });
  const copy = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  const data = artifact();
  data.legalRollbackRehearsed = false;
  writeFileSync(copy, `${JSON.stringify(data, null, 2)}\n`);
  writeFileSync(report, readFileSync(reportPath, 'utf8'));
  const result = spawnSync(process.execPath, [checker, '--artifact', copy, '--report', report], {
    encoding: 'utf8',
  });
  rmSync(dir, { recursive: true, force: true });
  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}\n${result.stderr}`, /legalRollbackRehearsed/);
});

test('checker rejects carried-forward operations-ledger recovery regression', () => {
  const dir = join(tmpdir(), `phase-12r-child-${process.pid}-${Date.now()}`);
  mkdirSync(join(dir, 'artifacts/architecture'), { recursive: true });
  mkdirSync(join(dir, 'docs/architecture'), { recursive: true });
  mkdirSync(join(dir, 'tools/architecture'), { recursive: true });

  const requiredArtifacts = [
    'phase-12g-direct-legal-traffic-switch.json',
    'phase-12r-legal-rollback-rehearsal.json',
    'phase-12r-legal-data-recovery-rehearsal.json',
    'phase-11h-o-operations-ledger-live-no-data-migration-proof.json',
    'phase-11h-t-operations-ledger-rollback-rehearsal.json',
    'phase-11h-u-operations-ledger-data-recovery-rehearsal.json',
    'phase-11h-q-operations-ledger-outbox-runtime-proof.json',
    'phase-12n-terraform-helm-drift-reconciliation.json',
  ];

  try {
    copyFileSync(checker, join(dir, checker));
    copyFileSync(artifactPath, join(dir, artifactPath));
    copyFileSync(reportPath, join(dir, reportPath));
    for (const sourceFile of [legalProofSource, opsProofSource, legalProofInput, opsProofInput]) {
      const targetPath = join(dir, sourceFile);
      mkdirSync(dirname(targetPath), { recursive: true });
      copyFileSync(sourceFile, targetPath);
    }
    for (const artifactFile of requiredArtifacts) {
      copyFileSync(
        join('artifacts/architecture', artifactFile),
        join(dir, 'artifacts/architecture', artifactFile),
      );
    }

    const opsRecoveryCopy = join(dir, opsRecoveryPath);
    const opsRecovery = JSON.parse(readFileSync(opsRecoveryCopy, 'utf8'));
    opsRecovery.operationsLedgerPostRecoveryInventoryTotalRows = 1;
    writeFileSync(opsRecoveryCopy, `${JSON.stringify(opsRecovery, null, 2)}\n`);

    const result = spawnSync(process.execPath, [checker], { cwd: dir, encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.match(
      `${result.stdout}\n${result.stderr}`,
      /operationsLedgerPostRecoveryInventoryTotalRows/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('checker rejects rollback owner source drift', () => {
  const dir = join(tmpdir(), `phase-12r-owner-${process.pid}-${Date.now()}`);
  const requiredArtifacts = [
    'phase-12g-direct-legal-traffic-switch.json',
    'phase-12r-legal-rollback-rehearsal.json',
    'phase-12r-legal-data-recovery-rehearsal.json',
    'phase-11h-o-operations-ledger-live-no-data-migration-proof.json',
    'phase-11h-t-operations-ledger-rollback-rehearsal.json',
    'phase-11h-u-operations-ledger-data-recovery-rehearsal.json',
    'phase-11h-q-operations-ledger-outbox-runtime-proof.json',
    'phase-12n-terraform-helm-drift-reconciliation.json',
  ];

  try {
    for (const filePath of [
      checker,
      artifactPath,
      reportPath,
      legalProofSource,
      opsProofSource,
      legalProofInput,
      opsProofInput,
    ]) {
      const targetPath = join(dir, filePath);
      mkdirSync(dirname(targetPath), { recursive: true });
      copyFileSync(filePath, targetPath);
    }
    for (const artifactFile of requiredArtifacts) {
      const sourcePath = join('artifacts/architecture', artifactFile);
      const targetPath = join(dir, 'artifacts/architecture', artifactFile);
      mkdirSync(dirname(targetPath), { recursive: true });
      copyFileSync(sourcePath, targetPath);
    }

    const proofSourcePath = join(dir, opsProofSource);
    const source = readFileSync(proofSourcePath, 'utf8').replace(
      "rollbackOwner: 'Stream B platform data owner'",
      "rollbackOwner: 'Unapproved owner'",
    );
    writeFileSync(proofSourcePath, source);

    const result = spawnSync(process.execPath, [checker], { cwd: dir, encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.match(`${result.stdout}\n${result.stderr}`, /Stream B platform data owner/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('checker rejects forbidden secret-looking fragments in carried-forward proof inputs', () => {
  const dir = join(tmpdir(), `phase-12r-secret-${process.pid}-${Date.now()}`);
  const requiredArtifacts = [
    'phase-12g-direct-legal-traffic-switch.json',
    'phase-12r-legal-rollback-rehearsal.json',
    'phase-12r-legal-data-recovery-rehearsal.json',
    'phase-11h-o-operations-ledger-live-no-data-migration-proof.json',
    'phase-11h-t-operations-ledger-rollback-rehearsal.json',
    'phase-11h-u-operations-ledger-data-recovery-rehearsal.json',
    'phase-11h-q-operations-ledger-outbox-runtime-proof.json',
    'phase-12n-terraform-helm-drift-reconciliation.json',
  ];

  try {
    for (const filePath of [
      checker,
      artifactPath,
      reportPath,
      legalProofSource,
      opsProofSource,
      legalProofInput,
      opsProofInput,
    ]) {
      const targetPath = join(dir, filePath);
      mkdirSync(dirname(targetPath), { recursive: true });
      copyFileSync(filePath, targetPath);
    }
    for (const artifactFile of requiredArtifacts) {
      const sourcePath = join('artifacts/architecture', artifactFile);
      const targetPath = join(dir, 'artifacts/architecture', artifactFile);
      mkdirSync(dirname(targetPath), { recursive: true });
      copyFileSync(sourcePath, targetPath);
    }

    const proofInputPath = join(dir, opsProofInput);
    const proofInput = readFileSync(proofInputPath, 'utf8');
    writeFileSync(proofInputPath, `${proofInput}\nBearer redacted-test-fixture\n`);

    const result = spawnSync(process.execPath, [checker], { cwd: dir, encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.match(`${result.stdout}\n${result.stderr}`, /contains forbidden fragment: Bearer/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('checker rejects missing legal no-customer-data inventory proof', () => {
  const dir = join(tmpdir(), `phase-12r-legal-no-data-${process.pid}-${Date.now()}`);
  const requiredArtifacts = [
    'phase-12g-direct-legal-traffic-switch.json',
    'phase-12r-legal-rollback-rehearsal.json',
    'phase-12r-legal-data-recovery-rehearsal.json',
    'phase-11h-o-operations-ledger-live-no-data-migration-proof.json',
    'phase-11h-t-operations-ledger-rollback-rehearsal.json',
    'phase-11h-u-operations-ledger-data-recovery-rehearsal.json',
    'phase-11h-q-operations-ledger-outbox-runtime-proof.json',
    'phase-12n-terraform-helm-drift-reconciliation.json',
  ];

  try {
    for (const filePath of [
      checker,
      artifactPath,
      reportPath,
      legalProofSource,
      opsProofSource,
      legalProofInput,
      opsProofInput,
    ]) {
      const targetPath = join(dir, filePath);
      mkdirSync(dirname(targetPath), { recursive: true });
      copyFileSync(filePath, targetPath);
    }
    for (const artifactFile of requiredArtifacts) {
      const sourcePath = join('artifacts/architecture', artifactFile);
      const targetPath = join(dir, 'artifacts/architecture', artifactFile);
      mkdirSync(dirname(targetPath), { recursive: true });
      copyFileSync(sourcePath, targetPath);
    }

    const proofInputPath = join(dir, legalProofInput);
    const proofInput = JSON.parse(readFileSync(proofInputPath, 'utf8'));
    proofInput.sourceCollections[0].rowCount = 1;
    writeFileSync(proofInputPath, `${JSON.stringify(proofInput, null, 2)}\n`);

    const result = spawnSync(process.execPath, [checker], { cwd: dir, encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.match(`${result.stdout}\n${result.stderr}`, /legal no-customer-data inventory/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
