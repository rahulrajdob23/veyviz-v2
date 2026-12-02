import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  buildArchitectureInventory,
  renderMarkdown,
  writeArchitectureInventory,
} from './generate-architecture-inventory.mjs';

test('builds a stable architecture inventory from services, message contracts, and guardrail docs', async () => {
  const repoRoot = await makeFixtureRepo();

  const inventory = await buildArchitectureInventory(repoRoot, {
    generatedAt: '2026-06-02T00:00:00.000Z',
  });

  assert.deepEqual(
    inventory.services.map((service) => service.id),
    ['alerts', 'api-gateway'],
  );
  assert.deepEqual(inventory.messagePatterns, [
    {
      file: 'services/alerts/src/alerts.controller.ts',
      command: 'alerts.detail',
    },
  ]);
  assert.deepEqual(inventory.gatewayClientSends, [
    {
      file: 'services/api-gateway/src/alerts.service.ts',
      command: 'alerts.detail',
    },
  ]);
  assert.deepEqual(inventory.unsafeEnvFallbacks, [
    {
      file: 'services/api-gateway/src/alerts.service.ts',
      hasAlertsHostFallback: true,
      hasAlertsPortFallback: true,
    },
  ]);
  assert.deepEqual(inventory.sharedMongoDefaults, [
    {
      file: 'services/alerts/src/mongo.ts',
      hasSharedUri: true,
      hasSharedDbFallback: true,
    },
  ]);
  assert.deepEqual(inventory.loosePayloadTypes, [
    {
      file: 'services/alerts/src/alerts.controller.ts',
      anyPayloadMatches: 1,
      recordPayloadMatches: 0,
    },
  ]);
  assert.deepEqual(inventory.tcpOnlyHealthChecks, [
    {
      file: 'deploy/k8s/base/alerts/deployment.yaml',
      hasTcpSocketProbe: true,
      hasNetConnectHealthCheck: false,
    },
  ]);
  assert.deepEqual(inventory.externalContractDocs, [
    {
      file: 'docs/external-service-ingest-spec.md',
      exists: true,
      mentionsTenant: true,
      mentionsServiceClient: true,
      mentionsRedis: false,
      mentionsMtls: true,
    },
    {
      file: 'docs/ai-service-hub-integration-manual.md',
      exists: false,
      mentionsTenant: false,
      mentionsServiceClient: false,
      mentionsRedis: false,
      mentionsMtls: false,
    },
    {
      file: 'docs/external-service-ingest-guide.md',
      exists: false,
      mentionsTenant: false,
      mentionsServiceClient: false,
      mentionsRedis: false,
      mentionsMtls: false,
    },
    {
      file: 'docs/gke-ai-service-integration-bible.md',
      exists: false,
      mentionsTenant: false,
      mentionsServiceClient: false,
      mentionsRedis: false,
      mentionsMtls: false,
    },
    {
      file: 'docs/premium-shared-tenant-catalog.md',
      exists: false,
      mentionsTenant: false,
      mentionsServiceClient: false,
      mentionsRedis: false,
      mentionsMtls: false,
    },
  ]);

  const markdown = renderMarkdown(inventory);
  assert.match(markdown, /Runtime behavior unchanged/);
  assert.match(markdown, /External AI and service-client ingest contracts remain stable/);
  assert.match(markdown, /alerts.detail/);
});

test('preserves generatedAt when inventory content is unchanged', async () => {
  const repoRoot = await makeFixtureRepo();
  const outDir = path.join(repoRoot, 'artifacts/architecture/latest');
  await writeArchitectureInventory(repoRoot, outDir);

  const inventoryPath = path.join(outDir, 'architecture-inventory.json');
  const first = JSON.parse(await readFile(inventoryPath, 'utf8'));
  first.generatedAt = '2000-01-01T00:00:00.000Z';
  await writeFile(inventoryPath, `${JSON.stringify(first, null, 2)}\n`, 'utf8');

  await writeArchitectureInventory(repoRoot, outDir);
  const second = JSON.parse(await readFile(inventoryPath, 'utf8'));
  assert.equal(second.generatedAt, '2000-01-01T00:00:00.000Z');
});

test('catalogs the shared Watchlist recognition command and audited RPC sender', async () => {
  const repoRoot = await makeFixtureRepo();
  const contract = 'libs/contracts/src/watchlist-recognition-v1.ts';
  const handler = 'services/watchlist/src/domains/watchlist/watchlist.controller.ts';
  const sender = 'services/api-gateway/src/api/watchlist/watchlist.service.ts';
  const command = 'watchlist.recognitions.ingest.v1';

  for (const file of [contract, handler, sender]) {
    const source = await readFile(new URL('../../' + file, import.meta.url), 'utf8');
    await writeFileEnsured(path.join(repoRoot, file), source);
  }

  const inventory = await buildArchitectureInventory(repoRoot);
  assert.deepEqual(inventory.messagePatterns.filter(entry => entry.command === command), [
    { file: handler, command },
  ]);
  assert.deepEqual(inventory.gatewayClientSends.filter(entry => entry.command === command), [
    { file: sender, command },
  ]);
});

test('resolves nested command constants without leaf collisions and preserves unresolved references', async () => {
  const repoRoot = await makeFixtureRepo();
  await writeFileEnsured(
    path.join(repoRoot, 'libs/contracts/src/nested-commands.ts'),
    [
      'export const API_GATEWAY_INTERNAL_COMMANDS = {',
      '  forensics: {',
      '    executionConfig: {',
      "      currentGet: 'forensics.execution-config.current.get',",
      "      revise: 'forensics.execution-config.revise',",
      '      unresolved: MISSING_INTERNAL_COMMANDS.ownerRead,',
      '    },',
      '  },',
      "  first: { detail: 'first.detail' },",
      "  second: { detail: 'second.detail' },",
      '  alerts: { detail: ALERTS_OBJECT_INTERNAL_COMMANDS.detail },',
      '} as const;',
      '',
    ].join('\n'),
  );
  await writeFileEnsured(
    path.join(repoRoot, 'services/api-gateway/src/nested.service.ts'),
    [
      "import { API_GATEWAY_INTERNAL_COMMANDS } from '@veyviz/contracts';",
      'client.send({ cmd: API_GATEWAY_INTERNAL_COMMANDS.forensics.executionConfig.currentGet, }, payload);',
      'client.send({ cmd: API_GATEWAY_INTERNAL_COMMANDS.forensics.executionConfig.revise, }, payload);',
      'client.send({ cmd: API_GATEWAY_INTERNAL_COMMANDS.first.detail }, payload);',
      'client.send({ cmd: API_GATEWAY_INTERNAL_COMMANDS.second.detail }, payload);',
      'client.send({ cmd: API_GATEWAY_INTERNAL_COMMANDS.alerts.detail }, payload);',
      'client.send({ cmd: API_GATEWAY_INTERNAL_COMMANDS.forensics.executionConfig.unresolved }, payload);',
      'client.send({ cmd: UNDECLARED_INTERNAL_COMMANDS.ownerRead }, payload);',
      'client.send({ cmd: unresolvedCommand }, payload);',
      '',
    ].join('\n'),
  );
  await writeFileEnsured(
    path.join(repoRoot, 'services/alerts/src/nested.controller.ts'),
    [
      "import { MessagePattern } from '@nestjs/microservices';",
      "import { API_GATEWAY_INTERNAL_COMMANDS } from '@veyviz/contracts';",
      'class NestedController {',
      '  @MessagePattern({ cmd: API_GATEWAY_INTERNAL_COMMANDS',
      '    .forensics.executionConfig.currentGet, })',
      '  current() { return null; }',
      '  @MessagePattern({ cmd: API_GATEWAY_INTERNAL_COMMANDS.forensics.executionConfig.unresolved })',
      '  unresolved() { return null; }',
      '}',
      '',
    ].join('\n'),
  );

  const inventory = await buildArchitectureInventory(repoRoot);
  const gatewayCommands = inventory.gatewayClientSends
    .filter((item) => item.file === 'services/api-gateway/src/nested.service.ts')
    .map((item) => item.command);
  assert.deepEqual(
    gatewayCommands,
    [
      'alerts.detail',
      'first.detail',
      'forensics.execution-config.current.get',
      'forensics.execution-config.revise',
      'second.detail',
    ].sort((left, right) => left.localeCompare(right)),
  );
  assert.deepEqual(
    inventory.messagePatterns
      .filter((item) => item.file === 'services/alerts/src/nested.controller.ts')
      .map((item) => item.command),
    ['forensics.execution-config.current.get'],
  );
  assert.deepEqual(
    inventory.unresolvedCommandReferences.filter(
      (item) => item.file === 'services/api-gateway/src/nested.service.ts',
    ),
    [
      {
        file: 'services/api-gateway/src/nested.service.ts',
        source: 'gatewayClientSend',
        reference: 'API_GATEWAY_INTERNAL_COMMANDS.forensics.executionConfig.unresolved',
        unresolvedTarget: 'MISSING_INTERNAL_COMMANDS.ownerRead',
      },
      {
        file: 'services/api-gateway/src/nested.service.ts',
        source: 'gatewayClientSend',
        reference: 'UNDECLARED_INTERNAL_COMMANDS.ownerRead',
        unresolvedTarget: undefined,
      },
      {
        file: 'services/api-gateway/src/nested.service.ts',
        source: 'gatewayClientSend',
        reference: 'unresolvedCommand',
        unresolvedTarget: undefined,
      },
    ],
  );
  assert.deepEqual(
    inventory.unresolvedCommandReferences.filter(
      (item) => item.file === 'services/alerts/src/nested.controller.ts',
    ),
    [
      {
        file: 'services/alerts/src/nested.controller.ts',
        source: 'messagePattern',
        reference: 'API_GATEWAY_INTERNAL_COMMANDS.forensics.executionConfig.unresolved',
        unresolvedTarget: 'MISSING_INTERNAL_COMMANDS.ownerRead',
      },
    ],
  );
});

test('resolves audited Forensics human forwarding helpers without claiming arbitrary helpers', async () => {
  const repoRoot = await makeFixtureRepo();
  await writeFileEnsured(path.join(repoRoot, 'libs/contracts/src/forensics-commands.ts'),
    "export const API_GATEWAY_INTERNAL_COMMANDS = { forensics: { searchesStart: 'forensics.searches.start', searchesGet: 'forensics.searches.get', searchesCancel: 'forensics.searches.cancel', searchesRetry: 'forensics.searches.retry' } } as const;");
  const calls = ['sendPublicStatus(API_GATEWAY_INTERNAL_COMMANDS.forensics.searchesStart, payload)',
    'sendPublicStatus(API_GATEWAY_INTERNAL_COMMANDS.forensics.searchesGet, payload)',
    'mutateSearch(API_GATEWAY_INTERNAL_COMMANDS.forensics.searchesCancel, id, body)',
    'mutateSearch(API_GATEWAY_INTERNAL_COMMANDS.forensics.searchesRetry, id, body)'].map(call => `this.${call};`).join('\n');
  await writeFileEnsured(path.join(repoRoot, 'services/api-gateway/src/api/forensics/forensics.service.ts'), calls);
  await writeFileEnsured(path.join(repoRoot, 'services/api-gateway/src/unrelated-helper.service.ts'), calls);
  const inventory = await buildArchitectureInventory(repoRoot);
  assert.deepEqual(inventory.gatewayClientSends.filter(item => item.command.startsWith('forensics.searches.')), [
    'forensics.searches.cancel', 'forensics.searches.get', 'forensics.searches.retry', 'forensics.searches.start',
  ].map(command => ({ file: 'services/api-gateway/src/api/forensics/forensics.service.ts', command })));
});

test('resolves closed Forensics evidence templates and the generic mobile aggregate sender only at audited paths', async () => {
  const repoRoot = await makeFixtureRepo();
  const forensics = [
    'class ForensicsGateway {',
    "  private async sendEvidenceUpload(operation: 'reserve' | 'lookup' | 'complete', body: unknown) {",
    '    const command = `forensics.evidence-upload.${operation}`;',
    '    return this.client.send({ cmd: command }, body);',
    '  }',
    '}',
  ].join('\n');
  const mobile = 'this.sendWithScope<unknown>(MOBILE_EXPERIENCE_INTERNAL_COMMANDS.alertAggregate, payload);';
  await writeFileEnsured(path.join(repoRoot, 'libs/contracts/src/mobile-commands.ts'),
    "export const MOBILE_EXPERIENCE_INTERNAL_COMMANDS = { alertAggregate: 'mobile.v1.alerts.aggregate', future: 'mobile.v1.future' } as const;");
  await writeFileEnsured(path.join(repoRoot, 'services/api-gateway/src/api/forensics/forensics.service.ts'), forensics);
  await writeFileEnsured(path.join(repoRoot, 'services/api-gateway/src/api/mobile/mobile-experience.client.ts'), mobile);
  await writeFileEnsured(path.join(repoRoot, 'services/api-gateway/src/unrelated-evidence.service.ts'), forensics + '\n' + mobile);
  const inventory = await buildArchitectureInventory(repoRoot);
  assert.deepEqual(inventory.gatewayClientSends.filter(item =>
    item.command.startsWith('forensics.evidence-upload.') || item.command.startsWith('mobile.v1.')), [
    ...['complete', 'lookup', 'reserve'].map(operation => ({
      file: 'services/api-gateway/src/api/forensics/forensics.service.ts',
      command: `forensics.evidence-upload.${operation}`,
    })),
    { file: 'services/api-gateway/src/api/mobile/mobile-experience.client.ts', command: 'mobile.v1.alerts.aggregate' },
  ]);
  await writeFileEnsured(path.join(repoRoot, 'services/api-gateway/src/api/forensics/forensics.service.ts'),
    forensics.replace("'reserve' | 'lookup' | 'complete'", 'string'));
  const open = await buildArchitectureInventory(repoRoot);
  assert.equal(open.gatewayClientSends.some(item => item.command.startsWith('forensics.evidence-upload.')), false);
});

test('resolves Gateway helper forwarding, local command choices, and typed command templates', async () => {
  const repoRoot = await makeFixtureRepo();
  await writeFileEnsured(
    path.join(repoRoot, 'services/api-gateway/src/api/device/device.service.ts'),
    [
      'class DeviceGateway {',
      '  rawSendTopology(cmd: string, payload: unknown) { return this.identityClient.send({ cmd }, payload); }',
      '  sendTopology(cmd: string, payload: unknown) { return this.rawSendTopology(cmd, payload); }',
      "  enroll() { return this.sendTopology('device.enroll', {}); }",
      "  bootstrapToken() { return this.sendTopology<{ data: Record<string, unknown> }>('device.bootstrap-token.issue', {}); }",
      '}',
      '',
    ].join('\n'),
  );
  await writeFileEnsured(
    path.join(repoRoot, 'services/api-gateway/src/api/service-clients/service-clients.service.ts'),
    [
      'class ServiceClientsGateway {',
      '  sendIdentity(cmd: string, payload: unknown) {',
      '    return sendNestTcpInternalRpc(this.identityClient, { tenantId: "tenant-a", command: cmd, payload });',
      '  }',
      "  list() { return this.sendIdentity('service-client.registry.list', {}); }",
      "  bootstrapToken() { return this.sendIdentity<{ data: Record<string, unknown> }>('service-client.bootstrap-token.issue', {}); }",
      '}',
      '',
    ].join('\n'),
  );
  await writeFileEnsured(
    path.join(repoRoot, 'services/api-gateway/src/api/ai-jobs/ai-jobs.service.ts'),
    [
      "type AiJobAction = 'claim' | 'result';",
      'class AiJobsGateway {',
      '  execute(action: AiJobAction) {',
      '    const purpose = `forensics.ai-jobs.${action}`;',
      '    return this.inbox.send({ cmd: purpose }, {});',
      '  }',
      '}',
      '',
    ].join('\n'),
  );
  await writeFileEnsured(
    path.join(repoRoot, 'services/api-gateway/src/ws/dashboard-stats-subscriptions.ts'),
    [
      'class DashboardGateway {',
      "  stats(section: 'area-history' | 'site-estimate-history') {",
      "    const command = section === 'area-history' ? 'analytics.dashboard.areas.history' : 'analytics.dashboard.site.history';",
      '    return this.owner.send({ cmd: command }, {});',
      '  }',
      '}',
      '',
    ].join('\n'),
  );

  const inventory = await buildArchitectureInventory(repoRoot);
  const helperCommands = inventory.gatewayClientSends
    .filter(
      (item) =>
        item.file === 'services/api-gateway/src/api/device/device.service.ts' ||
        item.file === 'services/api-gateway/src/api/service-clients/service-clients.service.ts' ||
        item.file === 'services/api-gateway/src/api/ai-jobs/ai-jobs.service.ts' ||
        item.file === 'services/api-gateway/src/ws/dashboard-stats-subscriptions.ts',
    )
    .map((item) => item.command);
  assert.deepEqual(helperCommands, [
    'analytics.dashboard.areas.history',
    'analytics.dashboard.site.history',
    'device.bootstrap-token.issue',
    'device.enroll',
    'forensics.ai-jobs.claim',
    'forensics.ai-jobs.result',
    'service-client.bootstrap-token.issue',
    'service-client.registry.list',
  ]);
  assert.ok(
    inventory.unresolvedCommandReferences.some(
      (item) =>
        item.file === 'services/api-gateway/src/api/device/device.service.ts' &&
        item.reference === 'cmd',
    ),
    'the helper implementation parameter remains visible as unresolved source evidence',
  );
});

test('resolves literal and shared-constant V2 Gateway RPC senders without cataloging future declarations', async () => {
  const repoRoot = await makeFixtureRepo();
  await writeFileEnsured(
    path.join(repoRoot, 'libs/contracts/src/measurement-v2-commands.ts'),
    `export const MEASUREMENT_V2_INGEST_COMMANDS = {
      submitCrossingObservation: 'analytics.crossing-observation.submit',
      submitFuture: 'analytics.future-not-implemented',
    } as const;\n`,
  );
  await writeFileEnsured(
    path.join(repoRoot, 'services/api-gateway/src/api/topology/ai-rule-measurements.service.ts'),
    `function ingest() { return sendNestTcpInternalRpc(this.analyticsClient, {
      command: 'analytics.measurement-frame.submit', tenantId, payload: body
    }); }
    function crossing() { return sendNestTcpInternalRpc(this.analyticsClient, {
      command: MEASUREMENT_V2_INGEST_COMMANDS.submitCrossingObservation, tenantId, payload: body
    }); }
    const futureDeclaration = 'analytics.measurement-frame.batch.submit';\n`,
  );
  const inventory = await buildArchitectureInventory(repoRoot);
  assert.deepEqual(inventory.gatewayClientSends.filter(item => item.file.endsWith('ai-rule-measurements.service.ts')).map(item => item.command),
    ['analytics.crossing-observation.submit', 'analytics.measurement-frame.submit']);
});

test('records the audited LPR senders and the private Ticketing resolution handler', async () => {
  const repoRoot = await makeFixtureRepo();
  const lprSender = 'services/api-gateway/src/api/lpr/lpr-authority-routing.service.ts';
  const mediaSender = 'services/api-gateway/src/api/media/media.service.ts';
  const ticketHandler = 'services/alerts/src/domains/alerts/alerts.controller.ts';
  const resolution = 'alerts.ledger.ticket-resolution.accept.v3';
  const snapshot = 'lpr.snapshot-uploads.issue.v1';
  const metadata = 'lpr.lnpr_event.media_metadata';
  const snapshotCall =
    'this.sendNative(API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.snapshotUpload, payload);';
  const metadataCall = `this.sendMediaMetadata<MediaMetadata>(this.lprClient, {
    command: API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.recognitionSnapshotMediaMetadata,
    tenantId, payload,
  });`;

  await writeFileEnsured(
    path.join(repoRoot, 'libs/contracts/src/api-gateway-commands.ts'),
    `export const API_GATEWAY_INTERNAL_COMMANDS = { nativeLpr: {
      snapshotUpload: '${snapshot}', recognitionSnapshotMediaMetadata: '${metadata}',
    } } as const;`,
  );
  await writeFileEnsured(
    path.join(repoRoot, 'libs/contracts/src/incident-task-context-v3.ts'),
    `export const TICKET_INCIDENT_RESOLUTION_COMMAND_V3 = '${resolution}' as const;`,
  );
  await writeFileEnsured(path.join(repoRoot, lprSender), snapshotCall);
  await writeFileEnsured(path.join(repoRoot, mediaSender), metadataCall);
  await writeFileEnsured(
    path.join(repoRoot, 'services/api-gateway/src/unrelated.service.ts'),
    `${snapshotCall}\n${metadataCall}`,
  );
  await writeFileEnsured(
    path.join(repoRoot, ticketHandler),
    'class Alerts { @MessagePattern({ cmd: TICKET_INCIDENT_RESOLUTION_COMMAND_V3 }) accept() {} }',
  );
  await writeFileEnsured(
    path.join(repoRoot, 'services/operations-ledger/src/services/ledger-fact-dispatcher.ts'),
    'client.send({ cmd: TICKET_INCIDENT_RESOLUTION_COMMAND_V3 }, payload);',
  );

  const inventory = await buildArchitectureInventory(repoRoot);
  const commands = new Set([snapshot, metadata, resolution]);
  assert.deepEqual(inventory.gatewayClientSends.filter((item) => commands.has(item.command)), [
    { file: mediaSender, command: metadata },
    { file: lprSender, command: snapshot },
  ]);
  assert.deepEqual(inventory.messagePatterns.filter((item) => item.command === resolution), [
    { file: ticketHandler, command: resolution },
  ]);
});

test('records implemented versioned Ledger senders without promoting unused constants', async () => {
  const repoRoot = await makeFixtureRepo();
  await writeFileEnsured(path.join(repoRoot, 'libs/contracts/src/api-gateway-commands.ts'), `
    export const API_GATEWAY_INTERNAL_COMMANDS = { operationsLedger: {
      eventsReviewV2: 'operations.ledger.events.review.v2',
      exceptionsDecisionV2: 'operations.ledger.exceptions.decision.v2',
      tasksAction: 'operations.ledger.tasks.action.v1',
      taskPolicyList: 'operations.ledger.task-policy.list.v1',
      taskPolicyRead: 'operations.ledger.task-policy.read.v1',
      taskPolicyWrite: 'operations.ledger.task-policy.write.v1',
      tasksCapabilities: 'operations.ledger.tasks.capabilities.v1',
      future: 'operations.ledger.future',
    } } as const;
  `);
  await writeFileEnsured(path.join(repoRoot, 'services/api-gateway/src/api/operations-ledger/operations-ledger.service.ts'), `
    class Ledger {
      review() { return this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.eventsReviewV2, payload); }
      decide() { return this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.exceptionsDecisionV2, payload); }
      task() { return this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.tasksAction, payload); }
      list() { return this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.taskPolicyList, payload); }
      read() { return this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.taskPolicyRead, payload); }
      write() { return this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.taskPolicyWrite, payload); }
      capabilities() { return this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.tasksCapabilities, payload); }
      wrongHelper() { return this.other(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.future, payload); }
      send(cmd, payload) { return this.client.send({ cmd }, payload); }
    }
    const future = API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.future;
  `);
  const inventory = await buildArchitectureInventory(repoRoot);
  assert.deepEqual(inventory.gatewayClientSends.filter(item => item.file.endsWith('operations-ledger.service.ts')).map(item => item.command), [
    'operations.ledger.events.review.v2', 'operations.ledger.exceptions.decision.v2',
    'operations.ledger.task-policy.list.v1', 'operations.ledger.task-policy.read.v1', 'operations.ledger.task-policy.write.v1',
    'operations.ledger.tasks.action.v1', 'operations.ledger.tasks.capabilities.v1',
  ]);
});

test('does not attribute named Ledger policy aliases to unrelated helpers or files', async () => {
  const repoRoot = await makeFixtureRepo();
  await writeFileEnsured(path.join(repoRoot, 'libs/contracts/src/api-gateway-commands.ts'), `
    export const API_GATEWAY_INTERNAL_COMMANDS = { operationsLedger: {
      taskPolicyList: 'operations.ledger.task-policy.list.v1',
      taskPolicyRead: 'operations.ledger.task-policy.read.v1',
      taskPolicyWrite: 'operations.ledger.task-policy.write.v1',
      tasksCapabilities: 'operations.ledger.tasks.capabilities.v1',
    } } as const;
  `);
  await writeFileEnsured(path.join(repoRoot, 'services/api-gateway/src/api/operations-ledger/operations-ledger.service.ts'), `
    class Ledger {
      wrong() { return this.other(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.taskPolicyList, payload); }
    }
    const unused = API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.taskPolicyRead;
  `);
  await writeFileEnsured(path.join(repoRoot, 'services/api-gateway/src/api/other/other.service.ts'), `
    class Other {
      wrong() { return this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.taskPolicyWrite, payload); }
      wrongAgain() { return this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.tasksCapabilities, payload); }
    }
  `);
  const inventory = await buildArchitectureInventory(repoRoot);
  const names = new Set(['operations.ledger.task-policy.list.v1', 'operations.ledger.task-policy.read.v1',
    'operations.ledger.task-policy.write.v1', 'operations.ledger.tasks.capabilities.v1']);
  assert.deepEqual(inventory.gatewayClientSends.filter(item => names.has(item.command)), []);
});
test('records only invoked claimed-work authority commands from the audited Gateway adapter', async () => {
  const repoRoot = await makeFixtureRepo();
  await writeFileEnsured(path.join(repoRoot, 'services/api-gateway/src/api/topology/measurement-work-gateway.client.ts'), `
    class Work {
      authorize() { return this.send('device_identity.ai-work.authorize-legacy.v1', scope); }
      resolve() { return this.send('device_identity.ai-work.resolve.v1', claim); }
      send(cmd, payload) { return this.identity.send({cmd}, payload); }
    }
    const unused = 'device_identity.ai-work.future';
  `);
  const inventory = await buildArchitectureInventory(repoRoot);
  assert.deepEqual(inventory.gatewayClientSends.filter(item => item.file.endsWith('measurement-work-gateway.client.ts')).map(item => item.command),
    ['device_identity.ai-work.authorize-legacy.v1', 'device_identity.ai-work.resolve.v1']);
});

test('records actual Ledger queue, generic IAM and tenantId-first entitlement calls', async () => {
  const repoRoot = await makeFixtureRepo();
  const files = {
    'operations-ledger/operations-ledger.service.ts': `class Ledger {
      queue() { return this.send('operations.ledger.role-queue.list.v1', payload); }
      ack() { return this.send('operations.ledger.role-queue.ack.v1', payload); }
      policy() { return this.send('operations.ledger.task-policy.read.v1', payload); }
      wrong() { return this.other('operations.ledger.role-queue.future.v1', payload); }
    }`,
    'iam/iam.service.ts': `class Iam {
      roles() { return this.sendIam<{ activeRoleIds: string[]; matchedRoleIds?: string[] }>('iam.task-roles.resolve.v1', { tenantId, body }); }
      enabled() { return this.sendIam('iam.staff-enabled.read.v1', {tenantId,body}); }
      labels() { return this.sendIam('iam.staff-labels.read.v1', {tenantId,body}); }
      wrong() { return this.other('iam.task-roles.future.v1', payload); }
    }`,
    'service-clients/service-clients.service.ts': `import {sendNestTcpInternalRpc} from '@veyviz/internal-rpc';
      function read() { return sendNestTcpInternalRpc(this.tenancyClient, { tenantId,
        command: 'tenancy.measurement-ai-plan.read-current.v1', payload: withSharedInternalToken({ tenantId }) }, retry); }
      const unused = {command: 'tenancy.measurement-ai-plan.unused.v1'};`,
  };
  for (const [name, source] of Object.entries(files)) await writeFileEnsured(path.join(repoRoot, 'services/api-gateway/src/api', name), source);
  const inventory = await buildArchitectureInventory(repoRoot);
  const calls = inventory.gatewayClientSends.filter(item => Object.keys(files).some(name => item.file.endsWith(name)));
  assert.deepEqual(calls.map(item => item.command), [
    'iam.staff-enabled.read.v1', 'iam.staff-labels.read.v1', 'iam.task-roles.resolve.v1', 'operations.ledger.role-queue.ack.v1', 'operations.ledger.role-queue.list.v1',
    'operations.ledger.task-policy.read.v1', 'tenancy.measurement-ai-plan.read-current.v1',
  ]);
});

test('does not promote unused or wrong-helper authority references or unrelated files', async () => {
  const repoRoot = await makeFixtureRepo();
  await writeFileEnsured(path.join(repoRoot, 'services/api-gateway/src/api/iam/iam.service.ts'), `
    const unused = 'iam.task-roles.resolve.v1';const unusedStaff='iam.staff-enabled.read.v1';const unusedLabel='iam.staff-labels.read.v1';
    class Iam { wrong() { return this.other('iam.task-roles.resolve.v1', payload); } wrongStaff(){return this.other('iam.staff-enabled.read.v1',payload);} wrongLabel(){return this.other('iam.staff-labels.read.v1',payload);} }
  `);
  await writeFileEnsured(path.join(repoRoot, 'services/api-gateway/src/api/operations-ledger/operations-ledger.service.ts'), `
    const unused = 'operations.ledger.role-queue.list.v1';
    class Ledger { wrong() { return this.other('operations.ledger.role-queue.ack.v1', payload); } }
  `);
  await writeFileEnsured(path.join(repoRoot, 'services/api-gateway/src/api/service-clients/service-clients.service.ts'), `
    const unused = {tenantId, command: 'tenancy.measurement-ai-plan.read-current.v1'};
    function wrong() { return anotherRpc(client, {tenantId, command: 'tenancy.measurement-ai-plan.read-current.v1'}); }
  `);
  await writeFileEnsured(path.join(repoRoot, 'services/api-gateway/src/api/other/other.service.ts'), `
    class Other { labels(){return this.sendIam('iam.staff-labels.read.v1',payload);} enabled(){return this.sendIam('iam.staff-enabled.read.v1',payload);} roles() { return this.sendIam('iam.task-roles.resolve.v1', payload); }
      queue() { return this.send('operations.ledger.role-queue.list.v1', payload); } }
    function read() { return sendNestTcpInternalRpc(client, {tenantId, command: 'tenancy.measurement-ai-plan.read-current.v1'}); }
  `);
  const inventory = await buildArchitectureInventory(repoRoot);
  const commands = new Set(['iam.staff-enabled.read.v1','iam.staff-labels.read.v1','iam.task-roles.resolve.v1', 'operations.ledger.role-queue.ack.v1',
    'operations.ledger.role-queue.list.v1', 'tenancy.measurement-ai-plan.read-current.v1']);
  assert.deepEqual(inventory.gatewayClientSends.filter(item => commands.has(item.command)), []);
});

test('records only actual manual visit senders and excludes unrelated helpers', async () => {
  const repoRoot = await makeFixtureRepo();
  await writeFileEnsured(path.join(repoRoot, 'libs/contracts/src/api-gateway-commands.ts'), `
    export const API_GATEWAY_INTERNAL_COMMANDS = { operationsLedger: {
      eventsReviewV2: 'operations.ledger.events.review.v2',
      exceptionsDecisionV2: 'operations.ledger.exceptions.decision.v2',
      tasksAction: 'operations.ledger.tasks.action.v1',
      tasksCapabilities: 'operations.ledger.tasks.capabilities.v1',
      taskPolicyRead: 'operations.ledger.task-policy.read.v1',
      taskPolicyWrite: 'operations.ledger.task-policy.write.v1',
      visitsChoices: 'operations.ledger.visits.choices.v1',
      visitsCreate: 'operations.ledger.visits.create.v1',
      visitsList: 'operations.ledger.visits.list.v1',
      visitsTransition: 'operations.ledger.visits.transition.v1',
      future: 'operations.ledger.future',
    } } as const;
  `);
  await writeFileEnsured(path.join(repoRoot, 'services/api-gateway/src/api/operations-ledger/operations-ledger.service.ts'), `
    class Ledger {
      review() { return this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.eventsReviewV2, payload); }
      decide() { return this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.exceptionsDecisionV2, payload); }
      task() { return this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.tasksAction, payload); }
      capabilities() { return this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.tasksCapabilities, payload); }
      read() { return this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.taskPolicyRead, payload); }
      write() { return this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.taskPolicyWrite, payload); }
      queue() { return this.send('operations.ledger.role-queue.list.v1', payload); }
      ack() { return this.send('operations.ledger.role-queue.ack.v1', payload); }
      choices() { return this.sendVisit(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.visitsChoices, payload); }
      create() { return this.sendVisit(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.visitsCreate, payload); }
      list() { return this.sendVisit(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.visitsList, payload); }
      transition() { return this.sendVisit(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.visitsTransition, payload); }
      unrelated() { return this.sendVisit(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.future, payload); }
      another() { return this.other(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.visitsCreate, payload); }
      send(cmd, payload) { return this.client.send({ cmd }, payload); }
    }
    const future = API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.future;
  `);
  await writeFileEnsured(path.join(repoRoot, 'services/api-gateway/src/api/unrelated.service.ts'), `
    this.sendVisit(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.visitsCreate, payload);
  `);
  const inventory = await buildArchitectureInventory(repoRoot);
  assert.deepEqual(inventory.gatewayClientSends.filter(item => item.file.endsWith('operations-ledger.service.ts')).map(item => item.command), [
    'operations.ledger.events.review.v2', 'operations.ledger.exceptions.decision.v2',
    'operations.ledger.role-queue.ack.v1', 'operations.ledger.role-queue.list.v1',
    'operations.ledger.task-policy.read.v1', 'operations.ledger.task-policy.write.v1',
    'operations.ledger.tasks.action.v1', 'operations.ledger.tasks.capabilities.v1',
    'operations.ledger.visits.choices.v1', 'operations.ledger.visits.create.v1', 'operations.ledger.visits.list.v1', 'operations.ledger.visits.transition.v1',
  ]);
  assert.equal(inventory.gatewayClientSends.some(item => item.file.endsWith('unrelated.service.ts')), false);
  await writeFileEnsured(path.join(repoRoot, 'services/api-gateway/src/api/operations-ledger/operations-ledger.service.ts'), `
    const uncalled = API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.visitsTransition;
    this.other(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.visitsCreate, payload);
    this.other(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.taskPolicyRead, payload);
    this.send('operations.ledger.role-queue.unrelated.v1', payload);
  `);
  const withoutCalls = await buildArchitectureInventory(repoRoot);
  assert.equal(withoutCalls.gatewayClientSends.some(item => item.file.endsWith('operations-ledger.service.ts')), false);
});

async function makeFixtureRepo() {
  const repoRoot = await mkdtemp(path.join(os.tmpdir(), 'veyviz-architecture-inventory-'));

  await writeJson(path.join(repoRoot, 'package.json'), {
    private: true,
    workspaces: ['services/*'],
  });
  await writeJson(path.join(repoRoot, 'services/alerts/package.json'), {
    name: '@veyviz/alerts',
  });
  await writeFileEnsured(
    path.join(repoRoot, 'services/alerts/Dockerfile'),
    'FROM node:20-alpine\n',
  );
  await writeFileEnsured(
    path.join(repoRoot, 'services/alerts/src/alerts.controller.ts'),
    [
      "import { MessagePattern, Payload } from '@nestjs/microservices';",
      "import { ALERTS_OBJECT_INTERNAL_COMMANDS } from '@veyviz/contracts';",
      'class AlertsController {',
      '  @MessagePattern({ cmd: ALERTS_OBJECT_INTERNAL_COMMANDS.detail })',
      '  create(@Payload() payload: any) {',
      '    return payload;',
      '  }',
      '}',
      '',
    ].join('\n'),
  );
  await writeFileEnsured(
    path.join(repoRoot, 'services/alerts/src/mongo.ts'),
    [
      "const uri = 'mongodb://mongo:27017/veyviz';",
      "const db = process.env.MONGO_DB || 'veyviz';",
      'export { uri, db };',
      '',
    ].join('\n'),
  );

  await writeJson(path.join(repoRoot, 'services/api-gateway/package.json'), {
    name: '@veyviz/api-gateway',
  });
  await writeFileEnsured(
    path.join(repoRoot, 'services/api-gateway/src/alerts.service.ts'),
    [
      'const client = createClient({',
      "  hostEnvKeys: ['ALERTS_SERVICE_HOST', 'ALERTS_HOST'],",
      "  portEnvKeys: ['ALERTS_SERVICE_PORT', 'ALERTS_PORT'],",
      '});',
      'client.send({ cmd: ALERTS_OBJECT_INTERNAL_COMMANDS.detail }, payload);',
      '',
    ].join('\n'),
  );

  await writeFileEnsured(
    path.join(repoRoot, 'libs/contracts/src/api-gateway-commands.ts'),
    [
      'export const ALERTS_OBJECT_INTERNAL_COMMANDS = {',
      "  detail: 'alerts.detail',",
      "  acknowledge: 'alerts.acknowledge',",
      '} as const;',
      '',
    ].join('\n'),
  );

  await writeFileEnsured(
    path.join(repoRoot, 'deploy/k8s/base/alerts/deployment.yaml'),
    [
      'apiVersion: apps/v1',
      'kind: Deployment',
      'metadata:',
      '  name: alerts-service',
      'spec:',
      '  template:',
      '    spec:',
      '      containers:',
      '        - name: alerts-service',
      '          readinessProbe:',
      '            tcpSocket:',
      '              port: 7001',
      '',
    ].join('\n'),
  );
  await writeFileEnsured(
    path.join(repoRoot, 'tmp/vevyiz-tenants-rendered.yaml'),
    [
      'apiVersion: apps/v1',
      'kind: Deployment',
      'metadata:',
      '  name: rendered-temporary-output',
      'spec:',
      '  template:',
      '    spec:',
      '      containers:',
      '        - name: rendered-temporary-output',
      '          readinessProbe:',
      '            tcpSocket:',
      '              port: 7001',
      '',
    ].join('\n'),
  );

  await writeFileEnsured(
    path.join(repoRoot, 'docs/external-service-ingest-spec.md'),
    'Tenant-scoped service-client mTLS contract.\n',
  );

  return repoRoot;
}

async function writeJson(filePath, value) {
  await writeFileEnsured(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

async function writeFileEnsured(filePath, content) {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, content, 'utf8');
}


test('finds the actual audited media preflight sender and never invents a dynamic call', async () => {
  const repoRoot = await makeFixtureRepo();
  const mediaPath = 'services/api-gateway/src/api/media/media.service.ts';
  const contractsPath = 'libs/contracts/src/api-gateway-commands.ts';
  const actual = await readFile(new URL(`../../${mediaPath}`, import.meta.url), 'utf8');
  const contracts = await readFile(new URL(`../../${contractsPath}`, import.meta.url), 'utf8');
  const call = /(\bclient\.send\(\s*\{\s*cmd:\s*)API_GATEWAY_INTERNAL_COMMANDS\.alerts\.ingestCameraPreflight(?=\s*[,}])/;
  assert.match(actual, call, 'fixture must use the actual reviewed Gateway sender');
  await writeFileEnsured(path.join(repoRoot, contractsPath), contracts);
  const scan = async source => {
    await writeFileEnsured(path.join(repoRoot, mediaPath), source);
    const inventory = await buildArchitectureInventory(repoRoot, { generatedAt: '2026-06-02T00:00:00.000Z' });
    return inventory.gatewayClientSends.filter(row => row.file === mediaPath).map(row => row.command);
  };
  const valid = await scan(actual);
  assert(valid.includes('alerts.ingest.camera.preflight.v1'));
  const dynamic = await scan(actual.replace(call, '$1dynamicCameraPreflight'));
  assert(!dynamic.includes('alerts.ingest.camera.preflight.v1'), 'unresolved dynamic call cannot become a sender');
  const changed = await scan(actual.replace(call, "$1'alerts.ingest.camera.preflight.v2'"));
  assert(!changed.includes('alerts.ingest.camera.preflight.v1'));
  assert(changed.includes('alerts.ingest.camera.preflight.v2'));
  await writeFileEnsured(path.join(repoRoot, 'services/api-gateway/src/api/media/unaudited.service.ts'),
    "sendNestTcpInternalRpc(client, {command:'alerts.unreviewed', tenantId, payload});");
  const inventory = await buildArchitectureInventory(repoRoot, { generatedAt: '2026-06-02T00:00:00.000Z' });
  assert(!inventory.gatewayClientSends.some(row => row.command === 'alerts.unreviewed'));
});
