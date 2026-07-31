#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { request as playwrightRequest } from '@playwright/test';

const execFileAsync = promisify(execFile);
const DEFAULT_WEB_BASE = 'https://hub.veyviz.com';
const DEFAULT_OUTPUT =
  'artifacts/external-ai-live-proof/alert-media-upload-url-dashboard-api-visibility-proof.json';
const PROD_AUTH_BOOTSTRAP = resolve('apps/web/tests/e2e/helpers/prod-auth-bootstrap.cjs');

function env(name, fallback = undefined) {
  const value = process.env[name]?.trim();
  return value || fallback;
}

function requiredEnv(name) {
  const value = env(name);
  if (!value) {
    throw new Error(`${name} is required`);
  }
  return value;
}

function loadMatrix() {
  const text =
    env('VEYVIZ_ALERT_VISIBILITY_MATRIX_JSON') ??
    readFileSync(resolve(requiredEnv('VEYVIZ_ALERT_VISIBILITY_MATRIX_FILE')), 'utf8');
  const matrix = JSON.parse(text);
  if (!Array.isArray(matrix) || matrix.length < 2) {
    throw new Error('visibility matrix must contain at least two tenant entries');
  }
  return matrix.map((entry, index) => {
    const tenantId = String(entry.tenantId ?? '').trim();
    const username = String(entry.username ?? env(entry.usernameEnv ?? '') ?? '').trim();
    const password = String(entry.password ?? env(entry.passwordEnv ?? '') ?? '').trim();
    const proofFile = String(entry.proofFile ?? '').trim();
    if (!tenantId || !username || !password || !proofFile) {
      throw new Error(
        `visibility matrix entry ${index} must include tenantId, username/password or env names, and proofFile`,
      );
    }
    const proof = JSON.parse(readFileSync(resolve(proofFile), 'utf8'));
    if (proof?.suite !== 'external-ai-alert-media-upload-url-live-proof' || proof?.ok !== true) {
      throw new Error(`proofFile for ${tenantId} is not a passed upload-url live proof`);
    }
    if (proof.tenantId !== tenantId) {
      throw new Error(
        `proofFile tenant ${proof.tenantId} does not match matrix tenant ${tenantId}`,
      );
    }
    if (!proof.alertId) {
      throw new Error(`proofFile for ${tenantId} does not include alertId`);
    }
    return {
      tenantId,
      label: String(entry.label ?? tenantId),
      username,
      password,
      alertId: proof.alertId,
      expectedObjectKey: proof.requestSummary?.snapshotObjectKey,
      expectedRecordingObjectKey: proof.requestSummary?.alertRecordingObjectKey,
    };
  });
}

function collectStrings(value, output = []) {
  if (typeof value === 'string') {
    output.push(value);
    return output;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, output);
    return output;
  }
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) collectStrings(item, output);
  }
  return output;
}

function findAlert(value, alertId) {
  if (!value || typeof value !== 'object') {
    return null;
  }
  if (!Array.isArray(value)) {
    const values = Object.values(value);
    if (values.some((entry) => entry === alertId)) {
      return value;
    }
  }
  const children = Array.isArray(value) ? value : Object.values(value);
  for (const child of children) {
    const found = findAlert(child, alertId);
    if (found) return found;
  }
  return null;
}

function findSignedMediaUrl(alert, expectedObjectKey) {
  const strings = collectStrings(alert);
  return strings.find((value) => {
    if (!/^https:\/\/storage\.googleapis\.com\//i.test(value)) return false;
    if (!/[?&](?:X-Goog-Signature|Signature)=/i.test(value)) return false;
    if (!expectedObjectKey) return true;
    return (
      value.includes(encodeURIComponent(expectedObjectKey)) || value.includes(expectedObjectKey)
    );
  });
}

async function bootstrapCookies({ tenantId, username, password }, baseURL) {
  const { stdout } = await execFileAsync('node', [PROD_AUTH_BOOTSTRAP], {
    cwd: resolve('apps/web'),
    timeout: 240000,
    maxBuffer: 8 * 1024 * 1024,
    env: {
      ...process.env,
      E2E_WEB_BASE_URL: baseURL,
      E2E_IGNORE_HTTPS_ERRORS: env('E2E_IGNORE_HTTPS_ERRORS', '1'),
      E2E_DEFAULT_TENANT: tenantId,
      E2E_PROD_ADMIN_USERNAME: '',
      E2E_PROD_ADMIN_PASSWORD: '',
      E2E_PROD_USERNAME: username,
      E2E_PROD_PASSWORD: password,
    },
  });
  return JSON.parse(stdout);
}

async function readJson(api, path) {
  const response = await api.fetch(path, {
    headers: {
      accept: 'application/json',
    },
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: response.status(), text, json };
}

async function ensureLegal(api) {
  const current = await readJson(api, '/web-api/legal/me');
  if (current.status !== 200) {
    throw new Error(`legal status check failed status=${current.status}`);
  }
  if (current.json?.productAccessAllowed === true) {
    return;
  }
  const accepted = await api.fetch('/web-api/legal/accept', { method: 'POST' });
  if (accepted.status() >= 300) {
    throw new Error(`legal acceptance failed status=${accepted.status()}`);
  }
}

async function proveTenant(tenant, matrix, baseURL) {
  const cookies = await bootstrapCookies(tenant, baseURL);
  const api = await playwrightRequest.newContext({
    baseURL,
    ignoreHTTPSErrors: env('E2E_IGNORE_HTTPS_ERRORS', '1') === '1',
    storageState: {
      cookies,
      origins: [],
    },
  });
  try {
    await ensureLegal(api);
    const alerts = await readJson(api, '/web-api/alerts?limit=100');
    const ownAlert = findAlert(alerts.json, tenant.alertId);
    const signedMediaUrl = ownAlert
      ? findSignedMediaUrl(ownAlert, tenant.expectedObjectKey)
      : undefined;
    const signedRecordingUrl =
      ownAlert && tenant.expectedRecordingObjectKey
        ? findSignedMediaUrl(ownAlert, tenant.expectedRecordingObjectKey)
        : undefined;
    let signedMediaStatus = null;
    if (signedMediaUrl) {
      const media = await api.fetch(signedMediaUrl);
      signedMediaStatus = media.status();
    }
    let signedRecordingStatus = null;
    if (signedRecordingUrl) {
      const media = await api.fetch(signedRecordingUrl);
      signedRecordingStatus = media.status();
    }
    const otherAlertIds = matrix
      .filter((entry) => entry.tenantId !== tenant.tenantId)
      .map((entry) => entry.alertId);
    const leakedAlertIds = otherAlertIds.filter((alertId) => alerts.text.includes(alertId));
    const leakedTenantIds = matrix
      .filter((entry) => entry.tenantId !== tenant.tenantId)
      .map((entry) => entry.tenantId)
      .filter((tenantId) => alerts.text.includes(tenantId));
    return {
      tenantId: tenant.tenantId,
      label: tenant.label,
      alertId: tenant.alertId,
      checks: [
        {
          id: 'alerts-api-status',
          ok: alerts.status === 200,
          status: alerts.status,
        },
        {
          id: 'own-upload-url-alert-visible',
          ok: Boolean(ownAlert),
        },
        {
          id: 'signed-snapshot-url-present',
          ok: Boolean(signedMediaUrl),
          host: signedMediaUrl ? new URL(signedMediaUrl).host : undefined,
        },
        {
          id: 'signed-snapshot-url-fetches',
          ok: signedMediaStatus === 200,
          status: signedMediaStatus,
        },
        ...(tenant.expectedRecordingObjectKey
          ? [
              {
                id: 'signed-recording-url-present',
                ok: Boolean(signedRecordingUrl),
                host: signedRecordingUrl ? new URL(signedRecordingUrl).host : undefined,
              },
              {
                id: 'signed-recording-url-fetches',
                ok: signedRecordingStatus === 200,
                status: signedRecordingStatus,
              },
            ]
          : []),
        {
          id: 'other-tenant-alerts-absent',
          ok: leakedAlertIds.length === 0,
          leakedAlertIds,
        },
        {
          id: 'other-tenant-ids-absent',
          ok: leakedTenantIds.length === 0,
          leakedTenantIds,
        },
      ],
      rowCount: Array.isArray(alerts.json?.data) ? alerts.json.data.length : undefined,
    };
  } finally {
    await api.dispose();
  }
}

async function main() {
  const baseURL = env('E2E_WEB_BASE_URL', DEFAULT_WEB_BASE).replace(/\/$/, '');
  const outputPath = resolve(env('VEYVIZ_ALERT_VISIBILITY_PROOF_OUTPUT', DEFAULT_OUTPUT));
  const matrix = loadMatrix();
  const tenantResults = [];
  for (const tenant of matrix) {
    tenantResults.push(await proveTenant(tenant, matrix, baseURL));
  }
  const checks = tenantResults.flatMap((tenant) =>
    tenant.checks.map((check) => ({
      tenantId: tenant.tenantId,
      ...check,
    })),
  );
  const artifact = {
    suite: 'external-ai-alert-media-upload-url-dashboard-api-visibility-proof',
    ok: checks.every((check) => check.ok === true),
    generatedAt: new Date().toISOString(),
    baseURL,
    tenantResults,
    rawSecretMaterialPrinted: false,
  };
  mkdirSync(resolve(outputPath, '..'), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(artifact, null, 2)}\n`, 'utf8');
  if (!artifact.ok) {
    throw new Error(`dashboard/API visibility proof failed; artifact=${outputPath}`);
  }
  console.log(
    JSON.stringify({
      ok: true,
      suite: artifact.suite,
      tenants: matrix.map((entry) => entry.tenantId),
      outputPath,
    }),
  );
}

main().catch((error) => {
  console.error(error?.message ?? String(error));
  process.exit(1);
});
