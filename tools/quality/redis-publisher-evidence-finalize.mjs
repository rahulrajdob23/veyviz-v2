#!/usr/bin/env node
import { dirname, join } from 'node:path';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  isSafeCanaryEvidenceRef,
  isSafeConnectivityArtifactRef,
} from './redis-publisher-activation-preflight.mjs';

const AUTO_CANARY_IDS = [
  'kgf-valid-lnpr-write',
  'pukalakkatt-valid-occupancy-write',
  'wrong-tenant-redis-acl-denial',
  'raw-stream-redis-acl-denial',
  'bridge-payload-tenant-rejection',
];

const DASHBOARD_CANARY_ID = 'dashboard-api-tenant-visibility-proof';
const EXTERNAL_CONNECTIVITY_SUITE = 'redis-publisher-external-connectivity-proof';
const LIVE_CANARY_SUITE = 'redis-publisher-live-canary';
const LOAD_PROOF_SUITE = 'redis-publisher-load-proof';

function readJsonFile(filePath, label, errors) {
  if (!filePath) {
    errors.push(`${label} path is required`);
    return null;
  }
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (error) {
    errors.push(`${label} could not be read as JSON: ${error.message}`);
    return null;
  }
}

function safeRefOrError(ref, label, errors) {
  const normalized = String(ref || '').trim();
  if (!normalized) {
    errors.push(`${label} is required`);
    return '';
  }
  if (!isSafeCanaryEvidenceRef(normalized)) {
    errors.push(`${label} is unsafe`);
    return '';
  }
  return normalized;
}

function getCanaryEvidenceRef(canaryResult, canaryId) {
  const directRef = canaryResult?.evidenceRefs?.[canaryId];
  if (directRef) return directRef;
  return canaryResult?.evidenceFile?.tenantIsolationCanaries?.[canaryId]?.evidenceRef;
}

function defaultOutPath(liveCanaryResultPath) {
  return join(dirname(liveCanaryResultPath || process.cwd()), 'redis-publisher-evidence-final.json');
}

function checkByEvidenceId(liveCanaryResult, canaryId) {
  const checks = Array.isArray(liveCanaryResult?.checks) ? liveCanaryResult.checks : [];
  return checks.find((check) => String(check?.evidenceId || '').trim() === canaryId);
}

function requirePassedCanaryCheck(liveCanaryResult, canaryId, errors) {
  const check = checkByEvidenceId(liveCanaryResult, canaryId);
  if (!check) {
    errors.push(`${canaryId} live canary check is required`);
    return;
  }
  if (check.ok !== true) {
    errors.push(`${canaryId} live canary check did not pass`);
  }
}

function canaryRequirement(liveCanaryResult, canaryId) {
  const check = checkByEvidenceId(liveCanaryResult, canaryId);
  return {
    id: canaryId,
    name: String(check?.name || canaryId).trim(),
    evidence: String(check?.detail || `Evidence reference for ${canaryId}`).trim(),
  };
}

function liveCanaryIds(liveCanaryResult) {
  const directIds = Object.keys(liveCanaryResult?.evidenceRefs || {});
  if (directIds.length > 0) {
    return directIds.filter((id) => id && id !== 'externalLoadProof' && id !== DASHBOARD_CANARY_ID);
  }
  const evidenceFileIds = Object.keys(liveCanaryResult?.evidenceFile?.tenantIsolationCanaries || {});
  if (evidenceFileIds.length > 0) {
    return evidenceFileIds.filter((id) => id && id !== DASHBOARD_CANARY_ID);
  }
  return [...AUTO_CANARY_IDS];
}

function externalConnectivityArtifactRef(rawOptions) {
  return String(
    rawOptions.externalConnectivityProofArtifact ||
      rawOptions.externalConnectivityProofResultPath ||
      '',
  ).trim();
}

function proofChecksAllPassed(result, label, errors) {
  const checks = Array.isArray(result?.checks) ? result.checks : [];
  if (checks.length === 0 || checks.some((check) => check?.ok !== true)) {
    errors.push(`${label} checks did not all pass`);
  }
}

export function finalizeRedisPublisherEvidence(rawOptions = {}) {
  const errors = [];
  const externalConnectivityProofResult = readJsonFile(
    rawOptions.externalConnectivityProofResultPath,
    'external connectivity proof result',
    errors,
  );
  const liveCanaryResult = readJsonFile(
    rawOptions.liveCanaryResultPath,
    'live canary result',
    errors,
  );
  const loadProofResult = readJsonFile(rawOptions.loadProofResultPath, 'load proof result', errors);
  const dashboardProofResult = rawOptions.dashboardProofResultPath
    ? readJsonFile(rawOptions.dashboardProofResultPath, 'dashboard proof result', errors)
    : null;
  const tenantIsolationCanaries = {};

  if (externalConnectivityProofResult && externalConnectivityProofResult.ok !== true) {
    errors.push('external connectivity proof result did not pass');
  }
  if (
    externalConnectivityProofResult &&
    externalConnectivityProofResult.suite !== EXTERNAL_CONNECTIVITY_SUITE
  ) {
    errors.push(`external connectivity proof result suite must be ${EXTERNAL_CONNECTIVITY_SUITE}`);
  }
  if (externalConnectivityProofResult) {
    proofChecksAllPassed(externalConnectivityProofResult, 'external connectivity proof result', errors);
  }
  const externalConnectivityArtifact = externalConnectivityProofResult?.ok === true
    ? externalConnectivityArtifactRef(rawOptions)
    : '';
  if (
    externalConnectivityProofResult?.ok === true &&
    !isSafeConnectivityArtifactRef(externalConnectivityArtifact)
  ) {
    errors.push('external connectivity proof artifact is unsafe');
  }

  if (liveCanaryResult) {
    if (liveCanaryResult.suite !== LIVE_CANARY_SUITE) {
      errors.push(`live canary result suite must be ${LIVE_CANARY_SUITE}`);
    }
    for (const canaryId of liveCanaryIds(liveCanaryResult)) {
      requirePassedCanaryCheck(liveCanaryResult, canaryId, errors);
      const evidenceRef = safeRefOrError(
        getCanaryEvidenceRef(liveCanaryResult, canaryId),
        `${canaryId} evidenceRef`,
        errors,
      );
      tenantIsolationCanaries[canaryId] = {
        status: evidenceRef ? 'passed' : 'missing',
        evidenceRef,
      };
    }
  }

  if (dashboardProofResult && dashboardProofResult.ok !== true) {
    errors.push('dashboard proof result did not pass');
  }
  if (dashboardProofResult && dashboardProofResult.suite !== 'redis-publisher-dashboard-visibility-proof') {
    errors.push('dashboard proof result suite must be redis-publisher-dashboard-visibility-proof');
  }
  if (dashboardProofResult) {
    const checks = Array.isArray(dashboardProofResult.checks) ? dashboardProofResult.checks : [];
    if (checks.length === 0 || checks.some((check) => check?.ok !== true)) {
      errors.push('dashboard proof result checks did not all pass');
    }
  }
  const dashboardEvidenceRef = safeRefOrError(
    dashboardProofResult?.evidenceRef || rawOptions.dashboardEvidenceRef,
    'dashboard evidence ref',
    errors,
  );
  tenantIsolationCanaries[DASHBOARD_CANARY_ID] = {
    status: dashboardEvidenceRef ? 'passed' : 'missing',
    evidenceRef: dashboardEvidenceRef,
  };
  const tenantIsolationCanaryRequirements = [
    ...Object.keys(tenantIsolationCanaries)
      .filter((id) => id !== DASHBOARD_CANARY_ID)
      .map((id) => canaryRequirement(liveCanaryResult, id)),
    {
      id: DASHBOARD_CANARY_ID,
      name: 'dashboard/API tenant visibility proof',
      evidence: 'dashboard/API surfaces each tenant only its own Redis-origin data',
    },
  ];

  if (loadProofResult && loadProofResult.ok !== true) {
    errors.push('load proof result did not pass');
  }
  if (loadProofResult && loadProofResult.suite !== LOAD_PROOF_SUITE) {
    errors.push(`load proof result suite must be ${LOAD_PROOF_SUITE}`);
  }
  if (loadProofResult) {
    proofChecksAllPassed(loadProofResult, 'load proof result', errors);
  }
  const externalLoadProofRef = safeRefOrError(
    loadProofResult?.evidenceRef || loadProofResult?.evidenceFilePatch?.externalLoadProof?.evidenceRef,
    'external load proof evidenceRef',
    errors,
  );

  const evidence = {
    generatedBy: 'tools/quality/redis-publisher-evidence-finalize.mjs',
    liveCanaryRunId: liveCanaryResult?.runId || null,
    loadProofRunId: loadProofResult?.runId || null,
    dashboardProofRunId: dashboardProofResult?.runId || dashboardProofResult?.liveCanaryRunId || null,
    externalConnectivityProof: {
      status: externalConnectivityProofResult?.ok === true ? 'passed' : 'missing',
      artifact: externalConnectivityProofResult?.ok === true &&
        isSafeConnectivityArtifactRef(externalConnectivityArtifact)
        ? externalConnectivityArtifact
        : '',
      suite: externalConnectivityProofResult?.suite || null,
      checkedAtUtc: externalConnectivityProofResult?.checkedAtUtc || null,
      target: externalConnectivityProofResult?.target
        ? {
          host: externalConnectivityProofResult.target.host || null,
          port: externalConnectivityProofResult.target.port || null,
          username: externalConnectivityProofResult.target.username || null,
          db: externalConnectivityProofResult.target.db || null,
        }
        : null,
    },
    tenantIsolationCanaryRequirements,
    tenantIsolationCanaries,
    externalLoadProof: {
      status: externalLoadProofRef ? 'passed' : 'missing',
      evidenceRef: externalLoadProofRef,
    },
  };

  const result = {
    ok: errors.length === 0,
    errors,
    evidencePath: rawOptions.outPath || defaultOutPath(rawOptions.liveCanaryResultPath),
    evidence,
  };

  if (result.ok) {
    mkdirSync(dirname(result.evidencePath), { recursive: true });
    writeFileSync(result.evidencePath, `${JSON.stringify(evidence, null, 2)}\n`);
  }

  return result;
}

function parseArgs(argv) {
  const options = {
    liveCanaryResultPath: '',
    externalConnectivityProofResultPath: '',
    externalConnectivityProofArtifact: '',
    loadProofResultPath: '',
    dashboardEvidenceRef: '',
    dashboardProofResultPath: '',
    outPath: '',
    json: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--external-connectivity-proof-result') {
      options.externalConnectivityProofResultPath = argv[++index] || '';
    } else if (arg === '--external-connectivity-proof-artifact') {
      options.externalConnectivityProofArtifact = argv[++index] || '';
    } else if (arg === '--live-canary-result') options.liveCanaryResultPath = argv[++index] || '';
    else if (arg === '--load-proof-result') options.loadProofResultPath = argv[++index] || '';
    else if (arg === '--dashboard-evidence-ref') options.dashboardEvidenceRef = argv[++index] || '';
    else if (arg === '--dashboard-proof-result') options.dashboardProofResultPath = argv[++index] || '';
    else if (arg === '--out') options.outPath = argv[++index] || '';
    else if (arg === '--json') options.json = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return options;
}

function printHelp() {
  console.log(`Usage: node tools/quality/redis-publisher-evidence-finalize.mjs \\
  --external-connectivity-proof-result <redis-publisher-external-connectivity-proof.json> \\
  --live-canary-result <redis-publisher-live-canary-result.json> \\
  --load-proof-result <redis-publisher-load-proof-result.json> \\
  (--dashboard-proof-result <redis-publisher-dashboard-proof-result.json> | --dashboard-evidence-ref <safe-non-secret-ref>) \\
  [--external-connectivity-proof-artifact <safe-artifact-path-or-ref>] \\
  [--out <redis-publisher-evidence.json>] [--json]`);
}

function printResult(result, json) {
  if (json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (result.ok) {
    console.log(`OK evidencePath=${result.evidencePath}`);
    console.log(
      `CANARIES recorded=${Object.values(result.evidence.tenantIsolationCanaries).filter((item) => item.evidenceRef).length}/${result.evidence.tenantIsolationCanaryRequirements.length}`,
    );
    console.log(`CONNECTIVITY recorded=${result.evidence.externalConnectivityProof.status === 'passed' ? 'true' : 'false'}`);
    console.log(`LOAD_PROOF recorded=${result.evidence.externalLoadProof.evidenceRef ? 'true' : 'false'}`);
  } else {
    console.log('FAILED Redis publisher evidence finalize');
    for (const error of result.errors) console.log(`ERROR ${error}`);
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
  const result = finalizeRedisPublisherEvidence(options);
  printResult(result, options.json);
  if (!result.ok) process.exit(1);
}
