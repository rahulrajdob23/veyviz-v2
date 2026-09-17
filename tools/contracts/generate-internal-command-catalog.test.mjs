import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { renderInternalCommandCatalog } from './generate-internal-command-catalog.mjs';
import {
  auditCommandSources,
  exemptionsPath,
  MINIMUM_REASON,
} from './check-internal-command-catalog.mjs';

const WHY = 'Deliberately gateway-less: service-to-service only.';

function catalogOf(sources) {
  return { commands: sources.map((item) => item.command), sources };
}

const HANDLER = ['services/topology/src/domains/topology/topology.controller.ts'];
const SENDER = ['services/api-gateway/src/api/topology/drawing-revisions.service.ts'];

test('renderInternalCommandCatalog renders command union and sources', async () => {
  const rendered = await renderInternalCommandCatalog({
    commands: ['alerts.create', 'topology.cameras.list'],
    sources: [
      {
        command: 'alerts.create',
        handlers: ['services/alerts/src/domains/alerts/alerts.controller.ts'],
        gatewaySenders: ['services/api-gateway/src/api/alerts/alerts.service.ts'],
      },
      {
        command: 'topology.cameras.list',
        handlers: ['services/topology/src/domains/topology/topology.controller.ts'],
        gatewaySenders: [],
      },
    ],
  });

  assert.match(rendered, /export const INTERNAL_COMMANDS/);
  assert.match(rendered, /'alerts\.create'/);
  assert.match(rendered, /'topology\.cameras\.list'/);
  assert.match(rendered, /export type InternalCommandName/);
  assert.match(rendered, /INTERNAL_COMMAND_SOURCES/);
});

/**
 * The check used to PRINT the number of commands with a gateway sender and pass regardless, so a
 * command whose sender the scanner could not see was indistinguishable from a command nothing
 * calls — and 267 of them sat that way with every gate green.
 */
test('a new command with a handler and no gateway sender is refused', () => {
  const catalog = catalogOf([
    { command: 'drawing-rule.activate', handlers: HANDLER, gatewaySenders: SENDER },
    { command: 'drawing-rule.brand-new', handlers: HANDLER, gatewaySenders: [] },
  ]);

  assert.equal(
    auditCommandSources(catalog, {
      commandsWithNoGatewaySender: {},
      commandsWithNoHandler: {},
    }).length,
    1,
  );
  assert.match(
    auditCommandSources(catalog, {
      commandsWithNoGatewaySender: {},
      commandsWithNoHandler: {},
    })[0],
    /drawing-rule\.brand-new/,
  );
  // Named on the list WITH A REASON, it passes.
  assert.deepEqual(
    auditCommandSources(catalog, {
      commandsWithNoGatewaySender: { 'drawing-rule.brand-new': WHY },
      commandsWithNoHandler: {},
    }),
    [],
  );
});

/**
 * A bare id is not an exemption. Without the sentence saying why, the list decays into a
 * permanent allowlist nobody can audit — the same failure as the count this gate replaced.
 */
test('an exemption with no reason, or a token pretending to be one, is refused', () => {
  const catalog = catalogOf([
    { command: 'drawing-rule.brand-new', handlers: HANDLER, gatewaySenders: [] },
  ]);

  for (const reason of ['', '   ', 'n/a', 'todo', 'see above']) {
    assert.match(
      auditCommandSources(catalog, {
        commandsWithNoGatewaySender: { 'drawing-rule.brand-new': reason },
        commandsWithNoHandler: {},
      })[0],
      /carry no reason/,
      `"${reason}" must not pass for a reason`,
    );
  }
  assert.ok(WHY.length >= MINIMUM_REASON);
});

test('an exemption that no longer applies is refused, so the list cannot rot', () => {
  const grewASender = catalogOf([
    { command: 'drawing-rule.activate', handlers: HANDLER, gatewaySenders: SENDER },
  ]);

  assert.match(
    auditCommandSources(grewASender, {
      commandsWithNoGatewaySender: { 'drawing-rule.activate': WHY },
      commandsWithNoHandler: {},
    })[0],
    /stale/,
  );
  assert.match(
    auditCommandSources(grewASender, {
      commandsWithNoGatewaySender: { 'a.command.that.was.deleted': WHY },
      commandsWithNoHandler: {},
    })[0],
    /a\.command\.that\.was\.deleted/,
  );
});

test('a command nothing handles is refused unless the list says why', () => {
  const catalog = catalogOf([
    { command: 'dashboard.snapshot', handlers: [], gatewaySenders: SENDER },
  ]);

  assert.equal(
    auditCommandSources(catalog, {
      commandsWithNoGatewaySender: {},
      commandsWithNoHandler: {},
    }).length,
    1,
  );
  assert.deepEqual(
    auditCommandSources(catalog, {
      commandsWithNoGatewaySender: {},
      commandsWithNoHandler: { 'dashboard.snapshot': WHY },
    }),
    [],
  );
});

test('the committed exemption lists are sorted, unique, and describe the real tree', async () => {
  const exemptions = JSON.parse(await readFile(exemptionsPath, 'utf8'));

  for (const key of ['commandsWithNoGatewaySender', 'commandsWithNoHandler']) {
    const entries = exemptions[key];
    const commands = Object.keys(entries ?? {});
    assert.ok(commands.length > 0, `${key} is missing`);
    assert.deepEqual(commands, [...commands].sort(), `${key} is not sorted`);
    for (const command of commands) {
      assert.ok(
        typeof entries[command] === 'string' && entries[command].trim().length >= MINIMUM_REASON,
        `${key}.${command} carries no reason`,
      );
    }
  }

  // The three the scanner cannot see are handled by an INDEXED constant
  // (`@MessagePattern({cmd: DASHBOARD_READ_MODEL_COMMANDS[0]})`), which is the measured shape of
  // the handler-side blind spot rather than three commands nobody serves.
  assert.deepEqual(Object.keys(exemptions.commandsWithNoHandler), [
    'dashboard.events',
    'dashboard.history',
    'dashboard.snapshot',
  ]);
  for (const reason of Object.values(exemptions.commandsWithNoHandler)) {
    assert.match(reason, /DASHBOARD_READ_MODEL_COMMANDS/);
  }
});
