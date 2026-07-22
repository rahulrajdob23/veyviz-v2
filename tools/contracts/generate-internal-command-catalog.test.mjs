import assert from 'node:assert/strict';
import { test } from 'node:test';

import { renderInternalCommandCatalog } from './generate-internal-command-catalog.mjs';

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
