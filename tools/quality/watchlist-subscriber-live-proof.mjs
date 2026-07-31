#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, devices } from '@playwright/test';

import {
  bootstrapCookies,
  ensureLegalAccepted,
  redactArtifact,
} from './product-visual-live-proof.mjs';

const DEFAULT_BASE_URL = 'https://hub.veyviz.com';
const DEFAULT_OUTPUT_ROOT = 'artifacts/live-war-room';
const TINY_FACE_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=';

function env(name, fallback = undefined) {
  const value = process.env[name]?.trim();
  return value || fallback;
}

function timestampId() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function sanitizeFileSegment(value) {
  return String(value)
    .trim()
    .replace(/[^A-Za-z0-9_.-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
}

function sha256(value) {
  return createHash('sha256')
    .update(String(value ?? ''))
    .digest('hex');
}

function normalizeTenant(entry, index) {
  const tenantId = String(entry.tenantId ?? '').trim();
  const label = String(entry.label ?? tenantId).trim();
  const username = String(entry.username ?? env(entry.usernameEnv ?? '') ?? '').trim();
  const password = String(entry.password ?? env(entry.passwordEnv ?? '') ?? '').trim();
  const subscriberValue = String(entry.subscriberValue ?? '').trim();
  if (!tenantId || !username || !password || !subscriberValue) {
    throw new Error(
      `tenant matrix entry ${index} must resolve tenantId, username/password, and subscriberValue`,
    );
  }
  return {
    tenantId,
    label: label || tenantId,
    username,
    password,
    subscriberValue,
  };
}

function publicTenant(tenant) {
  return {
    tenantId: tenant.tenantId,
    label: tenant.label,
    username: tenant.username,
    subscriberValueHash: sha256(tenant.subscriberValue),
  };
}

export function buildWatchlistSubscriberProofPlan({
  baseURL = DEFAULT_BASE_URL,
  output = join(DEFAULT_OUTPUT_ROOT, timestampId(), 'watchlist-subscriber-live-proof.json'),
  runId = `watchlist-subscriber-${timestampId()}`,
  tenants,
} = {}) {
  if (!Array.isArray(tenants) || tenants.length < 2) {
    throw new Error('watchlist subscriber live proof requires at least two tenant entries');
  }
  const normalizedTenants = tenants.map(normalizeTenant);
  const safeRunId = sanitizeFileSegment(runId);
  const plan = {
    suite: 'watchlist-subscriber-live-proof',
    baseURL: baseURL.replace(/\/$/, ''),
    output: resolve(output),
    runId: safeRunId,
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

function unwrapRows(json) {
  if (Array.isArray(json)) return json;
  if (Array.isArray(json?.data)) return json.data;
  if (Array.isArray(json?.people)) return json.people;
  if (Array.isArray(json?.items)) return json.items;
  return [];
}

function unwrapWhatsapp(json) {
  if (Array.isArray(json?.whatsapp)) return json.whatsapp;
  if (Array.isArray(json?.data?.whatsapp)) return json.data.whatsapp;
  return [];
}

function findPerson(json, id) {
  return unwrapRows(json).find((row) => String(row?.id ?? '') === id) ?? null;
}

function findSubscriber(json, subscriberValue) {
  const normalized = subscriberValue.startsWith('whatsapp:')
    ? subscriberValue
    : `whatsapp:${subscriberValue}`;
  return (
    unwrapWhatsapp(json).find(
      (row) => String(row?.phoneNumber ?? row?.value ?? '') === normalized,
    ) ?? null
  );
}

export function buildJsonFetchOptions(init = {}) {
  const { body, headers, ...rest } = init;
  const options = {
    ...rest,
    headers: {
      accept: 'application/json',
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(headers ?? {}),
    },
  };
  if (body !== undefined) {
    options.data = body;
  }
  return options;
}

function safeResponseSummary(response) {
  const json = response.json;
  const errors = Array.isArray(json?.errors)
    ? json.errors.map((entry) => ({
        path: Array.isArray(entry?.path) ? entry.path.map((part) => String(part)) : undefined,
        code: typeof entry?.code === 'string' ? entry.code : undefined,
        message: typeof entry?.message === 'string' ? entry.message : undefined,
      }))
    : undefined;
  return {
    status: response.status,
    title: typeof json?.title === 'string' ? json.title : undefined,
    detail: typeof json?.detail === 'string' ? json.detail : undefined,
    error: typeof json?.error === 'string' ? json.error : undefined,
    message: typeof json?.message === 'string' ? json.message : undefined,
    errors,
    textDigest: response.textDigest,
  };
}

async function readJson(context, baseURL, path, init = {}) {
  const response = await context.request.fetch(new URL(path, baseURL).toString(), {
    ...buildJsonFetchOptions(init),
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
    textDigest: sha256(text),
    json,
  };
}

async function proveTenant(browser, plan, tenant) {
  const personId = `${plan.runId}-${sanitizeFileSegment(tenant.tenantId)}`;
  const personName = `Live Proof ${tenant.label} ${plan.runId}`;
  const cookies = await bootstrapCookies(tenant, plan.baseURL);
  const context = await browser.newContext({
    ...devices['Desktop Chrome'],
    baseURL: plan.baseURL,
    ignoreHTTPSErrors: env('E2E_IGNORE_HTTPS_ERRORS', '1') === '1',
    storageState: { cookies, origins: [] },
  });
  try {
    const legal = await ensureLegalAccepted(context, plan.baseURL);
    const before = await readJson(context, plan.baseURL, '/web-api/watchlist');
    const createBody = {
      id: personId,
      name: personName,
      riskLevel: 'medium',
      enabled: true,
      similarityThreshold: 0.75,
      notes: `Automated live subscriber proof ${plan.runId}`,
      tags: ['live-proof', plan.runId, tenant.tenantId],
      faces: [
        {
          id: `${personId}-face-1`,
          label: 'proof-face',
          dataUrl: TINY_FACE_DATA_URL,
        },
      ],
      subscribers: [
        {
          type: 'whatsapp',
          value: tenant.subscriberValue,
          label: `${tenant.label} live proof WhatsApp`,
        },
      ],
    };
    const created = await readJson(context, plan.baseURL, '/web-api/watchlist', {
      method: 'POST',
      body: JSON.stringify(createBody),
    });
    const after = await readJson(context, plan.baseURL, '/web-api/watchlist');
    const one = await readJson(
      context,
      plan.baseURL,
      `/web-api/watchlist/${encodeURIComponent(personId)}`,
    );

    const page = await context.newPage();
    const screenshot = join(
      dirname(plan.output),
      `${sanitizeFileSegment(tenant.tenantId)}-watchlist-subscriber-proof.png`,
    );
    await page.goto('/en/watchlist', { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);
    const bodyText = await page
      .locator('body')
      .innerText({ timeout: 20_000 })
      .catch(() => '');
    await page.screenshot({ path: screenshot, fullPage: true });
    await page.close();

    const otherTenantIds = plan.privateTenants
      .filter((entry) => entry.tenantId !== tenant.tenantId)
      .map((entry) => `${plan.runId}-${sanitizeFileSegment(entry.tenantId)}`);
    const afterText = after.text;
    const leakedOtherProofIds = otherTenantIds.filter((id) => afterText.includes(id));
    const checks = [
      { id: 'watchlist-list-before-status', ok: before.status === 200, status: before.status },
      {
        id: 'watchlist-create-status',
        ok: created.status >= 200 && created.status < 300,
        status: created.status,
      },
      {
        id: 'created-person-id-returned',
        ok: String(created.json?.data?.id ?? created.json?.id ?? '') === personId,
        personId,
      },
      { id: 'watchlist-list-after-status', ok: after.status === 200, status: after.status },
      {
        id: 'created-person-visible-in-list',
        ok: Boolean(findPerson(after.json, personId)),
        personId,
      },
      {
        id: 'whatsapp-subscriber-visible-in-list',
        ok: Boolean(findSubscriber(after.json, tenant.subscriberValue)),
        subscriberValueHash: sha256(tenant.subscriberValue),
      },
      { id: 'watchlist-get-status', ok: one.status === 200, status: one.status },
      {
        id: 'created-person-visible-by-id',
        ok: Boolean(findPerson({ data: [one.json?.data ?? one.json] }, personId)),
        personId,
      },
      {
        id: 'other-tenant-proof-ids-absent',
        ok: leakedOtherProofIds.length === 0,
        leakedOtherProofIds,
      },
      {
        id: 'watchlist-ui-contains-created-person',
        ok: bodyText.includes(personName),
        screenshot,
        bodyDigest: sha256(bodyText),
      },
    ];
    return {
      tenantId: tenant.tenantId,
      label: tenant.label,
      personId,
      personName,
      legal,
      responseDigests: {
        before: before.textDigest,
        created: created.textDigest,
        after: after.textDigest,
        one: one.textDigest,
      },
      responseSummaries: {
        created:
          created.status >= 200 && created.status < 300 ? undefined : safeResponseSummary(created),
        one: one.status >= 200 && one.status < 300 ? undefined : safeResponseSummary(one),
      },
      rowCounts: {
        beforePeople: unwrapRows(before.json).length,
        afterPeople: unwrapRows(after.json).length,
        afterWhatsappSubscribers: unwrapWhatsapp(after.json).length,
      },
      ok: checks.every((check) => check.ok),
      checks,
    };
  } finally {
    await context.close();
  }
}

export async function runWatchlistSubscriberProof(plan) {
  mkdirSync(dirname(plan.output), { recursive: true });
  const browser = await chromium.launch({ headless: true });
  try {
    const tenantResults = [];
    for (const tenant of plan.privateTenants) {
      tenantResults.push(await proveTenant(browser, plan, tenant));
    }
    const artifact = redactArtifact({
      suite: plan.suite,
      ok: tenantResults.every((tenant) => tenant.ok),
      generatedAt: new Date().toISOString(),
      baseURL: plan.baseURL,
      runId: plan.runId,
      tenants: plan.tenants,
      tenantResults,
      rawSecretMaterialPrinted: false,
    });
    writeFileSync(plan.output, `${JSON.stringify(artifact, null, 2)}\n`, 'utf8');
    if (!artifact.ok) {
      throw new Error(`watchlist subscriber live proof failed; artifact=${plan.output}`);
    }
    return { artifact, manifestPath: plan.output };
  } finally {
    await browser.close();
  }
}

function parseArgs(argv = process.argv.slice(2)) {
  const options = {
    baseURL: env('E2E_WEB_BASE_URL', DEFAULT_BASE_URL),
    output: env(
      'VEYVIZ_WATCHLIST_SUBSCRIBER_PROOF_OUTPUT',
      join(DEFAULT_OUTPUT_ROOT, timestampId(), 'watchlist-subscriber-live-proof.json'),
    ),
    matrixFile: env('VEYVIZ_WATCHLIST_SUBSCRIBER_PROOF_TENANTS_FILE'),
    matrixJson: env('VEYVIZ_WATCHLIST_SUBSCRIBER_PROOF_TENANTS_JSON'),
    runId: env('VEYVIZ_WATCHLIST_SUBSCRIBER_PROOF_RUN_ID'),
    dryRun: false,
    json: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--') continue;
    if (arg === '--base-url') options.baseURL = argv[++index] || '';
    else if (arg === '--out') options.output = argv[++index] || '';
    else if (arg === '--matrix-file') options.matrixFile = argv[++index] || '';
    else if (arg === '--matrix-json') options.matrixJson = argv[++index] || '';
    else if (arg === '--run-id') options.runId = argv[++index] || '';
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--json') options.json = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
}

function loadTenantMatrix(options) {
  const text = options.matrixJson ?? readFileSync(resolve(options.matrixFile), 'utf8');
  const matrix = JSON.parse(text);
  if (!Array.isArray(matrix)) {
    throw new Error('watchlist subscriber proof tenant matrix must be a JSON array');
  }
  return matrix;
}

async function main() {
  const options = parseArgs();
  if (!options.matrixJson && !options.matrixFile) {
    throw new Error('Set VEYVIZ_WATCHLIST_SUBSCRIBER_PROOF_TENANTS_JSON or pass --matrix-file');
  }
  const plan = buildWatchlistSubscriberProofPlan({
    baseURL: options.baseURL,
    output: options.output,
    runId: options.runId,
    tenants: loadTenantMatrix(options),
  });
  if (options.dryRun) {
    const printable = {
      suite: plan.suite,
      baseURL: plan.baseURL,
      output: plan.output,
      runId: plan.runId,
      tenants: plan.tenants,
    };
    console.log(JSON.stringify(printable, null, 2));
    return;
  }
  const result = await runWatchlistSubscriberProof(plan);
  if (options.json) {
    console.log(JSON.stringify(result.artifact, null, 2));
  } else {
    console.log(
      `WATCHLIST_SUBSCRIBER_PROOF ok=${result.artifact.ok} artifact=${result.manifestPath}`,
    );
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.stack || error.message);
    process.exitCode = 1;
  });
}
