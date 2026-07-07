#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const EXPECTED_COLLECTIONS = ['operation_events', 'operation_audit_entries', 'operation_outbox'];

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const inputPath =
  args.get('--input') ??
  'artifacts/docs/phase-11h-n-operations-ledger-migration-rollback-no-data-input.json';

function digest(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function readInput(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`Unable to read proof input ${path}: ${error.message}`);
  }
}

function assertNoData(collections, label) {
  for (const collection of collections) {
    if (!EXPECTED_COLLECTIONS.includes(collection.name)) {
      throw new Error(`Unexpected ${label} collection ${collection.name}`);
    }
    if (collection.rowCount !== 0) {
      throw new Error(
        `Refusing executable proof with non-zero ${label} row count for ${collection.name}`,
      );
    }
  }
}

function inventoryEntries(collections, label) {
  return collections.map((collection) => ({
    name: collection.name,
    rowCount: collection.rowCount,
    digest: digest({ label, name: collection.name, rowCount: collection.rowCount }),
  }));
}

function buildProof(input) {
  assertNoData(input.sourceCollections, 'source');
  assertNoData(input.targetCollections, 'target');

  const sourceCollections = inventoryEntries(input.sourceCollections, 'source');
  const targetCollections = inventoryEntries(input.targetCollections, 'target');

  return {
    phase: '11H-N',
    serviceId: 'operations-ledger',
    mode: 'mock-no-data-non-destructive',
    proofType: 'calculated-inventory-parity-rollback-plan',
    customerDataMigrationPerformed: false,
    rollbackExecutionPerformed: false,
    dataRecoveryExecutionPerformed: false,
    destructiveCommandsAllowed: false,
    requiresExplicitOperatorApproval: true,
    productionReady: false,
    inventory: {
      sourceCollections,
      targetCollections,
      totalSourceRows: sourceCollections.reduce((total, entry) => total + entry.rowCount, 0),
      totalTargetRows: targetCollections.reduce((total, entry) => total + entry.rowCount, 0),
    },
    parity: {
      status: 'pass-no-data',
      comparedCollections: EXPECTED_COLLECTIONS,
      digest: digest({
        sourceCollections,
        targetCollections,
      }),
    },
    rollbackPlan: {
      executionStatus: 'not-executed',
      rollbackOwner: input.rollbackOwner,
      recoveryOwner: input.recoveryOwner,
      requiresExplicitOperatorApproval: true,
      steps: [
        'freeze operations-ledger writes at owner-service guard',
        'restore last approved snapshot or replay approved outbox checkpoint',
        'rerun read parity through operations-ledger owner service before traffic switch',
      ],
    },
    safety: {
      dbConnectionOpened: false,
      rawTenantPayloadsRead: false,
      rawTenantPayloadsCommitted: false,
      secretValuesPrinted: false,
      liveMutationPerformed: false,
    },
  };
}

try {
  console.log(`${JSON.stringify(buildProof(readInput(inputPath)), null, 2)}\n`);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
