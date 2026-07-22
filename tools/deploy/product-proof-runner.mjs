#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const DEFAULT_PNPM_PACKAGE = 'pnpm@9.12.3';

const REQUIRED_RUN_ENV = [
  'E2E_WEB_BASE_URL',
  'E2E_DEFAULT_TENANT',
  'E2E_PROD_ADMIN_USERNAME',
  'E2E_PROD_ADMIN_PASSWORD',
  'E2E_PROD_VIEWER_USERNAME',
  'E2E_PROD_VIEWER_PASSWORD',
];

const TENANT_B_ENV = [
  'E2E_TENANT_B_ADMIN_USERNAME',
  'E2E_TENANT_B_ADMIN_PASSWORD',
  'E2E_TENANT_B_VIEWER_USERNAME',
  'E2E_TENANT_B_VIEWER_PASSWORD',
];

function pinnedPnpmPackage() {
  try {
    const packageJson = JSON.parse(
      readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
    );
    const packageManager =
      typeof packageJson.packageManager === 'string' ? packageJson.packageManager.trim() : '';
    return /^pnpm@\d+\.\d+\.\d+/.test(packageManager) ? packageManager : DEFAULT_PNPM_PACKAGE;
  } catch {
    return DEFAULT_PNPM_PACKAGE;
  }
}

function pnpm(...args) {
  return {
    command: 'npx',
    args: [pinnedPnpmPackage(), ...args],
  };
}

function playwright(...specs) {
  return pnpm(
    '--filter',
    '@veyviz/web',
    'exec',
    'playwright',
    'test',
    ...specs,
    '--project=chromium',
  );
}

function jest(...specs) {
  return pnpm('--filter', '@veyviz/web', 'test', '--', ...specs);
}

function runtimeEnv(env) {
  const baseUrl = readEnv(env, 'E2E_WEB_BASE_URL');
  return {
    E2E_WEB_NO_SERVER: '1',
    E2E_IGNORE_HTTPS_ERRORS: env.E2E_IGNORE_HTTPS_ERRORS || '1',
    RUNTIME_BASE_URL: env.RUNTIME_BASE_URL || baseUrl,
    RUNTIME_GATEWAY_HEALTH_URL:
      env.RUNTIME_GATEWAY_HEALTH_URL ||
      (baseUrl ? `${baseUrl.replace(/\/$/, '')}/api/healthz` : ''),
    RUNTIME_LOGIN_URL:
      env.RUNTIME_LOGIN_URL || (baseUrl ? `${baseUrl.replace(/\/$/, '')}/login` : ''),
  };
}

function baseEntry(env, entry) {
  return {
    status: 'run',
    env: runtimeEnv(env),
    ...entry,
  };
}

function skippedEntry(entry, reason) {
  return {
    status: 'skipped',
    reason,
    ...entry,
  };
}

export function validateRunEnvironment(env = process.env) {
  const missing = REQUIRED_RUN_ENV.filter((name) => !readEnv(env, name));
  return {
    valid: missing.length === 0,
    missing,
    message:
      missing.length === 0
        ? ''
        : `Set required env before --run or --dry-run: ${missing.join(', ')}`,
  };
}
export function buildBoundRunEnvironment(env, { baseUrl, namespace } = {}) {
  const result = { ...env };
  if (baseUrl) {
    const normalized = new URL(baseUrl).toString().replace(/\/$/u, '');
    result.E2E_WEB_BASE_URL = normalized;
    result.RUNTIME_BASE_URL = normalized;
    result.RUNTIME_GATEWAY_HEALTH_URL = `${normalized}/api/healthz`;
    result.RUNTIME_LOGIN_URL = `${normalized}/login`;
  }
  if (namespace) result.E2E_K8S_NAMESPACE = namespace;
  return result;
}

export function validateCompletePlan(plan) {
  const skipped = plan.entries.filter((entry) => entry.status !== 'run');
  return {
    valid: skipped.length === 0,
    skipped: skipped.map((entry) => entry.id),
    message: skipped.length === 0
      ? ''
      : `Complete product proof cannot skip: ${skipped.map((entry) => entry.id).join(', ')}`,
  };
}

export function buildProductProofPlan({
  env = process.env,
  allowMutationTests = env.E2E_PROD_MUTATION_TESTS === '1',
} = {}) {
  const entries = [
    baseEntry(env, {
      id: 'runtime-edge',
      area: 'runtime/edge',
      description: 'HTTPS edge, login, BFF browser block, and query-token rejection.',
      command: 'node',
      args: ['tools/quality/runtime-slo-security-check.mjs'],
    }),
    baseEntry(env, {
      id: 'auth-entry',
      area: 'auth/prod matrix',
      description: 'Signed-out redirects, tenant callback handling, login page, and PWA assets.',
      ...playwright('tests/e2e/auth-entry.spec.ts'),
    }),
    baseEntry(env, {
      id: 'session-security-contracts',
      area: 'session security',
      description:
        'Session security and session-store contract tests that back live auth behavior.',
      ...jest('lib/auth/session-security.spec.ts', 'lib/auth/session-store.spec.ts'),
    }),
    baseEntry(env, {
      id: 'prod-route-matrix',
      area: 'alerts/recordings/topology/settings/reports/operations ledger',
      description:
        'Admin/viewer traversal of protected product routes, including alerts, recordings, topology, settings, reports, account security, and operations ledger.',
      ...playwright('tests/e2e/prod-matrix.spec.ts'),
    }),
    buildServiceClientLnprIngestEntry(env, allowMutationTests),
    baseEntry(env, {
      id: 'analytics-lnpr',
      area: 'analytics/LNPR',
      description: 'Live LNPR shell and evidence semantics.',
      ...playwright('tests/e2e/prod-lpr.spec.ts', 'tests/e2e/live-lnpr.spec.ts'),
    }),
    baseEntry(env, {
      id: 'live-media-readonly',
      area: 'live/media',
      description: 'Read-only live route coverage through the protected product matrix.',
      ...playwright('tests/e2e/prod-matrix.spec.ts', '--grep', 'admin.*can.*sign.*in'),
    }),
    baseEntry(env, {
      id: 'forensics-disabled-mode',
      area: 'forensics disabled-mode',
      description:
        'Forensics and Watchlist workspace coverage without requiring a wired processor.',
      ...playwright('tests/e2e/prod-forensics.spec.ts'),
    }),
    baseEntry(env, {
      id: 'watchlist',
      area: 'watchlist',
      description: 'Watchlist permanent people/matches surface via production Forensics coverage.',
      ...playwright('tests/e2e/prod-forensics.spec.ts', '--grep', 'Watchlist'),
    }),
  ];

  entries.push(buildTenantBEntry(env));
  entries.push(buildMutationEntry(env, allowMutationTests));
  entries.push(buildServiceClientEntry(env, allowMutationTests));

  return {
    generatedAtUtc: new Date().toISOString(),
    requiredEnv: REQUIRED_RUN_ENV,
    entries,
  };
}

function buildTenantBEntry(env) {
  const tenantB = readEnv(env, 'E2E_TENANT_B');
  if (!tenantB) {
    return skippedEntry(
      {
        id: 'tenant-b-prod-matrix',
        area: 'two-tenant simulation',
        description: 'Repeat protected route matrix against tenant B.',
      },
      'Set E2E_TENANT_B and E2E_TENANT_B_* admin/viewer credentials to run tenant B proof.',
    );
  }

  const missing = TENANT_B_ENV.filter((name) => !readEnv(env, name));
  if (missing.length > 0) {
    return skippedEntry(
      {
        id: 'tenant-b-prod-matrix',
        area: 'two-tenant simulation',
        description: 'Repeat protected route matrix against tenant B.',
      },
      `Tenant B requested but missing ${missing.join(', ')}.`,
    );
  }

  return baseEntry(env, {
    id: 'tenant-b-prod-matrix',
    area: 'two-tenant simulation',
    description:
      'Tenant B authenticated admin/viewer protected route matrix. The signed-out default-tenant redirect is covered once by auth-entry/prod-route-matrix.',
    env: {
      ...runtimeEnv(env),
      E2E_DEFAULT_TENANT: tenantB,
      E2E_PROD_ADMIN_USERNAME: readEnv(env, 'E2E_TENANT_B_ADMIN_USERNAME'),
      E2E_PROD_ADMIN_PASSWORD: readEnv(env, 'E2E_TENANT_B_ADMIN_PASSWORD'),
      E2E_PROD_VIEWER_USERNAME: readEnv(env, 'E2E_TENANT_B_VIEWER_USERNAME'),
      E2E_PROD_VIEWER_PASSWORD: readEnv(env, 'E2E_TENANT_B_VIEWER_PASSWORD'),
    },
    ...playwright(
      'tests/e2e/prod-matrix.spec.ts',
      '--grep',
      'admin can sign in|viewer can sign in',
    ),
  });
}

function buildMutationEntry(env, allowMutationTests) {
  if (!allowMutationTests) {
    return skippedEntry(
      {
        id: 'live-device-mutation-matrix',
        area: 'live/media mutation',
        description:
          'Device mapping and viewer/AI-HD subset convergence; mutates live device and stream-policy state.',
      },
      'Set E2E_PROD_MUTATION_TESTS=1 or pass --allow-mutation-tests to run production mutation tests.',
    );
  }

  return baseEntry(env, {
    id: 'live-device-mutation-matrix',
    area: 'live/media mutation',
    description:
      'Device mapping and viewer/AI-HD subset convergence through the GKE runtime-config path.',
    env: {
      ...runtimeEnv(env),
      E2E_PROD_MUTATION_TESTS: '1',
      E2E_RUNTIME_PROOF_BACKEND: env.E2E_RUNTIME_PROOF_BACKEND || 'gke',
      E2E_K8S_NAMESPACE: env.E2E_K8S_NAMESPACE || 'veyviz-prod',
    },
    ...playwright('tests/e2e/prod-device-live-matrix.spec.ts'),
  });
}

function buildServiceClientLnprIngestEntry(env, allowMutationTests) {
  if (!allowMutationTests) {
    return skippedEntry(
      {
        id: 'service-client-lnpr-ingest',
        area: 'machine ingest/LNPR',
        description:
          'Service-client bootstrap certificate, strict-mTLS LPR recognition ingest, and LNPR row proof.',
      },
      'Set E2E_PROD_MUTATION_TESTS=1 or pass --allow-mutation-tests to create a service client, camera, and LPR recognition.',
    );
  }

  return baseEntry(env, {
    id: 'service-client-lnpr-ingest',
    area: 'machine ingest/LNPR',
    description:
      'Service-client bootstrap certificate, strict-mTLS LPR recognition ingest, and LNPR row proof.',
    env: {
      ...runtimeEnv(env),
      E2E_PROD_MUTATION_TESTS: '1',
      E2E_REQUIRE_LNPR_ROWS: '1',
    },
    ...playwright('tests/e2e/prod-lnpr-ingest.spec.ts'),
  });
}

function buildServiceClientEntry(env, allowMutationTests) {
  if (!allowMutationTests) {
    return skippedEntry(
      {
        id: 'service-client-bootstrap',
        area: 'service-client bootstrap',
        description:
          'Service-client registration and bootstrap-token flow; creates a production service client.',
      },
      'Skipped unless mutation tests are explicitly enabled.',
    );
  }

  return baseEntry(env, {
    id: 'service-client-bootstrap',
    area: 'service-client bootstrap',
    description: 'Service-client registration, scoped grants, and bootstrap-token flow.',
    env: { ...runtimeEnv(env), E2E_PROD_MUTATION_TESTS: '1' },
    ...playwright('tests/e2e/service-client-onboarding.spec.ts'),
  });
}

export function formatPlan(plan) {
  const lines = [
    'Veyviz live GKE product proof plan',
    `Generated: ${plan.generatedAtUtc}`,
    '',
    'Required env:',
    ...plan.requiredEnv.map((name) => `- ${name}`),
    '',
    'Matrix:',
  ];

  for (const entry of plan.entries) {
    const prefix = entry.status === 'run' ? 'RUN' : 'SKIP';
    lines.push(`${prefix} ${entry.id} [${entry.area}]`);
    lines.push(`  ${entry.description}`);
    if (entry.status === 'run') {
      lines.push(`  ${formatCommand(entry)}`);
      const envKeys = Object.keys(entry.env ?? {}).filter(
        (key) => !/PASSWORD|SECRET|TOKEN/i.test(key),
      );
      if (envKeys.length > 0) {
        lines.push(`  env overlays: ${envKeys.join(', ')}`);
      }
    } else {
      lines.push(`  reason: ${entry.reason}`);
    }
  }

  return lines.join('\n');
}

async function runPlan(plan, env = process.env) {
  for (const entry of plan.entries) {
    if (entry.status !== 'run') {
      console.log(`SKIP ${entry.id}: ${entry.reason}`);
      continue;
    }

    console.log(`RUN ${entry.id}: ${formatCommand(entry)}`);
    const exitCode = await runCommand(entry, env);
    if (exitCode !== 0) {
      throw new Error(`${entry.id} failed with exit code ${exitCode}`);
    }
  }
}

function runCommand(entry, env) {
  return new Promise((resolve, reject) => {
    const spawnCommand = resolveSpawnCommand(entry.command);
    const child = spawn(spawnCommand.command, entry.args, {
      cwd: process.cwd(),
      env: normalizeChildEnv({ ...env, ...(entry.env ?? {}) }),
      shell: spawnCommand.shell,
      stdio: 'inherit',
    });

    child.on('error', reject);
    child.on('close', (code) => resolve(code ?? 1));
  });
}

export function resolveSpawnCommand(command, platform = process.platform) {
  const windowsCommand =
    platform === 'win32' && (command === 'pnpm' || command === 'npx') ? `${command}.cmd` : command;
  return {
    command: windowsCommand,
    shell: windowsCommand.endsWith('.cmd'),
  };
}

export function normalizeChildEnv(env) {
  return Object.fromEntries(
    Object.entries(env)
      .filter(([, value]) => value !== undefined && value !== null)
      .map(([key, value]) => {
        const text = String(value).replaceAll('\u0000', '');
        return [key, text.replace(/[\r\n]+$/g, '')];
      }),
  );
}

function parseArgs(argv) {
  const options = {
    mode: 'dry-run',
    json: false,
    allowMutationTests: false,
    requireComplete: false,
    baseUrl: '',
    namespace: '',
  };

  for (const arg of argv) {
    if (arg === '--list') options.mode = 'list';
    else if (arg === '--dry-run') options.mode = 'dry-run';
    else if (arg === '--run') options.mode = 'run';
    else if (arg === '--json') options.json = true;
    else if (arg === '--allow-mutation-tests') options.allowMutationTests = true;
    else if (arg === '--require-complete') options.requireComplete = true;
    else if (arg.startsWith('--base-url=')) options.baseUrl = arg.slice('--base-url='.length);
    else if (arg.startsWith('--namespace=')) options.namespace = arg.slice('--namespace='.length);
    else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return options;
}

function formatCommand(entry) {
  return [entry.command, ...(entry.args ?? [])].join(' ');
}

function redactPlan(plan) {
  return {
    ...plan,
    entries: plan.entries.map((entry) => ({
      ...entry,
      env: entry.env
        ? Object.fromEntries(
            Object.entries(entry.env).map(([key, value]) => [
              key,
              /PASSWORD|SECRET|TOKEN/i.test(key) ? '<redacted>' : value,
            ]),
          )
        : undefined,
    })),
  };
}

function readEnv(env, name) {
  return typeof env[name] === 'string' && env[name].trim() ? env[name].trim() : '';
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const runEnv = buildBoundRunEnvironment(process.env, options);
  const plan = buildProductProofPlan({
    env: runEnv,
    allowMutationTests: options.allowMutationTests || runEnv.E2E_PROD_MUTATION_TESTS === '1',
  });

  if (options.mode !== 'list') {
    const validation = validateRunEnvironment(runEnv);
    if (!validation.valid) {
      console.error(validation.message);
      process.exitCode = 2;
      return;
    }
    if (options.requireComplete) {
      const completeness = validateCompletePlan(plan);
      if (!completeness.valid) {
        console.error(completeness.message);
        process.exitCode = 2;
        return;
      }
    }
  }

  if (options.json) {
    console.log(JSON.stringify(redactPlan(plan), null, 2));
  } else {
    console.log(formatPlan(plan));
  }

  if (options.mode === 'run') {
    await runPlan(plan, runEnv);
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
