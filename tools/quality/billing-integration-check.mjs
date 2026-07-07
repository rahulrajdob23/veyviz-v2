#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'node:http';

function parseArgs(argv) {
  const parsed = {
    mode: process.env.BILLING_CHECK_MODE || 'pr',
    envFile: process.env.BILLING_CHECK_ENV_FILE || '',
  };
  for (const arg of argv) {
    if (arg.startsWith('--mode=')) {
      parsed.mode = arg.split('=')[1] || parsed.mode;
    }
    if (arg.startsWith('--env-file=')) {
      parsed.envFile = arg.split('=')[1] || parsed.envFile;
    }
  }
  return parsed;
}

function parseEnvFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return new Map();
  const text = fs.readFileSync(filePath, 'utf8');
  const map = new Map();
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    const value = trimmed.slice(eqIndex + 1).trim();
    map.set(key, value);
  }
  return map;
}

function isWeak(value) {
  const normalized = String(value || '')
    .trim()
    .toLowerCase();
  if (!normalized) return true;
  const weakPatterns = ['change-me', 'replace', 'example', '__replace', 'token-for'];
  return weakPatterns.some((pattern) => normalized.includes(pattern));
}

function parseJsonSafe(text) {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function validateUsagePayload(payload) {
  if (!payload || typeof payload !== 'object') {
    return 'usage export must be a JSON object';
  }
  const tenants = payload.tenants;
  if (!Array.isArray(tenants) || tenants.length === 0) {
    return 'usage export must include non-empty tenants[]';
  }
  for (const row of tenants) {
    if (!row || typeof row !== 'object') {
      return 'each tenant usage row must be an object';
    }
    if (typeof row.tenantId !== 'string' || !row.tenantId.trim()) {
      return 'tenant usage row missing tenantId';
    }
    if (typeof row.periodStart !== 'string' || !row.periodStart.trim()) {
      return 'tenant usage row missing periodStart';
    }
    if (typeof row.periodEnd !== 'string' || !row.periodEnd.trim()) {
      return 'tenant usage row missing periodEnd';
    }
    if (!row.metrics || typeof row.metrics !== 'object') {
      return 'tenant usage row missing metrics object';
    }
  }
  return undefined;
}

function assertEnv(results, key, required = true, allowWeak = false) {
  const value = getConfigValue(key);
  if (!required && !value) {
    results.push({ ok: true, name: `env.${key}`, detail: 'optional/missing' });
    return '';
  }
  if (!value) {
    results.push({ ok: false, name: `env.${key}`, detail: 'missing' });
    return '';
  }
  if (!allowWeak && isWeak(value)) {
    results.push({ ok: false, name: `env.${key}`, detail: 'placeholder-like value' });
    return '';
  }
  results.push({
    ok: true,
    name: `env.${key}`,
    detail: allowWeak ? 'present (mock allowed)' : 'present',
  });
  return value;
}

let mergedConfig = new Map();
function getConfigValue(key) {
  const fromProcess = (process.env[key] || '').trim();
  if (fromProcess) return fromProcess;
  return (mergedConfig.get(key) || '').trim();
}

async function startMockBillingServer() {
  const server = createServer((req, res) => {
    if (req.url === '/healthz') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, provider: 'mock' }));
      return;
    }
    if (req.url === '/usage-export') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          generatedAt: new Date().toISOString(),
          tenants: [
            {
              tenantId: 'demo',
              periodStart: new Date(Date.now() - 86_400_000).toISOString(),
              periodEnd: new Date().toISOString(),
              metrics: { alerts: 0, recordings: 0, activeDevices: 0 },
            },
          ],
        }),
      );
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'not found' }));
  });

  await new Promise((resolve, reject) => {
    server.listen(0, '127.0.0.1', () => resolve(undefined));
    server.on('error', reject);
  });
  const address = server.address();
  if (!address || typeof address !== 'object') {
    throw new Error('failed to resolve mock billing server address');
  }
  const base = `http://127.0.0.1:${address.port}`;
  return {
    stop: () =>
      new Promise((resolve) => {
        server.close(() => resolve(undefined));
      }),
    base,
  };
}

async function checkHttp(name, url, init, expectedStatuses, results) {
  try {
    const response = await fetch(url, init);
    const ok = expectedStatuses.includes(response.status);
    results.push({
      ok,
      name,
      detail: `status=${response.status}, expected=${expectedStatuses.join('/')}`,
    });
    const text = await response.text();
    return { ok, status: response.status, text };
  } catch (error) {
    results.push({
      ok: false,
      name,
      detail: error instanceof Error ? error.message : String(error),
    });
    return { ok: false, status: 0, text: '' };
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const envFile = options.envFile || (options.mode === 'release' ? '.env.vm' : '.env.local.vm');
  mergedConfig = parseEnvFile(path.join(process.cwd(), envFile));
  const results = [];
  const mode = options.mode === 'release' ? 'release' : 'pr';
  const enabled = getConfigValue('BILLING_INTEGRATION_ENABLED').toLowerCase();
  const integrationMode = getConfigValue('BILLING_INTEGRATION_MODE').toLowerCase() || 'external';

  if (mode === 'release' && enabled !== 'true') {
    console.error('FAIL env.BILLING_INTEGRATION_ENABLED - must be true in release mode');
    process.exit(1);
  }
  results.push({
    ok: enabled === 'true' || mode !== 'release',
    name: 'env.BILLING_INTEGRATION_ENABLED',
    detail: `value=${enabled || 'missing'}`,
  });

  if (enabled !== 'true') {
    for (const result of results) {
      console.log(`${result.ok ? 'PASS' : 'FAIL'} ${result.name} - ${result.detail}`);
    }
    if (mode === 'release') process.exit(1);
    console.log('billing-integration-check skipped (integration disabled in non-release mode)');
    return;
  }

  const apiBase = assertEnv(results, 'BILLING_API_BASE_URL');
  let apiKey = assertEnv(
    results,
    'BILLING_API_KEY',
    integrationMode !== 'mock',
    integrationMode === 'mock',
  );
  const exportEndpoint = assertEnv(results, 'BILLING_USAGE_EXPORT_ENDPOINT');
  let healthEndpoint =
    getConfigValue('BILLING_HEALTH_ENDPOINT') ||
    (apiBase ? `${apiBase.replace(/\/$/, '')}/healthz` : '');
  let resolvedExportEndpoint = exportEndpoint;
  let mockServer = null;
  if (integrationMode === 'mock') {
    mockServer = await startMockBillingServer();
    healthEndpoint = `${mockServer.base}/healthz`;
    resolvedExportEndpoint = `${mockServer.base}/usage-export`;
    if (!apiKey) {
      apiKey = 'mock-billing-key';
    }
    results.push({
      ok: true,
      name: 'env.BILLING_INTEGRATION_MODE',
      detail: 'mock (local contract server)',
    });
  } else {
    results.push({
      ok: integrationMode === 'external',
      name: 'env.BILLING_INTEGRATION_MODE',
      detail: integrationMode || 'missing',
    });
  }
  if (!healthEndpoint) {
    results.push({
      ok: false,
      name: 'env.BILLING_HEALTH_ENDPOINT',
      detail: 'missing and BILLING_API_BASE_URL unavailable',
    });
  } else {
    results.push({
      ok: true,
      name: 'env.BILLING_HEALTH_ENDPOINT',
      detail: `using ${healthEndpoint}`,
    });
  }

  const headers = {
    authorization: `Bearer ${apiKey}`,
    'x-api-key': apiKey,
  };

  if (healthEndpoint) {
    await checkHttp('billing.health', healthEndpoint, { method: 'GET', headers }, [200], results);
  }

  if (resolvedExportEndpoint) {
    const usageResponse = await checkHttp(
      'billing.usage-export',
      resolvedExportEndpoint,
      { method: 'GET', headers },
      [200],
      results,
    );
    if (usageResponse.ok) {
      const payload = parseJsonSafe(usageResponse.text);
      const usageValidationError = validateUsagePayload(payload);
      results.push({
        ok: !usageValidationError,
        name: 'billing.usage-payload-shape',
        detail: usageValidationError || 'valid',
      });
    }
  }

  let failed = false;
  for (const result of results) {
    console.log(`${result.ok ? 'PASS' : 'FAIL'} ${result.name} - ${result.detail}`);
    if (!result.ok) failed = true;
  }

  if (failed) {
    if (mockServer) {
      await mockServer.stop();
    }
    process.exit(1);
  }

  if (mockServer) {
    await mockServer.stop();
  }
  console.log(`billing-integration-check PASSED mode=${mode}`);
}

main().catch((error) => {
  console.error(`billing-integration-check FAILED: ${error.message}`);
  process.exit(1);
});
