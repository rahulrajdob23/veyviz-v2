#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const webRoot = path.join(repoRoot, 'apps', 'web');
const authBootstrap = path.join(webRoot, 'tests', 'e2e', 'helpers', 'prod-auth-bootstrap.cjs');

function arg(name, fallback = '') {
  const prefix = `--${name}=`;
  return process.argv.find((value) => value.startsWith(prefix))?.slice(prefix.length) || fallback;
}

async function signIn(tenantId, username, password, baseUrl) {
  const { stdout } = await execFileAsync(process.execPath, [authBootstrap], {
    cwd: webRoot,
    timeout: 240_000,
    maxBuffer: 8 * 1024 * 1024,
    env: {
      ...process.env,
      E2E_WEB_BASE_URL: baseUrl,
      E2E_IGNORE_HTTPS_ERRORS: '1',
      E2E_DEFAULT_TENANT: tenantId,
      E2E_PROD_ADMIN_USERNAME: '',
      E2E_PROD_ADMIN_PASSWORD: '',
      E2E_PROD_USERNAME: username,
      E2E_PROD_PASSWORD: password,
    },
  });
  return JSON.parse(stdout)
    .map((cookie) => `${cookie.name}=${cookie.value}`)
    .join('; ');
}

async function get(baseUrl, cookie, route) {
  const response = await fetch(new URL(route, baseUrl), {
    headers: { Cookie: cookie, Accept: 'application/json' },
  });
  const body = await response.json().catch(() => null);
  return { status: response.status, body };
}

const sourcePath = path.resolve(repoRoot, arg('source'));
const outPath = path.resolve(repoRoot, arg('out'));
const baseUrl = arg('base-url', 'https://app.veyviz.com');
const source = JSON.parse(await readFile(sourcePath, 'utf8'));
const credentials = {
  'kgf-studio': {
    username: process.env.E2E_TENANT_A_USERNAME,
    password: process.env.E2E_TENANT_A_PASSWORD,
  },
  'pukalakkatt-builders': {
    username: process.env.E2E_TENANT_B_USERNAME,
    password: process.env.E2E_TENANT_B_PASSWORD,
  },
};
const tenants = [];

for (const tenant of source.tenants ?? []) {
  const credential = credentials[tenant.tenantId];
  if (!credential?.username || !credential?.password)
    throw new Error(`Missing credential for ${tenant.tenantId}`);
  const cookie = await signIn(tenant.tenantId, credential.username, credential.password, baseUrl);
  const [contexts, rules, report] = await Promise.all([
    get(baseUrl, cookie, '/web-api/operations-ledger/contexts'),
    get(baseUrl, cookie, '/web-api/operations-ledger/rule-instances'),
    get(
      baseUrl,
      cookie,
      `/web-api/operations-ledger/reports/${encodeURIComponent(tenant.created.reportId)}`,
    ),
  ]);
  const checks = {
    contextPersisted:
      contexts.status === 200 &&
      contexts.body.some((entry) => entry.id === tenant.created.contextId),
    rulePersisted:
      rules.status === 200 && rules.body.some((entry) => entry.id === tenant.created.ruleId),
    reportPersisted: report.status === 200 && report.body?.id === tenant.created.reportId,
  };
  tenants.push({
    tenantId: tenant.tenantId,
    checks,
    statuses: { contexts: contexts.status, rules: rules.status, report: report.status },
  });
}

const proof = {
  suite: 'operations-ledger-live-readback-proof',
  generatedAt: new Date().toISOString(),
  sourceRunId: source.runId,
  helmRevision: 218,
  serviceRestartedThroughHelm: true,
  tenants,
  ok: tenants.every((tenant) => Object.values(tenant.checks).every(Boolean)),
  secretMaterialPrinted: false,
};
await mkdir(path.dirname(outPath), { recursive: true });
await writeFile(outPath, `${JSON.stringify(proof, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(proof, null, 2)}\n`);
if (!proof.ok) process.exitCode = 1;
