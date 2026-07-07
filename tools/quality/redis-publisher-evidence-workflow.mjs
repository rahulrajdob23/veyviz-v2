#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  isSafeCanaryEvidenceRef,
  isSafeConnectivityArtifactRef,
} from './redis-publisher-activation-preflight.mjs';

const DEFAULT_RUN_ID = '<run-id>';
const DEFAULT_OUTPUT_DIR = 'artifacts/redis-publisher';
const DEFAULT_VALUES = [
  'deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml',
  'deploy/helm/veyviz-hub/vevyiz-tenants-redis-publisher-activation.yaml',
];

const LIVE_CANARY_ENVS = [
  'VEYVIZ_REDIS_PUBLISHER_KGF_URL',
  'VEYVIZ_REDIS_PUBLISHER_PUKALAKKATT_URL',
  'VEYVIZ_REDIS_PUBLISHER_INTERNAL_REDIS_URL',
  'VEYVIZ_REDIS_PUBLISHER_DEAD_LETTER_REDIS_URL',
];

const EXTERNAL_CONNECTIVITY_PROOF_ENVS = [
  'VEYVIZ_REDIS_PUBLISHER_EXTERNAL_URL',
  'VEYVIZ_REDIS_PUBLISHER_CA_CERT_FILE',
];

const SUITES = {
  externalConnectivity: 'redis-publisher-external-connectivity-proof',
  liveCanary: 'redis-publisher-live-canary',
  dashboardProof: 'redis-publisher-dashboard-visibility-proof',
  loadProof: 'redis-publisher-load-proof',
};

const LOAD_PROOF_ENVS = [
  'VEYVIZ_REDIS_PUBLISHER_LOAD_REDIS_URL',
  'VEYVIZ_REDIS_PUBLISHER_INTERNAL_REDIS_URL',
];

const DEFAULT_TENANT_RESPONSES = [
  {
    key: 'kgf',
    label: 'KGF',
    redisUrlEnv: 'VEYVIZ_REDIS_PUBLISHER_KGF_URL',
    responseFileName: 'kgf-dashboard-or-api-response.json',
  },
  {
    key: 'pukalakkatt',
    label: 'Pukalakkatt',
    redisUrlEnv: 'VEYVIZ_REDIS_PUBLISHER_PUKALAKKATT_URL',
    responseFileName: 'pukalakkatt-dashboard-or-api-response.json',
  },
];

function defaultPath(outputDir, runId, fileName) {
  return path.join(outputDir, runId, fileName);
}

function normalizePath(rawPath) {
  return String(rawPath || '').trim();
}

function envHasValue(env, name) {
  return String(env?.[name] || '').trim().length > 0;
}

function missingEnvNames(env, names) {
  return names.filter((name) => !envHasValue(env, name));
}

function readTenantMatrixFile(filePath) {
  const normalizedPath = normalizePath(filePath);
  if (!normalizedPath) return null;
  const parsed = JSON.parse(readFileSync(normalizedPath, 'utf8'));
  return Array.isArray(parsed) ? parsed : parsed?.tenants;
}

function normalizeTenantResponseAssignment(assignment) {
  const separatorIndex = String(assignment || '').indexOf('=');
  if (separatorIndex <= 0) {
    throw new Error('--tenant-response must use <key>=<response-file>');
  }
  return {
    key: assignment.slice(0, separatorIndex).trim(),
    responsePath: assignment.slice(separatorIndex + 1).trim(),
  };
}

function normalizeTenantResponses(rawOptions, outputDir, runId) {
  const explicitResponses = Array.isArray(rawOptions.tenantResponses)
    ? rawOptions.tenantResponses
    : [];
  if (explicitResponses.length > 0) {
    return explicitResponses.map((entry, index) => {
      const key = String(entry.key || '').trim();
      const label = String(entry.label || key || `Tenant ${index + 1}`).trim();
      const responsePath = normalizePath(entry.responsePath || entry.path);
      if (!key || !responsePath) {
        throw new Error('tenant response entries must include key and responsePath');
      }
      return {
        key,
        label,
        responsePath,
        redisUrlEnv: String(entry.redisUrlEnv || '').trim(),
      };
    });
  }

  const tenantMatrix = readTenantMatrixFile(rawOptions.tenantMatrixFile);
  if (tenantMatrix) {
    if (!Array.isArray(tenantMatrix) || tenantMatrix.length < 2) {
      throw new Error('tenant matrix must contain at least two tenants');
    }
    return tenantMatrix.map((tenant, index) => {
      const key = String(tenant.key || `tenant${index + 1}`).trim();
      const label = String(tenant.label || key).trim();
      return {
        key,
        label,
        responsePath: normalizePath(tenant.responsePath)
          || defaultPath(outputDir, runId, `${key}-dashboard-or-api-response.json`),
        redisUrlEnv: String(tenant.redisUrlEnv || '').trim(),
      };
    });
  }

  return DEFAULT_TENANT_RESPONSES.map((tenant) => ({
    key: tenant.key,
    label: tenant.label,
    responsePath: defaultPath(outputDir, runId, tenant.responseFileName),
    redisUrlEnv: tenant.redisUrlEnv,
  }));
}

function missingFile(filePath, label) {
  if (!filePath) return `${label} path is required`;
  if (!existsSync(filePath)) return `${label} missing at ${filePath}`;
  return null;
}

function artifactJsonIssues(filePath, label, expectedSuite, options = {}) {
  const missing = missingFile(filePath, label);
  if (missing) return [missing];
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (error) {
    return [`${label} could not be read as JSON: ${error.message}`];
  }
  const issues = [];
  if (expectedSuite && parsed?.suite !== expectedSuite) {
    issues.push(`${label} suite must be ${expectedSuite}`);
  }
  if (options.requireOk && parsed?.ok !== true) {
    issues.push(`${label} did not pass`);
  }
  return issues;
}

function finalEvidenceIssues(filePath) {
  const missing = missingFile(filePath, 'final evidence file');
  if (missing) return [missing];
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (error) {
    return [`final evidence file could not be read as JSON: ${error.message}`];
  }
  const issues = [];
  if (parsed?.generatedBy !== 'tools/quality/redis-publisher-evidence-finalize.mjs') {
    issues.push('final evidence file generatedBy must be tools/quality/redis-publisher-evidence-finalize.mjs');
  }
  if (!parsed?.externalConnectivityProof || typeof parsed.externalConnectivityProof !== 'object') {
    issues.push('final evidence file externalConnectivityProof is required');
  } else {
    if (parsed.externalConnectivityProof.status !== 'passed') {
      issues.push('final evidence file externalConnectivityProof.status must be passed');
    }
    const artifact = String(parsed.externalConnectivityProof.artifact || '').trim();
    if (!artifact) {
      issues.push('final evidence file externalConnectivityProof.artifact is required');
    } else if (!isSafeConnectivityArtifactRef(artifact)) {
      issues.push('final evidence file externalConnectivityProof.artifact is unsafe');
    }
  }
  if (!parsed?.tenantIsolationCanaries || typeof parsed.tenantIsolationCanaries !== 'object') {
    issues.push('final evidence file tenantIsolationCanaries is required');
  } else {
    const canaryEntries = Object.entries(parsed.tenantIsolationCanaries);
    if (canaryEntries.length === 0) {
      issues.push('final evidence file tenantIsolationCanaries must not be empty');
    }
    for (const [rawId, rawCanary] of canaryEntries) {
      const id = String(rawId || '').trim();
      const label = id || '<empty>';
      if (!id) {
        issues.push('final evidence file tenantIsolationCanaries ids must be non-empty');
      }
      if (!rawCanary || typeof rawCanary !== 'object' || Array.isArray(rawCanary)) {
        issues.push(`final evidence file tenantIsolationCanaries.${label} must be an object`);
        continue;
      }
      if (rawCanary.status !== 'passed') {
        issues.push(`final evidence file tenantIsolationCanaries.${label}.status must be passed`);
      }
      const evidenceRef = String(rawCanary.evidenceRef || '').trim();
      if (!evidenceRef) {
        issues.push(`final evidence file tenantIsolationCanaries.${label}.evidenceRef is required`);
      } else if (!isSafeCanaryEvidenceRef(evidenceRef)) {
        issues.push(`final evidence file tenantIsolationCanaries.${label}.evidenceRef is unsafe`);
      }
    }
    const requirementIds = Array.isArray(parsed.tenantIsolationCanaryRequirements)
      ? parsed.tenantIsolationCanaryRequirements
        .map((entry) => String(typeof entry === 'string' ? entry : entry?.id || '').trim())
        .filter(Boolean)
      : [];
    for (const id of requirementIds) {
      if (!Object.hasOwn(parsed.tenantIsolationCanaries, id)) {
        issues.push(`final evidence file tenantIsolationCanaries.${id} is required`);
      }
    }
  }
  if (!parsed?.externalLoadProof || typeof parsed.externalLoadProof !== 'object') {
    issues.push('final evidence file externalLoadProof is required');
  } else {
    if (parsed.externalLoadProof.status !== 'passed') {
      issues.push('final evidence file externalLoadProof.status must be passed');
    }
    const evidenceRef = String(parsed.externalLoadProof.evidenceRef || '').trim();
    if (!evidenceRef) {
      issues.push('final evidence file externalLoadProof.evidenceRef is required');
    } else if (!isSafeCanaryEvidenceRef(evidenceRef)) {
      issues.push('final evidence file externalLoadProof.evidenceRef is unsafe');
    }
  }
  return issues;
}

function evidenceRefMissingOrUnsafe(evidenceRef) {
  if (!String(evidenceRef || '').trim()) return 'dashboard evidence ref is required';
  if (!isSafeCanaryEvidenceRef(evidenceRef)) return 'dashboard evidence ref is unsafe';
  return null;
}

function artifactRefMissingOrUnsafe(artifactRef) {
  if (!String(artifactRef || '').trim()) return 'external connectivity proof artifact is required';
  if (!isSafeConnectivityArtifactRef(artifactRef)) {
    return 'external connectivity proof artifact is unsafe';
  }
  return null;
}

function commandJoin(parts) {
  return parts.filter(Boolean).join(' ');
}

function valuesArgs(values) {
  return values.map((value) => `--values ${value}`).join(' ');
}

function tenantResponseArgs(tenantResponses) {
  return tenantResponses
    .map((tenant) => `--tenant-response ${tenant.key}=${tenant.responsePath}`)
    .join(' ');
}

function buildStage(id, title, command, blockingInputs) {
  return {
    id,
    title,
    ready: blockingInputs.length === 0,
    command,
    blockingInputs,
  };
}

export function buildRedisPublisherEvidenceWorkflowPlan(rawOptions = {}) {
  const env = rawOptions.env || process.env;
  const runId = String(rawOptions.runId || DEFAULT_RUN_ID).trim();
  const outputDir = normalizePath(rawOptions.outputDir) || DEFAULT_OUTPUT_DIR;
  const runDir = path.join(outputDir, runId);
  const values = Array.isArray(rawOptions.values) && rawOptions.values.length > 0
    ? rawOptions.values.map(String)
    : DEFAULT_VALUES;

  const liveCanaryResultPath = normalizePath(rawOptions.liveCanaryResultPath)
    || defaultPath(outputDir, runId, 'redis-publisher-live-canary-result.json');
  const externalConnectivityProofResultPath = normalizePath(
    rawOptions.externalConnectivityProofResultPath,
  ) || defaultPath(outputDir, runId, 'redis-publisher-external-connectivity-proof.json');
  const externalConnectivityProofArtifact = normalizePath(
    rawOptions.externalConnectivityProofArtifact,
  ) || externalConnectivityProofResultPath;
  let tenantResponses = normalizeTenantResponses(rawOptions, outputDir, runId);
  const usesGenericTenantResponses = Boolean(rawOptions.tenantMatrixFile)
    || (Array.isArray(rawOptions.tenantResponses) && rawOptions.tenantResponses.length > 0);
  const kgfResponsePath = normalizePath(rawOptions.kgfResponsePath)
    || tenantResponses.find((tenant) => tenant.key === 'kgf')?.responsePath
    || defaultPath(outputDir, runId, 'kgf-dashboard-or-api-response.json');
  const pukalakkattResponsePath = normalizePath(rawOptions.pukalakkattResponsePath)
    || tenantResponses.find((tenant) => tenant.key === 'pukalakkatt')?.responsePath
    || defaultPath(outputDir, runId, 'pukalakkatt-dashboard-or-api-response.json');
  const dashboardProofResultPath = normalizePath(rawOptions.dashboardProofResultPath)
    || defaultPath(outputDir, runId, 'redis-publisher-dashboard-proof-result.json');
  const loadProofResultPath = normalizePath(rawOptions.loadProofResultPath)
    || defaultPath(outputDir, runId, 'redis-publisher-load-proof-result.json');
  const finalEvidencePath = normalizePath(rawOptions.finalEvidencePath)
    || defaultPath(outputDir, runId, 'redis-publisher-evidence-final.json');
  const evidenceRef = String(rawOptions.evidenceRef || '').trim();
  if (!usesGenericTenantResponses) {
    tenantResponses = tenantResponses.map((tenant) => {
      if (tenant.key === 'kgf') return { ...tenant, responsePath: kgfResponsePath };
      if (tenant.key === 'pukalakkatt') return { ...tenant, responsePath: pukalakkattResponsePath };
      return tenant;
    });
  }
  const tenantRedisUrlEnvs = tenantResponses.map((tenant) => tenant.redisUrlEnv).filter(Boolean);

  const liveCanaryMissing = missingEnvNames(env, [
    ...tenantRedisUrlEnvs,
    'VEYVIZ_REDIS_PUBLISHER_INTERNAL_REDIS_URL',
    'VEYVIZ_REDIS_PUBLISHER_DEAD_LETTER_REDIS_URL',
  ]);
  const loadProofMissing = missingEnvNames(env, LOAD_PROOF_ENVS);
  const externalConnectivityIssues = artifactJsonIssues(
    externalConnectivityProofResultPath,
    'external connectivity proof result',
    SUITES.externalConnectivity,
    { requireOk: true },
  );
  const externalConnectivityArtifactIssue = externalConnectivityIssues.length === 0
    ? artifactRefMissingOrUnsafe(externalConnectivityProofArtifact)
    : null;
  const externalConnectivityMissing = externalConnectivityIssues.length > 0
    ? [
      ...externalConnectivityIssues,
      ...missingEnvNames(env, EXTERNAL_CONNECTIVITY_PROOF_ENVS),
    ]
    : [externalConnectivityArtifactIssue].filter(Boolean);
  const liveCanaryIssues = artifactJsonIssues(
    liveCanaryResultPath,
    'live canary result',
    SUITES.liveCanary,
  );
  const dashboardProofIssues = artifactJsonIssues(
    dashboardProofResultPath,
    'dashboard proof result',
    SUITES.dashboardProof,
    { requireOk: true },
  );
  const loadProofIssues = artifactJsonIssues(
    loadProofResultPath,
    'load proof result',
    SUITES.loadProof,
    { requireOk: true },
  );
  const dashboardMissing = [
    ...liveCanaryIssues,
    ...tenantResponses.map((tenant) => (
      missingFile(tenant.responsePath, `${tenant.label} dashboard/API response`)
    )),
    evidenceRefMissingOrUnsafe(evidenceRef),
  ].filter(Boolean);
  const finalizerMissing = [
    ...externalConnectivityIssues,
    externalConnectivityArtifactIssue,
    ...liveCanaryIssues,
    ...loadProofIssues,
    ...dashboardProofIssues,
  ].filter(Boolean);
  const activationPreflightMissing = [
    ...finalizerMissing,
    ...finalEvidenceIssues(finalEvidencePath),
  ];
  const safeExternalConnectivityArtifact = isSafeConnectivityArtifactRef(
    externalConnectivityProofArtifact,
  )
    ? externalConnectivityProofArtifact
    : '<safe-artifact-path-or-ref>';
  const reportedExternalConnectivityArtifact = isSafeConnectivityArtifactRef(
    externalConnectivityProofArtifact,
  )
    ? externalConnectivityProofArtifact
    : '<redacted-unsafe-artifact-ref>';

  const stages = [
    buildStage(
      'external-connectivity-proof',
      'Prove external Tailnet Redis connectivity from a normal client',
      commandJoin([
        'pnpm run check:redis-publisher-external-connectivity-proof --',
        '--out',
        externalConnectivityProofResultPath,
      ]),
      externalConnectivityMissing,
    ),
    buildStage(
      'live-canary',
      'Run Redis tenant-isolation canaries',
      commandJoin([
        'pnpm run check:redis-publisher-live-canary -- --run-live',
        `--run-id ${runId}`,
        `--out-dir ${outputDir}`,
        rawOptions.tenantMatrixFile ? `--tenant-matrix-file ${rawOptions.tenantMatrixFile}` : '',
      ]),
      liveCanaryMissing,
    ),
    buildStage(
      'dashboard-visibility-proof',
      'Prove dashboard/API tenant visibility from reviewed response artifacts',
      commandJoin([
        'pnpm run check:redis-publisher-dashboard-visibility-proof --',
        usesGenericTenantResponses
          ? tenantResponseArgs(tenantResponses)
          : `--kgf-response ${kgfResponsePath}`,
        usesGenericTenantResponses ? '' : `--pukalakkatt-response ${pukalakkattResponsePath}`,
        `--live-canary-result ${liveCanaryResultPath}`,
        evidenceRef ? `--evidence-ref ${evidenceRef}` : '--evidence-ref <safe-non-secret-ref>',
        `--out ${dashboardProofResultPath}`,
      ]),
      dashboardMissing,
    ),
    buildStage(
      'external-load-proof',
      'Run external publisher gateway load proof',
      commandJoin([
        'pnpm run check:redis-publisher-load-proof -- --run-live',
        `--run-id ${runId}`,
        `--out-dir ${outputDir}`,
      ]),
      loadProofMissing,
    ),
    buildStage(
      'finalize-evidence',
      'Build final evidence file from reviewed result artifacts',
      commandJoin([
        'pnpm run check:redis-publisher-evidence-finalize --',
        `--external-connectivity-proof-result ${externalConnectivityProofResultPath}`,
        `--external-connectivity-proof-artifact ${safeExternalConnectivityArtifact}`,
        `--live-canary-result ${liveCanaryResultPath}`,
        `--load-proof-result ${loadProofResultPath}`,
        `--dashboard-proof-result ${dashboardProofResultPath}`,
        `--out ${finalEvidencePath}`,
      ]),
      finalizerMissing,
    ),
    buildStage(
      'activation-preflight-with-evidence',
      'Validate final evidence file with activation preflight',
      commandJoin([
        'pnpm run check:redis-publisher-activation-preflight -- --report-only',
        valuesArgs(values),
        `--evidence-file ${finalEvidencePath}`,
      ]),
      activationPreflightMissing,
    ),
  ];

  const missingInputs = [...new Set(stages.flatMap((stage) => stage.blockingInputs))];

  return {
    suite: 'redis-publisher-evidence-workflow',
    ok: missingInputs.length === 0,
    runId,
    runDir,
    paths: {
      liveCanaryResultPath,
      externalConnectivityProofResultPath,
      externalConnectivityProofArtifact: reportedExternalConnectivityArtifact,
      kgfResponsePath,
      pukalakkattResponsePath,
      tenantResponsePaths: Object.fromEntries(
        tenantResponses.map((tenant) => [tenant.key, tenant.responsePath]),
      ),
      dashboardProofResultPath,
      loadProofResultPath,
      finalEvidencePath,
    },
    requiredEnv: {
      externalConnectivity: EXTERNAL_CONNECTIVITY_PROOF_ENVS.map((name) => ({
        name,
        configured: envHasValue(env, name),
      })),
      liveCanary: [
        ...tenantRedisUrlEnvs,
        'VEYVIZ_REDIS_PUBLISHER_INTERNAL_REDIS_URL',
        'VEYVIZ_REDIS_PUBLISHER_DEAD_LETTER_REDIS_URL',
      ].map((name) => ({
        name,
        configured: envHasValue(env, name),
      })),
      loadProof: LOAD_PROOF_ENVS.map((name) => ({
        name,
        configured: envHasValue(env, name),
      })),
    },
    stages,
    missingInputs,
  };
}

function parseArgs(argv) {
  const options = {
    json: false,
    values: [],
    tenantResponses: [],
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--') continue;
    if (arg === '--json') options.json = true;
    else if (arg === '--run-id') options.runId = argv[++index] || '';
    else if (arg === '--out-dir') options.outputDir = argv[++index] || '';
    else if (arg === '--live-canary-result') options.liveCanaryResultPath = argv[++index] || '';
    else if (arg === '--external-connectivity-proof-result') {
      options.externalConnectivityProofResultPath = argv[++index] || '';
    }
    else if (arg === '--external-connectivity-proof-artifact') {
      options.externalConnectivityProofArtifact = argv[++index] || '';
    }
    else if (arg === '--kgf-response') options.kgfResponsePath = argv[++index] || '';
    else if (arg === '--pukalakkatt-response') options.pukalakkattResponsePath = argv[++index] || '';
    else if (arg === '--tenant-matrix-file') options.tenantMatrixFile = argv[++index] || '';
    else if (arg === '--tenant-response') {
      options.tenantResponses.push(normalizeTenantResponseAssignment(argv[++index] || ''));
    }
    else if (arg === '--dashboard-proof-result') options.dashboardProofResultPath = argv[++index] || '';
    else if (arg === '--load-proof-result') options.loadProofResultPath = argv[++index] || '';
    else if (arg === '--final-evidence') options.finalEvidencePath = argv[++index] || '';
    else if (arg === '--evidence-ref') options.evidenceRef = argv[++index] || '';
    else if (arg === '--values') options.values.push(argv[++index] || '');
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  options.values = options.values.filter(Boolean);
  return options;
}

function printHelp() {
  console.log(`Usage: node tools/quality/redis-publisher-evidence-workflow.mjs \\
  --run-id <run-id> \\
  --evidence-ref <safe-dashboard-proof-ref> \\
  [--external-connectivity-proof-artifact <safe-artifact-path-or-ref>] \\
  [--tenant-matrix-file tenant-matrix.json] [--tenant-response <key=response.json>]... \\
  [--out-dir artifacts/redis-publisher] [--json]`);
}

function printResult(result, json) {
  if (json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  console.log(`SUMMARY ready=${result.ok ? 'true' : 'false'} missing=${result.missingInputs.length}`);
  for (const stage of result.stages) {
    console.log(`${stage.ready ? 'READY' : 'BLOCKED'} ${stage.id} - ${stage.title}`);
    if (!stage.ready) {
      for (const input of stage.blockingInputs) console.log(`  MISSING ${input}`);
    }
    console.log(`  COMMAND ${stage.command}`);
  }
}

const isCli = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isCli) {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exit(2);
  }
  if (options.help) {
    printHelp();
    process.exit(0);
  }
  const result = buildRedisPublisherEvidenceWorkflowPlan(options);
  printResult(result, options.json);
  if (!result.ok) process.exit(1);
}
