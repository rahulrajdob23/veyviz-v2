import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { scanApiGatewayThinness } from './check-api-gateway-thinness.mjs';

function makeRepo() {
  const root = mkdtempSync(path.join(tmpdir(), 'veyviz-gateway-thinness-'));
  mkdirSync(path.join(root, 'services/api-gateway/src/api/example'), {
    recursive: true,
  });
  return root;
}

function writeRepoFile(root, relativePath, text) {
  const target = path.join(root, ...relativePath.split('/'));
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, text, 'utf8');
}

test('passes guardrails for a minimal gateway source tree', () => {
  const root = makeRepo();
  try {
    writeRepoFile(
      root,
      'services/api-gateway/src/api/example/example.service.ts',
      "export class ExampleService { route() { return 'ok'; } }\n",
    );
    const result = scanApiGatewayThinness({ repoRoot: root });
    assert.equal(result.guardrailsPassed, true);
    assert.equal(result.fullThinnessPassed, true);
    assert.equal(result.directDbOwnership.violations.length, 0);
    assert.equal(result.rawCriticalCommandStrings.violations.length, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('detects direct database ownership inside API Gateway source', () => {
  const root = makeRepo();
  try {
    writeRepoFile(
      root,
      'services/api-gateway/src/api/example/example.service.ts',
      "import { MongooseModule } from '@nestjs/mongoose';\nexport const x = MongooseModule;\n",
    );
    const result = scanApiGatewayThinness({ repoRoot: root });
    assert.equal(result.guardrailsPassed, false);
    assert.equal(result.directDbOwnership.passed, false);
    assert.equal(result.directDbOwnership.violations[0].id, 'mongoose-module');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('detects raw high-risk command strings outside tests', () => {
  const root = makeRepo();
  try {
    writeRepoFile(
      root,
      'services/api-gateway/src/api/example/example.service.ts',
      "export const pattern = { cmd: 'notification-deliveries.list' };\n",
    );
    writeRepoFile(
      root,
      'services/api-gateway/src/api/example/example.service.spec.ts',
      "export const command = 'reports.run';\n",
    );
    const result = scanApiGatewayThinness({ repoRoot: root });
    assert.equal(result.guardrailsPassed, false);
    assert.deepEqual(result.rawCriticalCommandStrings.violations, [
      {
        command: 'notification-deliveries.list',
        file: 'services/api-gateway/src/api/example/example.service.ts',
      },
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('records forbidden gateway product-brain dependencies as blockers without hard guardrail failure', () => {
  const root = makeRepo();
  try {
    writeRepoFile(
      root,
      'services/api-gateway/src/api/forensics/forensics.service.ts',
      "import { RecordingsService } from '../recordings/recordings.service';\nexport class ForensicsService { constructor(private recordings: RecordingsService) {} }\n",
    );
    const result = scanApiGatewayThinness({ repoRoot: root });
    const blocker = result.knownThinnessBlockers.find(
      (item) => item.id === 'GATEWAY_FORENSICS_ORCHESTRATION',
    );
    assert.equal(result.guardrailsPassed, true);
    assert.equal(result.fullThinnessPassed, false);
    assert.equal(blocker.status, 'BLOCKED');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('allows a route adapter file after domain state and orchestration move owner-side', () => {
  const root = makeRepo();
  try {
    writeRepoFile(
      root,
      'services/api-gateway/src/api/live/live-hd-lease.service.ts',
      'export class LiveHdLeaseService { create() { return this.owner.create(); } }\n',
    );
    const result = scanApiGatewayThinness({ repoRoot: root });
    const blocker = result.knownThinnessBlockers.find(
      (item) => item.id === 'GATEWAY_LIVE_HD_LEASE_STATE',
    );
    assert.equal(blocker.present, true);
    assert.equal(blocker.status, 'RESOLVED');
    assert.equal(result.fullThinnessPassed, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('detects gateway-owned runtime projection and stream ticket policy', () => {
  const root = makeRepo();
  try {
    writeRepoFile(
      root,
      'services/api-gateway/src/api/service-clients/service-clients.service.ts',
      'const allowed = process.env.INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS;\nfunction resolveIngestApiBase() { return allowed; }\n',
    );
    writeRepoFile(
      root,
      'services/api-gateway/src/api/device/device.service.ts',
      'export class DeviceService { issuePublishTicket() {} requirePublishGrantPath() {} }\n',
    );
    const result = scanApiGatewayThinness({ repoRoot: root });
    const serviceClient = result.knownThinnessBlockers.find(
      (item) => item.id === 'GATEWAY_SERVICE_CLIENT_LIFECYCLE',
    );
    const device = result.knownThinnessBlockers.find(
      (item) => item.id === 'GATEWAY_DEVICE_LIFECYCLE',
    );
    assert.equal(serviceClient.status, 'BLOCKED');
    assert.equal(device.status, 'BLOCKED');
    assert.equal(result.fullThinnessPassed, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('detects IAM bootstrap, topology stream policy, and generic owner-token fallbacks', () => {
  const root = makeRepo();
  try {
    writeRepoFile(
      root,
      'services/api-gateway/src/api/internal/iam-bootstrap.controller.ts',
      'export class Controller { run() { return this.iamService.upsertPermission(); } }\n',
    );
    writeRepoFile(
      root,
      'services/topology/src/services/cameras.service.ts',
      'export class CamerasService { setStreamPolicy() { return this.publishStreamPolicy(); } }\n',
    );
    writeRepoFile(
      root,
      'services/runtime-config-controller/src/startup.ts',
      'const token = env.RUNTIME_CONFIG_INTERNAL_TOKEN?.trim() || env.INTERNAL_SERVICE_TOKEN?.trim();\n',
    );
    writeRepoFile(
      root,
      'services/api-gateway/src/common/internal-service-jwt.ts',
      'const secret = process.env.INTERNAL_SERVICE_JWT_SECRET || process.env.INTERNAL_SERVICE_TOKEN;\n',
    );
    const result = scanApiGatewayThinness({ repoRoot: root });
    const active = result.knownThinnessBlockers
      .filter((item) => item.status === 'BLOCKED')
      .map((item) => item.id);
    assert.deepEqual(active, [
      'GATEWAY_IAM_BOOTSTRAP_ORCHESTRATION',
      'TOPOLOGY_STREAM_POLICY_ORCHESTRATION',
      'RUNTIME_CONFIG_GENERIC_TOKEN_FALLBACK',
      'FORENSICS_GENERIC_TOKEN_FALLBACK',
    ]);
    assert.equal(result.fullThinnessPassed, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
