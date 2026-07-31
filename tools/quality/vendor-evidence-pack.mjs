import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { buildVendorReturnCorrectionReport } from './vendor-return-correction-report.mjs';

const RETURN_TEMPLATE = 'docs/vendor/veyviz-vendor-corrected-return-template-v1.md';
const VENDOR_BIBLE = 'docs/vendor/veyviz-service-client-vendor-integration-bible-v1.md';
const EVIDENCE_TEMPLATE =
  'docs/operations/vevyiz-tenants-vendor-live-canary-evidence.template.json';
const LIVE_CANARY_EVIDENCE_KEYS = [
  'vendorKgfContract',
  'serviceClientBootstrap',
  'wrongTenantDenied',
  'topologyEndpointDecision',
  'watchlistWebhook',
  'topologyWebhook',
  'alertEmail',
  'alertWhatsApp',
  'reportSmtpAuth',
  'reportEmail',
  'forensicsProcessor',
];
const SECRET_LOOKING_PATTERN =
  /xsmtpsib-|TWILIO_AUTH_TOKEN\s*[:=]\s*["']?[A-Za-z0-9]{16,}|-----BEGIN (?!CERTIFICATE REQUEST)[A-Z ]+-----|Authorization:\s*Bearer\s+(?!<)[A-Za-z0-9._~+/=-]{16,}/iu;

function defaultRunId(now = new Date()) {
  return now
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/u, 'Z');
}

function sanitizeRunId(runId) {
  const value = String(runId || '').trim();
  if (!/^[A-Za-z0-9._-]+$/u.test(value)) {
    throw new Error('runId must contain only letters, numbers, dot, underscore, or dash');
  }
  return value;
}

function isUnsafeEvidenceReference(value) {
  const raw = String(value || '').trim();
  if (!raw) return false;
  if (/-----BEGIN [A-Z ]+-----|-----END [A-Z ]+-----/u.test(raw)) return true;
  if (/\bAuthorization\s*:\s*Bearer\b/iu.test(raw)) return true;
  if (/\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/u.test(raw)) return true;
  if (/xsmtpsib-[A-Za-z0-9-]{20,}/u.test(raw)) return true;
  if (/\bAC[0-9a-f]{32}\b/iu.test(raw)) return true;
  if (/^\s*[{[]/u.test(raw)) return true;
  if (raw.length > 500) return true;
  return false;
}

function isPlaceholderEvidenceReference(value) {
  const raw = String(value || '').trim();
  if (!raw) return false;
  if (/^<[^>]+>$/u.test(raw)) return true;
  if (/\b(?:TBD|TODO|FIXME|PLACEHOLDER|REPLACE_ME|PENDING)\b/iu.test(raw)) return true;
  if (/after\s+(?:vendor|provider|canary|live)\s+test/iu.test(raw)) return true;
  return false;
}

function readEvidenceFile(evidenceFilePath) {
  const filePath = String(evidenceFilePath || '').trim();
  if (!filePath) return {};
  const parsed = JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/u, ''));
  return parsed.liveCanaryEvidence || parsed;
}

function normalizeInitialLiveCanaryEvidence(options = {}) {
  const evidence = {
    ...readEvidenceFile(options.evidenceFilePath),
    ...(options.initialLiveCanaryEvidence || {}),
  };

  return Object.fromEntries(
    LIVE_CANARY_EVIDENCE_KEYS.map((key) => {
      const value = String(evidence[key] || '').trim();
      if (isUnsafeEvidenceReference(value)) {
        throw new Error(`unsafe live evidence reference for ${key}`);
      }
      if (isPlaceholderEvidenceReference(value)) {
        throw new Error(`placeholder live evidence reference for ${key}`);
      }
      return [key, value];
    }),
  );
}

function writePrefilledEvidenceTemplate(evidencePath, initialLiveCanaryEvidence) {
  const nonEmptyEntries = Object.entries(initialLiveCanaryEvidence).filter(([, value]) =>
    Boolean(value),
  );
  if (!nonEmptyEntries.length) return false;

  const template = JSON.parse(readFileSync(evidencePath, 'utf8'));
  template.liveCanaryEvidence = {
    ...(template.liveCanaryEvidence || {}),
    ...Object.fromEntries(nonEmptyEntries),
  };
  writeFileSync(evidencePath, `${JSON.stringify(template, null, 2)}\n`);
  return true;
}

function buildReadme({ runId, includesVendorReturnReview, hasPrefilledEvidence }) {
  return [
    '# Veyviz Vendor Integration Evidence Pack',
    '',
    `Run ID: ${runId}`,
    '',
    '## Files',
    '',
    '- `vendor-return-checklist.md`: machine-checkable checklist copy kept for compatibility with file-by-file validation.',
    '- `veyviz-vendor-corrected-return-template-v1.md`: fill this corrected return template. Folder-level strict readiness uses this file as the vendor return.',
    '- `veyviz-service-client-vendor-integration-bible-v1.md`: binding vendor integration contract, including live webhook canary commands and tenant rules.',
    '- `vendor-live-canary-evidence.json`: fill this only with evidence references after real canaries run.',
    includesVendorReturnReview
      ? '- `vendor-return-review.md`: machine-generated review of the returned vendor file; send this back as the correction list.'
      : '',
    '',
    'Do not put secrets, bearer tokens, private keys, SMTP credentials, Twilio auth tokens, raw payloads, or certificate PEM blocks in these files.',
    '',
    '## Opt-In Live Webhook Canary',
    '',
    'Run this only when the vendor is ready to receive signed webhook canary traffic. It intentionally calls the vendor endpoint.',
    '',
    'For topology push mode:',
    '',
    '```powershell',
    '$env:VEYVIZ_VENDOR_WEBHOOK_SIGNING_SECRET = "<shared webhook signing secret from the vendor handoff>"',
    '',
    'pnpm run check:vendor-integration:webhook-live-canary -- `',
    '  --tenant-id kgf-studio `',
    '  --watchlist-webhook-url https://kgfaiservices.veyviz.com/api/watchlist/webhook `',
    '  --topology-webhook-url https://kgfaiservices.veyviz.com/api/topology/webhook `',
    '  --topology-mode push',
    '```',
    '',
    'For topology no-push mode:',
    '',
    '```powershell',
    '$env:VEYVIZ_VENDOR_WEBHOOK_SIGNING_SECRET = "<shared webhook signing secret from the vendor handoff>"',
    '',
    'pnpm run check:vendor-integration:webhook-live-canary -- `',
    '  --tenant-id kgf-studio `',
    '  --watchlist-webhook-url https://kgfaiservices.veyviz.com/api/watchlist/webhook `',
    '  --topology-mode no-push',
    '```',
    '',
    'Plain English: the signing secret stays in `VEYVIZ_VENDOR_WEBHOOK_SIGNING_SECRET`; do not paste it into commands, Git, or evidence files. Copy only the `EVIDENCE` output references into `vendor-live-canary-evidence.json`; those references include the tenant, canary event id, accepted status, and endpoint URL so the vendor can match them to receiver logs.',
    '',
    '## Required Live Evidence Slots',
    '',
    'Fill `vendor-live-canary-evidence.json` with short references for every required field:',
    '',
    '- `vendorKgfContract`: vendor confirmation that `kgf-studio`, `https://hub.veyviz.com`, and `https://hubingest.veyviz.com` are the active contract values.',
    '- `serviceClientBootstrap`: bootstrap success and tenant-scoped SAN evidence, such as `urn:veyviz:service-client:kgf-studio:<clientId>`.',
    '- `wrongTenantDenied`: evidence that the same service-client is denied for a wrong-tenant canary call.',
    '- `topologyEndpointDecision`: exact topology webhook endpoint or no-push decision reference.',
    '- `watchlistWebhook`: watchlist webhook delivery evidence.',
    '- `topologyWebhook`: topology webhook delivery evidence when topology mode is `push`.',
    '- `alertEmail`: alert email provider delivery evidence.',
    '- `alertWhatsApp`: alert WhatsApp provider delivery evidence.',
    '- `reportSmtpAuth`: Reports SMTP non-sending auth preflight evidence from `check:vendor-integration:provider-smtp-auth`.',
    '- `reportEmail`: report email provider delivery evidence.',
    '- `forensicsProcessor`: forensics processor request/callback evidence when processor-backed forensics is enabled, including the real registered callback service-client id used as `FORENSICS_CALLBACK_CLIENT_ID`.',
    '',
    hasPrefilledEvidence
      ? 'This pack was prefilled with already accepted evidence references. Review `vendor-live-canary-evidence.json`, keep the accepted refs, and fill only the remaining blank slots after the matching live canaries pass.'
      : 'This pack starts with blank live evidence slots. Fill them only after the matching live canaries pass.',
    '',
    '## Validation Flow',
    '',
    'First validate the evidence pack folder itself:',
    '',
    '```powershell',
    'pnpm run check:vendor-integration:validate-evidence-pack -- "."',
    '```',
    '',
    'Plain English: this checks the pack contains the checklist, corrected return template, vendor Bible, live evidence JSON, README, current host/tenant contract values, and no obvious secret material.',
    '',
    'Then validate the corrected vendor return:',
    '',
    '```powershell',
    'pnpm run check:vendor-return-checklist -- "veyviz-vendor-corrected-return-template-v1.md"',
    '```',
    '',
    'Then validate the live evidence file:',
    '',
    '```powershell',
    'pnpm run check:vendor-integration:live-canary -- --evidence-file "vendor-live-canary-evidence.json"',
    '```',
    '',
    'Final production activation requires both files together:',
    '',
    '```powershell',
    '$env:VEYVIZ_VENDOR_EVIDENCE_PACK_DIR = "."',
    'pnpm run check:vendor-integration:strict-readiness',
    '```',
    '',
    'For the final release record, run the strict report command as well:',
    '',
    '```powershell',
    '$env:VEYVIZ_VENDOR_EVIDENCE_PACK_DIR = "."',
    'pnpm run check:vendor-integration:strict-readiness-report',
    '```',
    '',
    'This writes `artifacts/vendor-integration/latest-strict-readiness-summary.json` with the final activation decision.',
    '',
    'Equivalent explicit form:',
    '',
    '```powershell',
    'pnpm run check:vendor-integration:strict-readiness -- `',
    '  --evidence-pack "."',
    '```',
    '',
    'Equivalent file-by-file form:',
    '',
    '```powershell',
    'pnpm run check:vendor-integration:strict-readiness -- `',
    '  --vendor-return "veyviz-vendor-corrected-return-template-v1.md" `',
    '  --evidence-file "vendor-live-canary-evidence.json"',
    '```',
    '',
    'Plain English: `live-canary` checks only the evidence file. `strict-readiness --evidence-pack "."` checks the pack structure, `veyviz-vendor-corrected-return-template-v1.md`, and `vendor-live-canary-evidence.json` together.',
    '',
  ].join('\n');
}

export function createVendorEvidencePack(options = {}) {
  const outputRoot = String(options.outputRoot || 'artifacts/vendor-integration').trim();
  const runId = sanitizeRunId(options.runId || defaultRunId());
  const outputDir = path.join(outputRoot, `vendor-integration-${runId}`);
  const returnPath = path.join(outputDir, 'vendor-return-checklist.md');
  const correctedReturnTemplatePath = path.join(outputDir, path.basename(RETURN_TEMPLATE));
  const biblePath = path.join(outputDir, path.basename(VENDOR_BIBLE));
  const evidencePath = path.join(outputDir, 'vendor-live-canary-evidence.json');
  const reviewPath = path.join(outputDir, 'vendor-return-review.md');
  const readmePath = path.join(outputDir, 'README.md');
  const vendorReturnPath = options.vendorReturnPath ? String(options.vendorReturnPath).trim() : '';
  const files = [returnPath, correctedReturnTemplatePath, biblePath, evidencePath, readmePath];
  const initialLiveCanaryEvidence = normalizeInitialLiveCanaryEvidence(options);

  mkdirSync(outputDir, { recursive: true });
  cpSync(RETURN_TEMPLATE, returnPath);
  cpSync(RETURN_TEMPLATE, correctedReturnTemplatePath);
  cpSync(VENDOR_BIBLE, biblePath);
  cpSync(EVIDENCE_TEMPLATE, evidencePath);
  const hasPrefilledEvidence = writePrefilledEvidenceTemplate(
    evidencePath,
    initialLiveCanaryEvidence,
  );

  if (vendorReturnPath) {
    const vendorReturnSource = readFileSync(vendorReturnPath, 'utf8');
    writeFileSync(reviewPath, buildVendorReturnCorrectionReport(vendorReturnSource));
    files.splice(2, 0, reviewPath);
  }

  writeFileSync(
    readmePath,
    buildReadme({
      runId,
      includesVendorReturnReview: Boolean(vendorReturnPath),
      hasPrefilledEvidence,
    }),
  );

  return {
    outputDir,
    runId,
    files,
  };
}

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--out') options.outputRoot = argv[++index];
    if (arg === '--run-id') options.runId = argv[++index];
    if (arg === '--vendor-return') options.vendorReturnPath = argv[++index];
    if (arg === '--evidence-file') options.evidenceFilePath = argv[++index];
  }
  return options;
}

function assertTemplatesDoNotContainSecrets() {
  const source = `${readFileSync(RETURN_TEMPLATE, 'utf8')}\n${readFileSync(VENDOR_BIBLE, 'utf8')}\n${readFileSync(EVIDENCE_TEMPLATE, 'utf8')}`;
  if (SECRET_LOOKING_PATTERN.test(source)) {
    throw new Error('vendor evidence templates contain secret-looking material');
  }
}

function main() {
  assertTemplatesDoNotContainSecrets();
  const result = createVendorEvidencePack(parseArgs(process.argv.slice(2)));
  console.log(`Vendor evidence pack created: ${result.outputDir}`);
  for (const file of result.files) {
    console.log(`- ${file}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    console.error(`vendor-evidence-pack FAILED: ${error.message}`);
    process.exit(1);
  }
}
