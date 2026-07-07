#!/usr/bin/env node
import crypto from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import https from 'node:https';

const args = new Set(process.argv.slice(2));
const dryRun = args.has('--dry-run');
const liveRun = args.has('--run-live');
const checkMaterials = args.has('--check-materials');

const REQUIRED_ENV = [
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
];

const FILE_ENV = [
  'TENANT_A_CERT_PATH',
  'TENANT_A_KEY_PATH',
  'TENANT_A_CA_PATH',
  'TENANT_B_CERT_PATH',
  'TENANT_B_KEY_PATH',
  'WRONG_CERT_PATH',
  'WRONG_KEY_PATH',
];

const URL_ENV = [
  'INGEST_URL',
  'AUDIT_EVIDENCE_URL',
  'METRICS_EVIDENCE_URL',
  'TRACE_EVIDENCE_URL',
];

const TENANT_A_ACCEPTED_STATUSES = new Set([200, 201, 202]);
const NEGATIVE_STATUSES = new Set([400, 401, 403, 404, 'tls-rejected']);
const EVIDENCE_ACCEPTED_STATUSES = new Set([200, 204]);

const CONTRACT_STEPS = [
  'tenant-a-positive',
  'tenant-b-negative',
  'wrong-cert-negative',
  'no-cert-negative',
  'audit-evidence',
  'metrics-evidence',
  'trace-evidence',
];

function digestJson(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function syntheticPayload(tenantId, serviceClientId) {
  return {
    kind: 'synthetic-non-customer-ai-ingest',
    tenantId,
    serviceClientId,
    occurredAt: '2026-06-11T00:00:00.000Z',
    observationId: 'phase-12i-synthetic-observation',
    event: {
      type: 'ai_rule_measurement',
      cameraId: 'synthetic-camera',
      confidence: 0.99,
      count: 1,
    },
  };
}

function redactedSummary(name, status, details = {}) {
  return {
    name,
    status,
    ...details,
  };
}

function digestText(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function assertStatus(name, status, accepted) {
  if (!accepted.has(status)) {
    throw new Error(`${name} failed expected status policy; observed ${status}`);
  }
}

function assertJsonResponse(name, result) {
  const contentType = String(result.contentType || '').toLowerCase();
  if (!contentType.includes('application/json')) {
    throw new Error(`${name} must return an application/json response from the app path`);
  }
}

function requireEnv(names) {
  const missing = names.filter((name) => !process.env[name]);
  if (missing.length > 0) {
    throw new Error(`Missing required environment variable(s): ${missing.join(', ')}`);
  }
}

function localMaterialSummary() {
  const missingOperatorInput = REQUIRED_ENV.filter((name) => !process.env[name]);
  const fileInputs = FILE_ENV.map((name) => {
    const value = process.env[name];
    const present = Boolean(value && existsSync(value));
    let sizeBytes = null;
    if (present) {
      sizeBytes = statSync(value).size;
    }
    return {
      name,
      configured: Boolean(value),
      present,
      sizeBytes,
    };
  });
  const missingFiles = fileInputs
    .filter((entry) => entry.configured && !entry.present)
    .map((entry) => entry.name);
  const invalidUrls = URL_ENV.filter((name) => {
    const value = process.env[name];
    if (!value) {
      return false;
    }
    try {
      new URL(value);
      return false;
    } catch {
      return true;
    }
  });
  const materialAvailable =
    missingOperatorInput.length === 0 && missingFiles.length === 0 && invalidUrls.length === 0;

  return {
    mode: 'material-check',
    contract: 'phase-12i-synthetic-external-ai-ingest',
    materialAvailable,
    missingOperatorInput,
    missingFiles,
    invalidUrls,
    fileInputs,
    rawPayloadPrinted: false,
    certMaterialPrinted: false,
  };
}

function assertLocalMaterialsAvailable() {
  const summary = localMaterialSummary();
  if (!summary.materialAvailable) {
    const parts = [];
    if (summary.missingOperatorInput.length > 0) {
      parts.push(`missing operator input: ${summary.missingOperatorInput.join(', ')}`);
    }
    if (summary.missingFiles.length > 0) {
      parts.push(`missing files for: ${summary.missingFiles.join(', ')}`);
    }
    if (summary.invalidUrls.length > 0) {
      parts.push(`invalid URL values for: ${summary.invalidUrls.join(', ')}`);
    }
    throw new Error(`12I material preflight failed; ${parts.join('; ')}`);
  }
}

function requestWithClientCert({ certPath, keyPath, caPath, payload, tenantId }) {
  const url = new URL(process.env.INGEST_URL);
  const body = JSON.stringify(payload);
  const options = {
    method: 'POST',
    hostname: url.hostname,
    port: url.port || 443,
    path: `${url.pathname}${url.search}`,
    cert: certPath ? readFileSync(certPath) : undefined,
    key: keyPath ? readFileSync(keyPath) : undefined,
    ca: caPath ? readFileSync(caPath) : undefined,
    headers: {
      'content-type': 'application/json',
      'content-length': Buffer.byteLength(body),
      'x-veyviz-tenant': tenantId,
    },
    timeout: 15000,
  };

  return new Promise((resolve, reject) => {
    const request = https.request(options, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        resolve({
          statusCode: response.statusCode,
          contentType: response.headers['content-type'] ?? '',
          bodyDigest: digestText(body),
          bodyBytes: Buffer.byteLength(body),
        });
      });
    });
    request.on('timeout', () => {
      request.destroy(new Error('request timed out'));
    });
    request.on('error', reject);
    request.write(body);
    request.end();
  });
}

function requestEvidence(urlValue, tenantId) {
  const url = new URL(urlValue);
  const options = {
    method: 'GET',
    hostname: url.hostname,
    port: url.port || 443,
    path: `${url.pathname}${url.search}`,
    headers: {
      'x-veyviz-tenant': tenantId,
    },
    timeout: 15000,
  };

  return new Promise((resolve, reject) => {
    const request = https.request(options, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        resolve({
          statusCode: response.statusCode,
          contentType: response.headers['content-type'] ?? '',
          bodyDigest: digestText(body),
          bodyBytes: Buffer.byteLength(body),
        });
      });
    });
    request.on('timeout', () => {
      request.destroy(new Error('request timed out'));
    });
    request.on('error', reject);
    request.end();
  });
}

async function main() {
  const tenantA = process.env.TENANT_A_ID || 'qa-tenant-a';
  const tenantB = process.env.TENANT_B_ID || 'qa-tenant-b';
  const serviceClientId = process.env.SERVICE_CLIENT_ID || 'synthetic-service-client';
  const tenantAPayload = syntheticPayload(tenantA, serviceClientId);
  const tenantBPayload = syntheticPayload(tenantB, serviceClientId);

  if (dryRun) {
    const summary = {
      mode: 'dry-run',
      contract: 'phase-12i-synthetic-external-ai-ingest',
      requiredEnv: REQUIRED_ENV,
      contractSteps: CONTRACT_STEPS,
      statusPolicy: {
        tenantAPositive: [...TENANT_A_ACCEPTED_STATUSES],
        tenantBNegative: [...NEGATIVE_STATUSES],
        wrongCertNegative: [...NEGATIVE_STATUSES],
        noCertNegative: [...NEGATIVE_STATUSES],
        auditMetricsTraceEvidence: [...EVIDENCE_ACCEPTED_STATUSES],
      },
      tenantAPayloadDigest: digestJson(tenantAPayload),
      tenantBPayloadDigest: digestJson(tenantBPayload),
      rawPayloadPrinted: false,
      certMaterialPrinted: false,
    };
    console.log(JSON.stringify(summary, null, 2));
    console.log('phase-12i synthetic external AI ingest dry-run contract passed');
    return;
  }

  if (checkMaterials) {
    const summary = localMaterialSummary();
    console.log(JSON.stringify(summary, null, 2));
    if (!summary.materialAvailable) {
      process.exitCode = 2;
    }
    return;
  }

  if (!liveRun) {
    throw new Error(
      'Use --dry-run for contract validation, --check-materials for local input preflight, or --run-live for runtime proof.',
    );
  }

  requireEnv(REQUIRED_ENV);
  assertLocalMaterialsAvailable();

  const results = [];
  const tenantAResult = await requestWithClientCert({
    certPath: process.env.TENANT_A_CERT_PATH,
    keyPath: process.env.TENANT_A_KEY_PATH,
    caPath: process.env.TENANT_A_CA_PATH,
    payload: tenantAPayload,
    tenantId: tenantA,
  });
  assertStatus('tenant-a-positive', tenantAResult.statusCode, TENANT_A_ACCEPTED_STATUSES);
  assertJsonResponse('tenant-a-positive', tenantAResult);
  results.push(
    redactedSummary('tenant-a-positive', tenantAResult.statusCode, {
      contentType: tenantAResult.contentType,
      bodyDigest: tenantAResult.bodyDigest,
      bodyBytes: tenantAResult.bodyBytes,
    }),
  );

  const tenantBResult = await requestWithClientCert({
    certPath: process.env.TENANT_B_CERT_PATH,
    keyPath: process.env.TENANT_B_KEY_PATH,
    caPath: process.env.TENANT_A_CA_PATH,
    payload: tenantBPayload,
    tenantId: tenantB,
  });
  assertStatus('tenant-b-negative', tenantBResult.statusCode, NEGATIVE_STATUSES);
  results.push(
    redactedSummary('tenant-b-negative', tenantBResult.statusCode, {
      contentType: tenantBResult.contentType,
      bodyDigest: tenantBResult.bodyDigest,
      bodyBytes: tenantBResult.bodyBytes,
    }),
  );

  const wrongCertResult = await requestWithClientCert({
    certPath: process.env.WRONG_CERT_PATH,
    keyPath: process.env.WRONG_KEY_PATH,
    caPath: process.env.TENANT_A_CA_PATH,
    payload: tenantAPayload,
    tenantId: tenantA,
  }).catch((error) => ({ statusCode: 'tls-rejected', errorName: error.name }));
  assertStatus('wrong-cert-negative', wrongCertResult.statusCode, NEGATIVE_STATUSES);
  results.push(redactedSummary('wrong-cert-negative', wrongCertResult.statusCode));

  const noCertResult = await requestWithClientCert({
    certPath: undefined,
    keyPath: undefined,
    caPath: process.env.TENANT_A_CA_PATH,
    payload: tenantAPayload,
    tenantId: tenantA,
  }).catch((error) => ({ statusCode: 'tls-rejected', errorName: error.name }));
  assertStatus('no-cert-negative', noCertResult.statusCode, NEGATIVE_STATUSES);
  results.push(redactedSummary('no-cert-negative', noCertResult.statusCode));

  const evidence = [];
  for (const [name, url] of [
    ['audit-evidence', process.env.AUDIT_EVIDENCE_URL],
    ['metrics-evidence', process.env.METRICS_EVIDENCE_URL],
    ['trace-evidence', process.env.TRACE_EVIDENCE_URL],
  ]) {
    const result = await requestEvidence(url, tenantA);
    assertStatus(name, result.statusCode, EVIDENCE_ACCEPTED_STATUSES);
    evidence.push(
      redactedSummary(name, result.statusCode, {
        contentType: result.contentType,
        bodyDigest: result.bodyDigest,
        bodyBytes: result.bodyBytes,
      }),
    );
  }

  const summary = {
    mode: 'live',
    contract: 'phase-12i-synthetic-external-ai-ingest',
    payloadDigests: {
      tenantA: digestJson(tenantAPayload),
      tenantB: digestJson(tenantBPayload),
    },
    results,
    evidence,
    rawPayloadPrinted: false,
    certMaterialPrinted: false,
    proofPassed: true,
  };
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
