import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';

const repoRoot = path.resolve(import.meta.dirname, '../..');
const harnessPath = path.join(
  repoRoot,
  'tools',
  'architecture',
  'phase-12i-synthetic-external-ai-ingest-harness.mjs',
);

function runHarness(env) {
  return spawnSync(process.execPath, [harnessPath, '--check-materials'], {
    cwd: repoRoot,
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      ...env,
    },
    encoding: 'utf8',
  });
}

test('material check reports exact missing operator inputs without secret contents', () => {
  const result = runHarness({});

  assert.equal(result.status, 2);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.mode, 'material-check');
  assert.equal(summary.materialAvailable, false);
  assert.deepEqual(summary.missingOperatorInput, [
    'TENANT_A_CERT_PATH',
    'TENANT_A_KEY_PATH',
    'TENANT_A_CA_PATH',
    'TENANT_B_CERT_PATH',
    'TENANT_B_KEY_PATH',
    'WRONG_CERT_PATH',
    'WRONG_KEY_PATH',
    'INGEST_URL',
    'TENANT_A_ID',
    'TENANT_B_ID',
    'SERVICE_CLIENT_ID',
    'AUDIT_EVIDENCE_URL',
    'METRICS_EVIDENCE_URL',
    'TRACE_EVIDENCE_URL',
  ]);
  assert.equal(summary.certMaterialPrinted, false);
  assert.equal(summary.rawPayloadPrinted, false);
});

test('material check validates local file paths without reading or printing file bodies', () => {
  const tempRoot = mkdtempSync(path.join(tmpdir(), 'phase-12i-material-check-'));
  try {
    const fileNames = [
      'tenant-a.crt',
      'tenant-a.key',
      'tenant-a-ca.crt',
      'tenant-b.crt',
      'tenant-b.key',
      'wrong.crt',
      'wrong.key',
    ];
    const files = Object.fromEntries(
      fileNames.map((name) => {
        const filePath = path.join(tempRoot, name);
        writeFileSync(filePath, `SECRET-BODY-${name}`, 'utf8');
        return [name, filePath];
      }),
    );

    const result = runHarness({
      TENANT_A_CERT_PATH: files['tenant-a.crt'],
      TENANT_A_KEY_PATH: files['tenant-a.key'],
      TENANT_A_CA_PATH: files['tenant-a-ca.crt'],
      TENANT_B_CERT_PATH: files['tenant-b.crt'],
      TENANT_B_KEY_PATH: files['tenant-b.key'],
      WRONG_CERT_PATH: files['wrong.crt'],
      WRONG_KEY_PATH: files['wrong.key'],
      INGEST_URL: 'https://hubingest.veyviz.com/ingest-api/api/topology/ai-rule-measurements',
      TENANT_A_ID: 'qa-tenant-a',
      TENANT_B_ID: 'qa-tenant-b',
      SERVICE_CLIENT_ID: 'synthetic-service-client',
      AUDIT_EVIDENCE_URL: 'https://hub.veyviz.com/web-api/audit?phase=12i',
      METRICS_EVIDENCE_URL: 'https://hub.veyviz.com/metrics',
      TRACE_EVIDENCE_URL: 'https://hub.veyviz.com/web-api/traces?phase=12i',
    });

    assert.equal(result.status, 0);
    const summary = JSON.parse(result.stdout);
    assert.equal(summary.materialAvailable, true);
    assert.deepEqual(summary.missingOperatorInput, []);
    assert.deepEqual(summary.missingFiles, []);
    assert.equal(result.stdout.includes('SECRET-BODY'), false);
    assert.equal(summary.certMaterialPrinted, false);
    assert.equal(summary.rawPayloadPrinted, false);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});
