import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const LIVE_CANARY_EVIDENCE_ITEMS = [
  {
    key: 'vendorKgfContract',
    env: 'VEYVIZ_VENDOR_KGF_CONTRACT_EVIDENCE',
    pendingLabel: 'vendor KGF tenant/host contract evidence',
  },
  {
    key: 'serviceClientBootstrap',
    env: 'VEYVIZ_SERVICE_CLIENT_BOOTSTRAP_EVIDENCE',
    pendingLabel: 'service-client bootstrap and tenant-scoped SAN evidence',
  },
  {
    key: 'wrongTenantDenied',
    env: 'VEYVIZ_WRONG_TENANT_DENIAL_EVIDENCE',
    pendingLabel: 'wrong-tenant service-client denial evidence',
  },
  {
    key: 'topologyEndpointDecision',
    env: 'VEYVIZ_TOPOLOGY_WEBHOOK_ENDPOINT_DECISION_EVIDENCE',
    pendingLabel: 'topology endpoint or no-push decision evidence',
  },
  {
    key: 'watchlistWebhook',
    env: 'VEYVIZ_WATCHLIST_WEBHOOK_CANARY_EVIDENCE',
    pendingLabel: 'watchlist webhook receiver evidence',
  },
  {
    key: 'topologyWebhook',
    env: 'VEYVIZ_TOPOLOGY_WEBHOOK_CANARY_EVIDENCE',
    pendingLabel: 'topology webhook receiver evidence when push mode is used',
  },
  {
    key: 'alertEmail',
    env: 'VEYVIZ_ALERT_EMAIL_CANARY_EVIDENCE',
    pendingLabel: 'alert email delivery evidence',
  },
  {
    key: 'alertWhatsApp',
    env: 'VEYVIZ_ALERT_WHATSAPP_CANARY_EVIDENCE',
    pendingLabel: 'alert WhatsApp delivery evidence',
  },
  {
    key: 'reportSmtpAuth',
    env: 'VEYVIZ_REPORTS_SMTP_AUTH_PREFLIGHT_EVIDENCE',
    pendingLabel: 'report SMTP auth preflight evidence',
  },
  {
    key: 'reportEmail',
    env: 'VEYVIZ_REPORT_EMAIL_CANARY_EVIDENCE',
    pendingLabel: 'report email delivery evidence',
  },
  {
    key: 'forensicsProcessor',
    env: 'VEYVIZ_FORENSICS_PROCESSOR_CANARY_EVIDENCE',
    pendingLabel: 'forensics processor activation and callback evidence',
  },
];
const VENDOR_RETURN_PENDING_LABEL =
  'corrected vendor return checklist accepted by check:vendor-return-checklist';
const DEFAULT_PENDING_EXTERNAL_EVIDENCE = [
  VENDOR_RETURN_PENDING_LABEL,
  ...LIVE_CANARY_EVIDENCE_ITEMS.map((item) => item.pendingLabel),
];
const EVIDENCE_PACK_VENDOR_RETURN_FILE = 'veyviz-vendor-corrected-return-template-v1.md';

function evidenceFromEnv(env = process.env) {
  return Object.fromEntries(
    LIVE_CANARY_EVIDENCE_ITEMS.map((item) => [item.key, env[item.env] || '']),
  );
}

export function parseArgs(argv, env = process.env) {
  const options = {
    json: false,
    strict: false,
    evidencePackDir: env.VEYVIZ_VENDOR_EVIDENCE_PACK_DIR || '',
    vendorReturnPath: env.VEYVIZ_VENDOR_RETURN_FILE || '',
    evidenceFilePath: env.VEYVIZ_VENDOR_CANARY_EVIDENCE_FILE || '',
    summaryOutPath: env.VEYVIZ_VENDOR_READINESS_SUMMARY_OUT || '',
    liveCanaryEvidence: evidenceFromEnv(env),
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--json') options.json = true;
    if (arg === '--strict') options.strict = true;
    if (arg === '--evidence-pack') options.evidencePackDir = argv[++index];
    if (arg === '--vendor-return') options.vendorReturnPath = argv[++index];
    if (arg === '--evidence-file') options.evidenceFilePath = argv[++index];
    if (arg === '--summary-out') options.summaryOutPath = argv[++index];
  }

  options.evidencePackDir = String(options.evidencePackDir || '').trim();
  options.vendorReturnPath = String(options.vendorReturnPath || '').trim();
  options.evidenceFilePath = String(options.evidenceFilePath || '').trim();
  options.summaryOutPath = String(options.summaryOutPath || '').trim();
  if (options.evidencePackDir) {
    if (!options.vendorReturnPath) {
      options.vendorReturnPath = path.join(
        options.evidencePackDir,
        EVIDENCE_PACK_VENDOR_RETURN_FILE,
      );
    }
    if (!options.evidenceFilePath) {
      options.evidenceFilePath = path.join(
        options.evidencePackDir,
        'vendor-live-canary-evidence.json',
      );
    }
  }
  return options;
}

export function buildReadinessSteps(options = {}) {
  const strict = Boolean(options.strict);
  const evidencePackDir = String(options.evidencePackDir || '').trim();
  let vendorReturnPath = String(options.vendorReturnPath || '').trim();
  let evidenceFilePath = String(options.evidenceFilePath || '').trim();
  const steps = [];

  if (evidencePackDir) {
    if (!vendorReturnPath) {
      vendorReturnPath = path.join(evidencePackDir, EVIDENCE_PACK_VENDOR_RETURN_FILE);
    }
    if (!evidenceFilePath) {
      evidenceFilePath = path.join(evidencePackDir, 'vendor-live-canary-evidence.json');
    }
  }

  if (strict && !vendorReturnPath) {
    throw new Error('--vendor-return or --evidence-pack is required in strict mode');
  }

  if (evidencePackDir) {
    steps.push({
      name: 'vendor evidence pack',
      args: ['tools/quality/vendor-evidence-pack-validate.mjs', evidencePackDir],
    });
  }

  if (vendorReturnPath) {
    steps.push({
      name: 'vendor return checklist',
      args: ['tools/quality/vendor-return-checklist.mjs', vendorReturnPath],
    });
  }

  steps.push(
    {
      name: 'webhook mock canary',
      args: ['tools/quality/vendor-integration-mock-canary.mjs'],
    },
    {
      name: 'webhook delivery mock canary',
      args: ['tools/quality/vendor-webhook-delivery-mock-canary.mjs'],
    },
    {
      name: 'provider mock canary',
      args: ['tools/quality/vendor-provider-mock-canary.mjs'],
    },
    {
      name: 'forensics mock canary',
      args: ['tools/quality/forensics-processor-mock-canary.mjs'],
    },
    {
      name: 'settings UX contract',
      args: ['--test', 'tools/quality/settings-ux-contract.test.mjs'],
    },
    {
      name: 'live-safe runtime gate',
      args: ['tools/quality/vendor-integration-live-safe-check.mjs'],
    },
  );

  if (strict) {
    const args = [
      'tools/quality/vendor-integration-live-safe-check.mjs',
      '--require-live-canaries',
    ];
    if (evidenceFilePath) args.push('--evidence-file', evidenceFilePath);
    steps.push({
      name: 'strict live-canary evidence gate',
      args,
    });
  }

  return steps;
}

function runStep(step) {
  const result = spawnSync(process.execPath, step.args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return {
    name: step.name,
    status: result.status ?? 1,
    ok: result.status === 0,
    stdout: String(result.stdout || ''),
    stderr: String(result.stderr || ''),
  };
}

function extractFailedGateDetails(result) {
  if (result.ok) return [];

  const output = `${result.stdout || ''}\n${result.stderr || ''}`;
  return output
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('FAIL '))
    .map((line) => {
      const body = line.slice('FAIL '.length);
      const separator = body.indexOf(' - ');
      if (separator === -1) {
        return {
          name: body,
          detail: '',
        };
      }
      return {
        name: body.slice(0, separator),
        detail: body.slice(separator + 3),
      };
    });
}

function isConcreteEvidenceReference(value) {
  const raw = String(value || '').trim();
  if (!raw) return false;
  if (/^(?:TBD|TODO|pending|placeholder)$/iu.test(raw)) return false;
  if (/<[^>]+>/u.test(raw)) return false;
  if (/^\s*[{[]/u.test(raw)) return false;
  if (/-----BEGIN [A-Z ]+-----|-----END [A-Z ]+-----/u.test(raw)) return false;
  if (/\bAuthorization\s*:\s*Bearer\b/iu.test(raw)) return false;
  if (/\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/u.test(raw)) return false;
  if (/xsmtpsib-[A-Za-z0-9-]{20,}/u.test(raw)) return false;
  if (/\bAC[0-9a-f]{32}\b/iu.test(raw)) return false;
  if (raw.length > 500) return false;
  return true;
}

function evidenceFromFile(evidenceFilePath) {
  const filePath = String(evidenceFilePath || '').trim();
  if (!filePath) return {};
  const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
  return parsed.liveCanaryEvidence || parsed;
}

function mergeEvidenceReferences(options = {}) {
  return {
    ...(options.liveCanaryEvidence || {}),
    ...evidenceFromFile(options.evidenceFilePath),
  };
}

function vendorReturnChecklistPassed(results = []) {
  return results.some((result) => result.name === 'vendor return checklist' && result.ok);
}

function buildPendingExternalEvidence(options = {}, results = []) {
  if (options.strict) return [];

  let evidence = {};
  try {
    evidence = mergeEvidenceReferences(options);
  } catch {
    evidence = options.liveCanaryEvidence || {};
  }
  const satisfiedLabels = new Set(
    LIVE_CANARY_EVIDENCE_ITEMS.filter((item) =>
      isConcreteEvidenceReference(evidence[item.key]),
    ).map((item) => item.pendingLabel),
  );
  if (vendorReturnChecklistPassed(results)) {
    satisfiedLabels.add(VENDOR_RETURN_PENDING_LABEL);
  }

  return DEFAULT_PENDING_EXTERNAL_EVIDENCE.filter((label) => !satisfiedLabels.has(label));
}

function buildSatisfiedExternalEvidence(options = {}) {
  if (options.strict) return [];

  let evidence = {};
  try {
    evidence = mergeEvidenceReferences(options);
  } catch {
    evidence = options.liveCanaryEvidence || {};
  }

  return LIVE_CANARY_EVIDENCE_ITEMS.filter((item) =>
    isConcreteEvidenceReference(evidence[item.key]),
  ).map((item) => ({
    key: item.key,
    label: item.pendingLabel,
    reference: String(evidence[item.key]).trim(),
  }));
}

export function summarizeReadinessResults(results, options = {}) {
  const failedSteps = results.filter((result) => !result.ok).map((result) => result.name);
  const failedGateDetails = results
    .filter((result) => !result.ok)
    .map((result) => ({
      step: result.name,
      checks: extractFailedGateDetails(result),
    }))
    .filter((detail) => detail.checks.length > 0);
  const veyvizSideReady = failedSteps.length === 0;
  const pendingExternalEvidence = buildPendingExternalEvidence(options, results);
  const satisfiedExternalEvidence = buildSatisfiedExternalEvidence(options);
  const activationBlockers = veyvizSideReady
    ? pendingExternalEvidence
    : [`Fix failed readiness gates: ${failedSteps.join(', ')}`];
  const productionActivationReady = veyvizSideReady && activationBlockers.length === 0;

  return {
    ok: veyvizSideReady,
    generatedAt: new Date().toISOString(),
    mode: options.strict ? 'strict' : 'non-strict',
    evidencePackDir: String(options.evidencePackDir || '').trim() || null,
    vendorReturnPath: String(options.vendorReturnPath || '').trim() || null,
    evidenceFilePath: String(options.evidenceFilePath || '').trim() || null,
    veyvizSideReady,
    productionActivationReady,
    failedSteps,
    failedGateDetails,
    satisfiedExternalEvidence,
    pendingExternalEvidence,
    activationBlockers,
    operatorNextStep: productionActivationReady
      ? 'Production activation evidence is complete. Archive the strict readiness output with the release record.'
      : veyvizSideReady
        ? 'Collect the pending external evidence, then rerun strict readiness with --evidence-pack, or with --vendor-return and --evidence-file.'
        : 'Fix the failed readiness gates, then rerun the readiness suite.',
  };
}

export function writeReadinessSummaryFile(summary, outputPath) {
  const resolvedPath = String(outputPath || '').trim();
  if (!resolvedPath) return null;

  mkdirSync(path.dirname(resolvedPath), { recursive: true });
  writeFileSync(resolvedPath, `${JSON.stringify(summary, null, 2)}\n`);
  return resolvedPath;
}

function printStepResult(result) {
  console.log(`${result.ok ? 'PASS' : 'FAIL'} ${result.name}`);
  const stdout = result.stdout.trim();
  const stderr = result.stderr.trim();
  if (stdout) console.log(stdout);
  if (stderr) console.error(stderr);
}

function printSummary(summary, options) {
  if (options.json) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }

  if (summary.ok) {
    console.log('PASS vendor integration readiness suite');
  } else {
    console.error(`FAIL vendor integration readiness suite: ${summary.failedSteps.join(', ')}`);
  }

  console.log(`VEYVIZ_SIDE_READY ${summary.veyvizSideReady ? 'true' : 'false'}`);
  console.log(
    `PRODUCTION_ACTIVATION_READY ${summary.productionActivationReady ? 'true' : 'false'}`,
  );

  for (const item of summary.pendingExternalEvidence) {
    console.log(`PENDING ${item}`);
  }
  for (const item of summary.activationBlockers) {
    console.log(`BLOCKER ${item}`);
  }
  for (const detail of summary.failedGateDetails) {
    for (const check of detail.checks) {
      const suffix = check.detail ? ` - ${check.detail}` : '';
      console.log(`FAIL_DETAIL ${detail.step}: ${check.name}${suffix}`);
    }
  }
  console.log(`NEXT ${summary.operatorNextStep}`);
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const steps = buildReadinessSteps(options);
  const results = [];

  for (const step of steps) {
    if (!options.json) console.log(`RUN ${step.name}`);
    const result = runStep(step);
    results.push(result);
    if (!options.json) printStepResult(result);
    if (!result.ok) break;
  }

  const summary = summarizeReadinessResults(results, options);
  writeReadinessSummaryFile(summary, options.summaryOutPath);
  printSummary(summary, options);
  if (!summary.ok) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    console.error(`vendor-integration-readiness-suite FAILED: ${error.message}`);
    process.exit(1);
  }
}
