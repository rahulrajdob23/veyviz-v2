#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const webRoot = path.join(repoRoot, 'apps', 'web');
const authBootstrap = path.join(webRoot, 'tests', 'e2e', 'helpers', 'prod-auth-bootstrap.cjs');

function readArg(name, fallback = '') {
  const prefix = `--${name}=`;
  const found = process.argv.find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length).trim() : fallback;
}

function requireEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`${name} is required`);
  }
  return value;
}

function readTenantMatrix() {
  const tenantA = {
    label: 'tenant-a',
    tenantId: process.env.E2E_TENANT_A ?? 'kgf-studio',
    username:
      process.env.E2E_TENANT_A_USERNAME ??
      process.env.E2E_PROD_ADMIN_USERNAME ??
      process.env.E2E_PROD_USERNAME ??
      '',
    password:
      process.env.E2E_TENANT_A_PASSWORD ??
      process.env.E2E_PROD_ADMIN_PASSWORD ??
      process.env.E2E_PROD_PASSWORD ??
      '',
  };
  const tenantB = {
    label: 'tenant-b',
    tenantId: process.env.E2E_TENANT_B ?? 'pukalakkatt-builders',
    username: process.env.E2E_TENANT_B_USERNAME ?? '',
    password: process.env.E2E_TENANT_B_PASSWORD ?? '',
  };
  return [tenantA, tenantB].filter((entry) => entry.tenantId && entry.username && entry.password);
}

function cookieHeader(cookies) {
  return cookies
    .filter((cookie) => cookie?.name && typeof cookie.value === 'string')
    .map((cookie) => `${cookie.name}=${cookie.value}`)
    .join('; ');
}

async function signIn(input) {
  const { stdout, stderr } = await execFileAsync(process.execPath, [authBootstrap], {
    cwd: webRoot,
    timeout: 240_000,
    maxBuffer: 8 * 1024 * 1024,
    env: {
      ...process.env,
      E2E_WEB_BASE_URL: input.baseUrl,
      E2E_IGNORE_HTTPS_ERRORS: process.env.E2E_IGNORE_HTTPS_ERRORS ?? '1',
      E2E_DEFAULT_TENANT: input.tenantId,
      E2E_PROD_ADMIN_USERNAME: '',
      E2E_PROD_ADMIN_PASSWORD: '',
      E2E_PROD_USERNAME: input.username,
      E2E_PROD_PASSWORD: input.password,
    },
  });

  if (stderr?.trim() && process.env.VEYVIZ_DEBUG_LIVE_PROOF === '1') {
    process.stderr.write(`${stderr.trim()}\n`);
  }

  const cookies = JSON.parse(stdout);
  if (!Array.isArray(cookies) || cookies.length === 0) {
    throw new Error(`No auth cookies returned for ${input.tenantId}`);
  }
  return cookieHeader(cookies);
}

async function requestJson(input) {
  const startedAt = Date.now();
  const url = new URL(input.path, input.baseUrl);
  const response = await fetch(url, {
    method: input.method ?? 'GET',
    headers: {
      Cookie: input.cookie,
      Accept: 'application/json',
      ...(input.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: input.body ? JSON.stringify(input.body) : undefined,
    redirect: 'manual',
  });
  const text = await response.text();
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }
  return {
    path: input.path,
    method: input.method ?? 'GET',
    status: response.status,
    ok: response.ok,
    contentType: response.headers.get('content-type') ?? '',
    durationMs: Date.now() - startedAt,
    payload,
    text: payload === null ? text.slice(0, 500) : undefined,
  };
}

function assertOk(checks, name, ok, detail) {
  checks.push({ name, ok: Boolean(ok), detail });
}

function isObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function arrayPayload(result) {
  return Array.isArray(result.payload) ? result.payload : [];
}

async function ensureLegalAccepted(session, checks) {
  const current = await requestJson({
    baseUrl: session.baseUrl,
    cookie: session.cookie,
    path: '/web-api/legal/me',
  });
  assertOk(checks, 'legal status readable', current.status === 200, {
    status: current.status,
  });
  if (current.payload?.productAccessAllowed === true) {
    return;
  }

  const accepted = await requestJson({
    baseUrl: session.baseUrl,
    cookie: session.cookie,
    path: '/web-api/legal/accept',
    method: 'POST',
  });
  assertOk(
    checks,
    'legal accepted when required',
    accepted.status >= 200 && accepted.status < 300,
    {
      status: accepted.status,
    },
  );
}

function pickArea(areas) {
  return areas.find((area) => area?.id && area?.siteId) ?? null;
}

function pickRuleTemplate(templates) {
  return (
    templates.find((template) => template?.id) ?? {
      id: 'controlled_area_entry_outside_window',
    }
  );
}

async function runTenantMutationProof(session, runId) {
  const checks = [];
  await ensureLegalAccepted(session, checks);

  const areasResult = await requestJson({
    baseUrl: session.baseUrl,
    cookie: session.cookie,
    path: '/web-api/operations-ledger/areas',
  });
  const areas = arrayPayload(areasResult);
  const area = pickArea(areas);
  assertOk(checks, 'areas readable with at least one area', areasResult.status === 200 && area, {
    status: areasResult.status,
    areaCount: areas.length,
  });
  if (!area) {
    return { tenantId: session.tenantId, checks, created: {}, blocked: 'no operations area' };
  }

  const templatesResult = await requestJson({
    baseUrl: session.baseUrl,
    cookie: session.cookie,
    path: '/web-api/operations-ledger/rule-templates',
  });
  const templates = arrayPayload(templatesResult);
  const template = pickRuleTemplate(templates);
  assertOk(checks, 'rule templates readable', templatesResult.status === 200, {
    status: templatesResult.status,
    templateCount: templates.length,
  });

  const proofToken = `${runId}-${session.tenantId.replace(/[^a-z0-9-]/gi, '-')}`;
  const now = Date.now();
  const startsAt = new Date(now + 60 * 60 * 1000).toISOString();
  const endsAt = new Date(now + 2 * 60 * 60 * 1000).toISOString();

  const contextBody = {
    siteId: String(area.siteId),
    areaIds: [String(area.id)],
    type: 'maintenance_override',
    label: `Codex live proof context ${proofToken}`,
    startsAt,
    endsAt,
    timezone: 'Asia/Kolkata',
    allowedOccupancy: 999,
    notes: 'Created by public Operations Ledger live mutation proof. Disabled/non-operational.',
    enabled: false,
  };
  const contextCreate = await requestJson({
    baseUrl: session.baseUrl,
    cookie: session.cookie,
    path: '/web-api/operations-ledger/contexts',
    method: 'POST',
    body: contextBody,
  });
  const contextId = isObject(contextCreate.payload) ? contextCreate.payload.id : undefined;
  assertOk(
    checks,
    'context create accepted',
    contextCreate.status >= 200 && contextCreate.status < 300 && contextId,
    {
      status: contextCreate.status,
      id: contextId,
    },
  );

  const contextsAfter = await requestJson({
    baseUrl: session.baseUrl,
    cookie: session.cookie,
    path: `/web-api/operations-ledger/contexts?areaId=${encodeURIComponent(String(area.id))}`,
  });
  const contextVisible = arrayPayload(contextsAfter).some(
    (entry) => entry?.id === contextId || entry?.label === contextBody.label,
  );
  assertOk(
    checks,
    'created context visible in same tenant',
    contextsAfter.status === 200 && contextVisible,
    {
      status: contextsAfter.status,
      id: contextId,
    },
  );

  const ruleBody = {
    siteId: String(area.siteId),
    areaId: String(area.id),
    ruleTemplateId: String(template.id),
    rulePackId: String(template.id),
    name: `Codex live proof disabled rule ${proofToken}`,
    enabled: false,
    deployabilityStatus: 'paused',
    financialBasisStatus: 'not_configured',
    parameters: {
      proofToken,
      source: 'codex-public-operations-ledger-live-mutation-proof',
    },
  };
  const ruleCreate = await requestJson({
    baseUrl: session.baseUrl,
    cookie: session.cookie,
    path: '/web-api/operations-ledger/rule-instances',
    method: 'POST',
    body: ruleBody,
  });
  const ruleId = isObject(ruleCreate.payload) ? ruleCreate.payload.id : undefined;
  assertOk(
    checks,
    'disabled rule create accepted',
    ruleCreate.status >= 200 && ruleCreate.status < 300 && ruleId,
    {
      status: ruleCreate.status,
      id: ruleId,
    },
  );

  const rulesAfter = await requestJson({
    baseUrl: session.baseUrl,
    cookie: session.cookie,
    path: `/web-api/operations-ledger/rule-instances?areaId=${encodeURIComponent(String(area.id))}`,
  });
  const ruleVisible = arrayPayload(rulesAfter).some(
    (entry) => entry?.id === ruleId || entry?.name === ruleBody.name,
  );
  assertOk(
    checks,
    'created disabled rule visible in same tenant',
    rulesAfter.status === 200 && ruleVisible,
    {
      status: rulesAfter.status,
      id: ruleId,
    },
  );

  const reportBody = {
    siteId: String(area.siteId),
    from: new Date(now - 24 * 60 * 60 * 1000).toISOString(),
    to: new Date(now + 60 * 60 * 1000).toISOString(),
    areaIds: [String(area.id)],
    sections: ['exceptions', 'evidence_health'],
    delivery: {
      email: {
        enabled: false,
        useConfiguredRecipients: false,
        recipients: [],
      },
    },
  };
  const reportCreate = await requestJson({
    baseUrl: session.baseUrl,
    cookie: session.cookie,
    path: '/web-api/operations-ledger/reports',
    method: 'POST',
    body: reportBody,
  });
  const reportId = isObject(reportCreate.payload) ? reportCreate.payload.id : undefined;
  assertOk(
    checks,
    'report preview create accepted',
    reportCreate.status >= 200 && reportCreate.status < 300 && reportId,
    {
      status: reportCreate.status,
      id: reportId,
    },
  );

  const reportGet = reportId
    ? await requestJson({
        baseUrl: session.baseUrl,
        cookie: session.cookie,
        path: `/web-api/operations-ledger/reports/${encodeURIComponent(String(reportId))}`,
      })
    : { status: 0, payload: null };
  assertOk(
    checks,
    'created report fetches in same tenant',
    reportGet.status === 200 && reportGet.payload?.id === reportId,
    {
      status: reportGet.status,
      id: reportId,
    },
  );

  return {
    tenantId: session.tenantId,
    area: { id: area.id, siteId: area.siteId, name: area.name },
    checks,
    created: {
      proofToken,
      contextId,
      ruleId,
      reportId,
    },
  };
}

async function runCrossTenantChecks(sessions, tenantResults) {
  const checks = [];
  for (const owner of tenantResults) {
    for (const session of sessions) {
      if (session.tenantId === owner.tenantId) continue;
      const created = owner.created ?? {};
      const contexts = await requestJson({
        baseUrl: session.baseUrl,
        cookie: session.cookie,
        path: '/web-api/operations-ledger/contexts',
      });
      const contextLeaked = arrayPayload(contexts).some(
        (entry) => entry?.id === created.contextId || entry?.label?.includes(created.proofToken),
      );
      assertOk(
        checks,
        `${owner.tenantId} context absent from ${session.tenantId}`,
        contexts.status === 200 && !contextLeaked,
        { status: contexts.status, ownerTenantId: owner.tenantId },
      );

      const rules = await requestJson({
        baseUrl: session.baseUrl,
        cookie: session.cookie,
        path: '/web-api/operations-ledger/rule-instances',
      });
      const ruleLeaked = arrayPayload(rules).some(
        (entry) => entry?.id === created.ruleId || entry?.name?.includes(created.proofToken),
      );
      assertOk(
        checks,
        `${owner.tenantId} rule absent from ${session.tenantId}`,
        rules.status === 200 && !ruleLeaked,
        { status: rules.status, ownerTenantId: owner.tenantId },
      );

      if (created.reportId) {
        const report = await requestJson({
          baseUrl: session.baseUrl,
          cookie: session.cookie,
          path: `/web-api/operations-ledger/reports/${encodeURIComponent(String(created.reportId))}`,
        });
        const reportPayload = isObject(report.payload) ? report.payload : null;
        const reportLeaked =
          reportPayload?.id === created.reportId || reportPayload?.tenantId === owner.tenantId;
        assertOk(
          checks,
          `${owner.tenantId} report absent from ${session.tenantId}`,
          !reportLeaked,
          { status: report.status, ownerTenantId: owner.tenantId },
        );
      }
    }
  }
  return checks;
}

async function main() {
  const baseUrl = readArg('base-url', process.env.E2E_WEB_BASE_URL ?? 'https://hub.veyviz.com');
  const outPath = readArg(
    'out',
    path.join(repoRoot, 'artifacts', 'live-war-room', 'operations-ledger-live-mutation-proof.json'),
  );
  const runId = readArg(
    'run-id',
    `ops-ledger-live-${new Date().toISOString().replace(/[:.]/g, '-')}`,
  );
  const tenantMatrix = readTenantMatrix();
  if (tenantMatrix.length < 2) {
    requireEnv('E2E_TENANT_A_USERNAME');
    requireEnv('E2E_TENANT_A_PASSWORD');
    requireEnv('E2E_TENANT_B_USERNAME');
    requireEnv('E2E_TENANT_B_PASSWORD');
  }

  const sessions = [];
  for (const tenant of tenantMatrix) {
    const cookie = await signIn({
      baseUrl,
      tenantId: tenant.tenantId,
      username: tenant.username,
      password: tenant.password,
    });
    sessions.push({ ...tenant, baseUrl, cookie });
  }

  const tenantResults = [];
  for (const session of sessions) {
    tenantResults.push(await runTenantMutationProof(session, runId));
  }
  const crossTenantChecks = await runCrossTenantChecks(sessions, tenantResults);
  const allChecks = tenantResults.flatMap((result) => result.checks).concat(crossTenantChecks);
  const ok = allChecks.every((check) => check.ok);
  const summary = {
    suite: 'operations-ledger-live-mutation-proof',
    ok,
    baseUrl,
    runId,
    generatedAt: new Date().toISOString(),
    tenantCount: sessions.length,
    tenants: tenantResults.map((result) => ({
      tenantId: result.tenantId,
      area: result.area,
      created: result.created,
      blocked: result.blocked,
      checks: result.checks,
    })),
    crossTenantChecks,
    secretMaterialPrinted: false,
  };

  await mkdir(path.dirname(outPath), { recursive: true });
  await writeFile(outPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  if (!ok) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : String(error));
  process.exit(1);
});
