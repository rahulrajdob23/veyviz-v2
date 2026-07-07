#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

const repoRoot = process.cwd();
const docsRoot = path.join(
  repoRoot,
  'docs',
  'security',
  'asvs',
  'v5.0.0-L2',
);
const evidenceRoot = path.join(docsRoot, 'evidence');
const matrixPath = path.join(docsRoot, 'matrix.json');
const runtimeProofJsonPath = path.join(evidenceRoot, 'v6-v16-runtime-proof.json');
const runtimeProofLogPath = path.join(evidenceRoot, 'v6-v16-runtime-proof.log');
const requiredRuntimeChecks = [
  'jwt.malformed-bearer.rejected',
  'audit.auth-reject.logged',
  'audit.csrf-reject.logged',
];
const requiredMatrixControls = ['V6.8.2', 'V16.2.1', 'V16.3.1', 'V16.3.2'];
const composeBaseCommand =
  'docker compose -f docker-compose.vm.yml -f docker-compose.vm.local-override.yml --env-file .env.local.vm';
const gatewayInternalHealthCommand = `${composeBaseCommand} exec -T api-gateway-core node -e "require('http').get('http://127.0.0.1:3001/api/healthz',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1));"`;
const requiredRuntimeServices = [
  'caddy',
  'web',
  'api-gateway-core',
  'keycloak',
  'topology-service',
];
const proofServiceSelector = requiredRuntimeServices.join(' ');
const proofComposeStartupPlan = [
  {
    name: 'internal-http-pki-init',
    command: `${composeBaseCommand} up --no-deps internal-http-pki-init`,
  },
  {
    name: 'webrtc-pki-init',
    command: `${composeBaseCommand} up --no-deps webrtc-pki-init`,
  },
  {
    name: 'mqtt-pki-init',
    command: `${composeBaseCommand} up --no-deps mqtt-pki-init`,
  },
  {
    name: 'runtime-datastores',
    command: `${composeBaseCommand} up -d --no-deps mongo redis keycloak-db`,
  },
  {
    name: 'keycloak',
    command: `${composeBaseCommand} up -d --no-deps keycloak`,
  },
  {
    name: 'topology-service',
    command: `${composeBaseCommand} up -d --no-deps topology-service`,
  },
  {
    name: 'api-gateway',
    command: `${composeBaseCommand} up -d --no-deps api-gateway-core api-gateway-core-tls`,
  },
  {
    name: 'web',
    command: `${composeBaseCommand} up -d --no-deps web web-tls`,
  },
  {
    name: 'caddy',
    command: `${composeBaseCommand} up -d --no-deps caddy`,
  },
  {
    name: 'keycloak-admin-proxy',
    command: `${composeBaseCommand} up -d --no-deps keycloak-admin-proxy`,
  },
];

const proofBootstrapPlan = [
  {
    name: 'demo-user-bootstrap',
    command: 'node tools/security/asvs/bootstrap-demo-users.mjs --json',
  },
  {
    name: 'demo-access-bootstrap',
    command: 'node tools/security/asvs/bootstrap-demo-access-direct.mjs --json',
  },
];

const healthTargets = [
  {
    name: 'hub.api.healthz',
    kind: 'http',
    url: 'https://hub.localtest.me/api/healthz',
    expectedStatus: 200,
  },
  {
    name: 'hub.login',
    kind: 'http',
    url: 'https://hub.localtest.me/login',
    expectedStatus: 200,
  },
  {
    name: 'gateway.api.healthz',
    kind: 'command',
    command: gatewayInternalHealthCommand,
    expectedStatus: 0,
  },
];

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function parseJsonPayload(stdout, stderr) {
  const trimmed = (stdout || '').trim();
  if (!trimmed) {
    throw new Error(stderr?.trim() || 'command did not produce JSON output');
  }

  try {
    return JSON.parse(trimmed);
  } catch {
    const firstBrace = trimmed.indexOf('{');
    const lastBrace = trimmed.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
    }
    throw new Error(stderr?.trim() || 'unable to parse JSON output');
  }
}

function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

async function waitForHealth(target, attempts = 90, delayMs = 2000, log = []) {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    if (target.kind === 'command') {
      const result = spawnSync(target.command, {
        cwd: repoRoot,
        shell: true,
        env: process.env,
        encoding: 'utf8',
      });
      const ok = (result.status ?? 1) === target.expectedStatus;
      const stderr = (result.stderr || '').trim();
      const stdout = (result.stdout || '').trim();
      log.push(
        `health ${target.name} attempt=${attempt}/${attempts} exit=${result.status ?? 1} expected=${target.expectedStatus}`,
      );
      if (stdout) log.push(stdout);
      if (stderr) log.push(stderr);
      if (ok) {
        return {
          name: target.name,
          command: target.command,
          expectedStatus: target.expectedStatus,
          status: result.status ?? 1,
          attempts: attempt,
          ok: true,
        };
      }
    } else {
      try {
        const response = await fetch(target.url, {
          method: 'GET',
          redirect: 'manual',
        });
        const ok = response.status === target.expectedStatus;
        const line = `health ${target.name} attempt=${attempt}/${attempts} status=${response.status} expected=${target.expectedStatus}`;
        log.push(line);
        if (ok) {
          return {
            name: target.name,
            url: target.url,
            expectedStatus: target.expectedStatus,
            status: response.status,
            attempts: attempt,
            ok: true,
          };
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        log.push(
          `health ${target.name} attempt=${attempt}/${attempts} status=unreachable error=${message}`,
        );
      }
    }
    if (attempt < attempts) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  return {
    name: target.name,
    ...(target.kind === 'command'
      ? { command: target.command }
      : { url: target.url }),
    expectedStatus: target.expectedStatus,
    status: target.kind === 'command' ? 1 : 0,
    attempts,
    ok: false,
  };
}

function runCommand(
  command,
  executionLog,
  env = process.env,
  options = { allowFailure: false },
) {
  const startedAtUtc = new Date().toISOString();
  const start = Date.now();
  executionLog.push(`$ ${command}`);
  const result = spawnSync(command, {
    cwd: repoRoot,
    shell: true,
    env,
    encoding: 'utf8',
  });
  const durationMs = Date.now() - start;
  const stdout = result.stdout || '';
  const stderr = result.stderr || '';
  if (stdout.trim()) executionLog.push(stdout.trimEnd());
  if (stderr.trim()) executionLog.push(stderr.trimEnd());
  executionLog.push(
    `exit=${result.status ?? 1} durationMs=${durationMs} startedAtUtc=${startedAtUtc}`,
  );

  if (result.status !== 0 && !options.allowFailure) {
    throw new Error(
      `command failed (${command}): ${(stderr || stdout || '').trim() || 'unknown error'}`,
    );
  }

  return {
    command,
    status: result.status ?? 1,
    durationMs,
    startedAtUtc,
    stdout,
    stderr,
  };
}

function isTransientDockerFailure(commandResult) {
  const detail = `${commandResult.stderr || ''}\n${commandResult.stdout || ''}`.toLowerCase();
  return (
    detail.includes('error during connect') ||
    detail.includes('500 internal server error') ||
    detail.includes('post "http://%2f%2f.%2fpipe%2fdockerdesktoplinuxengine') ||
    detail.includes(': eof')
  );
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runBootstrapStep(step, executionLog, env, commandLog, retries = 4) {
  for (let attempt = 1; attempt <= retries; attempt += 1) {
    const stepResult = runCommand(step.command, executionLog, env, {
      allowFailure: true,
    });
    commandLog.push({
      ...stepResult,
      command: attempt === 1 ? step.command : `${step.command} [retry ${attempt}/${retries}]`,
    });
    if (stepResult.status === 0) {
      return;
    }
    if (!isTransientDockerFailure(stepResult) || attempt === retries) {
      throw new Error(
        `runtime proof bootstrap failed at ${step.name}: ${(stepResult.stderr || stepResult.stdout || '').trim() || 'unknown error'}`,
      );
    }
    executionLog.push(
      `transient docker failure detected during ${step.name}; retrying attempt ${attempt + 1}/${retries} after backoff`,
    );
    await sleep(5000);
  }
}

function findResult(results, name) {
  return (results || []).find((entry) => entry?.name === name);
}

function getRunningComposeServices(executionLog) {
  const result = runCommand(
    `${composeBaseCommand} ps --services --filter status=running`,
    executionLog,
    process.env,
    { allowFailure: true },
  );
  if (result.status !== 0) {
    return [];
  }
  return (result.stdout || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function parseEnvFile(filePath) {
  if (!fs.existsSync(filePath)) {
    return new Map();
  }
  const text = fs.readFileSync(filePath, 'utf8');
  const values = new Map();
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    values.set(trimmed.slice(0, eqIndex).trim(), trimmed.slice(eqIndex + 1).trim());
  }
  return values;
}

function buildProofEnv() {
  const env = { ...process.env };
  const localEnv = parseEnvFile(path.join(repoRoot, '.env.local.vm'));
  for (const [key, value] of localEnv.entries()) {
    if (env[key] === undefined || env[key] === '') {
      env[key] = value;
    }
  }
  env.NODE_TLS_REJECT_UNAUTHORIZED = env.NODE_TLS_REJECT_UNAUTHORIZED ?? '0';
  env.ASVS_BASE_URL = env.ASVS_BASE_URL || `https://${env.APP_HOST || 'hub.localtest.me'}`;
  env.ASVS_GATEWAY_BASE =
    env.ASVS_GATEWAY_BASE ||
    `${env.ASVS_BASE_URL.replace(/\/$/, '')}/connector-api`;
  env.ASVS_KEYCLOAK_PUBLIC_BASE_URL =
    env.ASVS_KEYCLOAK_PUBLIC_BASE_URL ||
    env.KEYCLOAK_ADMIN_BASE_URL ||
    'http://127.0.0.1:9443/keycloak';
  env.KEYCLOAK_ADMIN_BASE_URL =
    env.KEYCLOAK_ADMIN_BASE_URL || 'http://127.0.0.1:9443/keycloak';
  env.KEYCLOAK_BASE_URL = env.KEYCLOAK_BASE_URL || env.ASVS_KEYCLOAK_PUBLIC_BASE_URL;
  env.KEYCLOAK_PUBLIC_BASE_URL =
    env.KEYCLOAK_PUBLIC_BASE_URL || `${env.ASVS_BASE_URL.replace(/\/$/, '')}/keycloak`;
  env.KEYCLOAK_REALM = env.KEYCLOAK_REALM || env.NEXT_PUBLIC_KEYCLOAK_REALM || 'demo';
  env.ASVS_AUTH_USER = env.ASVS_AUTH_USER || env.KEYCLOAK_DEMO_ADMIN_USERNAME || 'admin';
  env.ASVS_AUTH_PASS =
    env.ASVS_AUTH_PASS || env.KEYCLOAK_DEMO_ADMIN_PASSWORD || 'admin123!';
  env.ASVS_AUTH_TENANT =
    env.ASVS_AUTH_TENANT || env.NEXT_PUBLIC_KEYCLOAK_REALM || 'demo';
  env.DEMO_ACCESS_BOOTSTRAP_API_BASE =
    env.DEMO_ACCESS_BOOTSTRAP_API_BASE || 'http://127.0.0.1:3001/api';
  env.KEYCLOAK_BOOTSTRAP_CLIENT_ID =
    env.KEYCLOAK_BOOTSTRAP_CLIENT_ID || 'hub-e2e';
  env.KEYCLOAK_BOOTSTRAP_CLIENT_SECRET =
    env.KEYCLOAK_BOOTSTRAP_CLIENT_SECRET || env.KEYCLOAK_CLIENT_SECRET_E2E || '';
  return env;
}

function assertRuntimeCoverage(payload) {
  const results = Array.isArray(payload?.results) ? payload.results : [];
  const checks = requiredRuntimeChecks.map((name) => {
    const result = findResult(results, name);
    return {
      name,
      ok: Boolean(result?.ok),
      detail: result?.detail || 'missing runtime coverage check result',
    };
  });

  const failed = checks.filter((check) => !check.ok);
  if (failed.length > 0) {
    throw new Error(
      `runtime coverage checks failed: ${failed
        .map((item) => `${item.name} (${item.detail})`)
        .join(', ')}`,
    );
  }
  return checks;
}

function assertMatrixControls() {
  const matrix = JSON.parse(fs.readFileSync(matrixPath, 'utf8').replace(/^\uFEFF/, ''));
  const byId = new Map((matrix.requirements || []).map((row) => [row.id_full, row]));
  const controls = requiredMatrixControls.map((controlId) => {
    const row = byId.get(controlId);
    return {
      control_id: controlId,
      status: row?.status || 'MISSING',
      ok: row?.status === 'PASS',
    };
  });
  const failed = controls.filter((entry) => !entry.ok);
  if (failed.length > 0) {
    throw new Error(
      `matrix controls are not PASS: ${failed
        .map((item) => `${item.control_id}=${item.status}`)
        .join(', ')}`,
    );
  }
  return controls;
}

async function main() {
  ensureDir(evidenceRoot);
  const proofEnv = buildProofEnv();

  const executionLog = [];
  const commandLog = [];
  const healthChecks = [];
  const startedAtUtc = new Date().toISOString();
  let composeStartupStrategy = 'compose-up-build';

  try {
    const runningServices = getRunningComposeServices(executionLog);
    const missingServices = requiredRuntimeServices.filter(
      (service) => !runningServices.includes(service),
    );

    if (missingServices.length === 0) {
      executionLog.push(
        `compose startup skipped; required services already running: ${requiredRuntimeServices.join(', ')}`,
      );
      composeStartupStrategy = 'existing-running-stack';
    } else {
      executionLog.push(
        `compose startup required; missing services: ${missingServices.join(', ')}`,
      );
      composeStartupStrategy = 'compose-up-sequential-minimal-stack';
      for (const step of proofComposeStartupPlan) {
        await runBootstrapStep(step, executionLog, proofEnv, commandLog);
      }
    }

    for (const step of proofBootstrapPlan) {
      await runBootstrapStep(step, executionLog, proofEnv, commandLog);
    }

    for (const target of healthTargets) {
      const result = await waitForHealth(target, 90, 2000, executionLog);
      healthChecks.push(result);
    }
    const failedHealth = healthChecks.filter((entry) => !entry.ok);
    if (failedHealth.length > 0) {
      throw new Error(
        `runtime health checks failed: ${failedHealth
          .map((item) => `${item.name} (${item.url ?? item.command ?? 'unknown target'})`)
          .join(', ')}`,
      );
    }

    const runtimeCoverageCommand =
      'node tools/security/asvs/runtime-coverage-check.mjs --json';
    const runtimeCoverageResult = runCommand(
      runtimeCoverageCommand,
      executionLog,
      proofEnv,
    );
    commandLog.push(runtimeCoverageResult);
    const runtimeCoveragePayload = parseJsonPayload(
      runtimeCoverageResult.stdout,
      runtimeCoverageResult.stderr,
    );
    const assertedRuntimeChecks = assertRuntimeCoverage(runtimeCoveragePayload);

    const asvsCheckCommand = 'pnpm run check:asvs';
    commandLog.push(runCommand(asvsCheckCommand, executionLog, proofEnv));
    const assertedMatrixControls = assertMatrixControls();

    const finishedAtUtc = new Date().toISOString();
    const logText = executionLog.join('\n').trimEnd() + '\n';
    fs.writeFileSync(runtimeProofLogPath, logText, 'utf8');

    const proof = {
      suite: 'asvs-runtime-proof-v6-v16',
      generated_at_utc: finishedAtUtc,
      started_at_utc: startedAtUtc,
      compose_startup_strategy: composeStartupStrategy,
      commands: commandLog.map((entry) => ({
        command: entry.command,
        status: entry.status,
        started_at_utc: entry.startedAtUtc,
        duration_ms: entry.durationMs,
      })),
      health_checks: healthChecks,
      runtime_coverage_checks: assertedRuntimeChecks,
      matrix_controls: assertedMatrixControls,
      artifacts: {
        runtime_proof_json:
          'docs/security/asvs/v5.0.0-L2/evidence/v6-v16-runtime-proof.json',
        runtime_proof_log:
          'docs/security/asvs/v5.0.0-L2/evidence/v6-v16-runtime-proof.log',
      },
      integrity: {
        runtime_proof_log_sha256: sha256(logText),
      },
    };
    fs.writeFileSync(
      runtimeProofJsonPath,
      `${JSON.stringify(proof, null, 2)}\n`,
      'utf8',
    );

    console.log(
      `runtime proof succeeded; artifacts written to docs/security/asvs/v5.0.0-L2/evidence/`,
    );
  } catch (error) {
    const finishedAtUtc = new Date().toISOString();
    executionLog.push(`fatal_error=${error instanceof Error ? error.message : String(error)}`);
    const logText = executionLog.join('\n').trimEnd() + '\n';
    fs.writeFileSync(runtimeProofLogPath, logText, 'utf8');
    const failureProof = {
      suite: 'asvs-runtime-proof-v6-v16',
      generated_at_utc: finishedAtUtc,
      started_at_utc: startedAtUtc,
      status: 'FAIL',
      compose_startup_strategy: composeStartupStrategy,
      health_checks: healthChecks,
      commands: commandLog.map((entry) => ({
        command: entry.command,
        status: entry.status,
        started_at_utc: entry.startedAtUtc,
        duration_ms: entry.durationMs,
      })),
      error: error instanceof Error ? error.message : String(error),
      artifacts: {
        runtime_proof_json:
          'docs/security/asvs/v5.0.0-L2/evidence/v6-v16-runtime-proof.json',
        runtime_proof_log:
          'docs/security/asvs/v5.0.0-L2/evidence/v6-v16-runtime-proof.log',
      },
      integrity: {
        runtime_proof_log_sha256: sha256(logText),
      },
    };
    fs.writeFileSync(
      runtimeProofJsonPath,
      `${JSON.stringify(failureProof, null, 2)}\n`,
      'utf8',
    );
    console.error(failureProof.error);
    process.exit(1);
  }
}

main();
