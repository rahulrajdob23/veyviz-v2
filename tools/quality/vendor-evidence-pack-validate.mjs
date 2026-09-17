import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const REQUIRED_FILES = [
  'vendor-return-checklist.md',
  'veyviz-vendor-corrected-return-template-v1.md',
  'veyviz-service-client-vendor-integration-bible-v1.md',
  'vendor-live-canary-evidence.json',
  'README.md',
];
const OPTIONAL_FILES = ['vendor-return-review.md'];

const LIVE_CANARY_KEYS = [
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

const LIVE_CANARY_EVIDENCE_MAPPINGS = [
  ['VEYVIZ_VENDOR_KGF_CONTRACT_EVIDENCE', 'liveCanaryEvidence.vendorKgfContract'],
  ['VEYVIZ_SERVICE_CLIENT_BOOTSTRAP_EVIDENCE', 'liveCanaryEvidence.serviceClientBootstrap'],
  ['VEYVIZ_WRONG_TENANT_DENIAL_EVIDENCE', 'liveCanaryEvidence.wrongTenantDenied'],
  [
    'VEYVIZ_TOPOLOGY_WEBHOOK_ENDPOINT_DECISION_EVIDENCE',
    'liveCanaryEvidence.topologyEndpointDecision',
  ],
  ['VEYVIZ_WATCHLIST_WEBHOOK_CANARY_EVIDENCE', 'liveCanaryEvidence.watchlistWebhook'],
  ['VEYVIZ_TOPOLOGY_WEBHOOK_CANARY_EVIDENCE', 'liveCanaryEvidence.topologyWebhook'],
  ['VEYVIZ_ALERT_EMAIL_CANARY_EVIDENCE', 'liveCanaryEvidence.alertEmail'],
  ['VEYVIZ_ALERT_WHATSAPP_CANARY_EVIDENCE', 'liveCanaryEvidence.alertWhatsApp'],
  ['VEYVIZ_REPORTS_SMTP_AUTH_PREFLIGHT_EVIDENCE', 'liveCanaryEvidence.reportSmtpAuth'],
  ['VEYVIZ_REPORT_EMAIL_CANARY_EVIDENCE', 'liveCanaryEvidence.reportEmail'],
  ['VEYVIZ_FORENSICS_PROCESSOR_CANARY_EVIDENCE', 'liveCanaryEvidence.forensicsProcessor'],
];

const SECRET_LOOKING_PATTERN =
  /xsmtpsib-|TWILIO_AUTH_TOKEN\s*[:=]\s*["']?[A-Za-z0-9]{16,}|-----BEGIN (?!CERTIFICATE REQUEST)[A-Z ]+-----|Authorization:\s*Bearer\s+(?!<)[A-Za-z0-9._~+/=-]{16,}/iu;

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

function addCheck(checks, ok, name, detail) {
  checks.push({ ok, name, detail });
}

function readRequiredFile(packDir, filename, checks) {
  const filePath = path.join(packDir, filename);
  const exists = existsSync(filePath) && statSync(filePath).isFile();
  addCheck(checks, exists, `${filename} exists`, `${filename} must be present in the pack.`);
  if (!exists) return '';
  return readFileSync(filePath, 'utf8');
}

function assertContains(checks, source, pattern, name, detail) {
  addCheck(checks, pattern.test(source), name, detail);
}

function assertLiveCanaryEvidenceMappings(checks, source, sourceName) {
  for (const [envName, jsonPath] of LIVE_CANARY_EVIDENCE_MAPPINGS) {
    assertContains(
      checks,
      source,
      new RegExp(`${envName}[\\s\\S]{0,120}${jsonPath.replace(/\./gu, '\\.')}`, 'u'),
      `${sourceName} maps ${envName}`,
      `${sourceName} must map ${envName} to ${jsonPath}.`,
    );
  }
}

function validateNoSecrets(checks, filename, source) {
  addCheck(
    checks,
    !SECRET_LOOKING_PATTERN.test(source),
    `secret-looking material in ${filename}`,
    `No secret-looking material in ${filename}.`,
  );
}

function parseEvidenceJson(checks, source) {
  try {
    return JSON.parse(source);
  } catch (error) {
    addCheck(checks, false, 'vendor-live-canary-evidence.json parses', error.message);
    return {};
  }
}

export function validateVendorEvidencePack(packDirInput, options = {}) {
  const packDir = String(packDirInput || '').trim();
  const checks = [];

  addCheck(
    checks,
    Boolean(packDir) && existsSync(packDir) && statSync(packDir).isDirectory(),
    'pack folder exists',
    'Evidence pack folder must exist.',
  );

  if (!packDir || !existsSync(packDir) || !statSync(packDir).isDirectory()) {
    const result = {
      ok: false,
      checks,
      failed: checks.filter((check) => !check.ok),
      checkedFiles: [],
    };
    if (options.throwOnError !== false) {
      throw new Error(result.failed.map((check) => check.name).join('; '));
    }
    return result;
  }

  const sources = Object.fromEntries(
    REQUIRED_FILES.map((filename) => [filename, readRequiredFile(packDir, filename, checks)]),
  );
  for (const filename of OPTIONAL_FILES) {
    const filePath = path.join(packDir, filename);
    if (existsSync(filePath) && statSync(filePath).isFile()) {
      sources[filename] = readFileSync(filePath, 'utf8');
      addCheck(checks, true, `${filename} optional file included`, `${filename} is present.`);
    }
  }

  for (const [filename, source] of Object.entries(sources)) {
    if (source) validateNoSecrets(checks, filename, source);
  }

  const checklist = sources['vendor-return-checklist.md'];
  assertContains(
    checks,
    checklist,
    /Tenant ID:\s*kgf-studio/u,
    'vendor-return-checklist tenant id uses current value',
    'Generated checklist must name kgf-studio.',
  );
  assertContains(
    checks,
    checklist,
    // The edge-hostname rename (333ea6a9) rewrote the plain-text remedy strings below but not
    // these regexes, because a regex-escaped hostname does not match the sweep's pattern. The
    // gate then demanded app.veyviz.com while telling the operator to use hub.veyviz.com, so it
    // rejected every correctly generated pack. Nothing caught it: this file's test was
    // registered in no script, no workflow and no cloudbuild config.
    /Browser\/bootstrap host:\s*https:\/\/hub\.veyviz\.com/u,
    'vendor-return-checklist browser host uses current app host',
    'Generated checklist must name https://hub.veyviz.com.',
  );
  assertContains(
    checks,
    checklist,
    /Ingest\/callback host:\s*https:\/\/hubingest\.veyviz\.com/u,
    'vendor-return-checklist ingest host uses current edge',
    'Generated checklist must name https://hubingest.veyviz.com.',
  );
  assertContains(
    checks,
    checklist,
    /urn:veyviz:service-client:kgf-studio:<clientId>/u,
    'vendor-return-checklist service-client SAN is tenant scoped',
    'Generated checklist must name urn:veyviz:service-client:kgf-studio:<clientId>.',
  );
  addCheck(
    checks,
    !/https:\/\/kgf\.veyviz\.com/u.test(checklist),
    'vendor-return-checklist stale KGF host is absent',
    'Generated checklist must not include https://kgf.veyviz.com.',
  );

  const correctedReturnTemplate = sources['veyviz-vendor-corrected-return-template-v1.md'];
  assertContains(
    checks,
    correctedReturnTemplate,
    /Tenant ID:\s*kgf-studio/u,
    'corrected return template tenant id uses current value',
    'Generated corrected return template must name kgf-studio.',
  );
  assertContains(
    checks,
    correctedReturnTemplate,
    /VEYVIZ_SERVICE_CLIENT_BOOTSTRAP_EVIDENCE/u,
    'corrected return template names service-client bootstrap evidence',
    'Generated corrected return template must name VEYVIZ_SERVICE_CLIENT_BOOTSTRAP_EVIDENCE.',
  );
  assertContains(
    checks,
    correctedReturnTemplate,
    /liveCanaryEvidence\.serviceClientBootstrap/u,
    'corrected return template maps service-client bootstrap evidence key',
    'Generated corrected return template must map liveCanaryEvidence.serviceClientBootstrap.',
  );
  assertContains(
    checks,
    correctedReturnTemplate,
    /VEYVIZ_WRONG_TENANT_DENIAL_EVIDENCE/u,
    'corrected return template names wrong-tenant denial evidence',
    'Generated corrected return template must name VEYVIZ_WRONG_TENANT_DENIAL_EVIDENCE.',
  );
  assertContains(
    checks,
    correctedReturnTemplate,
    /liveCanaryEvidence\.wrongTenantDenied/u,
    'corrected return template maps wrong-tenant denial evidence key',
    'Generated corrected return template must map liveCanaryEvidence.wrongTenantDenied.',
  );
  assertLiveCanaryEvidenceMappings(checks, correctedReturnTemplate, 'corrected return template');
  assertContains(
    checks,
    correctedReturnTemplate,
    /first six references below are mandatory/iu,
    'corrected return template mandatory evidence references',
    'Generated corrected return template must state that the first six vendor-owned evidence references are mandatory.',
  );
  for (const label of [
    'Contract confirmation reference',
    'Service-client bootstrap success reference',
    'Service-client SAN reference',
    'Wrong-tenant denial reference',
    'Watchlist webhook receipt reference',
    'Topology webhook receipt reference, or no-push decision reference',
  ]) {
    assertContains(
      checks,
      correctedReturnTemplate,
      new RegExp(label.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u'),
      `corrected return template includes ${label}`,
      `Generated corrected return template must include "${label}".`,
    );
  }
  addCheck(
    checks,
    /Do not leave them blank/iu.test(correctedReturnTemplate) &&
      /TBD/iu.test(correctedReturnTemplate) &&
      /pending/iu.test(correctedReturnTemplate) &&
      /<log URL>/u.test(correctedReturnTemplate),
    'corrected return template rejects placeholder evidence references',
    'Generated corrected return template must warn vendors not to leave mandatory evidence references blank or use placeholders.',
  );

  const bible = sources['veyviz-service-client-vendor-integration-bible-v1.md'];
  assertContains(
    checks,
    bible,
    /check:vendor-integration:webhook-live-canary/u,
    'vendor Bible documents webhook live canary command',
    'Vendor Bible must document the opt-in webhook canary command.',
  );
  assertContains(
    checks,
    bible,
    /VEYVIZ_VENDOR_WEBHOOK_SIGNING_SECRET/u,
    'vendor Bible documents webhook signing secret',
    'Vendor Bible must keep the webhook signing secret in an environment variable.',
  );
  assertContains(
    checks,
    bible,
    /--topology-mode push/u,
    'vendor Bible documents topology push canary',
    'Vendor Bible must document topology push mode.',
  );
  assertContains(
    checks,
    bible,
    /--topology-mode no-push/u,
    'vendor Bible documents topology no-push canary',
    'Vendor Bible must document topology no-push mode.',
  );
  assertContains(
    checks,
    bible,
    /FORENSICS_CALLBACK_CLIENT_ID/u,
    'vendor Bible documents forensics callback client id',
    'Vendor Bible must document FORENSICS_CALLBACK_CLIENT_ID.',
  );
  assertContains(
    checks,
    bible,
    /pending-forensics-processor/u,
    'vendor Bible rejects placeholder forensics callback client id',
    'Vendor Bible must reject pending-forensics-processor as an enabled forensics callback identity.',
  );
  assertContains(
    checks,
    bible,
    /exact service-client id/u,
    'vendor Bible requires exact forensics callback service-client id',
    'Vendor Bible must require the exact service-client id provisioned for the forensics processor.',
  );
  assertLiveCanaryEvidenceMappings(checks, bible, 'vendor Bible');

  const evidence = parseEvidenceJson(checks, sources['vendor-live-canary-evidence.json']);
  const liveCanaryEvidence = evidence.liveCanaryEvidence || {};
  addCheck(
    checks,
    typeof liveCanaryEvidence === 'object' && !Array.isArray(liveCanaryEvidence),
    'vendor-live-canary-evidence.json liveCanaryEvidence object',
    'Evidence JSON must contain a liveCanaryEvidence object.',
  );
  for (const key of LIVE_CANARY_KEYS) {
    const hasKey = Object.prototype.hasOwnProperty.call(liveCanaryEvidence, key);
    const value = hasKey ? liveCanaryEvidence[key] : '';
    addCheck(
      checks,
      hasKey,
      `liveCanaryEvidence key ${key} exists`,
      `Evidence JSON must contain liveCanaryEvidence.${key}.`,
    );
    if (String(value || '').trim()) {
      addCheck(
        checks,
        !isUnsafeEvidenceReference(value),
        `liveCanaryEvidence key ${key} safe reference`,
        `liveCanaryEvidence.${key} must be a short ticket ID, vendor log URL, provider message ID, or callback reference, not raw payload or secret material.`,
      );
      addCheck(
        checks,
        !isPlaceholderEvidenceReference(value),
        `liveCanaryEvidence key ${key} concrete reference`,
        `liveCanaryEvidence.${key} must not be TBD, TODO, pending, placeholder, or an angle-bracket placeholder.`,
      );
    }
  }

  const readme = sources['README.md'];
  assertContains(
    checks,
    readme,
    /check:vendor-integration:strict-readiness/u,
    'README documents strict readiness',
    'README must tell operators to use strict readiness for production activation.',
  );
  assertContains(
    checks,
    readme,
    /check:vendor-integration:strict-readiness-report/u,
    'README documents strict readiness report',
    'README must tell operators to archive the strict readiness activation summary.',
  );
  assertContains(
    checks,
    readme,
    /latest-strict-readiness-summary\.json/u,
    'README documents strict readiness summary artifact',
    'README must name the strict readiness summary artifact path.',
  );
  assertContains(
    checks,
    readme,
    /--evidence-pack "\."/u,
    'README documents folder-level strict readiness',
    'README must tell operators to use strict readiness with --evidence-pack ".".',
  );
  assertContains(
    checks,
    readme,
    /check:vendor-integration:webhook-live-canary/u,
    'README documents webhook live canary',
    'README must include opt-in webhook live canary commands.',
  );
  assertContains(
    checks,
    readme,
    /FORENSICS_CALLBACK_CLIENT_ID/u,
    'README documents forensics callback service-client evidence',
    'README must require forensics processor evidence to include the real callback service-client id.',
  );
  assertContains(
    checks,
    readme,
    /intentionally calls the vendor endpoint/u,
    'README warns live canary calls vendor',
    'README must warn that webhook-live-canary intentionally calls the vendor.',
  );
  assertContains(
    checks,
    readme,
    /tenant, canary event id, accepted status, and endpoint URL/u,
    'README documents traceable webhook canary evidence',
    'README must tell operators that webhook canary evidence includes tenant, event id, status, and endpoint URL.',
  );

  if (sources['vendor-return-review.md']) {
    const review = sources['vendor-return-review.md'];
    assertContains(
      checks,
      review,
      /VERDICT:\s+(?:REJECTED|ACCEPTED)/u,
      'vendor-return-review has verdict',
      'Vendor return review must include an ACCEPTED or REJECTED verdict.',
    );
    assertContains(
      checks,
      review,
      /## Final Activation Gate/u,
      'vendor-return-review documents final activation gate',
      'Vendor return review must include final activation gate instructions.',
    );
    if (/VERDICT:\s+REJECTED/u.test(review)) {
      for (const section of [
        '## Failed Items',
        '## Required Current Values',
        '## Topology Choice Required',
        '## Evidence Required After Correction',
      ]) {
        assertContains(
          checks,
          review,
          new RegExp(section.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u'),
          `vendor-return-review includes ${section}`,
          `Rejected vendor return review must include ${section}.`,
        );
      }
    }
    if (/VERDICT:\s+ACCEPTED/u.test(review)) {
      assertContains(
        checks,
        review,
        /Live canary evidence is still required before production activation/u,
        'vendor-return-review accepted verdict preserves live canary warning',
        'Accepted vendor return review must still warn that live canary evidence is required before production activation.',
      );
    }
  }

  const failed = checks.filter((check) => !check.ok);
  const result = {
    ok: failed.length === 0,
    checks,
    failed,
    checkedFiles: Object.keys(sources).map((filename) => path.join(packDir, filename)),
  };

  if (!result.ok && options.throwOnError !== false) {
    throw new Error(failed.map((check) => check.name).join('; '));
  }

  return result;
}

function printResult(result) {
  for (const check of result.checks) {
    console.log(`${check.ok ? 'PASS' : 'FAIL'} ${check.name} - ${check.detail}`);
  }
}

function main() {
  const packDir = process.argv[2];
  if (!packDir) {
    console.error(
      'Usage: node tools/quality/vendor-evidence-pack-validate.mjs <evidence-pack-dir>',
    );
    process.exit(2);
  }
  const result = validateVendorEvidencePack(packDir, { throwOnError: false });
  printResult(result);
  if (!result.ok) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    console.error(`vendor-evidence-pack-validate FAILED: ${error.message}`);
    process.exit(1);
  }
}
