import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { collectInternalCommandCatalog, repoRoot } from './generate-internal-command-catalog.mjs';
import { auditCommandSources, exemptionsPath } from './check-internal-command-catalog.mjs';

test('measurement projection commands retain authenticated internal writers and no Gateway sender', async () => {
  const commands = {
    work: 'alerts.measurement-work.fence.install.v1',
    planWork: 'alerts.measurement-work.fence.install.v2',
    plan: 'alerts.measurement-plan.fence.install.v1',
  };
  const receiverPath = 'services/alerts/src/notification-decisions/alerts-measurement-projection.controller.ts';
  const [catalog, exemptions, receiver, writer, constants] = await Promise.all([
    collectInternalCommandCatalog(),
    readFile(exemptionsPath, 'utf8').then(JSON.parse),
    readFile(path.join(repoRoot, receiverPath), 'utf8'),
    readFile(path.join(repoRoot, 'services/device-identity/src/domain/measurement-work-writer.client.ts'), 'utf8'),
    readFile(path.join(repoRoot, 'libs/contracts/src/runtime-projection-intent-v1.ts'), 'utf8'),
  ]);
  for (const [key, command] of Object.entries(commands)) {
    const records = catalog.sources.filter(row => row.command === command);
    assert.equal(records.length, 1);
    assert.deepEqual(records[0].handlers, [receiverPath]);
    assert.deepEqual(records[0].gatewaySenders, []);
    assert.ok(constants.includes(command));
    assert.ok(receiver.includes('ALERTS_MEASUREMENT_PROJECTION_COMMANDS.' + key));
    assert.ok(writer.includes('ALERTS_MEASUREMENT_PROJECTION_COMMANDS.' + key));
    assert.match(exemptions.commandsWithNoGatewaySender[command], /Direct authenticated Device Identity measurement-work-writer/);
    const unlisted = structuredClone(exemptions);
    delete unlisted.commandsWithNoGatewaySender[command];
    assert.ok(auditCommandSources(catalog, unlisted).some(failure => failure.includes(command)));
  }
  assert.ok(writer.includes('destination===\'alerts\'?this.alertsClient:this.client'));
  assert.ok(writer.includes('{...input,internalToken}'));
  assert.ok(receiver.includes('requireInternalServiceToken(parsed.data'));
  assert.deepEqual(auditCommandSources(catalog, exemptions), []);
});
