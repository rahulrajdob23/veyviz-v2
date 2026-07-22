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
