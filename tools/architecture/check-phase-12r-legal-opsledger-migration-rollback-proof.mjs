#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT =
  args.get('--artifact') ??
  'artifacts/architecture/phase-12r-legal-opsledger-migration-rollback-proof.json';
const REPORT =
  args.get('--report') ?? 'docs/architecture/phase-12r-legal-opsledger-migration-rollback-proof.md';

const REQUIRED_VALUES = {
  statusClass: 'production-gate-proof',
  liveProofPassed: true,
  terraformBacked: true,
  helmBacked: true,
  manualDriftRemaining: false,
  durableBackportRequired: false,
  blocker: '',
  liveMutationType: 'diagnostic-only',
  phase: '12R',
  objective: 'legal-and-operations-ledger-migration-rollback-data-recovery-proof',
  legalTrafficSwitchRuntimeProofPresent: true,
  legalRouteSmokeStatus: 'pass',
  legalHealthLive: 'pass',
  legalHealthReady: 'pass',
  legalHealthDeep: 'pass',
  legalCustomerDataMigrationPerformed: false,
  legalNoCustomerDataInventoryProofPresent: true,
  legalNoCustomerDataInventoryProofSource:
    'artifacts/docs/phase-12g-legal-migration-rollback-no-data-input.json',
  legalCustomerDataMigrationRequired: false,
  legalCustomerDataInventoryTotalRows: 0,
  legalRollbackRehearsed: true,
  legalDataRecoveryRehearsed: true,
  legalRollbackOwner: 'Stream B legal data owner',
  legalRecoveryOwner: 'Stream B legal data owner',
  legalNonDestructiveProofSource: 'services/legal/src/migration-rollback-proof.ts',
  legalExecutableProofInput: 'artifacts/docs/phase-12g-legal-migration-rollback-no-data-input.json',
  legalTerraformHelmAppliedStateReconciled: true,
  legalTerraformHelmAppliedStateReconciledVia:
    'artifacts/architecture/phase-12n-terraform-helm-drift-reconciliation.json',
  legalHelmSourceBackported: false,
  legalHelmBackportRequirementClosedVia12N: true,
  legalHelmSourceDigest: 'sha256:11598b27fcf46d9073726e690f11bea8718d0e15977acdca2b31dc5d793c59b9',
  legalHelmSourceFile: 'deploy/helm/veyviz-hub/values-qa-preonboarding.yaml',
  legalHelmAppliedProofPassed: true,
  operationsLedgerRollbackRehearsed: true,
  operationsLedgerDataRecoveryRehearsed: true,
  operationsLedgerRollbackOwner: 'Stream B platform data owner',
  operationsLedgerRecoveryOwner: 'Stream B platform data owner',
  operationsLedgerNonDestructiveProofSource:
    'services/operations-ledger/src/migration-rollback-proof.ts',
  operationsLedgerExecutableProofInput:
    'artifacts/docs/phase-11h-n-operations-ledger-migration-rollback-no-data-input.json',
  operationsLedgerOutboxRuntimeReplayProofPresent: true,
  operationsLedgerPostRecoveryInventoryStatus: 'pass-zero-row-cleanup',
  operationsLedgerTrafficSwitchChanged: false,
  operationsLedgerDataMigrationPerformed: false,
  operationsLedgerNoCustomerDataInventoryProofPresent: true,
  operationsLedgerNoCustomerDataInventoryProofSource:
    'artifacts/architecture/phase-11h-o-operations-ledger-live-no-data-migration-proof.json',
  operationsLedgerCustomerDataMigrationRequired: false,
  operationsLedgerCustomerDataInventoryTotalRows: 0,
  operationsLedgerTerraformHelmAppliedStateReconciled: true,
  operationsLedgerTerraformHelmAppliedStateReconciledVia:
    'artifacts/architecture/phase-12n-terraform-helm-drift-reconciliation.json',
  operationsLedgerHelmSourceBackported: true,
  operationsLedgerHelmSourceDigest:
    'sha256:5923f117445a75da8017cc16d1d904248a6cade90ff75b79c17ddd185225b5bd',
  operationsLedgerHelmSourceFile: 'deploy/helm/veyviz-hub/values-qa-preonboarding.yaml',
  operationsLedgerHelmAppliedProofPassed: true,
  analyticsCompatibilityPreserved: true,
  topologyCompatibilityPreserved: true,
  tenantAuthPreserved: true,
  secretValuesPrinted: false,
  tokensPrinted: false,
  storageStatesCommitted: false,
  privateKeysCommitted: false,
  rawTenantPayloadsCommitted: false,
  productionReady: false,
  productArchitectureReworkFullyComplete: false,
  carriedForwardEvidenceCrossChecked: true,
};

const REQUIRED_EVIDENCE = [
  'phase-12g-direct-legal-traffic-switch',
  'phase-12g-legal-no-customer-data-inventory-proof',
  'phase-12r-legal-rollback-rehearsal',
  'phase-12r-legal-data-recovery-rehearsal',
  'phase-11h-o-operations-ledger-live-no-data-migration-proof',
  'phase-11h-t-operations-ledger-rollback-rehearsal',
  'phase-11h-u-operations-ledger-data-recovery-rehearsal',
  'phase-11h-q-operations-ledger-outbox-runtime-proof',
  'phase-12n-terraform-helm-drift-reconciliation',
];

const REQUIRED_FILES = [
  'artifacts/architecture/phase-12g-direct-legal-traffic-switch.json',
  'artifacts/architecture/phase-12r-legal-rollback-rehearsal.json',
  'artifacts/architecture/phase-12r-legal-data-recovery-rehearsal.json',
  'artifacts/architecture/phase-11h-o-operations-ledger-live-no-data-migration-proof.json',
  'artifacts/architecture/phase-11h-t-operations-ledger-rollback-rehearsal.json',
  'artifacts/architecture/phase-11h-u-operations-ledger-data-recovery-rehearsal.json',
  'artifacts/architecture/phase-11h-q-operations-ledger-outbox-runtime-proof.json',
  'artifacts/architecture/phase-12n-terraform-helm-drift-reconciliation.json',
  'services/legal/src/migration-rollback-proof.ts',
  'services/operations-ledger/src/migration-rollback-proof.ts',
  'artifacts/docs/phase-12g-legal-migration-rollback-no-data-input.json',
  'artifacts/docs/phase-11h-n-operations-ledger-migration-rollback-no-data-input.json',
];

const REQUIRED_CHILD_VALUES = {
  'artifacts/architecture/phase-12g-direct-legal-traffic-switch.json': {
    legalTrafficSwitched: true,
    legalRouteSmokeStatus: 'pass',
    legalDataMigrationPerformed: false,
    legalDataMigrationStatus: 'not-proven-no-customer-data-assumed',
    productionReady: false,
  },
  'artifacts/architecture/phase-12r-legal-rollback-rehearsal.json': {
    legalRollbackRehearsed: true,
    legalRolloutReadyAfterRollback: true,
    legalHealthLiveAfterRollback: 'pass',
    legalHealthReadyAfterRollback: 'pass',
    legalHealthDeepAfterRollback: 'pass',
    helmAppliedStateReconciled: false,
    terraformAppliedStateReconciled: false,
    productionReady: false,
  },
  'artifacts/architecture/phase-12r-legal-data-recovery-rehearsal.json': {
    legalDataRecoveryRehearsed: true,
    legalRecoveryPayloadStoredAsDigestOnly: true,
    legalRecoveryRestoredDigestVerified: true,
    legalPostRecoverySyntheticRows: 0,
    legalPostRecoveryStatus: 'pass-zero-row-cleanup',
    helmAppliedStateReconciled: false,
    terraformAppliedStateReconciled: false,
    productionReady: false,
  },
  'artifacts/architecture/phase-11h-o-operations-ledger-live-no-data-migration-proof.json': {
    liveProofPassed: true,
    runtimeInventoryExecuted: true,
    runtimeInventoryMode: 'live-read-only-inventory',
    runtimeInventoryTotalRows: 0,
    runtimeInventoryStatus: 'pass-no-data',
    mockNoDataExecutableProofPassed: true,
    customerDataMigrationRequired: false,
    operationsLedgerDataMigrationPerformed: false,
    operationsLedgerTrafficSwitchChanged: false,
    productionReady: false,
  },
  'artifacts/architecture/phase-11h-t-operations-ledger-rollback-rehearsal.json': {
    operationsLedgerRollbackRehearsed: true,
    operationsLedgerRollbackRolloutReady: true,
    operationsLedgerForwardRestoreRolloutReady: true,
    operationsLedgerTrafficSwitchChanged: false,
    operationsLedgerDataMigrationPerformed: false,
    helmAppliedStateReconciled: false,
    terraformAppliedStateReconciled: false,
    productionReady: false,
  },
  'artifacts/architecture/phase-11h-u-operations-ledger-data-recovery-rehearsal.json': {
    operationsLedgerDataRecoveryRehearsed: true,
    operationsLedgerRecoveryPayloadStoredAsDigestOnly: true,
    operationsLedgerRecoveryRestoredDigestVerified: true,
    operationsLedgerPostRecoveryInventoryTotalRows: 0,
    operationsLedgerPostRecoveryInventoryStatus: 'pass-zero-row-cleanup',
    operationsLedgerTrafficSwitchChanged: false,
    operationsLedgerDataMigrationPerformed: false,
    helmAppliedStateReconciled: false,
    terraformAppliedStateReconciled: false,
    productionReady: false,
  },
  'artifacts/architecture/phase-11h-q-operations-ledger-outbox-runtime-proof.json': {
    operationsLedgerOutboxRuntimeReplayProofPassed: true,
    operationsLedgerOutboxPayloadStoredAsDigestOnly: true,
    operationsLedgerTrafficSwitchChanged: false,
    operationsLedgerDataMigrationPerformed: false,
    helmAppliedStateReconciled: false,
    terraformAppliedStateReconciled: false,
    productionReady: false,
  },
  'artifacts/architecture/phase-12n-terraform-helm-drift-reconciliation.json': {
    statusClass: 'production-gate-proof',
    liveProofPassed: true,
    manualDriftRemaining: false,
    durableBackportRequired: false,
    blocker: '',
    finalDriftProofPassed: true,
    legalTerraformHelmAppliedStateReconciled: true,
    operationsLedgerTerraformHelmAppliedStateReconciled: true,
    terraformPlanPassed: true,
    terraformApplyPassed: true,
    helmUpgradeApplied: true,
    helmReleaseStatus: 'deployed',
    helmRuntimeWorkloadsReady: true,
    secretValuesPrinted: false,
    tokensPrinted: false,
    storageStatesCommitted: false,
    privateKeysCommitted: false,
    productionReady: false,
  },
};

const FORBIDDEN = ['BEGIN PRIVATE KEY', 'password=', 'token=', 'Bearer ', 'Cookie:', '.eyJ'];
const errors = [];

function readRequired(path) {
  if (!existsSync(path)) {
    errors.push(`Missing required file: ${path}`);
    return '';
  }
  return readFileSync(path, 'utf8');
}

function readJson(path) {
  const source = readRequired(path);
  if (!source) return undefined;
  try {
    return JSON.parse(source);
  } catch (error) {
    errors.push(`${path} is invalid JSON: ${error.message}`);
    return undefined;
  }
}

function requireIncludes(actual, expected, label) {
  if (!Array.isArray(actual)) {
    errors.push(`${label} must be an array.`);
    return;
  }
  for (const value of expected) {
    if (!actual.includes(value)) errors.push(`${label} must include ${JSON.stringify(value)}.`);
  }
}

function requireFragments(path, fragments) {
  const source = readRequired(path);
  for (const fragment of fragments) {
    if (!source.includes(fragment))
      errors.push(`${path} must include ${JSON.stringify(fragment)}.`);
  }
}

function requireReconciliationTable(table) {
  const requiredColumns = [
    'item',
    'oldProdTerraformHelmPresent',
    'currentQaPreonboardingSourcePresent',
    'liveVeyvizQaPresent',
    'appliedProven',
    'remainingAction',
  ];
  const requiredItems = [
    'legal traffic switch to legal-service',
    'legal rollback and recovery ownership',
    'legal no-customer-data inventory proof',
    'legal deployment rollback rehearsal',
    'legal synthetic data recovery rehearsal',
    'operations-ledger rollback and recovery ownership',
    'operations-ledger no-customer-data inventory proof',
    'operations-ledger deployment rollback rehearsal',
    'operations-ledger synthetic data recovery rehearsal',
    'Terraform state/backend and Helm applied-state reconciliation',
  ];
  if (!Array.isArray(table)) {
    errors.push('reconciliationTable must be an array.');
    return;
  }
  for (const item of requiredItems) {
    const row = table.find((entry) => entry?.item === item);
    if (!row) {
      errors.push(`reconciliationTable must include ${JSON.stringify(item)}.`);
      continue;
    }
    for (const column of requiredColumns) {
      if (typeof row[column] !== 'string' || row[column].length === 0) {
        errors.push(`reconciliationTable ${item} must include non-empty ${column}.`);
      }
    }
  }
}

function requireZeroRowInventory(proof, path, label) {
  if (!proof) return;
  for (const collectionKey of ['sourceCollections', 'targetCollections']) {
    if (!Array.isArray(proof[collectionKey]) || proof[collectionKey].length === 0) {
      errors.push(`${path} ${label} ${collectionKey} must be a non-empty array.`);
      continue;
    }
    for (const collection of proof[collectionKey]) {
      if (typeof collection?.name !== 'string' || collection.name.length === 0) {
        errors.push(`${path} ${label} ${collectionKey} entries must include names.`);
      }
      if (collection?.rowCount !== 0) {
        errors.push(
          `${path} ${label} ${collectionKey} ${collection?.name ?? '<unknown>'} rowCount must be 0 for legal no-customer-data inventory proof.`,
        );
      }
    }
  }
}

const artifactSource = readRequired(ARTIFACT);
const reportSource = readRequired(REPORT);
const artifact = readJson(ARTIFACT);
for (const file of REQUIRED_FILES) readRequired(file);

if (artifact) {
  for (const [key, expected] of Object.entries(REQUIRED_VALUES)) {
    if (artifact[key] !== expected) errors.push(`${key} must be ${JSON.stringify(expected)}.`);
  }
  requireIncludes(artifact.evidenceCarriedForward, REQUIRED_EVIDENCE, 'evidenceCarriedForward');
  if (!Array.isArray(artifact.remainingBlockers) || artifact.remainingBlockers.length !== 0) {
    errors.push('remainingBlockers must be an empty array for Phase 12R production-gate proof.');
  }
  requireReconciliationTable(artifact.reconciliationTable);
}

for (const [path, expectedValues] of Object.entries(REQUIRED_CHILD_VALUES)) {
  const childArtifact = readJson(path);
  if (!childArtifact) continue;
  for (const [key, expected] of Object.entries(expectedValues)) {
    if (childArtifact[key] !== expected) {
      errors.push(`${path} ${key} must be ${JSON.stringify(expected)}.`);
    }
  }
}

const legalNoDataProof = readJson('artifacts/docs/phase-12g-legal-migration-rollback-no-data-input.json');
if (legalNoDataProof) {
  const requiredLegalNoDataValues = {
    phase: '12G',
    serviceId: 'legal',
    mode: 'mock-no-data-non-destructive',
    rollbackOwner: 'Stream B legal data owner',
    recoveryOwner: 'Stream B legal data owner',
  };
  for (const [key, expected] of Object.entries(requiredLegalNoDataValues)) {
    if (legalNoDataProof[key] !== expected) {
      errors.push(
        `artifacts/docs/phase-12g-legal-migration-rollback-no-data-input.json legal no-customer-data inventory ${key} must be ${JSON.stringify(expected)}.`,
      );
    }
  }
  requireZeroRowInventory(
    legalNoDataProof,
    'artifacts/docs/phase-12g-legal-migration-rollback-no-data-input.json',
    'legal no-customer-data inventory',
  );
}

const operationsLedgerNoDataProof = readJson(
  'artifacts/architecture/phase-11h-o-operations-ledger-live-no-data-migration-proof.json',
);
if (operationsLedgerNoDataProof) {
  if (!Array.isArray(operationsLedgerNoDataProof.runtimeInventoryCollections)) {
    errors.push(
      'artifacts/architecture/phase-11h-o-operations-ledger-live-no-data-migration-proof.json runtimeInventoryCollections must be an array.',
    );
  } else {
    for (const collection of operationsLedgerNoDataProof.runtimeInventoryCollections) {
      if (collection?.rowCount !== 0) {
        errors.push(
          `artifacts/architecture/phase-11h-o-operations-ledger-live-no-data-migration-proof.json operations-ledger no-customer-data inventory ${collection?.name ?? '<unknown>'} rowCount must be 0.`,
        );
      }
      if (typeof collection?.digest !== 'string' || collection.digest.length !== 64) {
        errors.push(
          `artifacts/architecture/phase-11h-o-operations-ledger-live-no-data-migration-proof.json operations-ledger no-customer-data inventory ${collection?.name ?? '<unknown>'} must include a SHA-256 digest.`,
        );
      }
    }
  }
}

requireFragments('services/legal/src/migration-rollback-proof.ts', [
  "owner: 'Stream B legal data owner'",
  "rollbackOwner: 'Stream B legal data owner'",
  'buildLegalMigrationRollbackProofPlan',
]);
requireFragments('services/operations-ledger/src/migration-rollback-proof.ts', [
  "owner: 'Stream B platform data owner'",
  "rollbackOwner: 'Stream B platform data owner'",
  'buildOperationsLedgerMigrationRollbackProofPlan',
]);
requireFragments('artifacts/docs/phase-12g-legal-migration-rollback-no-data-input.json', [
  '"rollbackOwner": "Stream B legal data owner"',
  '"recoveryOwner": "Stream B legal data owner"',
]);
requireFragments(
  'artifacts/docs/phase-11h-n-operations-ledger-migration-rollback-no-data-input.json',
  [
    '"rollbackOwner": "Stream B platform data owner"',
    '"recoveryOwner": "Stream B platform data owner"',
  ],
);

for (const fragment of [
  'Status: `production-gate-proof`',
  'Legal no-customer-data inventory proof is explicitly present',
  'Phase 12N canonical Terraform/Helm drift reconciliation',
  'old/prod Terraform/Helm present?',
  'current QA/preonboarding source present?',
  'live veyviz-qa present?',
  'applied/proven?',
  'remaining action',
  'Legal rollback/recovery ownership is pinned to `Stream B legal data owner`',
  'Legal applied-state reconciliation is closed through Phase 12N',
  'Operations-ledger rollback/recovery ownership is pinned to `Stream B platform data owner`',
  'Operations-ledger applied-state reconciliation is closed through Phase 12N',
  '`productionReady=false`',
]) {
  if (!reportSource.includes(fragment)) errors.push(`${REPORT} must include: ${fragment}`);
}

for (const [path, source] of [
  [ARTIFACT, artifactSource],
  [REPORT, reportSource],
  ...REQUIRED_FILES.map((path) => [path, readRequired(path)]),
]) {
  for (const fragment of FORBIDDEN) {
    if (source.includes(fragment)) errors.push(`${path} contains forbidden fragment: ${fragment}`);
  }
}

const helmSource = readRequired('deploy/helm/veyviz-hub/values-qa-preonboarding.yaml');
if (
  !helmSource.includes('operations-ledger-service') ||
  !helmSource.includes('sha256:5923f117445a75da8017cc16d1d904248a6cade90ff75b79c17ddd185225b5bd')
) {
  errors.push(
    'deploy/helm/veyviz-hub/values-qa-preonboarding.yaml must pin the live-proven operations-ledger digest.',
  );
}

if (errors.length) {
  console.error('Phase 12R migration rollback proof check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 12R migration rollback proof check passed.');
