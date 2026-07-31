#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { chromium, devices } from '@playwright/test';

import { bootstrapCookies, ensureLegalAccepted } from './product-visual-live-proof.mjs';
import { runMqttMachineIngressLiveProof } from './mqtt-machine-ingress-live-proof.mjs';

const execFileAsync = promisify(execFile);
const DEFAULT_BASE_URL = 'https://hub.veyviz.com';
const DEFAULT_OUTPUT_ROOT = 'artifacts/live-war-room';
const DEFAULT_API_REQUEST_TIMEOUT_MS = 150_000;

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

function positiveInteger(value, fallback) {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function safeSegment(value) {
  return String(value ?? '')
    .trim()
    .replace(/[^A-Za-z0-9_.-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96);
}

function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (!value || typeof value !== 'object') return value;
  const out = {};
  for (const [key, nested] of Object.entries(value)) {
    if (/password|secret|token|cookie|privateKey|keyPem|bootstrapToken|clientKeyFile/i.test(key)) {
      out[key] = '<redacted>';
    } else {
      out[key] = redact(nested);
    }
  }
  return out;
}

function sanitizeErrorMessage(error) {
  const raw = String(error?.message ?? error ?? 'unknown error');
  return raw
    .replace(/(Cookie:\s*)[^\r\n]*/giu, '$1<redacted>')
    .replace(
      /((?:authorization|password|secret|token|cookie)[=:]\s*)[^\s,;'"`<>]+/giu,
      '$1<redacted>',
    )
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/-]+=*/giu, '$1<redacted>')
    .slice(0, 1000);
}

export function resolveOpenSslBinary(
  rawEnv = process.env,
  platform = process.platform,
  exists = existsSync,
) {
  const configured = String(
    rawEnv.VEYVIZ_MQTT_DEVICE_BOOTSTRAP_OPENSSL_BIN ?? rawEnv.E2E_OPENSSL_PATH ?? '',
  ).trim();
  if (configured) return configured;

  if (platform === 'win32') {
    const candidates = [
      'C:\\Program Files\\Git\\usr\\bin\\openssl.exe',
      'C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe',
      'C:\\Program Files\\OpenSSL-Win64\\bin\\openssl.exe',
      'C:\\Program Files\\OpenSSL-Win32\\bin\\openssl.exe',
    ];
    const match = candidates.find((candidate) => exists(candidate));
    if (match) return match;
  }

  return 'openssl';
}

function parseJsonMaybe(text) {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

function rows(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.items)) return payload.items;
  if (Array.isArray(payload?.rows)) return payload.rows;
  return [];
}

function unwrapData(payload) {
  return payload?.data && typeof payload.data === 'object' ? payload.data : payload;
}

function normalizeTenant(entry, index) {
  const tenantId = String(entry.tenantId ?? '').trim();
  const label = String(entry.label ?? tenantId).trim();
  const username = String(entry.username ?? env(entry.usernameEnv ?? '') ?? '').trim();
  const password = String(entry.password ?? env(entry.passwordEnv ?? '') ?? '').trim();
  if (!tenantId || !username || !password) {
    throw new Error(`tenant matrix entry ${index} must resolve tenantId, username, and password`);
  }
  return {
    tenantId,
    label: label || tenantId,
    username,
    password,
    targetAgentId: String(entry.targetAgentId ?? '').trim(),
    targetCameraId: String(entry.targetCameraId ?? '').trim(),
    wrongTenantId: String(entry.wrongTenantId ?? '').trim(),
  };
}

function publicTenant(tenant) {
  return {
    tenantId: tenant.tenantId,
    label: tenant.label,
    username: tenant.username,
    targetAgentId: tenant.targetAgentId || undefined,
    targetCameraId: tenant.targetCameraId || undefined,
    wrongTenantId: tenant.wrongTenantId || undefined,
  };
}

function loadMatrix(options) {
  const raw =
    options.matrixJson || (options.matrixFile ? readFileSync(options.matrixFile, 'utf8') : '');
  if (!raw) {
    throw new Error(
      'Set VEYVIZ_MQTT_DEVICE_BOOTSTRAP_MATRIX_JSON or pass --matrix-file for the tenant admin matrix',
    );
  }
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed) || parsed.length < 1) {
    throw new Error('MQTT device bootstrap tenant matrix must be a non-empty JSON array');
  }
  return parsed.map(normalizeTenant);
}

export function buildMqttMachineIngressDeviceBootstrapPlan(rawOptions = {}) {
  const options = {
    baseURL: rawOptions.baseURL || env('E2E_WEB_BASE_URL', DEFAULT_BASE_URL),
    outputDir:
      rawOptions.outputDir ||
      env(
        'VEYVIZ_MQTT_DEVICE_BOOTSTRAP_OUTPUT_DIR',
        path.join(DEFAULT_OUTPUT_ROOT, timestampId(), 'mqtt-machine-ingress-device-bootstrap'),
      ),
    matrixJson: rawOptions.matrixJson || env('VEYVIZ_MQTT_DEVICE_BOOTSTRAP_MATRIX_JSON', ''),
    matrixFile: rawOptions.matrixFile || env('VEYVIZ_MQTT_DEVICE_BOOTSTRAP_MATRIX_FILE', ''),
    deviceIdPrefix:
      rawOptions.deviceIdPrefix ||
      env('VEYVIZ_MQTT_DEVICE_BOOTSTRAP_DEVICE_ID_PREFIX', 'codex-mqtt-proof'),
    targetAgentId: rawOptions.targetAgentId || env('VEYVIZ_MQTT_DEVICE_BOOTSTRAP_AGENT_ID', ''),
    targetCameraId: rawOptions.targetCameraId || env('VEYVIZ_MQTT_DEVICE_BOOTSTRAP_CAMERA_ID', ''),
    wrongTenantId:
      rawOptions.wrongTenantId || env('VEYVIZ_MQTT_DEVICE_BOOTSTRAP_WRONG_TENANT_ID', ''),
    apiRequestTimeoutMs: positiveInteger(
      rawOptions.apiRequestTimeoutMs || env('VEYVIZ_MQTT_DEVICE_BOOTSTRAP_API_TIMEOUT_MS', ''),
      DEFAULT_API_REQUEST_TIMEOUT_MS,
    ),
  };
  const tenants = loadMatrix(options).map((tenant) => ({
    ...tenant,
    targetAgentId: tenant.targetAgentId || String(options.targetAgentId || '').trim(),
    targetCameraId: tenant.targetCameraId || String(options.targetCameraId || '').trim(),
    wrongTenantId: tenant.wrongTenantId || String(options.wrongTenantId || '').trim(),
  }));
  const plan = {
    suite: 'mqtt-machine-ingress-device-bootstrap-live-proof',
    baseURL: options.baseURL.replace(/\/$/, ''),
    outputDir: path.resolve(options.outputDir),
    deviceIdPrefix: safeSegment(options.deviceIdPrefix || 'codex-mqtt-proof'),
    apiRequestTimeoutMs: options.apiRequestTimeoutMs,
    tenants: tenants.map(publicTenant),
  };
  Object.defineProperty(plan, 'privateTenants', {
    value: tenants,
    enumerable: false,
    writable: false,
    configurable: false,
  });
  return plan;
}

function productRequestContext(context, timeoutMs) {
  return {
    request: {
      async fetch(url, init = {}) {
        try {
          return await context.request.fetch(url, {
            ...init,
            timeout: typeof init.timeout === 'number' ? init.timeout : timeoutMs,
          });
        } catch (error) {
          const pathname = (() => {
            try {
              return new URL(url).pathname;
            } catch {
              return '<unknown-path>';
            }
          })();
          throw new Error(`${pathname} request failed: ${sanitizeErrorMessage(error)}`);
        }
      },
    },
  };
}

async function productJson(context, baseURL, requestPath, init = {}) {
  const response = await context.request.fetch(new URL(requestPath, baseURL).toString(), {
    headers: {
      accept: 'application/json',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.headers || {}),
    },
    method: init.method || 'GET',
    ...(init.body ? { data: init.body } : {}),
  });
  const text = await response.text();
  return {
    status: response.status(),
    text,
    textDigest: sha256(text),
    json: parseJsonMaybe(text),
  };
}

function assertStatus(result, expected, label) {
  if (!expected.includes(result.status)) {
    throw new Error(`${label} failed status=${result.status} digest=${result.textDigest}`);
  }
}

function chooseCamera(camerasPayload, tenant) {
  const candidates = rows(camerasPayload).filter(
    (row) =>
      typeof row?.agentId === 'string' &&
      typeof row?.cameraId === 'string' &&
      (!tenant.targetAgentId || row.agentId === tenant.targetAgentId) &&
      (!tenant.targetCameraId || row.cameraId === tenant.targetCameraId),
  );
  if (!candidates.length) {
    throw new Error(
      `No camera found for tenant=${tenant.tenantId} agent=${tenant.targetAgentId || '<any>'} camera=${tenant.targetCameraId || '<any>'}`,
    );
  }
  return candidates[0];
}

async function createBrowserContext(tenant, baseURL) {
  const cookies = await bootstrapCookies(tenant, baseURL);
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    ...devices['Desktop Chrome'],
    baseURL,
    ignoreHTTPSErrors: env('E2E_IGNORE_HTTPS_ERRORS', '1') === '1',
    storageState: { cookies, origins: [] },
  });
  const originalClose = context.close.bind(context);
  context.close = async () => {
    await originalClose();
    await browser.close();
  };
  return context;
}

async function generateDeviceCsr({ deviceId, keyPath, csrPath }) {
  await execFileAsync(
    resolveOpenSslBinary(),
    [
      'req',
      '-new',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      keyPath,
      '-out',
      csrPath,
      '-subj',
      `/CN=${deviceId}`,
    ],
    { timeout: 60_000, maxBuffer: 1024 * 1024 },
  );
  return {
    keyPath,
    csrPath,
    csr: readFileSync(csrPath, 'utf8').trim(),
    keyPem: readFileSync(keyPath, 'utf8'),
  };
}

async function exchangeBootstrapCertificate({ bootstrapEndpoint, body }) {
  const response = await fetch(bootstrapEndpoint, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  return {
    status: response.status,
    text,
    json: parseJsonMaybe(text),
  };
}

function certificateFields(payload) {
  const data = unwrapData(payload);
  const certificatePem = String(data?.certificatePem ?? data?.certificate ?? '').trim();
  const chain = data?.certificateChainPem ?? data?.chainPem ?? data?.chain ?? [];
  const chainItems = Array.isArray(chain)
    ? chain.map((item) => String(item).trim()).filter(Boolean)
    : [];
  const mqttServerCaCertificatePem = String(data?.mqttServerCaCertificatePem ?? '').trim();
  return { certificatePem, chainItems, mqttServerCaCertificatePem };
}

async function proveTenant(plan, tenant, deps) {
  const artifactDir = path.join(plan.outputDir, safeSegment(tenant.tenantId));
  mkdirSync(artifactDir, { recursive: true });
  const context = await deps.createBrowserContext(tenant, plan.baseURL);
  const productContext = productRequestContext(context, plan.apiRequestTimeoutMs);
  try {
    const legal = await ensureLegalAccepted(productContext, plan.baseURL);
    const cameras = await productJson(productContext, plan.baseURL, '/web-api/cameras/registry');
    assertStatus(cameras, [200], 'camera registry');
    const camera = chooseCamera(cameras.json, tenant);
    const deviceId = `${plan.deviceIdPrefix}-${safeSegment(tenant.tenantId)}-${Date.now()}`;

    const enroll = await productJson(productContext, plan.baseURL, '/web-api/device/enroll', {
      method: 'POST',
      body: JSON.stringify({ deviceId, status: 'active' }),
    });
    assertStatus(enroll, [200, 201], 'device enroll');

    const mapAgent = await productJson(
      productContext,
      plan.baseURL,
      `/web-api/device/${encodeURIComponent(deviceId)}/mappings/agents`,
      {
        method: 'POST',
        body: JSON.stringify({ agentIds: [camera.agentId] }),
      },
    );
    assertStatus(mapAgent, [200, 201], 'device agent mapping');

    const bootstrap = await productJson(
      productContext,
      plan.baseURL,
      '/web-api/device/bootstrap-token',
      {
        method: 'POST',
        body: JSON.stringify({ deviceId }),
      },
    );
    assertStatus(bootstrap, [200, 201], 'device bootstrap token');
    const bootstrapData = unwrapData(bootstrap.json);
    const bootstrapToken = String(bootstrapData?.bootstrapToken ?? '').trim();
    const bootstrapEndpoint = String(bootstrapData?.bootstrapEndpoint ?? '').trim();
    const mqttUri = String(bootstrapData?.mqttUri ?? bootstrapData?.mqttEndpoint ?? '').trim();
    const bootstrapCa = String(bootstrapData?.mqttServerCaCertificatePem ?? '').trim();
    if (!bootstrapToken || !bootstrapEndpoint || !mqttUri) {
      throw new Error('bootstrap response missing bootstrapToken, bootstrapEndpoint, or mqttUri');
    }

    const keyPath = path.join(artifactDir, `${deviceId}.key`);
    const csrPath = path.join(artifactDir, `${deviceId}.csr`);
    const csr = await deps.generateDeviceCsr({ deviceId, keyPath, csrPath });
    const certResponse = await deps.exchangeBootstrapCertificate({
      bootstrapEndpoint,
      body: {
        deviceId,
        bootstrapToken,
        csr: csr.csr,
      },
    });
    if (![200, 201].includes(certResponse.status)) {
      throw new Error(`device bootstrap certificate failed status=${certResponse.status}`);
    }
    const certs = certificateFields(certResponse.json);
    if (!certs.certificatePem) {
      throw new Error('device bootstrap certificate response did not include certificatePem');
    }
    const certPath = path.join(artifactDir, `${deviceId}.crt`);
    const caPath = path.join(artifactDir, `${deviceId}-mqtt-ca.crt`);
    const certificateBundle = [certs.certificatePem, ...certs.chainItems].join('\n');
    writeFileSync(certPath, `${certificateBundle}\n`, 'utf8');
    writeFileSync(keyPath, csr.keyPem, 'utf8');
    writeFileSync(caPath, `${certs.mqttServerCaCertificatePem || bootstrapCa}\n`, 'utf8');

    const mqttProof = await deps.runExternalMqttProof({
      env: {
        VEYVIZ_MQTT_MACHINE_INGRESS_URL: mqttUri,
        VEYVIZ_MQTT_PROOF_TENANT_ID: tenant.tenantId,
        VEYVIZ_MQTT_PROOF_DEVICE_ID: deviceId,
        VEYVIZ_MQTT_PROOF_AGENT_ID: camera.agentId,
        VEYVIZ_MQTT_PROOF_CAMERA_ID: camera.cameraId,
        VEYVIZ_MQTT_PROOF_WRONG_TENANT_ID: tenant.wrongTenantId,
        VEYVIZ_MQTT_PROOF_CA_CERT_FILE: caPath,
        VEYVIZ_MQTT_PROOF_CLIENT_CERT_FILE: certPath,
        VEYVIZ_MQTT_PROOF_CLIENT_KEY_FILE: keyPath,
      },
    });

    const liveCameras = await productJson(productContext, plan.baseURL, '/web-api/live/cameras');
    const liveRows = rows(liveCameras.json);
    const liveRow = liveRows.find(
      (row) => row?.agentId === camera.agentId && row?.cameraId === camera.cameraId,
    );
    const readbackOk = liveCameras.status === 200 && Boolean(liveRow);
    const checks = [
      { name: 'legal accepted for admin proof session', ok: Boolean(legal) },
      { name: 'camera registry returned target camera', ok: Boolean(camera) },
      {
        name: 'device enrolled through product control plane',
        ok: [200, 201].includes(enroll.status),
      },
      {
        name: 'device mapped to target agent through product control plane',
        ok: [200, 201].includes(mapAgent.status),
      },
      {
        name: 'device bootstrap token issued through product control plane',
        ok: [200, 201].includes(bootstrap.status),
      },
      {
        name: 'device certificate bootstrapped through connector endpoint',
        ok: [200, 201].includes(certResponse.status),
      },
      { name: 'external MQTT proof passed through machine ingress', ok: mqttProof.ok === true },
      { name: 'product live cameras readback includes target camera', ok: readbackOk },
    ];

    return {
      tenantId: tenant.tenantId,
      ok: checks.every((check) => check.ok),
      deviceId,
      camera: {
        id: camera.id,
        agentId: camera.agentId,
        cameraId: camera.cameraId,
        siteId: camera.siteId,
      },
      endpoints: {
        bootstrapEndpointHost: new URL(bootstrapEndpoint).host,
        mqttHost: new URL(mqttUri).host,
      },
      material: {
        certificateFingerprint: sha256(certificateBundle),
        keyFileWritten: true,
        keyFilePath: '<redacted>',
        caFile: path.basename(caPath),
        certFile: path.basename(certPath),
      },
      mqttProof: redact(mqttProof),
      readback: {
        status: liveCameras.status,
        rowFound: Boolean(liveRow),
        rowDigest: liveRow ? sha256(JSON.stringify(liveRow)) : null,
      },
      checks,
      failed: checks.filter((check) => !check.ok),
    };
  } finally {
    await context.close();
  }
}

export async function runMqttMachineIngressDeviceBootstrapProof(plan, rawDeps = {}) {
  const deps = {
    createBrowserContext,
    generateDeviceCsr,
    exchangeBootstrapCertificate,
    async runExternalMqttProof({ env: proofEnv }) {
      return await runMqttMachineIngressLiveProof({ env: proofEnv });
    },
    ...rawDeps,
  };
  mkdirSync(plan.outputDir, { recursive: true });
  const tenantResults = [];
  for (const tenant of plan.privateTenants) {
    try {
      tenantResults.push(await proveTenant(plan, tenant, deps));
    } catch (error) {
      const message = sanitizeErrorMessage(error);
      const failed = [
        { name: 'tenant proof completed without product/request exception', ok: false },
      ];
      tenantResults.push({
        tenantId: tenant.tenantId,
        ok: false,
        error: {
          message,
          digest: sha256(message),
        },
        checks: failed,
        failed,
      });
    }
  }
  const artifact = {
    suite: plan.suite,
    ok: tenantResults.every((tenant) => tenant.ok),
    generatedAt: new Date().toISOString(),
    baseURL: plan.baseURL,
    tenants: plan.tenants,
    tenantResults,
    rawSecretMaterialPrinted: false,
  };
  const output = path.join(plan.outputDir, 'mqtt-machine-ingress-device-bootstrap-proof.json');
  writeFileSync(output, `${JSON.stringify(redact(artifact), null, 2)}\n`, 'utf8');
  return artifact;
}

function parseArgs(argv = process.argv.slice(2)) {
  const options = {
    baseURL: env('E2E_WEB_BASE_URL', DEFAULT_BASE_URL),
    outputDir: env(
      'VEYVIZ_MQTT_DEVICE_BOOTSTRAP_OUTPUT_DIR',
      path.join(DEFAULT_OUTPUT_ROOT, timestampId(), 'mqtt-machine-ingress-device-bootstrap'),
    ),
    matrixJson: env('VEYVIZ_MQTT_DEVICE_BOOTSTRAP_MATRIX_JSON', ''),
    matrixFile: env('VEYVIZ_MQTT_DEVICE_BOOTSTRAP_MATRIX_FILE', ''),
    deviceIdPrefix: env('VEYVIZ_MQTT_DEVICE_BOOTSTRAP_DEVICE_ID_PREFIX', 'codex-mqtt-proof'),
    targetAgentId: env('VEYVIZ_MQTT_DEVICE_BOOTSTRAP_AGENT_ID', ''),
    targetCameraId: env('VEYVIZ_MQTT_DEVICE_BOOTSTRAP_CAMERA_ID', ''),
    wrongTenantId: env('VEYVIZ_MQTT_DEVICE_BOOTSTRAP_WRONG_TENANT_ID', ''),
    apiRequestTimeoutMs: positiveInteger(
      env('VEYVIZ_MQTT_DEVICE_BOOTSTRAP_API_TIMEOUT_MS', ''),
      DEFAULT_API_REQUEST_TIMEOUT_MS,
    ),
    json: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--base-url') options.baseURL = argv[++index] || '';
    else if (arg === '--out-dir') options.outputDir = argv[++index] || '';
    else if (arg === '--matrix-json') options.matrixJson = argv[++index] || '';
    else if (arg === '--matrix-file') options.matrixFile = argv[++index] || '';
    else if (arg === '--device-id-prefix') options.deviceIdPrefix = argv[++index] || '';
    else if (arg === '--agent-id') options.targetAgentId = argv[++index] || '';
    else if (arg === '--camera-id') options.targetCameraId = argv[++index] || '';
    else if (arg === '--wrong-tenant-id') options.wrongTenantId = argv[++index] || '';
    else if (arg === '--api-timeout-ms')
      options.apiRequestTimeoutMs = positiveInteger(argv[++index], DEFAULT_API_REQUEST_TIMEOUT_MS);
    else if (arg === '--json') options.json = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
}

async function main() {
  const options = parseArgs();
  const plan = buildMqttMachineIngressDeviceBootstrapPlan(options);
  const result = await runMqttMachineIngressDeviceBootstrapProof(plan);
  const summary = {
    suite: result.suite,
    ok: result.ok,
    outputPath: path.join(plan.outputDir, 'mqtt-machine-ingress-device-bootstrap-proof.json'),
    tenants: result.tenantResults.map((tenant) => ({
      tenantId: tenant.tenantId,
      ok: tenant.ok,
      deviceId: tenant.deviceId,
      camera: tenant.camera || null,
      errorDigest: tenant.error?.digest,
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
