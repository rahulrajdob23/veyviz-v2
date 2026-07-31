import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { evaluateVendorReturnChecklist } from './vendor-return-checklist.mjs';

const DEFAULT_EXPECTED = {
  tenantId: 'kgf-studio',
  appBaseUrl: 'https://hub.veyviz.com',
  ingestBaseUrl: 'https://hubingest.veyviz.com',
  aiBaseUrl: 'https://kgfaiservices.veyviz.com',
  watchlistWebhookUrl: 'https://kgfaiservices.veyviz.com/api/watchlist/webhook',
  forensicsCallbackUrl:
    'https://hubingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results',
};

const CORRECTION_TEXT = {
  'tenant id uses current value':
    'Use tenant id `kgf-studio` everywhere. Do not use the old standalone alias `kgf`.',
  'browser host uses current app host': 'Use browser/bootstrap host `https://hub.veyviz.com`.',
  'ingest host uses current edge': 'Use ingest/callback host `https://hubingest.veyviz.com`.',
  'stale KGF host is absent':
    'Remove `https://kgf.veyviz.com`; it is not the active host for this deployment.',
  'AI service base URL supplied': 'Confirm AI service base URL `https://kgfaiservices.veyviz.com`.',
  'watchlist webhook endpoint supplied':
    'Confirm watchlist webhook URL `https://kgfaiservices.veyviz.com/api/watchlist/webhook`.',
  'topology endpoint decision supplied':
    'Return either `Topology webhook URL: https://kgfaiservices.veyviz.com/api/topology/webhook` or a written no-push decision that snapshot/delta pull will be used.',
  'forensics callback uses ingest host':
    'Use forensics callback URL `https://hubingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results`.',
  'tenant header or body value is current':
    'Show `X-Veyviz-Tenant-Id: kgf-studio` or body `"tenantId": "kgf-studio"` in evidence.',
  'service-client SAN is tenant scoped':
    'Show tenant-scoped certificate SAN `urn:veyviz:service-client:kgf-studio:<clientId>`.',
  'contract confirmation reference supplied':
    'Add `Contract confirmation reference: <ticket/log URL>` proving the vendor accepted `kgf-studio`, `https://hub.veyviz.com`, and `https://hubingest.veyviz.com` as the active contract.',
  'service-client bootstrap reference supplied':
    'Add `Service-client bootstrap success reference: <ticket/log URL>` proving bootstrap completed for the tenant-scoped service-client.',
  'service-client SAN reference supplied':
    'Add `Service-client SAN reference: <ticket/log URL>` proving the certificate SAN is `urn:veyviz:service-client:kgf-studio:<clientId>`.',
  'wrong-tenant denial reference supplied':
    'Add `Wrong-tenant denial reference: <ticket/log URL>` proving the same service-client gets `401` or `403` for a wrong-tenant request.',
  'watchlist webhook receipt reference supplied':
    'Add `Watchlist webhook receipt reference: <ticket/log URL>` proving the vendor received the signed watchlist canary for `kgf-studio`.',
  'topology receipt or no-push reference supplied':
    'Add `Topology webhook receipt reference, or no-push decision reference: <ticket/log URL>` proving either topology webhook receipt or the written no-push snapshot/delta decision.',
};

function formatFailedChecks(failed) {
  if (!failed.length) return 'None.';
  return failed
    .map((check, index) => {
      const correction = CORRECTION_TEXT[check.name] || check.detail;
      return `${index + 1}. ${check.name}: ${correction}`;
    })
    .join('\n');
}

const STRICT_READINESS_INSTRUCTIONS = [
  '## Final Activation Gate',
  '',
  'Production activation requires both the corrected vendor return and live canary evidence.',
  '',
  'Required evidence variable names and JSON keys for the identity proof are:',
  '',
  '```text',
  'VEYVIZ_VENDOR_KGF_CONTRACT_EVIDENCE -> liveCanaryEvidence.vendorKgfContract',
  'VEYVIZ_SERVICE_CLIENT_BOOTSTRAP_EVIDENCE -> liveCanaryEvidence.serviceClientBootstrap',
  'VEYVIZ_WRONG_TENANT_DENIAL_EVIDENCE -> liveCanaryEvidence.wrongTenantDenied',
  '```',
  '',
  'Preferred generated evidence-pack flow:',
  '',
  '```powershell',
  'pnpm run check:vendor-integration:prepare-evidence-pack -- `',
  '  --out artifacts/vendor-integration `',
  '  --run-id YYYYMMDD `',
  '  --vendor-return "C:\\path\\to\\corrected-vendor-return.md"',
  '',
  '$env:VEYVIZ_VENDOR_EVIDENCE_PACK_DIR = "artifacts/vendor-integration/vendor-integration-YYYYMMDD"',
  'pnpm run check:vendor-integration:strict-readiness',
  '```',
  '',
  'In that generated pack, fill `veyviz-vendor-corrected-return-template-v1.md`; folder-level strict readiness uses that file as the corrected vendor return.',
  '',
  'Equivalent explicit pack form:',
  '',
  '```powershell',
  'pnpm run check:vendor-integration:strict-readiness -- `',
  '  --evidence-pack artifacts/vendor-integration/vendor-integration-YYYYMMDD',
  '```',
  '',
  'File-by-file fallback:',
  '',
  '```powershell',
  'pnpm run check:vendor-integration:strict-readiness -- `',
  '  --vendor-return "C:\\path\\to\\corrected-vendor-return.md" `',
  '  --evidence-file artifacts/vendor-live-canary-evidence-YYYYMMDD.json',
  '```',
  '',
  '`live-canary` validates the evidence file. `strict-readiness --evidence-pack` validates the pack structure, corrected vendor return, and evidence file together.',
];

export function buildVendorReturnCorrectionReport(source, expectedOverrides = {}) {
  const expected = { ...DEFAULT_EXPECTED, ...expectedOverrides };
  const result = evaluateVendorReturnChecklist(source, expected);

  if (result.ok) {
    return [
      '# Veyviz Vendor Return Checklist Review',
      '',
      'VERDICT: ACCEPTED',
      '',
      'The returned checklist matches the current Veyviz production contract.',
      '',
      'This accepts the corrected contract values only.',
      'Live canary evidence is still required before production activation.',
      '',
      ...STRICT_READINESS_INSTRUCTIONS,
    ].join('\n');
  }

  return [
    '# Veyviz Vendor Return Checklist Review',
    '',
    'VERDICT: REJECTED',
    '',
    'The returned checklist cannot be used for production activation until the following items are corrected.',
    '',
    '## Failed Items',
    '',
    formatFailedChecks(result.failed),
    '',
    '## Required Current Values',
    '',
    `Tenant ID: ${expected.tenantId}`,
    `Browser/bootstrap host: ${expected.appBaseUrl}`,
    `Ingest/callback host: ${expected.ingestBaseUrl}`,
    `AI service base URL: ${expected.aiBaseUrl}`,
    `Watchlist webhook URL: ${expected.watchlistWebhookUrl}`,
    `Forensics callback URL: ${expected.forensicsCallbackUrl}`,
    `X-Veyviz-Tenant-Id: ${expected.tenantId}`,
    `Certificate SAN: urn:veyviz:service-client:${expected.tenantId}:<clientId>`,
    '',
    '## Topology Choice Required',
    '',
    'Choose exactly one topology delivery option and delete the unused option before returning the corrected checklist.',
    'Do not return both topology choices.',
    '',
    'Option A, topology push:',
    '',
    'Topology webhook URL: https://kgfaiservices.veyviz.com/api/topology/webhook',
    '',
    'Option B, no topology push:',
    '',
    'Topology mode: no-push. Vendor confirms topology push is not required and snapshot/delta pull will be used.',
    '',
    '## Evidence Required After Correction',
    '',
    '- Corrected checklist that passes `pnpm run check:vendor-return-checklist`.',
    '- Contract confirmation reference for the current tenant, app host, and ingest host.',
    '- Service-client bootstrap success with tenant-scoped SAN evidence.',
    '- Service-client SAN reference showing `urn:veyviz:service-client:kgf-studio:<clientId>`.',
    '- Wrong-tenant denial evidence with `401` or `403`.',
    '- Watchlist webhook receipt evidence.',
    '- Topology webhook receipt evidence, unless `no-push` is selected.',
    '- Alert email, alert WhatsApp, and report email delivery evidence.',
    '- Forensics processor callback evidence when forensics processor is enabled.',
    '',
    ...STRICT_READINESS_INSTRUCTIONS,
  ].join('\n');
}

function main() {
  const filePath = process.argv[2] || process.env.VEYVIZ_VENDOR_RETURN_CHECKLIST_FILE;
  if (!filePath) {
    console.error(
      'Usage: node tools/quality/vendor-return-correction-report.mjs <vendor-return-checklist.md>',
    );
    process.exit(2);
  }

  const source = readFileSync(filePath, 'utf8');
  const report = buildVendorReturnCorrectionReport(source);
  console.log(report);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
