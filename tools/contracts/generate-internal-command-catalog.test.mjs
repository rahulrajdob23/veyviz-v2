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

  const reviewedNoGatewayReasons = {
    'alerts.ledger.fact.accept.v1': 'services/operations-ledger/src/services/ledger-fact-dispatcher.ts',
    'analytics.measurement-plan.fence.install.v1': 'services/device-identity/src/domain/measurement-work-writer.client.ts',
    'analytics.measurement-work.fence.install.v2': 'services/device-identity/src/domain/measurement-work-writer.client.ts',
    'device_identity.ai-plan.control.accept.v1': 'services/tenancy/src/entitlements/measurement-plan-control.port.ts',
    'device_identity.ai-plan.control.current.v1': 'services/tenancy/src/entitlements/measurement-plan-control.port.ts',
    'device_identity.ai-plan.control.read-acceptance.v1': 'services/tenancy/src/entitlements/measurement-plan-control.port.ts',
    'tenancy.measurement-ai-plan.read-intent.v1': 'services/device-identity/src/domain/measurement-plan-intent.client.ts',
    'tenancy.measurement-ai-plan.release-hold.v1': 'services/tenancy/src/tenancy-command.controller.ts',
    'tenancy.measurement-ai-plan.withdraw.v1': 'services/tenancy/src/tenancy-command.controller.ts',
    'alerts.incidents.changes.page.v2': 'services/reports/src/services/report-incident-facts.ts',
    'alerts.incidents.changes.snapshot.v2': 'services/reports/src/services/reports.service.ts',
    'alerts.incidents.history.daily.v1': 'services/reports/src/services/reports.service.ts',
    'alerts.incidents.journal.page.v1': 'services/reports/src/services/report-incident-facts.ts',
    'device.get': 'services/api-gateway/src/api/device/device.service.ts',
    'device.rtsp.publish-paths':
      'services/device-identity/src/domain/device-identity.controller.ts',
    'device_identity.ai-associations.runtime_snapshot':
      'services/device-identity/src/domain/ai-worker.controller.ts',
    'device_identity.ai-notice.authorize': 'services/forensics/src/services/ai-inbox.runtime.ts',
    'device_identity.ai-request.authorize': 'services/forensics/src/services/ai-inbox.runtime.ts',
    'device_identity.ai-request.resolve': 'services/forensics/src/services/ai-inbox.runtime.ts',
    'notification-deliveries.summary': 'services/reports/src/services/report-site-facts.ts',
    'watchlist.report_summary': 'services/reports/src/services/report-site-facts.ts',
  };
  for (const [command, evidencePath] of Object.entries(reviewedNoGatewayReasons)) {
    const reason = exemptions.commandsWithNoGatewaySender[command];
    assert.ok(reason, `${command} must retain its source-reviewed no-Gateway reason`);
    assert.ok(reason.includes(evidencePath), `${command} must name ${evidencePath}`);
    assert.doesNotMatch(reason, /Baseline 2026-08-20/);
  }

  const staleGatewaySenderExemptions = [
    'iam.task-roles.resolve.v1',
    'operations.ledger.role-queue.ack.v1',
    'operations.ledger.role-queue.list.v1',
    'operations.ledger.task-policy.list.v1',
    'operations.ledger.task-policy.read.v1',
    'operations.ledger.task-policy.write.v1',
    'operations.ledger.tasks.capabilities.v1',
    'tenancy.measurement-ai-plan.read-current.v1',
    'alerts.create',
    'analytics.lnpr_events',
    'analytics.lnpr_stats',
    'analytics.lpr_purposes.list',
    'analytics.lpr_purposes.replace',
    'analytics.lpr_recognitions.ingest',
    'analytics.lpr_vehicle_policies.delete',
    'analytics.lpr_vehicle_policies.list',
    'analytics.lpr_vehicle_policies.upsert',
    'analytics.lpr_visit_session',
    'analytics.lpr_visit_sessions',
    'analytics.lpr_visit_sessions.authority_flag',
    'analytics.lpr_visit_sessions.decision',
    'analytics.lpr_visit_sessions.rebuild',
    'analytics.lpr_visit_sessions.visitor_log',
    'analytics.lpr_visit_summary',
    'analytics.operator_facts.current',
    'device.bootstrap-token.issue',
    'device.certificate.active',
    'device.mappings.violations',
    'live.cameras',
    'notification-deliveries.list',
    'notification-deliveries.retry',
    'reports.run',
    'reports.summary',
    'reports.template_data',
    'reports.template_html',
    'reports.upload',
  ];
  for (const command of staleGatewaySenderExemptions) {
    assert.equal(
      Object.hasOwn(exemptions.commandsWithNoGatewaySender, command),
      false,
      `${command} has a real Gateway sender and must not remain exempted`,
    );
  }
  for (const command of ['tenancy.measurement-ai-plan.withdraw.v1', 'tenancy.measurement-ai-plan.release-hold.v1']) {
    assert.match(exemptions.commandsWithNoGatewaySender[command], /no wired caller/);
    assert.match(exemptions.commandsWithNoGatewaySender[command], /No API Gateway sender or completed/);
  }
});
