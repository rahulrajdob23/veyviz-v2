#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, devices } from '@playwright/test';

import {
  bootstrapCookies,
  ensureLegalAccepted,
  redactArtifact,
  requestJson,
} from './product-visual-live-proof.mjs';

const DEFAULT_BASE_URL = 'https://hub.veyviz.com';
const DEFAULT_OUTPUT_ROOT = 'artifacts/live-war-room';

export const DEFAULT_DEPENDENCY_PROBES = [
  {
    id: 'dashboard-snapshot',
    path: '/web-api/dashboard/snapshot',
    dependency:
      'external Redis img:stream -> redis-publisher-bridge -> topology-service -> dashboard snapshot',
    positiveNumberKeys: ['peopleCount', 'currentOccupancy', 'trueOccupancy'],
    minPositiveNumberTotal: 1,
  },
  {
    id: 'analytics-global-kpis',
    path: '/web-api/analytics/global-kpis',
    dependency:
      'external Redis analytics:footfall/perimeter -> redis-publisher-bridge -> analytics-service -> Analytics KPIs',
    positiveNumberKeys: [
      'totalVisitors',
      'trueOccupancy',
      'densityStores',
      'densityCommon',
      'avgDwellMinutes',
    ],
    minPositiveNumberTotal: 1,
  },
  {
    id: 'analytics-directory',
    path: '/web-api/analytics/directory',
    dependency:
      'external Redis analytics:perimeter/footfall -> analytics-service -> Analytics directory tables',
    positiveArrayKeys: ['stores', 'passages', 'perimeters'],
    minArrayItems: 1,
  },
  {
    id: 'analytics-lnpr-events',
    path: '/web-api/analytics/lnpr-events?limit=25',
    dependency:
      'external Redis analytics:lnpr -> redis-publisher-bridge -> analytics-service -> LNPR event read model',
    positiveArrayKeys: ['items', 'events', 'data'],
    minArrayItems: 1,
  },
  {
    id: 'alerts-list',
    path: '/web-api/alerts?limit=25',
    dependency: 'service-client alert ingest -> alerts-service -> Alerts API/UI',
    minStatusOnly: true,
  },
  {
    id: 'live-cameras',
    path: '/web-api/live/cameras',
    dependency: 'machine ingress / MQTT bridge / topology registry -> live camera read model',
    minStatusOnly: true,
  },
  {
    id: 'recordings-list',
    path: '/web-api/recordings',
    dependency: 'recording ingest/storage metadata -> recordings read model',
    minStatusOnly: true,
  },
  {
    id: 'watchlist-list',
    path: '/web-api/watchlist',
    dependency: 'watchlist Mongo/GCS authority -> watchlist API/UI read model',
    minStatusOnly: true,
  },
  {
    id: 'forensics-searches',
    path: '/web-api/forensics/searches/acceptance-nonexistent-status',
    dependency: 'forensics callbacks/results -> forensics search read model',
    minStatusOnly: true,
    okStatuses: [200, 404],
  },
  {
    id: 'operations-ledger-rule-templates',
    path: '/web-api/operations-ledger/rule-templates',
    dependency: 'operations ledger rules -> operations ledger API/UI read model',
    minStatusOnly: true,
  },
  {
    id: 'operations-ledger-evidence-health',
    path: '/web-api/operations-ledger/evidence-health',
    dependency: 'operations ledger evidence dependencies -> operator evidence-health API',
    minStatusOnly: true,
  },
  {
    id: 'reports-summary',
    path: '/web-api/reports/recipients',
    dependency: 'Mongo-backed report source reads -> reports recipients API/UI',
    minStatusOnly: true,
  },
  {
    id: 'service-clients',
    path: '/web-api/service-clients',
    dependency: 'service-client registry/callback config -> service-client admin API/UI',
    minStatusOnly: true,
  },
  {
    id: 'webhook-policy',
    path: '/web-api/integrations/webhook-policy',
    dependency: 'webhook/callback allowlist policy -> service-client integration controls',
    minStatusOnly: true,
  },
  {
    id: 'redis-publishers',
    path: '/web-api/redis-publishers',
    dependency: 'Redis publisher registry/runtime status -> Redis publisher admin API/UI',
    minStatusOnly: true,
  },
  {
    id: 'devices-list',
    path: '/web-api/device?limit=200',
    dependency: 'device identity / machine bindings -> devices API/UI read model',
    minStatusOnly: true,
  },
];

function env(name, fallback = undefined) {
  const value = process.env[name]?.trim();
  return value || fallback;
}

function timestampId() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function normalizeTenant(entry, index) {
  const tenantId = String(entry.tenantId ?? '').trim();
  const label = String(entry.label ?? tenantId).trim();
  const username = String(entry.username ?? env(entry.usernameEnv ?? '') ?? '').trim();
  const password = String(entry.password ?? env(entry.passwordEnv ?? '') ?? '').trim();
  if (!tenantId || !username || !password) {
    throw new Error(`tenant matrix entry ${index} must resolve tenantId, username, and password`);
  }
  const disabledProbeIds = Array.isArray(entry.disabledProbeIds)
    ? entry.disabledProbeIds.map((probeId) => String(probeId).trim()).filter(Boolean)
    : [];
  return { tenantId, label: label || tenantId, username, password, disabledProbeIds };
}

function publicTenant(entry) {
  const tenant = {
    tenantId: entry.tenantId,
    label: entry.label,
    username: entry.username,
  };
  if (entry.disabledProbeIds.length > 0) {
    tenant.disabledProbeIds = [...entry.disabledProbeIds];
  }
  return tenant;
}

export function buildDataPlaneDependencyProofPlan({
  baseURL = DEFAULT_BASE_URL,
  outputDir = join(DEFAULT_OUTPUT_ROOT, timestampId()),
  tenants,
  probes = DEFAULT_DEPENDENCY_PROBES,
} = {}) {
  if (!Array.isArray(tenants) || tenants.length < 1) {
    throw new Error('at least one tenant is required for data-plane dependency proof');
  }
  const normalizedTenants = tenants.map(normalizeTenant);
  const plan = {
    suite: 'product-data-plane-dependency-proof',
    baseURL: baseURL.replace(/\/$/, ''),
    outputDir,
    tenants: normalizedTenants.map(publicTenant),
    probes: probes.map((probe) => ({
      id: probe.id,
      path: probe.path,
      dependency: probe.dependency,
      positiveNumberKeys: probe.positiveNumberKeys ?? [],
      positiveArrayKeys: probe.positiveArrayKeys ?? [],
      minPositiveNumberTotal: probe.minPositiveNumberTotal ?? 0,
      minArrayItems: probe.minArrayItems ?? 0,
      minStatusOnly: probe.minStatusOnly === true,
      okStatuses: Array.isArray(probe.okStatuses) ? probe.okStatuses : undefined,
    })),
  };
  Object.defineProperty(plan, 'privateTenants', {
    value: normalizedTenants,
    enumerable: false,
    configurable: false,
    writable: false,
  });
  return plan;
}

function collectPositiveNumbers(value, keys) {
  const keySet = new Set(keys);
  const matches = [];
  function visit(node, key = '') {
    if (typeof node === 'number' && Number.isFinite(node) && node > 0 && keySet.has(key)) {
      matches.push({ key, value: node });
      return;
    }
    if (!node || typeof node !== 'object') {
      return;
    }
    if (Array.isArray(node)) {
      node.forEach((item) => visit(item));
      return;
    }
    Object.entries(node).forEach(([childKey, childValue]) => visit(childValue, childKey));
  }
  visit(value);
  return {
    matches,
    total: matches.reduce((sum, match) => sum + match.value, 0),
  };
}

function collectArrayItems(value, keys) {
  const keySet = new Set(keys);
  const matches = [];
  function visit(node, key = '') {
    if (Array.isArray(node)) {
      if (keySet.has(key)) {
        matches.push({ key, count: node.length });
      }
      node.forEach((item) => visit(item));
      return;
    }
    if (!node || typeof node !== 'object') {
      return;
    }
    Object.entries(node).forEach(([childKey, childValue]) => visit(childValue, childKey));
  }
  visit(value);
  return {
    matches,
    total: matches.reduce((sum, match) => sum + match.count, 0),
  };
}

export function evaluateProbeJson(probe, json, text, otherTenantIds = []) {
  const evaluatedJson =
    json &&
    typeof json === 'object' &&
    !Array.isArray(json) &&
    json.data &&
    typeof json.data === 'object' &&
    !Array.isArray(json.data)
      ? json.data
      : json;
  const positiveNumbers = collectPositiveNumbers(evaluatedJson, probe.positiveNumberKeys ?? []);
  const arrayItems = collectArrayItems(evaluatedJson, probe.positiveArrayKeys ?? []);
  const otherTenantMarkers = otherTenantIds.filter((tenantId) => text.includes(tenantId));
  const numericOk = positiveNumbers.total >= (probe.minPositiveNumberTotal ?? 0);
  const arrayOk = arrayItems.total >= (probe.minArrayItems ?? 0);
  const contentOk = probe.minStatusOnly === true || (numericOk && arrayOk);
  return {
    ok: contentOk && otherTenantMarkers.length === 0,
    positiveNumbers,
    arrayItems,
    otherTenantMarkers,
  };
}

function allowedProbeStatuses(probe) {
  const statuses = Array.isArray(probe.okStatuses) ? probe.okStatuses : [];
  const normalized = statuses
    .map((status) => Number(status))
    .filter((status) => Number.isInteger(status) && status >= 100 && status <= 599);
  return normalized.length > 0 ? normalized : [200];
}

export function evaluateProbeResponse(probe, response, otherTenantIds = []) {
  const text = JSON.stringify(response.json ?? {});
  const evaluation = evaluateProbeJson(probe, response.json, text, otherTenantIds);
  return {
    status: response.status,
    textDigest: response.textDigest,
    ok: allowedProbeStatuses(probe).includes(response.status) && evaluation.ok,
    evaluation,
  };
}

export function evaluateTenantProbeResponse(probe, response, tenant, otherTenantIds = []) {
  const disabledProbeIds = Array.isArray(tenant?.disabledProbeIds) ? tenant.disabledProbeIds : [];
  if (!disabledProbeIds.includes(probe.id)) {
    return evaluateProbeResponse(probe, response, otherTenantIds);
  }

  const text = JSON.stringify(response.json ?? {});
  const otherTenantMarkers = otherTenantIds.filter((tenantId) => text.includes(tenantId));
  const denied = [403, 404].includes(response.status);
  return {
    status: response.status,
    textDigest: response.textDigest,
    ok: denied && otherTenantMarkers.length === 0,
    disabled: true,
    evaluation: {
      ok: denied && otherTenantMarkers.length === 0,
      positiveNumbers: { matches: [], total: 0 },
      arrayItems: { matches: [], total: 0 },
      otherTenantMarkers,
      expectedDeniedStatuses: [403, 404],
    },
  };
}

async function requestProbe(context, plan, tenant, probe) {
  const response = await requestJson(context, plan.baseURL, probe.path);
  const result = evaluateTenantProbeResponse(
    probe,
    response,
    tenant,
    plan.privateTenants
      .filter((entry) => entry.tenantId !== tenant.tenantId)
      .map((entry) => entry.tenantId),
  );
  return {
    id: probe.id,
    path: probe.path,
    dependency: probe.dependency,
    ...result,
  };
}

async function proveTenant(browser, plan, tenant) {
  const context = await browser.newContext({
    ...devices['Desktop Chrome'],
    baseURL: plan.baseURL,
    ignoreHTTPSErrors: env('E2E_IGNORE_HTTPS_ERRORS', '1') === '1',
  });
  try {
    await context.addCookies(await bootstrapCookies(tenant, plan.baseURL));
    const legal = await ensureLegalAccepted(context, plan.baseURL);
    const probes = [];
    for (const probe of plan.probes) {
      probes.push(await requestProbe(context, plan, tenant, probe));
    }
    return {
      tenantId: tenant.tenantId,
      label: tenant.label,
      username: tenant.username,
      legal,
      ok: probes.every((probe) => probe.ok),
      probes,
    };
  } finally {
    await context.close();
  }
}

export async function runDataPlaneDependencyProof(plan) {
  const browser = await chromium.launch({ headless: true });
  try {
    const tenants = [];
    for (const tenant of plan.privateTenants) {
      tenants.push(await proveTenant(browser, plan, tenant));
    }
    const artifact = redactArtifact({
      suite: plan.suite,
      ok: tenants.every((tenant) => tenant.ok),
      generatedAt: new Date().toISOString(),
      baseURL: plan.baseURL,
      outputDir: plan.outputDir,
      tenants,
    });
    mkdirSync(plan.outputDir, { recursive: true });
    const manifestPath = join(plan.outputDir, 'product-data-plane-dependency-proof.json');
    writeFileSync(manifestPath, `${JSON.stringify(artifact, null, 2)}\n`, 'utf8');
    if (!artifact.ok) {
      throw new Error(`data-plane dependency proof failed; manifest=${manifestPath}`);
    }
    return { artifact, manifestPath };
  } finally {
    await browser.close();
  }
}

function parseArgs(argv) {
  const options = {
    dryRun: false,
    matrixFile: env('VEYVIZ_DATA_PLANE_PROOF_TENANTS_FILE'),
    matrixJson: env('VEYVIZ_DATA_PLANE_PROOF_TENANTS_JSON'),
    baseURL: env('E2E_WEB_BASE_URL', DEFAULT_BASE_URL),
    outputDir: env('VEYVIZ_DATA_PLANE_PROOF_OUTPUT_DIR'),
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--matrix-file') options.matrixFile = argv[++index];
    else if (arg === '--matrix-json') options.matrixJson = argv[++index];
    else if (arg === '--base-url') options.baseURL = argv[++index];
    else if (arg === '--out-dir') options.outputDir = argv[++index];
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
}

function loadTenantMatrix(options) {
  const text = options.matrixJson ?? readFileSync(resolve(options.matrixFile), 'utf8');
  const matrix = JSON.parse(text);
  assert(Array.isArray(matrix), 'data-plane proof tenant matrix must be a JSON array');
  return matrix;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (!options.matrixJson && !options.matrixFile) {
    throw new Error('Set VEYVIZ_DATA_PLANE_PROOF_TENANTS_JSON or pass --matrix-file');
  }
  const outputDir = options.outputDir ?? join(DEFAULT_OUTPUT_ROOT, timestampId());
  const plan = buildDataPlaneDependencyProofPlan({
    baseURL: options.baseURL,
    outputDir,
    tenants: loadTenantMatrix(options),
  });
  if (options.dryRun) {
    console.log(JSON.stringify(redactArtifact(plan), null, 2));
    return;
  }
  const { artifact, manifestPath } = await runDataPlaneDependencyProof(plan);
  console.log(
    JSON.stringify({
      ok: artifact.ok,
      suite: artifact.suite,
      tenants: artifact.tenants.map((tenant) => tenant.tenantId),
      manifestPath,
      outputDir,
    }),
  );
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(error?.message ?? String(error));
    process.exit(1);
  });
}
