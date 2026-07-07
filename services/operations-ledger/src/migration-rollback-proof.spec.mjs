import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('operations-ledger migration rollback proof plan exposes executable no-data proof command', () => {
  const source = readFileSync('src/migration-rollback-proof.ts', 'utf8');

  assert.match(
    source,
    /executableProofCommands:\s*\[\s*'node tools\/architecture\/check-phase-11h-n-operations-ledger-migration-rollback-executable-proof\.mjs --input artifacts\/docs\/phase-11h-n-operations-ledger-migration-rollback-no-data-input\.json'/,
  );
  assert.match(source, /productionReady: false/);
  assert.match(source, /destructiveCommandsAllowed: false/);
  assert.match(source, /outboxImplemented: true/);
  assert.match(source, /outboxReplayProofPassed: false/);
});
