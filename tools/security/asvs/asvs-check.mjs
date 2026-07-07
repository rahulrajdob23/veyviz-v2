#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import {
  buildMatrix,
  docsRoot,
  evidenceRoot,
  loadCoverageMap,
  loadManualOverrides,
  matrixCsvPath,
  matrixJsonPath,
  matrixMdPath,
  renderCsv,
  renderMarkdown,
  repoRoot,
  writeJson,
  writeText
} from './lib.mjs';

function parseArgs(argv) {
  const parsed = {
    profile: 'local',
  };

  for (const arg of argv) {
    if (arg.startsWith('--profile=')) {
      parsed.profile = arg.split('=')[1] || 'local';
    }
  }

  return parsed;
}

function parseSuiteOutput(stdout) {
  const trimmed = stdout.trim();
  if (!trimmed) {
    throw new Error('suite did not produce JSON output');
  }
  return JSON.parse(trimmed);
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

function buildSuiteEnv(profile) {
  const env = { ...process.env };
  if (profile === 'local' && env.NODE_TLS_REJECT_UNAUTHORIZED === undefined) {
    env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  }

  const envFileName = profile === 'prod' ? '.env.vm' : '.env.local.vm';
  const envFilePath = path.join(repoRoot, envFileName);
  const envFileValues = parseEnvFile(envFilePath);

  for (const [key, value] of envFileValues.entries()) {
    if (env[key] === undefined || env[key] === '') {
      env[key] = value;
    }
  }

  if (!env.ASVS_BASE_URL && env.APP_HOST) {
    env.ASVS_BASE_URL = `https://${env.APP_HOST}`;
  }
  if (!env.ASVS_GATEWAY_BASE && env.ASVS_BASE_URL) {
    env.ASVS_GATEWAY_BASE = `${env.ASVS_BASE_URL.replace(/\/$/, '')}/connector-api`;
  }
  if (!env.ASVS_KEYCLOAK_PUBLIC_BASE_URL && env.KEYCLOAK_PUBLIC_BASE_URL) {
    env.ASVS_KEYCLOAK_PUBLIC_BASE_URL =
      env.KEYCLOAK_ADMIN_BASE_URL ||
      env.KEYCLOAK_PUBLIC_BASE_URL;
  }
  if (!env.ASVS_AUTH_USER && env.KEYCLOAK_DEMO_ADMIN_USERNAME) {
    env.ASVS_AUTH_USER = env.KEYCLOAK_DEMO_ADMIN_USERNAME;
  }
  if (!env.ASVS_AUTH_PASS && env.KEYCLOAK_DEMO_ADMIN_PASSWORD) {
    env.ASVS_AUTH_PASS = env.KEYCLOAK_DEMO_ADMIN_PASSWORD;
  }
  if (!env.ASVS_AUTH_TENANT && env.NEXT_PUBLIC_KEYCLOAK_REALM) {
    env.ASVS_AUTH_TENANT = env.NEXT_PUBLIC_KEYCLOAK_REALM;
  }
  if (!env.ASVS_KEYCLOAK_PASSWORD_GRANT_CLIENT_ID) {
    env.ASVS_KEYCLOAK_PASSWORD_GRANT_CLIENT_ID =
      env.KEYCLOAK_BOOTSTRAP_CLIENT_ID ||
      env.KEYCLOAK_E2E_CLIENT_ID ||
      'hub-e2e';
  }
  if (!env.ASVS_KEYCLOAK_PASSWORD_GRANT_CLIENT_SECRET && env.KEYCLOAK_CLIENT_SECRET_E2E) {
    env.ASVS_KEYCLOAK_PASSWORD_GRANT_CLIENT_SECRET = env.KEYCLOAK_CLIENT_SECRET_E2E;
  }
  if (!env.ASVS_KEYCLOAK_ADMIN_USER && env.KEYCLOAK_ADMIN) {
    env.ASVS_KEYCLOAK_ADMIN_USER = env.KEYCLOAK_ADMIN;
  }
  if (!env.ASVS_KEYCLOAK_ADMIN_PASSWORD && env.KEYCLOAK_ADMIN_PASSWORD) {
    env.ASVS_KEYCLOAK_ADMIN_PASSWORD = env.KEYCLOAK_ADMIN_PASSWORD;
  }

  return env;
}

function splitCommand(command) {
  return command.trim().split(/\s+/).filter(Boolean);
}

function runSuite(suite, profile) {
  const env = buildSuiteEnv(profile);
  const parts = splitCommand(suite.command);
  const executable = parts[0] === 'node' ? process.execPath : parts[0];
  const args = parts[0] === 'node' ? parts.slice(1) : parts.slice(1);
  const result = spawnSync(executable, args, {
    cwd: repoRoot,
    env,
    encoding: 'utf8',
  });

  let payload;
  try {
    payload = parseSuiteOutput(result.stdout || '');
  } catch {
    const detail =
      (result.stderr || result.stdout || '').trim() ||
      'suite did not produce JSON output';
    payload = {
      suite: suite.id,
      generatedAtUtc: new Date().toISOString(),
      results: (suite.checks ?? []).map((check) => ({
        name: check.name,
        ok: false,
        detail,
      })),
    };
  }

  return {
    payload,
    status: result.status ?? 1,
    stderr: result.stderr || '',
  };
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const coverageMap = loadCoverageMap();
  const suites = [];
  let failed = false;

  for (const suite of coverageMap.suites ?? []) {
    const { payload, status, stderr } = runSuite(suite, options.profile);
    suites.push(payload);
    if (status !== 0) {
      failed = true;
      if (stderr.trim()) {
        console.error(stderr.trim());
      }
    }
  }

  const evidenceArtifactPath = path.join(evidenceRoot, 'automated-latest.json');
  const evidenceBundle = {
    asvs_version: coverageMap.asvs_version,
    level: coverageMap.level,
    profile: options.profile,
    generated_at_utc: new Date().toISOString(),
    artifactPath: path.relative(repoRoot, evidenceArtifactPath).replace(/\\/g, '/'),
    suites,
  };

  writeJson(evidenceArtifactPath, evidenceBundle);

  const manualOverrides = loadManualOverrides();
  const matrix = buildMatrix({ coverageMap, evidenceBundle, manualOverrides });
  writeJson(matrixJsonPath, matrix);
  writeText(matrixMdPath, renderMarkdown(matrix));
  writeText(matrixCsvPath, renderCsv(matrix));

  console.log(
    `asvs-check wrote matrix and evidence under ${path.relative(repoRoot, docsRoot).replace(/\\/g, '/')}`,
  );

  if (failed) {
    process.exit(1);
  }
}

main();
