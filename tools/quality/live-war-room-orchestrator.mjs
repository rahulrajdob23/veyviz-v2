#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { buildAccessPreflightReport } from './live-war-room-access-preflight.mjs';

const DEFAULT_PNPM_PACKAGE = 'pnpm@9.12.3';

const PRODUCT_PROOF_REQUIRED_ENV = [
  'E2E_WEB_BASE_URL',
  'E2E_DEFAULT_TENANT',
  'E2E_PROD_ADMIN_USERNAME',
  'E2E_PROD_ADMIN_PASSWORD',
  'E2E_PROD_VIEWER_USERNAME',
  'E2E_PROD_VIEWER_PASSWORD',
];

const REDIS_EXTERNAL_REQUIRED_ENV = [
  'VEYVIZ_REDIS_PUBLISHER_EXTERNAL_URL',
  'VEYVIZ_REDIS_PUBLISHER_CA_CERT_FILE',
];

const REPORT_ENV_KEYS = [
  ...PRODUCT_PROOF_REQUIRED_ENV,
  ...REDIS_EXTERNAL_REQUIRED_ENV,
  'VEYVIZ_VISUAL_PROOF_TENANTS_JSON',
  'VEYVIZ_VISUAL_PROOF_TENANTS_FILE',
  'VEYVIZ_DATA_PLANE_PROOF_TENANTS_JSON',
  'VEYVIZ_DATA_PLANE_PROOF_TENANTS_FILE',
];

function pinnedPnpmPackage() {
  try {
    const packageJson = JSON.parse(
      readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
    );
    const packageManager =
      typeof packageJson.packageManager === 'string' ? packageJson.packageManager.trim() : '';
    return /^pnpm@\d+\.\d+\.\d+/u.test(packageManager) ? packageManager : DEFAULT_PNPM_PACKAGE;
  } catch {
    return DEFAULT_PNPM_PACKAGE;
  }
}

function pnpmRun(script, ...scriptArgs) {
  return {
    command: 'npx',
    args: [pinnedPnpmPackage(), 'run', script, ...(scriptArgs.length ? ['--', ...scriptArgs] : [])],
  };
}

function nodeCommand(script, ...args) {
  return {
    command: 'node',
    args: [script, ...args],
  };
}

function envValue(env, name) {
  return typeof env[name] === 'string' && env[name].trim() ? env[name].trim() : '';
}

function missingEnv(env, names) {
  return names.filter((name) => !envValue(env, name));
}

function collectSafeEnvReport(env) {
  return Object.fromEntries(
    REPORT_ENV_KEYS.filter((key) => envValue(env, key)).map((key) => [
      key,
      redactEnvValue(key, envValue(env, key)),
    ]),
  );
}

function summarizePreflightBlockers(preflightReport) {
  if (!preflightReport) return '';
  const checks =
    preflightReport.checks && typeof preflightReport.checks === 'object'
      ? preflightReport.checks
      : {};
  const blockers = Object.entries(checks)
    .filter(([, check]) => check?.ok !== true)
    .map(([name, check]) => `${name}: ${String(check?.detail ?? 'failed')}`);
  return blockers.join('; ');
}

function tenantList(preflightReport, key) {
  const tenants = preflightReport?.checks?.[key]?.tenants;
  return Array.isArray(tenants) ? tenants.map((tenant) => String(tenant)).filter(Boolean) : [];
}

function commandStage({
  id,
  area,
  description,
  command,
  args,
  requiresPreflight = true,
  preflightReport,
  blockerSummary,
  requiredEnv = [],
  env = {},
  parallelGroup = '',
}) {
  const stage = {
    id,
    area,
    description,
    requiresPreflight,
    parallelGroup,
    command,
    args,
  };

  if (requiresPreflight && preflightReport?.ok === false) {
    return {
      ...stage,
      status: 'blocked',
      reason: `Live access preflight failed: ${blockerSummary || 'unknown blocker'}`,
    };
  }

  const missing = missingEnv(env, requiredEnv);
  if (missing.length > 0) {
    return {
      ...stage,
      status: 'pending-input',
      reason: `Missing operator environment: ${missing.join(', ')}`,
      requiredEnv,
    };
  }

  return {
    ...stage,
    status: 'run',
    requiredEnv,
  };
}

export function buildLiveWarRoomOrchestrationPlan({
  env = process.env,
  preflightReport,
  generatedAtUtc = new Date().toISOString(),
} = {}) {
  const blockerSummary = summarizePreflightBlockers(preflightReport);
  const visualTenants = tenantList(preflightReport, 'visualProofMatrix');
  const dataPlaneTenants = tenantList(preflightReport, 'dataPlaneProofMatrix');

  const accessStage = {
    id: 'access-preflight',
    area: 'operator/live access',
    description:
      'GCP billing, Container API, Helm/Kubernetes reachability, public runtime smoke, and two-tenant proof matrix availability.',
    requiresPreflight: false,
    status: preflightReport ? (preflightReport.ok ? 'passed' : 'failed') : 'run',
    reason: preflightReport?.ok === false ? blockerSummary : '',
    ...pnpmRun('check:live-war-room-access-preflight', '--json'),
  };

  const stageSpecs = [
    {
      id: 'product-visual-live-proof',
      area: 'browser visual evidence',
      description:
        'Browser screenshots and route evidence for dashboard, alerts, analytics, LNPR, watchlist, forensics, recordings, operations ledger, live, inventory, devices, access control, settings, and reports.',
      parallelGroup: 'tenant-ui-api-proof',
      ...pnpmRun('check:product-visual-live-proof'),
    },
    {
      id: 'product-data-plane-dependency-proof',
      area: 'API/read-model evidence',
      description:
        'Tenant-scoped API proof that external ingest/Redis/MQTT data reaches Mongo/Postgres/GCS/read models and product surfaces without cross-tenant leakage.',
      parallelGroup: 'tenant-ui-api-proof',
      ...pnpmRun('check:product-data-plane-dependency-proof'),
    },
    {
      id: 'product-route-proof-runner',
      area: 'protected product route matrix',
      description:
        'Admin/viewer protected route proof for auth, dashboard, alerts, analytics, recordings, topology, settings, reports, account security, and operations ledger.',
      requiredEnv: PRODUCT_PROOF_REQUIRED_ENV,
      parallelGroup: 'tenant-ui-api-proof',
      ...nodeCommand('tools/deploy/product-proof-runner.mjs', '--run'),
    },
    {
      id: 'redis-external-connectivity-proof',
      area: 'external Redis connectivity',
      description:
        'Proof that an external AI-like client can connect through the Tailnet Redis publisher hostname with TLS/CA verification.',
      requiredEnv: REDIS_EXTERNAL_REQUIRED_ENV,
      parallelGroup: 'redis-proof',
      ...pnpmRun('check:redis-publisher-external-connectivity-proof'),
    },
    {
      id: 'redis-single-tenant-external-proof',
      area: 'Redis publisher tenant boundary',
      description:
        'Same-tenant write proof plus wrong-tenant/raw-stream denial proof for tenant-prefixed Redis publisher streams.',
      parallelGroup: 'redis-proof',
      ...pnpmRun('check:redis-publisher-single-tenant-external-proof'),
    },
    {
      id: 'redis-load-proof',
      area: 'Redis publisher performance',
      description:
        'High-rate external publisher load proof before vendor credential release for occupancy and analytics throughput.',
      parallelGroup: 'redis-proof',
      ...pnpmRun('check:redis-publisher-load-proof'),
    },
    {
      id: 'redis-dashboard-visibility-proof',
      area: 'Redis publisher UI/API visibility',
      description:
        'Dashboard/API proof that each tenant sees only its own Redis publisher canary data.',
      parallelGroup: 'redis-proof',
      ...pnpmRun('check:redis-publisher-dashboard-visibility-proof'),
    },
    {
      id: 'redis-activation-preflight',
      area: 'Redis publisher release gate',
      description:
        'Final release preflight that refuses vendor activation until evidence is complete, safe, and suite-correct.',
      parallelGroup: 'redis-proof',
      ...pnpmRun('check:redis-publisher-activation-preflight'),
    },
  ];

  const stages = [
    accessStage,
    ...stageSpecs.map((spec) =>
      commandStage({
        ...spec,
        env,
        preflightReport,
        blockerSummary,
      }),
    ),
  ];

  return {
    suite: 'live-war-room-orchestrator',
    generatedAtUtc,
    ok: preflightReport ? preflightReport.ok === true : true,
    releaseReady: stages.every((stage) => stage.status === 'passed'),
    blockerSummary,
    envReport: collectSafeEnvReport(env),
    tenants: {
      visual: visualTenants,
      dataPlane: dataPlaneTenants,
    },
    stages,
  };
}

function redactEnvValue(key, value) {
  if (/PASSWORD|SECRET|TOKEN|PRIVATE|CREDENTIAL|COOKIE/i.test(key)) {
    return '<redacted>';
  }
  if (/URL/i.test(key) && /:\/\/[^:\s/@]+:[^@\s]+@/u.test(String(value))) {
    return '<redacted>';
  }
  return String(value);
}

function stageEnvLines(stage, env, envReport = {}) {
  const keys = new Set([...(stage.requiredEnv ?? [])]);
  if (envValue(env, 'VEYVIZ_REDIS_PUBLISHER_EXTERNAL_URL')) {
    keys.add('VEYVIZ_REDIS_PUBLISHER_EXTERNAL_URL');
  }
  if (envValue(env, 'VEYVIZ_REDIS_PUBLISHER_CA_CERT_FILE')) {
    keys.add('VEYVIZ_REDIS_PUBLISHER_CA_CERT_FILE');
  }
  return [...keys]
    .filter((key) => envValue(env, key) || envReport[key])
    .map((key) => {
      const value = envValue(env, key)
        ? redactEnvValue(key, envValue(env, key))
        : String(envReport[key]);
      return `${key}=${value}`;
    });
}

function formatCommand(stage) {
  return [stage.command, ...(stage.args ?? [])].join(' ');
}

export function formatOrchestrationPlan(plan, { env = process.env } = {}) {
  const lines = [
    'Veyviz live war-room orchestration plan',
    `Generated: ${plan.generatedAtUtc}`,
    `Preflight: ${plan.ok ? 'ready' : 'blocked'}`,
  ];
  if (plan.blockerSummary) {
    lines.push(`Blockers: ${plan.blockerSummary}`);
  }
  if (plan.tenants.visual.length > 0 || plan.tenants.dataPlane.length > 0) {
    lines.push(`Visual tenants: ${plan.tenants.visual.join(', ') || 'none'}`);
    lines.push(`Data-plane tenants: ${plan.tenants.dataPlane.join(', ') || 'none'}`);
  }
  lines.push('', 'Stages:');
  for (const stage of plan.stages) {
    lines.push(`${stage.status.toUpperCase()} ${stage.id} [${stage.area}]`);
    lines.push(`  ${stage.description}`);
    if (stage.status === 'run') {
      lines.push(`  ${formatCommand(stage)}`);
      const envLines = stageEnvLines(stage, env, plan.envReport);
      if (envLines.length > 0) {
        lines.push(`  env: ${envLines.join(', ')}`);
      }
      if (stage.parallelGroup) {
        lines.push(`  worker group: ${stage.parallelGroup}`);
      }
    } else if (stage.reason) {
      lines.push(`  reason: ${stage.reason}`);
      const envLines = stageEnvLines(stage, env, plan.envReport);
      if (envLines.length > 0) {
        lines.push(`  env: ${envLines.join(', ')}`);
      }
    }
  }
  return lines.join('\n');
}

function resolveSpawnCommand(command, platform = process.platform) {
  const windowsCommand =
    platform === 'win32' && (command === 'pnpm' || command === 'npx') ? `${command}.cmd` : command;
  return {
    command: windowsCommand,
    shell: windowsCommand.endsWith('.cmd'),
  };
}

function defaultRunStage(stage, env) {
  return new Promise((resolve, reject) => {
    const spawnCommand = resolveSpawnCommand(stage.command);
    const child = spawn(spawnCommand.command, stage.args, {
      cwd: process.cwd(),
      env: { ...process.env, ...env },
      shell: spawnCommand.shell,
      stdio: 'inherit',
    });
    child.on('error', reject);
    child.on('close', (code) => resolve({ status: code ?? 1 }));
  });
}

export async function runLiveWarRoomOrchestrator({
  env = process.env,
  preflightReport,
  generatedAtUtc,
  runStage = defaultRunStage,
  buildPreflightReport = buildAccessPreflightReport,
} = {}) {
  const report = preflightReport ?? (await buildPreflightReport({ env }));
  const plan = buildLiveWarRoomOrchestrationPlan({ env, preflightReport: report, generatedAtUtc });
  const executedStages = [];

  if (report.ok !== true) {
    return {
      ok: false,
      plan,
      preflightReport: report,
      executedStages,
    };
  }

  for (const stage of plan.stages) {
    if (stage.status !== 'run') continue;
    if (stage.id === 'access-preflight') continue;
    const result = await runStage(stage, env);
    executedStages.push({ id: stage.id, status: result.status });
    if (result.status !== 0) {
      return {
        ok: false,
        plan,
        preflightReport: report,
        executedStages,
        failedStage: stage.id,
      };
    }
  }

  return {
    ok: true,
    plan,
    preflightReport: report,
    executedStages,
  };
}

function parseArgs(argv) {
  return {
    json: argv.includes('--json'),
    run: argv.includes('--run'),
    list: argv.includes('--list') || argv.length === 0,
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.run) {
    const result = await runLiveWarRoomOrchestrator();
    if (options.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(formatOrchestrationPlan(result.plan));
    }
    if (!result.ok) {
      process.exitCode = 1;
    }
    return;
  }

  const preflightReport = options.list ? undefined : await buildAccessPreflightReport();
  const plan = buildLiveWarRoomOrchestrationPlan({ preflightReport });
  if (options.json) {
    console.log(JSON.stringify(plan, null, 2));
  } else {
    console.log(formatOrchestrationPlan(plan));
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
