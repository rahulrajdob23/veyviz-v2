import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

const scriptPath = 'tools/deploy/check-redis-publisher-gateway-pki.ps1';
const repairPlanScriptPath = 'tools/deploy/plan-redis-publisher-gateway-pki-repair.ps1';
const rotateScriptPath = 'tools/deploy/rotate-redis-publisher-internal-http-pki.ps1';
const runbookPath = 'docs/redis-external-publisher-access.md';

function runHelper(input) {
  const dir = mkdtempSync(path.join(tmpdir(), 'redis-publisher-pki-'));
  const inputPath = path.join(dir, 'secret.json');
  writeFileSync(inputPath, JSON.stringify(input), 'utf8');

  try {
    return spawnSync(
      'powershell',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        scriptPath,
        '-InputJsonPath',
        inputPath,
        '-Json',
      ],
      { encoding: 'utf8' },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runRepairPlan(input) {
  const dir = mkdtempSync(path.join(tmpdir(), 'redis-publisher-pki-repair-'));
  const inputPath = path.join(dir, 'secret.json');
  writeFileSync(inputPath, JSON.stringify(input), 'utf8');

  try {
    return spawnSync(
      'powershell',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        repairPlanScriptPath,
        '-InputJsonPath',
        inputPath,
        '-Json',
      ],
      { encoding: 'utf8' },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('Redis publisher gateway PKI helper reports only key names when gateway material is missing', () => {
  const secretDataValue = 'BASE64-PEM-MATERIAL-MUST-NOT-PRINT';
  const result = runHelper({
    metadata: {
      name: 'internal-http-pki',
      namespace: 'vevyiz-tenants',
    },
    data: {
      'internal-http-ca.crt': secretDataValue,
      'node-extra-ca-bundle.crt': secretDataValue,
      'redis-publisher-gateway.crt': secretDataValue,
    },
  });

  assert.equal(result.status, 2);
  assert.doesNotMatch(result.stdout, new RegExp(secretDataValue));
  assert.doesNotMatch(result.stderr, new RegExp(secretDataValue));

  const output = JSON.parse(result.stdout);
  assert.equal(output.status, 'blocked');
  assert.equal(output.namespace, 'vevyiz-tenants');
  assert.equal(output.secretName, 'internal-http-pki');
  assert.deepEqual(output.missingKeys, ['redis-publisher-gateway.key']);
  assert.deepEqual(output.presentKeys, [
    'internal-http-ca.crt',
    'node-extra-ca-bundle.crt',
    'redis-publisher-gateway.crt',
  ]);
  assert.deepEqual(output.requiredKeys, [
    'internal-http-ca.crt',
    'node-extra-ca-bundle.crt',
    'redis-publisher-gateway.crt',
    'redis-publisher-gateway.key',
  ]);
});

test('Redis publisher gateway PKI helper exits ready when all required key names exist', () => {
  const result = runHelper({
    metadata: {
      name: 'internal-http-pki',
      namespace: 'vevyiz-tenants',
    },
    data: {
      'internal-http-ca.crt': 'ca',
      'node-extra-ca-bundle.crt': 'ca-bundle',
      'redis-publisher-gateway.crt': 'cert',
      'redis-publisher-gateway.key': 'key',
    },
  });

  assert.equal(result.status, 0);
  const output = JSON.parse(result.stdout);
  assert.equal(output.status, 'ready');
  assert.deepEqual(output.missingKeys, []);
  assert.deepEqual(output.presentKeys, [
    'internal-http-ca.crt',
    'node-extra-ca-bundle.crt',
    'redis-publisher-gateway.crt',
    'redis-publisher-gateway.key',
  ]);
});

test('Redis external publisher runbook points operators to the key-name-only PKI helper', () => {
  const runbook = readFileSync(runbookPath, 'utf8');

  assert.match(runbook, /check-redis-publisher-gateway-pki\.ps1/);
  assert.match(runbook, /plan-redis-publisher-gateway-pki-repair\.ps1/);
  assert.match(runbook, /rotate-redis-publisher-internal-http-pki\.ps1/);
  assert.match(runbook, /full-rotation-required/);
  assert.match(runbook, /append-signed-gateway-cert/);
  assert.match(runbook, /internal-http-ca\.key/);
  assert.match(runbook, /key-name-only/i);
  assert.match(runbook, /-Json/);
});

test('Redis publisher gateway PKI helper live path reads only metadata and key names', () => {
  const source = readFileSync(scriptPath, 'utf8');
  const repairPlanSource = readFileSync(repairPlanScriptPath, 'utf8');

  assert.match(source, /jsonpath="\{\.metadata\.namespace\}"/);
  assert.match(source, /jsonpath="\{\.metadata\.name\}"/);
  assert.match(source, /\{\{range \$k,\$v := \.data\}\}\{\{\$k\}\} \{\{end\}\}/);
  assert.doesNotMatch(source, /kubectl[\s\S]*get secret[\s\S]*-o json\s/u);
  assert.match(repairPlanSource, /jsonpath="\{\.metadata\.namespace\}"/);
  assert.match(repairPlanSource, /jsonpath="\{\.metadata\.name\}"/);
  assert.match(repairPlanSource, /\{\{range \$k,\$v := \.data\}\}\{\{\$k\}\} \{\{end\}\}/);
  assert.doesNotMatch(repairPlanSource, /kubectl[\s\S]*get secret[\s\S]*-o json\s/u);
});

test('Redis publisher PKI rotation helper adopts rotated material before runtime activation', () => {
  const source = readFileSync(rotateScriptPath, 'utf8');

  assert.match(source, /templates\/internal-http-pki\.yaml/);
  assert.match(source, /GetTempPath/);
  assert.match(source, /kubectl[\s\S]*apply[\s\S]*\$tempPath/u);
  assert.match(source, /helm[\s\S]*upgrade/u);
  assert.match(source, /redisPublisherBridge\.enabled=false/);
  assert.match(source, /redisPublisherGateway\.enabled=false/);
  assert.match(source, /redisPublisherGateway\.tailscale\.enabled=false/);
  assert.match(source, /rollout[\s\S]*restart/u);
  assert.match(source, /Remove-Item[\s\S]*\$tempPath/u);
});

test('Redis publisher gateway PKI repair plan requires full rotation when CA private key is absent', () => {
  const secretDataValue = 'BASE64-PEM-MATERIAL-MUST-NOT-PRINT';
  const result = runRepairPlan({
    metadata: {
      name: 'internal-http-pki',
      namespace: 'vevyiz-tenants',
    },
    data: {
      'internal-http-ca.crt': secretDataValue,
      'node-extra-ca-bundle.crt': secretDataValue,
      'alerts-service.crt': secretDataValue,
      'alerts-service.key': secretDataValue,
    },
  });

  assert.equal(result.status, 2);
  assert.doesNotMatch(result.stdout, new RegExp(secretDataValue));
  assert.doesNotMatch(result.stderr, new RegExp(secretDataValue));

  const output = JSON.parse(result.stdout);
  assert.equal(output.status, 'blocked');
  assert.equal(output.repairMode, 'full-rotation-required');
  assert.equal(output.canAppendSignedGatewayCert, false);
  assert.equal(output.caPrivateKeyPresent, false);
  assert.deepEqual(output.missingKeys, [
    'redis-publisher-gateway.crt',
    'redis-publisher-gateway.key',
  ]);
  assert.match(output.nextAction, /rotate or recreate approved internal-http-pki/i);
});

test('Redis publisher gateway PKI repair plan allows append only when CA private key exists', () => {
  const result = runRepairPlan({
    metadata: {
      name: 'internal-http-pki',
      namespace: 'vevyiz-tenants',
    },
    data: {
      'internal-http-ca.crt': 'ca',
      'internal-http-ca.key': 'ca-key',
      'node-extra-ca-bundle.crt': 'ca-bundle',
    },
  });

  assert.equal(result.status, 2);
  const output = JSON.parse(result.stdout);
  assert.equal(output.repairMode, 'append-signed-gateway-cert');
  assert.equal(output.canAppendSignedGatewayCert, true);
  assert.equal(output.caPrivateKeyPresent, true);
  assert.match(output.nextAction, /sign redis-publisher-gateway/i);
});
