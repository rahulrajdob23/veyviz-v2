#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, devices } from '@playwright/test';

import { bootstrapCookies, ensureLegalAccepted } from './product-visual-live-proof.mjs';
import { STAGING_INGEST_BASE, stagingIngestBase, canonicalCameraFromTopology, prepareNativeMedia, putNativeMedia } from '../external-service/native-media-upload.mjs';

const DEFAULT_BASE_URL = 'https://staging.veyviz.com';
const DEFAULT_INGEST_BASE_URL = STAGING_INGEST_BASE;
const DEFAULT_OUTPUT_ROOT = 'artifacts/live-war-room';
const ONE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=',
  'base64',
);

function env(name, fallback = undefined) {
  const value = process.env[name]?.trim();
  return value || fallback;
}

function sha256(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

function timestampId() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function splitList(value) {
  if (Array.isArray(value)) return value.map((entry) => String(entry).trim()).filter(Boolean);
  return String(value ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function normalizeTenant(entry, index) {
  const tenantId = String(entry.tenantId ?? '').trim();
  const username = String(entry.username ?? env(entry.usernameEnv ?? '') ?? '').trim();
  const password = String(entry.password ?? env(entry.passwordEnv ?? '') ?? '').trim();
  const certFile = String(entry.certFile ?? env(entry.certFileEnv ?? '') ?? '').trim();
  const keyFile = String(entry.keyFile ?? env(entry.keyFileEnv ?? '') ?? '').trim();
  const caFile = String(entry.caFile ?? env(entry.caFileEnv ?? '') ?? '').trim();
  const serverCaFile = String(entry.serverCaFile ?? env(entry.serverCaFileEnv ?? '') ?? '').trim();
  const cameraId = String(entry.registryCameraId ?? entry.canonicalCameraId ?? entry.cameraId ?? '').trim();
  const floorId = String(entry.floorId ?? entry.agentId ?? '').trim();
  const registryCameraId = String(entry.registryCameraId ?? entry.canonicalCameraId ?? '').trim();
  const cameraScopeIds = [cameraId];
  const zoneId = String(entry.zoneId ?? '').trim();
  const alertEmailRecipients = splitList(
    entry.alertEmailRecipients ?? env(entry.alertEmailRecipientsEnv ?? ''),
  );
  const alertWhatsappRecipients = splitList(
    entry.alertWhatsappRecipients ?? env(entry.alertWhatsappRecipientsEnv ?? ''),
  );
  const reportEmailRecipients = splitList(
    entry.reportEmailRecipients ?? env(entry.reportEmailRecipientsEnv ?? ''),
  );
  const missing = [];
  for (const [key, value] of Object.entries({
    tenantId,
    username,
    password,
    certFile,
    keyFile,
    cameraId,
    floorId,
    zoneId,
  })) {
    if (!value) missing.push(key);
  }
  if (alertEmailRecipients.length === 0) missing.push('alertEmailRecipients');
  if (alertWhatsappRecipients.length === 0) missing.push('alertWhatsappRecipients');
  if (reportEmailRecipients.length === 0) missing.push('reportEmailRecipients');
  if (missing.length) {
    throw new Error(`tenant matrix entry ${index} is missing ${missing.join(', ')}`);
  }
  return {
    tenantId,
    label: String(entry.label ?? tenantId).trim() || tenantId,
    username,
    password,
    certFile,
    keyFile,
    caFile,
    serverCaFile,
    cameraId,
    registryCameraId,
    cameraScopeIds,
    cameraName: String(entry.cameraName ?? cameraId).trim() || cameraId,
    floorId,
    floorName: String(entry.floorName ?? floorId).trim() || floorId,
    zoneId,
    zoneName: String(entry.zoneName ?? zoneId).trim() || zoneId,
    alertEmailRecipients,
    alertWhatsappRecipients,
    reportEmailRecipients,
  };
}

function publicTenant(tenant) {
  return {
    tenantId: tenant.tenantId,
    label: tenant.label,
    username: tenant.username,
    cameraId: tenant.cameraId,
    floorId: tenant.floorId,
    zoneId: tenant.zoneId,
    alertEmailRecipientCount: tenant.alertEmailRecipients.length,
    alertWhatsappRecipientCount: tenant.alertWhatsappRecipients.length,
    reportEmailRecipientCount: tenant.reportEmailRecipients.length,
  };
}

function tenantFromEnv() {
  return {
    tenantId: env('VEYVIZ_PROVIDER_CANARY_TENANT_ID', 'kgf-studio'),
    username: env('VEYVIZ_PROVIDER_CANARY_USERNAME'),
    password: env('VEYVIZ_PROVIDER_CANARY_PASSWORD'),
    certFile: env('VEYVIZ_PROVIDER_CANARY_CERT_FILE'),
    keyFile: env('VEYVIZ_PROVIDER_CANARY_KEY_FILE'),
    caFile: env('VEYVIZ_PROVIDER_CANARY_CA_FILE'),
    serverCaFile: env('VEYVIZ_PROVIDER_CANARY_SERVER_CA_FILE'),
    cameraId: env('VEYVIZ_PROVIDER_CANARY_CAMERA_ID'),
    registryCameraId:
      env('VEYVIZ_PROVIDER_CANARY_REGISTRY_CAMERA_ID') ??
      env('VEYVIZ_PROVIDER_CANARY_CANONICAL_CAMERA_ID'),
    cameraName: env('VEYVIZ_PROVIDER_CANARY_CAMERA_NAME'),
    floorId: env('VEYVIZ_PROVIDER_CANARY_FLOOR_ID'),
    floorName: env('VEYVIZ_PROVIDER_CANARY_FLOOR_NAME'),
    zoneId: env('VEYVIZ_PROVIDER_CANARY_ZONE_ID'),
    zoneName: env('VEYVIZ_PROVIDER_CANARY_ZONE_NAME'),
    alertEmailRecipients: env('VEYVIZ_PROVIDER_CANARY_ALERT_EMAIL_RECIPIENTS'),
    alertWhatsappRecipients: env('VEYVIZ_PROVIDER_CANARY_ALERT_WHATSAPP_RECIPIENTS'),
    reportEmailRecipients: env('VEYVIZ_PROVIDER_CANARY_REPORT_EMAIL_RECIPIENTS'),
  };
}

export function buildProviderLiveCanaryPlan({
  baseURL = DEFAULT_BASE_URL,
  ingestBaseURL = DEFAULT_INGEST_BASE_URL,
  outputDir = join(DEFAULT_OUTPUT_ROOT, `provider-live-canary-${timestampId()}`),
  runId = `provider-canary-${Date.now()}`,
  tenants = [tenantFromEnv()],
} = {}) {
  if (!Array.isArray(tenants) || tenants.length < 1) {
    throw new Error('at least one tenant is required');
  }
  const normalizedTenants = tenants.map(normalizeTenant);
  const web = new URL(baseURL);
  if (web.origin !== 'https://staging.veyviz.com' || !['', '/'].includes(web.pathname) || web.search || web.hash || web.username || web.password) throw new Error('Only the approved staging web target is allowed');
  const normalizedRunId = runId.replace(/[^a-zA-Z0-9]+/g, '_').toLowerCase();
  const canaryType = `provider_canary_${normalizedRunId.slice(-32)}`.slice(0, 64);
  const plan = {
    suite: 'vendor-provider-live-canary',
    runId,
    canaryType,
    baseURL: web.origin,
    ingestBaseURL: stagingIngestBase(ingestBaseURL),
    outputDir,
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

export function redactProviderArtifact(value) {
  if (typeof value === 'string' && isSensitiveUrlValue(value)) return '<redacted>';
  if (Array.isArray(value)) return value.map(redactProviderArtifact);
  if (!value || typeof value !== 'object') return value;
  const output = {};
  for (const [key, nested] of Object.entries(value)) {
    const normalizedKey = key.toLowerCase();
    if (
      /password|secret|token|cookie|privatekey|certfile|keyfile|cafile/i.test(normalizedKey) ||
      normalizedKey === 'uploadurl' ||
      normalizedKey === 'signedurl' ||
      normalizedKey.endsWith('uploadurl') ||
      normalizedKey.endsWith('signedurl') ||
      normalizedKey.endsWith('downloadurl') ||
      normalizedKey.endsWith('readurl')
    ) {
      output[key] = '<redacted>';
    } else if (/recipient/i.test(key) && Array.isArray(nested)) {
      output[key] = nested.map((entry) => sha256(entry).slice(0, 16));
    } else {
      output[key] = redactProviderArtifact(nested);
    }
  }
  return output;
}

function isSensitiveUrlValue(value) {
  if (
    /X-Goog-|GoogleAccessId|Signature=|X-Amz-|AWSAccessKeyId=|rediss:\/\/|mongodb(\+srv)?:\/\//iu.test(
      value,
    )
  ) {
    return true;
  }
  try {
    const parsed = new URL(value);
    return (
      parsed.hostname === 'storage.googleapis.com' ||
      parsed.hostname.endsWith('.storage.googleapis.com')
    );
  } catch {
    return false;
  }
}

export function extractAlertMediaUploadData(json) {
  return json?.data ?? json;
}

export function resolveProviderCanaryCamera(tenant, snapshot) {
  const camera = canonicalCameraFromTopology(snapshot, tenant.cameraId);
  return { ...tenant, cameraId: camera.id, registryCameraId: camera.id, cameraScopeIds: [camera.id], siteId: camera.siteId,
    agentId: camera.agentId, floorId: camera.agentId, zoneId: camera.zoneId, cameraName: camera.name ?? camera.id };
}

async function requestWithContext(context, baseURL, path, options = {}) {
  const response = await context.request.fetch(new URL(path, baseURL).toString(), {
    method: options.method ?? 'GET',
    headers: {
      accept: 'application/json',
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...(options.headers ?? {}),
    },
    data: options.body ? JSON.stringify(options.body) : undefined,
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
    textDigest: sha256(text),
    json,
  };
}

function requestRaw(url, options = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    if (parsed.origin !== 'https://ingest-staging.veyviz.com' || !parsed.pathname.startsWith('/ingest-api/api/') || parsed.username || parsed.password || parsed.hash) {
      reject(new Error('Only the approved staging machine API target is allowed')); return;
    }
    const body = options.body
      ? Buffer.isBuffer(options.body)
        ? options.body
        : Buffer.from(String(options.body))
      : undefined;
    const request = https.request(
      parsed,
      {
        method: options.method ?? 'GET',
        headers: {
          ...(body ? { 'content-length': String(body.length) } : {}),
          ...(options.headers ?? {}),
        },
        cert: options.certFile ? readFileSync(options.certFile) : undefined,
        key: options.keyFile ? readFileSync(options.keyFile) : undefined,
        ca: options.serverCaFile ? readFileSync(options.serverCaFile) : undefined,
        timeout: options.timeoutMs ?? 30000,
      },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        response.on('end', () => {
          const buffer = Buffer.concat(chunks);
          const text = buffer.toString('utf8');
          let json = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch {
            json = null;
          }
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            textDigest: sha256(text),
            bodyDigest: sha256(buffer),
            json,
          });
        });
      },
    );
    request.on('timeout', () => request.destroy(new Error(`request timeout for ${parsed.host}`)));
    request.on('error', reject);
    if (body) request.write(body);
    request.end();
  });
}

async function ensureNotificationRouting(context, plan, tenant) {
  const existing = await requestWithContext(
    context,
    plan.baseURL,
    '/web-api/alerts/notification-routing',
  );
  const recipients = Array.isArray(existing.json?.recipients) ? existing.json.recipients : [];
  const byId = new Map(recipients.map((recipient) => [String(recipient.id), recipient]));
  for (const [index, contact] of tenant.alertEmailRecipients.entries()) {
    byId.set(`provider-canary-email-${index + 1}`, {
      id: `provider-canary-email-${index + 1}`,
      label: `Provider canary email ${index + 1}`,
      contact,
      channel: 'email',
    });
  }
  for (const [index, contact] of tenant.alertWhatsappRecipients.entries()) {
    byId.set(`provider-canary-whatsapp-${index + 1}`, {
      id: `provider-canary-whatsapp-${index + 1}`,
      label: `Provider canary WhatsApp ${index + 1}`,
      contact,
      channel: 'whatsapp',
    });
  }
  const updated = Array.from(byId.values());
  const saved = await requestWithContext(
    context,
    plan.baseURL,
    '/web-api/alerts/notification-routing',
    {
      method: 'PUT',
      body: { recipients: updated },
    },
  );
  return {
    getStatus: existing.status,
    putStatus: saved.status,
    recipientCount: updated.length,
  };
}

async function ensureReportRecipients(context, plan, tenant) {
  const existing = await requestWithContext(context, plan.baseURL, '/web-api/reports/recipients');
  const existingEmails = Array.isArray(existing.json?.emails) ? existing.json.emails : [];
  const emails = Array.from(new Set([...existingEmails, ...tenant.reportEmailRecipients]));
  const saved = await requestWithContext(context, plan.baseURL, '/web-api/reports/recipients', {
    method: 'PUT',
    body: {
      emails,
      delivery: {
        email: {
          enabled: true,
          recipients: emails,
          useConfiguredRecipients: true,
        },
      },
    },
  });
  return {
    getStatus: existing.status,
    putStatus: saved.status,
    recipientCount: emails.length,
  };
}

async function ensureCanaryAlertType(context, plan, tenant) {
  const list = await requestWithContext(context, plan.baseURL, '/web-api/alert-types');
  const rows = Array.isArray(list.json?.data)
    ? list.json.data
    : Array.isArray(list.json)
      ? list.json
      : [];
  const existing = rows.find((row) => row?.key === plan.canaryType);
  const body = {
    key: plan.canaryType,
    label: 'Provider delivery canary',
    category: 'operational',
    description: `Provider live canary ${plan.runId}`,
    defaultSeverity: 'high',
    isDefault: false,
    enabled: true,
    scope: {
      cameraIds: tenant.cameraScopeIds,
      agentIds: [tenant.agentId],
      floorIds: [tenant.floorId],
      zoneIds: [tenant.zoneId],
    },
    notifications: {
      email: tenant.alertEmailRecipients,
      whatsapp: tenant.alertWhatsappRecipients,
    },
  };
  const saved = existing
    ? await requestWithContext(
        context,
        plan.baseURL,
        `/web-api/alert-types/${encodeURIComponent(existing.id ?? existing.key)}`,
        { method: 'PATCH', body },
      )
    : await requestWithContext(context, plan.baseURL, '/web-api/alert-types', {
        method: 'POST',
        body,
      });
  return {
    listStatus: list.status,
    mutationStatus: saved.status,
    created: !existing,
  };
}

async function uploadAlertSnapshot(plan, tenant, alertId) {
  const facts = prepareNativeMedia(ONE_PIXEL_PNG, 'image/png');
  const upload = await requestRaw(`${plan.ingestBaseURL}/api/media/alerts/upload-url`, {
    method: 'POST',
    certFile: tenant.certFile,
    keyFile: tenant.keyFile,
    serverCaFile: tenant.serverCaFile,
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      alertId,
      camera: { id: tenant.cameraId },
      kind: 'snapshot',
      contentType: 'image/png',
      fileName: 'provider-canary.png',
      ttlSeconds: 300,
      sizeBytes: facts.sizeBytes,
      md5Base64: facts.md5Base64,
    }),
  });
  const uploadData = extractAlertMediaUploadData(upload.json);
  if (upload.status < 200 || upload.status >= 300 || !uploadData?.uploadUrl) {
    return { uploadUrlStatus: upload.status, uploadStatus: 0, media: null };
  }
  const put = await putNativeMedia(uploadData, facts, { mediaKind: 'alert' });
  return {
    uploadUrlStatus: upload.status,
    uploadStatus: put.status,
    media: put.media,
  };
}

async function ingestProviderAlert(plan, tenant, alertId, media) {
  const payload = {
    alertId,
    type: plan.canaryType,
    severity: 'high',
    category: 'operational',
    timestamp: Date.now(),
    camera: { id: tenant.cameraId, name: tenant.cameraName },
    floor: { id: tenant.floorId, name: tenant.floorName },
    zone: { id: tenant.zoneId, name: tenant.zoneName },
    snapshot: media,
    metadata: {
      source: 'vendor-provider-live-canary',
      runId: plan.runId,
      providerCanary: true,
    },
  };
  return requestRaw(`${plan.ingestBaseURL}/api/media/alerts`, {
    method: 'POST',
    certFile: tenant.certFile,
    keyFile: tenant.keyFile,
    serverCaFile: tenant.serverCaFile,
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
}

async function runReportSend(context, plan, tenant) {
  return requestWithContext(context, plan.baseURL, '/web-api/reports/run', {
    method: 'POST',
    body: {
      windowMs: 60 * 60 * 1000,
      email: true,
      recipients: tenant.reportEmailRecipients,
      delivery: {
        email: {
          enabled: true,
          recipients: tenant.reportEmailRecipients,
          useConfiguredRecipients: false,
        },
      },
      context: {
        source: 'vendor-provider-live-canary',
        trigger: 'manual-proof',
        reason: plan.runId,
      },
    },
  });
}

function okStatus(status) {
  return status >= 200 && status < 300;
}

async function runTenant(browser, plan, configuredTenant) {
  const topology = await requestRaw(`${plan.ingestBaseURL}/api/topology/snapshot`, { certFile: configuredTenant.certFile,
    keyFile: configuredTenant.keyFile, serverCaFile: configuredTenant.serverCaFile, headers: { accept: 'application/json' } });
  if (!okStatus(topology.status)) throw new Error(`Authoritative canary topology failed HTTP ${topology.status}`);
  const tenant = resolveProviderCanaryCamera(configuredTenant, topology.json);
  const context = await browser.newContext({
    ...devices['Desktop Chrome'],
    baseURL: plan.baseURL,
    ignoreHTTPSErrors: env('E2E_IGNORE_HTTPS_ERRORS', '1') === '1',
    viewport: { width: 1440, height: 1000 },
  });
  try {
    await context.addCookies(await bootstrapCookies(tenant, plan.baseURL));
    const legal = await ensureLegalAccepted(context, plan.baseURL);
    const notificationRouting = await ensureNotificationRouting(context, plan, tenant);
    const reportRecipients = await ensureReportRecipients(context, plan, tenant);
    const alertType = await ensureCanaryAlertType(context, plan, tenant);
    const alertId = `${plan.runId}-${tenant.tenantId}`
      .replace(/[^A-Za-z0-9_.:-]+/g, '-')
      .slice(0, 160);
    const upload = await uploadAlertSnapshot(plan, tenant, alertId);
    const alertIngest =
      upload.media === null
        ? { status: 0, textDigest: '', json: null }
        : await ingestProviderAlert(plan, tenant, alertId, upload.media);
    const reportRun = await runReportSend(context, plan, tenant);
    const alertReadback = await requestWithContext(
      context,
      plan.baseURL,
      `/web-api/alerts?limit=25&query=${encodeURIComponent(plan.runId)}`,
    );
    const checks = [
      { name: 'legal accepted', ok: okStatus(legal.status) },
      { name: 'notification routing configured', ok: okStatus(notificationRouting.putStatus) },
      { name: 'report recipients configured', ok: okStatus(reportRecipients.putStatus) },
      { name: 'canary alert type configured', ok: okStatus(alertType.mutationStatus) },
      { name: 'alert media upload URL issued', ok: okStatus(upload.uploadUrlStatus) },
      { name: 'alert media uploaded', ok: okStatus(upload.uploadStatus) },
      { name: 'service-client alert ingest accepted', ok: okStatus(alertIngest.status) },
      { name: 'report email send requested', ok: okStatus(reportRun.status) },
      { name: 'alert readback queried', ok: okStatus(alertReadback.status) },
    ];
    return {
      tenantId: tenant.tenantId,
      label: tenant.label,
      ok: checks.every((check) => check.ok),
      checks,
      evidence: {
        runId: plan.runId,
        canaryType: plan.canaryType,
        alertId,
        notificationRouting,
        reportRecipients,
        alertType,
        upload: {
          uploadUrlStatus: upload.uploadUrlStatus,
          uploadStatus: upload.uploadStatus,
          media: upload.media,
        },
        alertIngest: {
          status: alertIngest.status,
          textDigest: alertIngest.textDigest,
          response: alertIngest.json,
        },
        reportRun: {
          status: reportRun.status,
          textDigest: reportRun.textDigest,
          response: reportRun.json,
        },
        alertReadback: {
          status: alertReadback.status,
          textDigest: alertReadback.textDigest,
        },
      },
      providerLogInstructions: {
        alertEmail:
          'Find provider email log by subject/type Provider delivery canary or alertId/runId and record the Brevo/SMTP message reference.',
        alertWhatsApp:
          'Find Twilio WhatsApp log by body containing provider canary alert/runId and record the Twilio message SID.',
        reportEmail:
          'Find provider email log by report email generated around this runId and record the Brevo/SMTP message reference.',
      },
    };
  } finally {
    await context.close();
  }
}

export async function runProviderLiveCanary(plan) {
  const browser = await chromium.launch({ headless: true });
  try {
    const tenants = [];
    for (const tenant of plan.privateTenants) {
      tenants.push(await runTenant(browser, plan, tenant));
    }
    const artifact = redactProviderArtifact({
      suite: plan.suite,
      ok: tenants.every((tenant) => tenant.ok),
      generatedAt: new Date().toISOString(),
      baseURL: plan.baseURL,
      ingestBaseURL: plan.ingestBaseURL,
      outputDir: plan.outputDir,
      runId: plan.runId,
      canaryType: plan.canaryType,
      tenants,
      strictGateNote:
        'This artifact proves live canary submission through public web/API and external service-client ingest. Strict provider delivery evidence still requires Brevo/Twilio/provider log references for the same runId.',
    });
    mkdirSync(plan.outputDir, { recursive: true });
    const artifactPath = join(plan.outputDir, 'vendor-provider-live-canary.json');
    writeFileSync(artifactPath, `${JSON.stringify(artifact, null, 2)}\n`);
    return { artifact, artifactPath };
  } finally {
    await browser.close();
  }
}

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--matrix') {
      options.tenants = JSON.parse(readFileSync(argv[++index], 'utf8'));
    }
    if (arg === '--base-url') options.baseURL = argv[++index];
    if (arg === '--ingest-base-url') options.ingestBaseURL = argv[++index];
    if (arg === '--output-dir') options.outputDir = argv[++index];
    if (arg === '--run-id') options.runId = argv[++index];
  }
  return options;
}

async function main() {
  const plan = buildProviderLiveCanaryPlan(parseArgs(process.argv.slice(2)));
  const { artifact, artifactPath } = await runProviderLiveCanary(plan);
  console.log(JSON.stringify({ ok: artifact.ok, artifactPath, runId: artifact.runId }, null, 2));
  process.exitCode = artifact.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`vendor-provider-live-canary FAILED: ${error.message}`);
    process.exitCode = 1;
  });
}
