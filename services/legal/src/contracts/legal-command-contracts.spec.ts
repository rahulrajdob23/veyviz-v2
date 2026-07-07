import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LEGAL_COMMAND_CONTRACT_DECISIONS,
  LEGAL_RUNTIME_COMPATIBILITY_COMMANDS,
} from './legal-command-contracts';

test('preserves current legal command names for topology compatibility', () => {
  assert.deepEqual(LEGAL_RUNTIME_COMPATIBILITY_COMMANDS, [
    'legal.documents.current',
    'legal.acceptance.status',
    'legal.acceptance.accept',
    'legal.acceptance.audit.list',
  ]);
});

test('declares source traffic switch with live rollout still pending', () => {
  assert.equal(
    LEGAL_RUNTIME_COMPATIBILITY_COMMANDS.every((command) => command.startsWith('legal.')),
    true,
  );
  assert.deepEqual(LEGAL_COMMAND_CONTRACT_DECISIONS, {
    legalWorkspaceIntegrated: true,
    sourceTrafficSwitched: true,
    runtimeTrafficSwitched: false,
    topologyCompatibilityPreserved: true,
    dbMigrationPerformed: false,
    policyAuditDependencyPreserved: true,
    productionReady: false,
  });
});
