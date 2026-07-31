#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const DEFAULTS = {
  project: 'vevyiz-tenants',
  namespace: 'vevyiz-tenants',
  release: 'vevyiz-tenants',
  baseUrl: 'https://hub.veyviz.com',
};

function envValue(env, name, fallback = '') {
  return String(env[name] ?? fallback).trim();
}

function quoteWindowsArg(value) {
  const raw = String(value);
  if (!/[ \t"]/u.test(raw)) return raw;
  return `"${raw.replace(/"/gu, '\\"')}"`;
}

function defaultRunCommand(command, args) {
  return new Promise((resolve) => {
    const spawnCommand = process.platform === 'win32' ? 'cmd.exe' : command;
    const spawnArgs =
      process.platform === 'win32'
        ? ['/d', '/s', '/c', [command, ...args.map(quoteWindowsArg)].join(' ')]
        : args;
    const child = spawn(spawnCommand, spawnArgs, {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr?.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('close', (code) => {
      resolve({ status: code ?? 1, stdout, stderr });
    });
    child.on('error', (error) => {
      resolve({ status: 1, stdout, stderr: error.message });
    });
  });
}

async function defaultFetchStatus(url) {
  const response = await fetch(url, { redirect: 'manual' });
  return response.status;
}

function parseJsonMaybe(text) {
  try {
    return JSON.parse(String(text || ''));
  } catch {
    return null;
  }
}

function summarizeFailure(result) {
  return String(result.stderr || result.stdout || `exit ${result.status}`)
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, 300);
}

function normalizeProofTenantMatrix(env, { jsonEnv, fileEnv, label }) {
  const matrixJson = envValue(env, jsonEnv);
  const matrixFile = envValue(env, fileEnv);
  let source = '';
  if (matrixJson) {
    source = matrixJson;
  } else if (matrixFile) {
    source = readFileSync(matrixFile, 'utf8');
  } else {
    return {
      ok: false,
      detail: `Set ${jsonEnv} or ${fileEnv}.`,
      tenants: [],
    };
  }

  const parsed = parseJsonMaybe(source);
  if (!Array.isArray(parsed)) {
    return {
      ok: false,
      detail: `${label} tenant matrix must be a JSON array.`,
      tenants: [],
    };
  }

  const tenants = parsed
    .map((entry) => ({
      tenantId: String(entry?.tenantId ?? '').trim(),
      usernamePresent: Boolean(String(entry?.username ?? '').trim()),
      passwordPresent: Boolean(String(entry?.password ?? '').trim()),
    }))
    .filter((entry) => entry.tenantId);

  const incomplete = tenants.find((entry) => !entry.usernamePresent || !entry.passwordPresent);
  if (tenants.length < 2) {
    return {
      ok: false,
      detail: `At least two tenants are required for multi-tenant ${label} readiness.`,
      tenants: tenants.map((entry) => entry.tenantId),
    };
  }
  if (incomplete) {
    return {
      ok: false,
      detail: `Tenant ${incomplete.tenantId} is missing username or password.`,
      tenants: tenants.map((entry) => entry.tenantId),
    };
  }

  return {
    ok: true,
    detail: `Two-or-more tenant ${label} matrix is available.`,
    tenants: tenants.map((entry) => entry.tenantId),
  };
}

function normalizeVisualTenantMatrix(env) {
  return normalizeProofTenantMatrix(env, {
    jsonEnv: 'VEYVIZ_VISUAL_PROOF_TENANTS_JSON',
    fileEnv: 'VEYVIZ_VISUAL_PROOF_TENANTS_FILE',
    label: 'visual proof',
  });
}

function normalizeDataPlaneTenantMatrix(env) {
  return normalizeProofTenantMatrix(env, {
    jsonEnv: 'VEYVIZ_DATA_PLANE_PROOF_TENANTS_JSON',
    fileEnv: 'VEYVIZ_DATA_PLANE_PROOF_TENANTS_FILE',
    label: 'data-plane proof',
  });
}

async function checkBillingMetadata({ project, runCommand }) {
  const result = await runCommand('gcloud', [
    'billing',
    'projects',
    'describe',
    project,
    '--format=json',
  ]);
  const json = parseJsonMaybe(result.stdout);
  const ok = result.status === 0 && json?.billingEnabled === true;
  return {
    ok,
    detail: ok ? 'Project billing metadata reports billingEnabled=true.' : summarizeFailure(result),
  };
}

async function checkContainerApi({ project, runCommand }) {
  const result = await runCommand('gcloud', [
    'container',
    'clusters',
    'list',
    `--project=${project}`,
    '--format=json',
  ]);
  const json = parseJsonMaybe(result.stdout);
  return {
    ok: result.status === 0,
    detail:
      result.status === 0
        ? `Container API returned ${Array.isArray(json) ? json.length : 0} cluster(s).`
        : summarizeFailure(result),
  };
}

async function checkHelmReachability({ namespace, runCommand }) {
  const result = await runCommand('helm', ['list', '-n', namespace]);
  return {
    ok: result.status === 0,
    detail: result.status === 0 ? 'Helm reached the Kubernetes API.' : summarizeFailure(result),
  };
}

async function checkPublicRuntimeSmoke({ baseUrl, fetchStatus }) {
  const root = baseUrl.replace(/\/$/u, '');
  const healthStatus = await fetchStatus(`${root}/api/healthz`);
  const loginStatus = await fetchStatus(`${root}/login`);
  const loginReachable = [200, 302, 303, 307, 308].includes(loginStatus);
  const ok = healthStatus === 200 && loginReachable;
  return {
    ok,
    detail: `health=${healthStatus} login=${loginStatus}`,
  };
}

export async function buildAccessPreflightReport({
  env = process.env,
  runCommand = defaultRunCommand,
  fetchStatus = defaultFetchStatus,
} = {}) {
  const project = envValue(env, 'VEYVIZ_WAR_ROOM_PROJECT', DEFAULTS.project);
  const namespace = envValue(env, 'VEYVIZ_WAR_ROOM_NAMESPACE', DEFAULTS.namespace);
  const release = envValue(env, 'VEYVIZ_WAR_ROOM_RELEASE', DEFAULTS.release);
  const baseUrl = envValue(env, 'E2E_WEB_BASE_URL', DEFAULTS.baseUrl);
  const checks = {
    billingMetadata: await checkBillingMetadata({ project, runCommand }),
    containerApi: await checkContainerApi({ project, runCommand }),
    helmReachability: await checkHelmReachability({ namespace, runCommand }),
    publicRuntimeSmoke: await checkPublicRuntimeSmoke({ baseUrl, fetchStatus }),
    visualProofMatrix: normalizeVisualTenantMatrix(env),
    dataPlaneProofMatrix: normalizeDataPlaneTenantMatrix(env),
  };
  return {
    suite: 'live-war-room-access-preflight',
    generatedAt: new Date().toISOString(),
    project,
    namespace,
    release,
    baseUrl,
    ok: Object.values(checks).every((check) => check.ok),
    checks,
  };
}

function parseArgs(argv) {
  return {
    json: argv.includes('--json'),
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const report = await buildAccessPreflightReport();
  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    for (const [key, check] of Object.entries(report.checks)) {
      console.log(`${check.ok ? 'PASS' : 'FAIL'} ${key}: ${check.detail}`);
    }
  }
  if (!report.ok) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(error?.message ?? String(error));
    process.exit(1);
  });
}
