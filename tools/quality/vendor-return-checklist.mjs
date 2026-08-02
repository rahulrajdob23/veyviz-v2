import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Exported so vendor-return-correction-report.mjs quotes the same hosts this gate
// checks. They drifted apart once already, at the app.veyviz.com -> hub.veyviz.com rename.
export const DEFAULT_EXPECTED = {
  tenantId: 'kgf-studio',
  appBaseUrl: 'https://hub.veyviz.com',
  ingestBaseUrl: 'https://hubingest.veyviz.com',
  aiBaseUrl: 'https://kgfaiservices.veyviz.com',
  watchlistWebhookUrl: 'https://kgfaiservices.veyviz.com/api/watchlist/webhook',
  forensicsCallbackUrl:
    'https://hubingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results',
};

const REQUIRED_VENDOR_EVIDENCE_REFERENCES = [
  {
    name: 'contract confirmation reference supplied',
    label: 'Contract confirmation reference',
  },
  {
    name: 'service-client bootstrap reference supplied',
    label: 'Service-client bootstrap success reference',
  },
  {
    name: 'service-client SAN reference supplied',
    label: 'Service-client SAN reference',
  },
  {
    name: 'wrong-tenant denial reference supplied',
    label: 'Wrong-tenant denial reference',
  },
  {
    name: 'watchlist webhook receipt reference supplied',
    label: 'Watchlist webhook receipt reference',
  },
  {
    name: 'topology receipt or no-push reference supplied',
    label: 'Topology webhook receipt reference, or no-push decision reference',
  },
];

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function contains(text, value) {
  return text.includes(value);
}

function hasStandaloneKgF(text) {
  return String(text || '')
    .split(/\r?\n/u)
    .some((line) => {
      const humanText = line.replace(/\b[A-Z][A-Z0-9_]*KGF[A-Z0-9_]*\b/gu, '');
      return (
        /(?:^|[^a-z0-9-])kgf(?!\s+studio)(?:$|[^a-z0-9-])/iu.test(humanText) &&
        !isExplicitRejection(line)
      );
    });
}

function isExplicitRejection(line) {
  return /must not|do not|don't|stale|not be used|not use|forbidden|rejects?|rejected/iu.test(line);
}

function hasForbiddenStaleHost(text) {
  return String(text || '')
    .split(/\r?\n/u)
    .some((line) => contains(line, 'https://kgf.veyviz.com') && !isExplicitRejection(line));
}

function hasTopologyDecision(text, expected) {
  const topologyWebhook = new RegExp(
    `${escapeRegex(expected.aiBaseUrl)}/api/topology/(?:webhook|sync)`,
    'iu',
  );
  const hasTopologyWebhook = topologyWebhook.test(text);
  const hasNoPushDecision =
    /no-push|no push|topology push is not required|topology webhook is not required/iu.test(text) &&
    /snapshot\/delta|snapshot and delta|snapshot\/changes|snapshot and changes/iu.test(text);

  return (hasTopologyWebhook || hasNoPushDecision) && !(hasTopologyWebhook && hasNoPushDecision);
}

function extractLabeledReference(text, label) {
  const labelPattern = escapeRegex(label).replaceAll('\\ ', '\\s+');
  const pattern = new RegExp(`^[ \\t]*-?[ \\t]*${labelPattern}[ \\t]*:[ \\t]*([^\\r\\n]*)`, 'imu');
  const match = pattern.exec(text);
  return match ? match[1].trim() : '';
}

function isConcreteEvidenceReference(value) {
  const raw = String(value || '').trim();
  if (!raw) return false;
  if (/^<[^>]+>$/u.test(raw)) return false;
  if (/\b(?:TBD|TODO|FIXME|PLACEHOLDER|REPLACE_ME|PENDING)\b/iu.test(raw)) return false;
  if (/after\s+(?:vendor|provider|canary|live)\s+test/iu.test(raw)) return false;
  if (/-----BEGIN [A-Z ]+-----|-----END [A-Z ]+-----/u.test(raw)) return false;
  if (/\bAuthorization\s*:\s*Bearer\b/iu.test(raw)) return false;
  if (/\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/u.test(raw)) return false;
  if (/xsmtpsib-[A-Za-z0-9-]{20,}/u.test(raw)) return false;
  if (/\bAC[0-9a-f]{32}\b/iu.test(raw)) return false;
  if (/^\s*[{[]/u.test(raw)) return false;
  if (raw.length > 500) return false;
  return true;
}

function addCheck(checks, ok, name, detail) {
  checks.push({ ok, name, detail });
}

export function evaluateVendorReturnChecklist(source, expectedOverrides = {}) {
  const expected = { ...DEFAULT_EXPECTED, ...expectedOverrides };
  const text = String(source || '');
  const checks = [];

  addCheck(
    checks,
    contains(text, expected.tenantId) && !hasStandaloneKgF(text),
    'tenant id uses current value',
    `Expected ${expected.tenantId} and no standalone kgf tenant alias.`,
  );
  addCheck(
    checks,
    contains(text, expected.appBaseUrl),
    'browser host uses current app host',
    `Expected ${expected.appBaseUrl}.`,
  );
  addCheck(
    checks,
    contains(text, expected.ingestBaseUrl),
    'ingest host uses current edge',
    `Expected ${expected.ingestBaseUrl}.`,
  );
  addCheck(
    checks,
    !hasForbiddenStaleHost(text),
    'stale KGF host is absent',
    'Do not accept https://kgf.veyviz.com for this deployment.',
  );
  addCheck(
    checks,
    contains(text, expected.aiBaseUrl),
    'AI service base URL supplied',
    `Expected ${expected.aiBaseUrl}.`,
  );
  addCheck(
    checks,
    contains(text, expected.watchlistWebhookUrl),
    'watchlist webhook endpoint supplied',
    `Expected ${expected.watchlistWebhookUrl}.`,
  );
  addCheck(
    checks,
    hasTopologyDecision(text, expected),
    'topology endpoint decision supplied',
    'Expected exactly one topology choice: exact topology webhook URL or written no-push snapshot/delta decision.',
  );
  addCheck(
    checks,
    contains(text, expected.forensicsCallbackUrl),
    'forensics callback uses ingest host',
    `Expected ${expected.forensicsCallbackUrl}.`,
  );
  addCheck(
    checks,
    contains(text, `X-Veyviz-Tenant-Id: ${expected.tenantId}`) ||
      contains(text, `"tenantId": "${expected.tenantId}"`) ||
      contains(text, `tenantId: ${expected.tenantId}`),
    'tenant header or body value is current',
    `Expected tenant header/body value ${expected.tenantId}.`,
  );
  addCheck(
    checks,
    new RegExp(`urn:veyviz:service-client:${escapeRegex(expected.tenantId)}:`, 'u').test(text),
    'service-client SAN is tenant scoped',
    `Expected urn:veyviz:service-client:${expected.tenantId}:<clientId>.`,
  );
  for (const reference of REQUIRED_VENDOR_EVIDENCE_REFERENCES) {
    const value = extractLabeledReference(text, reference.label);
    addCheck(
      checks,
      isConcreteEvidenceReference(value),
      reference.name,
      `${reference.label} must be a concrete short evidence reference, not blank, placeholder text, raw payload, or secret material.`,
    );
  }

  const failed = checks.filter((check) => !check.ok);
  return {
    ok: failed.length === 0,
    checks,
    failed,
  };
}

function printResult(result) {
  for (const check of result.checks) {
    console.log(`${check.ok ? 'PASS' : 'FAIL'} ${check.name} - ${check.detail}`);
  }
}

function main() {
  const filePath = process.argv[2] || process.env.VEYVIZ_VENDOR_RETURN_CHECKLIST_FILE;
  if (!filePath) {
    console.error(
      'Usage: node tools/quality/vendor-return-checklist.mjs <vendor-return-checklist.md>',
    );
    process.exit(2);
  }

  const source = readFileSync(filePath, 'utf8');
  const result = evaluateVendorReturnChecklist(source);
  printResult(result);
  if (!result.ok) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
