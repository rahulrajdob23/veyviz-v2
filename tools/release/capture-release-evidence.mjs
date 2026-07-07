#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.NODE_TLS_REJECT_UNAUTHORIZED = process.env.NODE_TLS_REJECT_UNAUTHORIZED || '1';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..', '..');

function parseArgs(argv) {
  const parsed = {
    evidenceDir: '',
    result: 'unknown',
    envFile: '.env.local.vm',
    composeFiles: 'docker-compose.vm.yml',
    baseUrl: 'https://hub.localtest.me',
    gatewayHealthUrl: 'http://localhost:3001/api/healthz',
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--evidence-dir' && argv[index + 1]) {
      parsed.evidenceDir = argv[index + 1];
      index += 1;
      continue;
    }
    if (arg === '--result' && argv[index + 1]) {
      parsed.result = argv[index + 1];
      index += 1;
      continue;
    }
    if (arg === '--env-file' && argv[index + 1]) {
      parsed.envFile = argv[index + 1];
      index += 1;
      continue;
    }
    if (arg === '--compose-files' && argv[index + 1]) {
      parsed.composeFiles = argv[index + 1];
      index += 1;
      continue;
    }
    if (arg === '--base-url' && argv[index + 1]) {
      parsed.baseUrl = argv[index + 1];
      index += 1;
      continue;
    }
    if (arg === '--gateway-health-url' && argv[index + 1]) {
      parsed.gatewayHealthUrl = argv[index + 1];
      index += 1;
      continue;
    }
  }

  if (!parsed.evidenceDir) {
    throw new Error('missing required --evidence-dir argument');
  }
  return parsed;
}

function runCommand(command, args, cwd = repoRoot) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
  return {
    status: result.status ?? 1,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
    error: result.error ? String(result.error) : '',
  };
}

function writeText(filePath, content) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, 'utf8');
}

function readEnvFile(filePath) {
  if (!existsSync(filePath)) return {};
  const text = readFileSync(filePath, 'utf8');
  const parsed = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const split = trimmed.indexOf('=');
    if (split <= 0) continue;
    const key = trimmed.slice(0, split).trim();
    const value = trimmed.slice(split + 1).trim();
    parsed[key] = value;
  }
  return parsed;
}

async function fetchStatus(url, insecure) {
  if (insecure) {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  }
  try {
    const response = await fetch(url, { method: 'GET' });
    return { ok: response.ok, status: response.status };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const evidenceDir = path.resolve(repoRoot, options.evidenceDir);
  mkdirSync(evidenceDir, { recursive: true });

  const composeFiles = options.composeFiles
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  const composeArgs = [];
  for (const file of composeFiles) {
    composeArgs.push('-f', file);
  }
  composeArgs.push('--env-file', options.envFile);

  const gitRev = runCommand('git', ['rev-parse', 'HEAD']);
  const gitStatus = runCommand('git', ['status', '--short']);
  const dockerPs = runCommand('docker', ['ps', '--format', 'table {{.Names}}\t{{.Status}}\t{{.Ports}}']);
  const composePs = runCommand('docker', ['compose', ...composeArgs, 'ps']);
  const runtimeCheck = runCommand('node', ['tools/quality/runtime-slo-security-check.mjs', '--json']);

  writeText(path.join(evidenceDir, 'git-status.txt'), gitStatus.stdout || gitStatus.stderr);
  writeText(path.join(evidenceDir, 'docker-ps.txt'), dockerPs.stdout || dockerPs.stderr);
  writeText(path.join(evidenceDir, 'docker-compose-ps.txt'), composePs.stdout || composePs.stderr);
  writeText(
    path.join(evidenceDir, 'runtime-slo-security-check.json'),
    runtimeCheck.stdout || runtimeCheck.stderr,
  );

  const reportSource = path.join(repoRoot, 'apps', 'web', 'playwright-report');
  if (existsSync(reportSource)) {
    cpSync(reportSource, path.join(evidenceDir, 'playwright-report'), { recursive: true });
  }
  const testResultsSource = path.join(repoRoot, 'apps', 'web', 'test-results');
  if (existsSync(testResultsSource)) {
    cpSync(testResultsSource, path.join(evidenceDir, 'playwright-test-results'), {
      recursive: true,
    });
  }

  const envPath = path.resolve(repoRoot, options.envFile);
  const envValues = readEnvFile(envPath);
  const healthChecks = {
    login: await fetchStatus(`${options.baseUrl.replace(/\/$/, '')}/login`, true),
    gatewayHealth: await fetchStatus(options.gatewayHealthUrl, false),
  };

  const manifest = {
    generatedAtUtc: new Date().toISOString(),
    result: options.result,
    evidenceDir,
    git: {
      commit: gitRev.stdout.trim() || '',
      dirty: Boolean(gitStatus.stdout.trim()),
    },
    compose: {
      envFile: options.envFile,
      files: composeFiles,
    },
    runtime: {
      baseUrl: options.baseUrl,
      gatewayHealthUrl: options.gatewayHealthUrl,
      loginStatus: healthChecks.login,
      gatewayStatus: healthChecks.gatewayHealth,
    },
    environment: {
      appHost: envValues.APP_HOST || '',
      nextAuthUrl: envValues.NEXTAUTH_URL || '',
      defaultTenant: envValues.NEXT_PUBLIC_DEFAULT_TENANT || '',
    },
    commands: {
      dockerPsExitCode: dockerPs.status,
      composePsExitCode: composePs.status,
      runtimeCheckExitCode: runtimeCheck.status,
    },
    artifacts: {
      gitStatus: 'git-status.txt',
      dockerPs: 'docker-ps.txt',
      composePs: 'docker-compose-ps.txt',
      runtimeCheck: 'runtime-slo-security-check.json',
      playwrightReport: existsSync(reportSource),
      playwrightTestResults: existsSync(testResultsSource),
    },
  };

  writeText(path.join(evidenceDir, 'release-verdict.json'), JSON.stringify(manifest, null, 2));
  console.log(`release evidence captured at ${evidenceDir}`);
}

main().catch((error) => {
  console.error(`capture-release-evidence FAILED: ${error.message}`);
  process.exit(1);
});
