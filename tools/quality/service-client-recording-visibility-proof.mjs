#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, devices } from '@playwright/test';

import { bootstrapCookies, ensureLegalAccepted } from './product-visual-live-proof.mjs';

const DEFAULT_BASE_URL = 'https://hub.veyviz.com';
const DEFAULT_OUTPUT_ROOT = 'artifacts/live-war-room';

function env(name, fallback = undefined) {
  const value = process.env[name]?.trim();
  return value || fallback;
}

function timestampId() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function sha256(value) {
  return createHash('sha256')
    .update(String(value ?? ''))
    .digest('hex');
}

function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (!value || typeof value !== 'object') return value;
  const output = {};
  for (const [key, nested] of Object.entries(value)) {
    if (/password|secret|token|cookie|signedUrl|uploadUrl|privateKey/i.test(key)) {
      output[key] = '<redacted>';
    } else {
      output[key] = redact(nested);
    }
  }
  return output;
}

function readJsonFile(pathValue) {
  return JSON.parse(readFileSync(resolve(pathValue), 'utf8'));
}

function loadRecordingProof(pathValue, expectedTenantId) {
  const proof = readJsonFile(pathValue);
  if (proof?.suite !== 'external-service-lpr-recording-live-proof' || proof.ok !== true) {
    throw new Error(`${pathValue} is not a passed external-service-lpr-recording-live-proof`);
  }
  if (proof.tenantId !== expectedTenantId) {
    throw new Error(`${pathValue} tenant ${proof.tenantId} does not match ${expectedTenantId}`);
  }
  const recordingId = String(proof.requestSummary?.recordingId ?? '').trim();
  if (!recordingId) {
    throw new Error(`${pathValue} does not include requestSummary.recordingId`);
  }
  return {
    recordingId,
    cameraId: proof.requestSummary?.recordingCameraId,
    sourceGeneratedAt: proof.generatedAt,
    sourceRunId: proof.runId,
    sourceProofDigest: sha256(JSON.stringify(proof)),
  };
}

function normalizeTenant(entry, index) {
  const tenantId = String(entry.tenantId ?? '').trim();
  const label = String(entry.label ?? tenantId).trim();
  const username = String(entry.username ?? env(entry.usernameEnv ?? '') ?? '').trim();
  const password = String(entry.password ?? env(entry.passwordEnv ?? '') ?? '').trim();
  const proofFile = String(entry.proofFile ?? '').trim();
  if (!tenantId || !username || !password || !proofFile) {
    throw new Error(
      `tenant matrix entry ${index} must resolve tenantId, username/password, and proofFile`,
    );
  }
  const proof = loadRecordingProof(proofFile, tenantId);
  return {
    tenantId,
    label: label || tenantId,
    username,
    password,
    proofFile: resolve(proofFile),
    ...proof,
  };
}

function publicTenant(tenant) {
  return {
    tenantId: tenant.tenantId,
    label: tenant.label,
    username: tenant.username,
    proofFile: tenant.proofFile,
    recordingId: tenant.recordingId,
    cameraId: tenant.cameraId,
    sourceGeneratedAt: tenant.sourceGeneratedAt,
    sourceRunId: tenant.sourceRunId,
    sourceProofDigest: tenant.sourceProofDigest,
  };
}

export function buildRecordingVisibilityProofPlan({
  baseURL = DEFAULT_BASE_URL,
  output = join(
    DEFAULT_OUTPUT_ROOT,
    timestampId(),
    'service-client-recording-visibility-proof.json',
  ),
  tenants,
} = {}) {
  if (!Array.isArray(tenants) || tenants.length < 2) {
    throw new Error('recording visibility proof requires at least two tenant entries');
  }
  const normalizedTenants = tenants.map(normalizeTenant);
  const plan = {
    suite: 'service-client-recording-visibility-proof',
    baseURL: baseURL.replace(/\/$/, ''),
    output: resolve(output),
    tenants: normalizedTenants.map(publicTenant),
  };
  Object.defineProperty(plan, 'privateTenants', {
    value: normalizedTenants,
    enumerable: false,
    configurable: false,
    writable: false,
  });
  return plan;
}

function findArrayRows(json) {
  if (Array.isArray(json)) return json;
  if (Array.isArray(json?.data)) return json.data;
  if (Array.isArray(json?.items)) return json.items;
  if (Array.isArray(json?.rows)) return json.rows;
  return [];
}

function findRecording(json, recordingId) {
  const rows = findArrayRows(json);
  return rows.find((row) => String(row?.id ?? row?.recordingId ?? '') === recordingId) ?? null;
}

function signedUrlHost(json) {
  const value = String(json?.signedUrl ?? json?.data?.signedUrl ?? '').trim();
  if (!value) return '';
  try {
    return new URL(value).host;
  } catch {
    return '';
  }
}

function signedUrlStructure(json) {
  const value = String(json?.signedUrl ?? json?.data?.signedUrl ?? '').trim();
  if (!value) {
    return {
      host: '',
      queryParamCount: 0,
      hasSigningQuery: false,
    };
  }
  try {
    const url = new URL(value);
    const signingKeys = [
      'X-Goog-Algorithm',
      'X-Goog-Credential',
      'X-Goog-Signature',
      'GoogleAccessId',
      'Signature',
      'Expires',
    ];
    return {
      host: url.host,
      queryParamCount: Array.from(url.searchParams.keys()).length,
      hasSigningQuery: signingKeys.some((key) => url.searchParams.has(key)),
    };
  } catch {
    return {
      host: '',
      queryParamCount: 0,
      hasSigningQuery: false,
    };
  }
}

export function evaluateRecordingVisibility({
  tenant,
  otherRecordingIds,
  recordingsResponse,
  signedUrlResponse,
  signedFetchStatus,
}) {
  const ownRecording = findRecording(recordingsResponse.json, tenant.recordingId);
  const signedStructure = signedUrlStructure(signedUrlResponse.json);
  const signedHost = signedStructure.host || signedUrlHost(signedUrlResponse.json);
  const leakedRecordingIds = otherRecordingIds.filter((recordingId) =>
    String(recordingsResponse.text ?? '').includes(recordingId),
  );
  const rowCount = findArrayRows(recordingsResponse.json).length;
  const checks = [
    {
      id: 'recordings-api-status',
      ok: recordingsResponse.status === 200,
      status: recordingsResponse.status,
      rowCount,
      responseDigest: sha256(recordingsResponse.text),
    },
    {
      id: 'own-recording-visible',
      ok: Boolean(ownRecording),
      recordingId: tenant.recordingId,
      cameraId: ownRecording?.cameraId,
    },
    {
      id: 'signed-recording-url-status',
      ok: signedUrlResponse.status === 200,
      status: signedUrlResponse.status,
      responseDigest: sha256(signedUrlResponse.text),
    },
    {
      id: 'signed-recording-url-present',
      ok: Boolean(signedHost),
      host: signedHost || undefined,
    },
    {
      id: 'signed-recording-url-structure',
      ok: signedStructure.hasSigningQuery,
      host: signedHost || undefined,
      queryParamCount: signedStructure.queryParamCount,
      hasSigningQuery: signedStructure.hasSigningQuery,
    },
    {
      id: 'signed-recording-url-fetches',
      ok: signedFetchStatus === 200,
      status: signedFetchStatus,
    },
    {
      id: 'other-tenant-recording-ids-absent',
      ok: leakedRecordingIds.length === 0,
      detail:
        leakedRecordingIds.length > 0
          ? `Leaked recording ids: ${leakedRecordingIds.join(', ')}`
          : undefined,
    },
  ];
  return {
    tenantId: tenant.tenantId,
    label: tenant.label,
    recordingId: tenant.recordingId,
    ok: checks.every((check) => check.ok),
    checks,
  };
}

async function readJson(context, baseURL, path) {
  const response = await context.request.fetch(new URL(path, baseURL).toString(), {
    headers: { accept: 'application/json' },
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return {
    status: response.status(),
    text,
    json,
  };
}

async function proveTenant(browser, plan, tenant) {
  const cookies = await bootstrapCookies(tenant, plan.baseURL);
  const context = await browser.newContext({
    ...devices['Desktop Chrome'],
    baseURL: plan.baseURL,
    ignoreHTTPSErrors: env('E2E_IGNORE_HTTPS_ERRORS', '1') === '1',
    storageState: {
      cookies,
      origins: [],
    },
  });
  try {
    const legal = await ensureLegalAccepted(context, plan.baseURL);
    const recordingsResponse = await readJson(
      context,
      plan.baseURL,
      '/web-api/recordings?page=1&limit=100',
    );
    const signedUrlResponse = await readJson(
      context,
      plan.baseURL,
      `/web-api/recordings/${encodeURIComponent(tenant.recordingId)}/signed-url?ttl=300`,
    );
    const signedUrl = String(
      signedUrlResponse.json?.signedUrl ?? signedUrlResponse.json?.data?.signedUrl ?? '',
    ).trim();
    let signedFetchStatus = null;
    if (signedUrl) {
      const signedFetch = await context.request.fetch(signedUrl);
      signedFetchStatus = signedFetch.status();
    }
    const otherRecordingIds = plan.privateTenants
      .filter((entry) => entry.tenantId !== tenant.tenantId)
      .map((entry) => entry.recordingId);
    return {
      ...evaluateRecordingVisibility({
        tenant,
        otherRecordingIds,
        recordingsResponse,
        signedUrlResponse,
        signedFetchStatus,
      }),
      legal,
    };
  } finally {
    await context.close();
  }
}

export async function runRecordingVisibilityProof(plan) {
  const browser = await chromium.launch({ headless: true });
  try {
    const tenantResults = [];
    for (const tenant of plan.privateTenants) {
      tenantResults.push(await proveTenant(browser, plan, tenant));
    }
    const artifact = {
      suite: plan.suite,
      ok: tenantResults.every((tenant) => tenant.ok),
      generatedAt: new Date().toISOString(),
      baseURL: plan.baseURL,
      tenants: plan.tenants,
      tenantResults,
      rawSecretMaterialPrinted: false,
      signedUrlPrinted: false,
    };
    mkdirSync(dirname(plan.output), { recursive: true });
    writeFileSync(plan.output, `${JSON.stringify(redact(artifact), null, 2)}\n`, 'utf8');
    return artifact;
  } finally {
    await browser.close();
  }
}

function parseArgs(argv = process.argv.slice(2)) {
  const options = {
    baseURL: env('E2E_WEB_BASE_URL', DEFAULT_BASE_URL),
    output: env(
      'VEYVIZ_RECORDING_VISIBILITY_PROOF_OUTPUT',
      join(DEFAULT_OUTPUT_ROOT, timestampId(), 'service-client-recording-visibility-proof.json'),
    ),
    matrixFile: env('VEYVIZ_RECORDING_VISIBILITY_MATRIX_FILE'),
    matrixJson: env('VEYVIZ_RECORDING_VISIBILITY_MATRIX_JSON'),
    json: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--') continue;
    if (arg === '--base-url') options.baseURL = argv[++index] || '';
    else if (arg === '--out') options.output = argv[++index] || '';
    else if (arg === '--matrix-file') options.matrixFile = argv[++index] || '';
    else if (arg === '--matrix-json') options.matrixJson = argv[++index] || '';
    else if (arg === '--json') options.json = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
}

function loadTenantMatrix(options) {
  const text =
    options.matrixJson ||
    (options.matrixFile ? readFileSync(resolve(options.matrixFile), 'utf8') : '');
  if (!text) {
    throw new Error(
      'Set VEYVIZ_RECORDING_VISIBILITY_MATRIX_JSON or pass --matrix-file for the tenant matrix',
    );
  }
  const matrix = JSON.parse(text);
  if (!Array.isArray(matrix)) {
    throw new Error('recording visibility tenant matrix must be a JSON array');
  }
  return matrix;
}

async function main() {
  const options = parseArgs();
  const plan = buildRecordingVisibilityProofPlan({
    baseURL: options.baseURL,
    output: options.output,
    tenants: loadTenantMatrix(options),
  });
  const result = await runRecordingVisibilityProof(plan);
  const summary = {
    ok: result.ok,
    suite: result.suite,
    outputPath: plan.output,
    tenants: result.tenantResults.map((tenant) => ({
      tenantId: tenant.tenantId,
      recordingId: tenant.recordingId,
      ok: tenant.ok,
    })),
  };
  console.log(options.json ? JSON.stringify(summary) : JSON.stringify(summary, null, 2));
  if (!result.ok) process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error?.message ?? String(error));
    process.exit(1);
  });
}
