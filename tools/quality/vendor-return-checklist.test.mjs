import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { evaluateVendorReturnChecklist } from './vendor-return-checklist.mjs';
import { buildVendorReturnCorrectionReport } from './vendor-return-correction-report.mjs';

const expected = {
  tenantId: 'kgf-studio',
  appBaseUrl: 'https://hub.veyviz.com',
  ingestBaseUrl: 'https://hubingest.veyviz.com',
  aiBaseUrl: 'https://kgfaiservices.veyviz.com',
  watchlistWebhookUrl: 'https://kgfaiservices.veyviz.com/api/watchlist/webhook',
  forensicsCallbackUrl:
    'https://hubingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results',
};

test('vendor return checklist rejects stale KGF tenant and host values', () => {
  const result = evaluateVendorReturnChecklist(
    `
    KGF tenant id is kgf.
    Product URL is https://kgf.veyviz.com.
    Forensics callbackUrl is https://kgf.veyviz.com/ingest-api/api/forensics/callbacks/search-results.
    Watchlist webhook is https://kgfaiservices.veyviz.com/api/watchlist/webhook.
    `,
    expected,
  );

  assert.equal(result.ok, false);
  assert.ok(result.failed.some((check) => check.name === 'tenant id uses current value'));
  assert.ok(result.failed.some((check) => check.name === 'stale KGF host is absent'));
  assert.ok(result.failed.some((check) => check.name === 'forensics callback uses ingest host'));
  assert.ok(result.failed.some((check) => check.name === 'topology endpoint decision supplied'));
});

test('vendor return checklist accepts corrected current contract values', () => {
  const result = evaluateVendorReturnChecklist(
    `
    Tenant ID: kgf-studio
    Browser/bootstrap host: https://hub.veyviz.com
    Ingest/callback host: https://hubingest.veyviz.com
    AI base URL: https://kgfaiservices.veyviz.com
    Watchlist webhook URL: https://kgfaiservices.veyviz.com/api/watchlist/webhook
    Topology mode: no-push. Vendor confirms topology push is not required and snapshot/delta pull will be used.
    Forensics callback URL: https://hubingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results
    X-Veyviz-Tenant-Id: kgf-studio
    Certificate SAN: urn:veyviz:service-client:kgf-studio:kgf-studio-ai-service
    Contract confirmation reference: vendor-ticket-kgf-contract-1
    Service-client bootstrap success reference: bootstrap-log-kgf-1
    Service-client SAN reference: san-log-kgf-1
    Wrong-tenant denial reference: denial-log-403-kgf-1
    Watchlist webhook receipt reference: watchlist-event-kgf-1
    Topology webhook receipt reference, or no-push decision reference: topology-no-push-ticket-kgf-1
    `,
    expected,
  );

  assert.equal(result.ok, true);
  assert.equal(result.failed.length, 0);
});

test('vendor return checklist ignores evidence variable names that contain KGF', () => {
  const result = evaluateVendorReturnChecklist(
    `
    Tenant ID: kgf-studio
    Browser/bootstrap host: https://hub.veyviz.com
    Ingest/callback host: https://hubingest.veyviz.com
    AI base URL: https://kgfaiservices.veyviz.com
    Watchlist webhook URL: https://kgfaiservices.veyviz.com/api/watchlist/webhook
    Topology mode: no-push. Vendor confirms topology push is not required and snapshot/delta pull will be used.
    Forensics callback URL: https://hubingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results
    X-Veyviz-Tenant-Id: kgf-studio
    Certificate SAN: urn:veyviz:service-client:kgf-studio:kgf-studio-ai-service
    Evidence mapping: VEYVIZ_VENDOR_KGF_CONTRACT_EVIDENCE -> liveCanaryEvidence.vendorKgfContract
    Contract confirmation reference: vendor-ticket-kgf-contract-1
    Service-client bootstrap success reference: bootstrap-log-kgf-1
    Service-client SAN reference: san-log-kgf-1
    Wrong-tenant denial reference: denial-log-403-kgf-1
    Watchlist webhook receipt reference: watchlist-event-kgf-1
    Topology webhook receipt reference, or no-push decision reference: topology-no-push-ticket-kgf-1
    `,
    expected,
  );

  assert.equal(result.ok, true);
  assert.equal(result.failed.length, 0);
});

test('vendor return checklist accepts explicit topology webhook endpoint', () => {
  const result = evaluateVendorReturnChecklist(
    `
    Tenant ID: kgf-studio
    Browser/bootstrap host: https://hub.veyviz.com
    Ingest/callback host: https://hubingest.veyviz.com
    AI base URL: https://kgfaiservices.veyviz.com
    Watchlist webhook URL: https://kgfaiservices.veyviz.com/api/watchlist/webhook
    Topology webhook URL: https://kgfaiservices.veyviz.com/api/topology/webhook
    Forensics callback URL: https://hubingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results
    X-Veyviz-Tenant-Id: kgf-studio
    Certificate SAN: urn:veyviz:service-client:kgf-studio:kgf-studio-ai-service
    Contract confirmation reference: vendor-ticket-kgf-contract-1
    Service-client bootstrap success reference: bootstrap-log-kgf-1
    Service-client SAN reference: san-log-kgf-1
    Wrong-tenant denial reference: denial-log-403-kgf-1
    Watchlist webhook receipt reference: watchlist-event-kgf-1
    Topology webhook receipt reference, or no-push decision reference: topology-webhook-event-kgf-1
    `,
    expected,
  );

  assert.equal(result.ok, true);
  assert.equal(result.failed.length, 0);
});

test('vendor return checklist rejects ambiguous topology push and no-push choices', () => {
  const result = evaluateVendorReturnChecklist(
    `
    Tenant ID: kgf-studio
    Browser/bootstrap host: https://hub.veyviz.com
    Ingest/callback host: https://hubingest.veyviz.com
    AI base URL: https://kgfaiservices.veyviz.com
    Watchlist webhook URL: https://kgfaiservices.veyviz.com/api/watchlist/webhook
    Topology webhook URL: https://kgfaiservices.veyviz.com/api/topology/webhook
    Topology mode: no-push. Vendor confirms topology push is not required and snapshot/delta pull will be used.
    Forensics callback URL: https://hubingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results
    X-Veyviz-Tenant-Id: kgf-studio
    Certificate SAN: urn:veyviz:service-client:kgf-studio:kgf-studio-ai-service
    Contract confirmation reference: vendor-ticket-kgf-contract-1
    Service-client bootstrap success reference: bootstrap-log-kgf-1
    Service-client SAN reference: san-log-kgf-1
    Wrong-tenant denial reference: denial-log-403-kgf-1
    Watchlist webhook receipt reference: watchlist-event-kgf-1
    Topology webhook receipt reference, or no-push decision reference: topology-ambiguous-log-kgf-1
    `,
    expected,
  );

  assert.equal(result.ok, false);
  assert.ok(result.failed.some((check) => check.name === 'topology endpoint decision supplied'));
});

test('vendor return checklist rejects blank placeholder and raw evidence references', () => {
  const result = evaluateVendorReturnChecklist(
    `
    Tenant ID: kgf-studio
    Browser/bootstrap host: https://hub.veyviz.com
    Ingest/callback host: https://hubingest.veyviz.com
    AI base URL: https://kgfaiservices.veyviz.com
    Watchlist webhook URL: https://kgfaiservices.veyviz.com/api/watchlist/webhook
    Topology mode: no-push. Vendor confirms topology push is not required and snapshot/delta pull will be used.
    Forensics callback URL: https://hubingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results
    X-Veyviz-Tenant-Id: kgf-studio
    Certificate SAN: urn:veyviz:service-client:kgf-studio:kgf-studio-ai-service
    Contract confirmation reference: <vendor contract ticket>
    Service-client bootstrap success reference: TODO
    Service-client SAN reference: {"san":"urn:veyviz:service-client:kgf-studio:kgf-studio-ai-service"}
    Wrong-tenant denial reference:
    Watchlist webhook receipt reference: watchlist-event-kgf-1
    Topology webhook receipt reference, or no-push decision reference: topology-no-push-ticket-kgf-1
    `,
    expected,
  );

  assert.equal(result.ok, false);
  assert.ok(
    result.failed.some((check) => check.name === 'contract confirmation reference supplied'),
  );
  assert.ok(
    result.failed.some((check) => check.name === 'service-client bootstrap reference supplied'),
  );
  assert.ok(result.failed.some((check) => check.name === 'service-client SAN reference supplied'));
  assert.ok(result.failed.some((check) => check.name === 'wrong-tenant denial reference supplied'));
});

test('published vendor return checklist carries current KGF production contract instructions', () => {
  const checklist = readFileSync(
    'docs/vendor/veyviz-vendor-service-client-return-checklist-v1.md',
    'utf8',
  );

  assert.match(checklist, /Tenant ID\s+\|\s+`kgf-studio`/);
  assert.match(checklist, /Browser\/bootstrap host\s+\|\s+`https:\/\/hub\.veyviz\.com`/);
  assert.match(checklist, /Ingest\/callback host\s+\|\s+`https:\/\/hubingest\.veyviz\.com`/);
  assert.match(
    checklist,
    /Forensics callback URL\s+\|\s+`https:\/\/hubingest\.veyviz\.com\/ingest-api\/api\/forensics\/callbacks\/search-results`/,
  );
  assert.match(checklist, /Topology sync decision must be one of these two options/);
  assert.match(
    checklist,
    /Topology webhook URL: https:\/\/kgfaiservices\.veyviz\.com\/api\/topology\/webhook/,
  );
  assert.match(checklist, /Topology mode: no-push/);
  assert.match(checklist, /VEYVIZ_VENDOR_KGF_CONTRACT_EVIDENCE/);
  assert.match(checklist, /VEYVIZ_SERVICE_CLIENT_BOOTSTRAP_EVIDENCE/);
  assert.match(checklist, /VEYVIZ_WRONG_TENANT_DENIAL_EVIDENCE/);
  assert.match(checklist, /liveCanaryEvidence\.vendorKgfContract/);
  assert.match(checklist, /liveCanaryEvidence\.serviceClientBootstrap/);
  assert.match(checklist, /liveCanaryEvidence\.wrongTenantDenied/);
});

test('published vendor return checklist carries authoritative camera identity examples', () => {
  const checklist = readFileSync(
    'docs/vendor/veyviz-vendor-service-client-return-checklist-v1.md',
    'utf8',
  );

  assert.match(checklist, /camera\.id = topology\.cameras\[\]\.id/);
  assert.match(checklist, /`floor\.id` equals the same topology camera `agentId`/);
  assert.match(checklist, /camera\.id=full-screen-cinemas-ground-cam-03/);
  assert.match(checklist, /camera\.id=cam-03` with `floor\.id=full-screen-cinemas-ground/);
  assert.match(checklist, /camera\.id=pukalakkatt-builders-edappally-stairs-cam-01/);
  assert.match(checklist, /camera\.id=cam-01` with `floor\.id=pukalakkatt-builders-edappally/);
  assert.match(checklist, /Must include `tenant_id`, `agent_id`, and `camera_id`/);
  assert.match(
    checklist,
    /Must include `registryId`, `cameraId`, `calibrationVersion`, and relevant `geometryId`\/`ruleId`/,
  );
  assert.match(checklist, /omitted person id is unlinked alert evidence only/);
});

// The correction packet is a DATED record of what was sent to the AI team on 2026-06-26, and
// tools/repo/check-hostname-rename.mjs exempts docs/vendor/** from the edge-hostname rename for
// exactly that reason: rewriting a record of what actually went out falsifies it. So this test
// asserts the hostnames the packet CARRIES, which are the pre-rename ones. Do not "modernise"
// them - that would be asserting a document we never sent.
test('AI-team correction packet carries the KGF contract instructions that were sent', () => {
  const correctionPacket = readFileSync(
    'docs/vendor/ai-owned-api-team-required-corrections-2026-06-26.md',
    'utf8',
  );

  assert.match(correctionPacket, /Tenant ID: kgf-studio/);
  assert.match(correctionPacket, /Browser\/bootstrap host: https:\/\/app\.veyviz\.com/);
  assert.match(correctionPacket, /Ingest\/callback host: https:\/\/ingest\.veyviz\.com/);
  assert.match(
    correctionPacket,
    /Forensics callback URL: https:\/\/ingest\.veyviz\.com\/ingest-api\/api\/forensics\/callbacks\/search-results/,
  );
  assert.match(
    correctionPacket,
    /Service-client certificate SAN: urn:veyviz:service-client:kgf-studio:<clientId>/,
  );
  assert.match(
    correctionPacket,
    /Topology webhook URL: https:\/\/kgfaiservices\.veyviz\.com\/api\/topology\/webhook/,
  );
  assert.match(correctionPacket, /Topology mode: no-push/);
  assert.match(correctionPacket, /instruction artifact/i);
  assert.match(correctionPacket, /not a completed vendor return/i);
  assert.match(correctionPacket, /choose exactly one topology/i);
  assert.match(correctionPacket, /delete the unused option/i);
  assert.match(correctionPacket, /Do not return both topology choices/);
  assert.match(correctionPacket, /VERDICT: ACCEPTED/);
  assert.match(
    correctionPacket,
    /Live canary evidence is still required before production activation/,
  );
  assert.match(correctionPacket, /check:vendor-integration:strict-readiness/);
  assert.match(correctionPacket, /check:vendor-integration:prepare-evidence-pack/);
  assert.match(correctionPacket, /veyviz-vendor-corrected-return-template-v1\.md/);
  assert.match(
    correctionPacket,
    /Folder-level strict readiness uses that file as the corrected vendor return/,
  );
  assert.match(correctionPacket, /--evidence-pack/);
  assert.match(correctionPacket, /VEYVIZ_VENDOR_EVIDENCE_PACK_DIR/);
  assert.match(correctionPacket, /VEYVIZ_VENDOR_RETURN_FILE/);
  assert.match(correctionPacket, /VEYVIZ_VENDOR_CANARY_EVIDENCE_FILE/);
  assert.match(correctionPacket, /VEYVIZ_VENDOR_KGF_CONTRACT_EVIDENCE/);
  assert.match(correctionPacket, /VEYVIZ_SERVICE_CLIENT_BOOTSTRAP_EVIDENCE/);
  assert.match(correctionPacket, /VEYVIZ_WRONG_TENANT_DENIAL_EVIDENCE/);
  assert.match(correctionPacket, /serviceClientBootstrap/);
  assert.match(correctionPacket, /wrongTenantDenied/);
});

test('fillable corrected vendor return template does not pass until vendor chooses topology mode', () => {
  const correctedTemplate = readFileSync(
    'docs/vendor/veyviz-vendor-corrected-return-template-v1.md',
    'utf8',
  );

  const result = evaluateVendorReturnChecklist(correctedTemplate, expected);

  assert.equal(result.ok, false);
  assert.ok(result.failed.some((check) => check.name === 'topology endpoint decision supplied'));
  assert.match(correctedTemplate, /Do not include raw secrets/);
  assert.match(correctedTemplate, /Choose exactly one topology delivery option/);
  assert.match(correctedTemplate, /The first six references below are mandatory/);
  assert.match(correctedTemplate, /do not use placeholders/i);
  assert.match(correctedTemplate, /VEYVIZ_VENDOR_KGF_CONTRACT_EVIDENCE/);
  assert.match(correctedTemplate, /VEYVIZ_SERVICE_CLIENT_BOOTSTRAP_EVIDENCE/);
  assert.match(correctedTemplate, /VEYVIZ_WRONG_TENANT_DENIAL_EVIDENCE/);
  assert.match(correctedTemplate, /VEYVIZ_TOPOLOGY_WEBHOOK_ENDPOINT_DECISION_EVIDENCE/);
  assert.match(correctedTemplate, /VEYVIZ_WATCHLIST_WEBHOOK_CANARY_EVIDENCE/);
  assert.match(correctedTemplate, /VEYVIZ_ALERT_EMAIL_CANARY_EVIDENCE/);
  assert.match(correctedTemplate, /VEYVIZ_ALERT_WHATSAPP_CANARY_EVIDENCE/);
  assert.match(correctedTemplate, /VEYVIZ_REPORT_EMAIL_CANARY_EVIDENCE/);
  assert.match(correctedTemplate, /VEYVIZ_FORENSICS_PROCESSOR_CANARY_EVIDENCE/);
  assert.match(correctedTemplate, /liveCanaryEvidence\.vendorKgfContract/);
  assert.match(correctedTemplate, /liveCanaryEvidence\.serviceClientBootstrap/);
  assert.match(correctedTemplate, /liveCanaryEvidence\.wrongTenantDenied/);
  assert.match(correctedTemplate, /liveCanaryEvidence\.topologyEndpointDecision/);
  assert.match(correctedTemplate, /liveCanaryEvidence\.watchlistWebhook/);
  assert.match(correctedTemplate, /liveCanaryEvidence\.alertEmail/);
  assert.match(correctedTemplate, /liveCanaryEvidence\.alertWhatsApp/);
  assert.match(correctedTemplate, /liveCanaryEvidence\.reportEmail/);
  assert.match(correctedTemplate, /liveCanaryEvidence\.forensicsProcessor/);
  assert.match(correctedTemplate, /camera\.id = topology\.cameras\[\]\.id/);
  assert.match(correctedTemplate, /full-screen-cinemas-ground-cam-03/);
  assert.match(correctedTemplate, /pukalakkatt-builders-edappally-stairs-cam-01/);
  assert.match(correctedTemplate, /tenant_id, agent_id, and camera_id are present/);
  assert.match(correctedTemplate, /registryId, cameraId, calibrationVersion/);
});

test('vendor return correction report converts failed checks into send-back instructions', () => {
  const report = buildVendorReturnCorrectionReport(
    `
    KGF tenant id is kgf.
    Product URL is https://kgf.veyviz.com.
    Watchlist webhook is https://kgfaiservices.veyviz.com/api/watchlist/webhook.
    `,
    expected,
  );

  assert.match(report, /VERDICT: REJECTED/);
  assert.match(report, /Tenant ID: kgf-studio/);
  assert.match(report, /Browser\/bootstrap host: https:\/\/hub\.veyviz\.com/);
  assert.match(report, /Ingest\/callback host: https:\/\/hubingest\.veyviz\.com/);
  assert.match(
    report,
    /Forensics callback URL: https:\/\/hubingest\.veyviz\.com\/ingest-api\/api\/forensics\/callbacks\/search-results/,
  );
  assert.match(
    report,
    /Topology webhook URL: https:\/\/kgfaiservices\.veyviz\.com\/api\/topology\/webhook/,
  );
  assert.match(report, /Topology mode: no-push/);
  assert.match(report, /Choose exactly one topology delivery option and delete the unused option/);
  assert.match(report, /Do not return both topology choices/);
  assert.match(report, /Certificate SAN: urn:veyviz:service-client:kgf-studio:<clientId>/);
  assert.match(report, /Service-client bootstrap success with tenant-scoped SAN evidence/);
  assert.match(report, /Contract confirmation reference: <ticket\/log URL>/);
  assert.match(report, /Service-client bootstrap success reference: <ticket\/log URL>/);
  assert.match(report, /Service-client SAN reference: <ticket\/log URL>/);
  assert.match(report, /Wrong-tenant denial reference: <ticket\/log URL>/);
  assert.match(report, /Watchlist webhook receipt reference: <ticket\/log URL>/);
  assert.match(
    report,
    /Topology webhook receipt reference, or no-push decision reference: <ticket\/log URL>/,
  );
  assert.match(report, /current tenant, app host, and ingest host/);
  assert.match(
    report,
    /Service-client SAN reference showing `urn:veyviz:service-client:kgf-studio:<clientId>`/,
  );
  assert.match(report, /Wrong-tenant denial evidence with `401` or `403`/);
  assert.match(report, /check:vendor-integration:strict-readiness/);
  assert.match(report, /check:vendor-integration:prepare-evidence-pack/);
  assert.match(report, /veyviz-vendor-corrected-return-template-v1\.md/);
  assert.match(
    report,
    /folder-level strict readiness uses that file as the corrected vendor return/i,
  );
  assert.match(report, /--evidence-pack/);
  assert.match(report, /VEYVIZ_VENDOR_EVIDENCE_PACK_DIR/);
  assert.match(report, /VEYVIZ_VENDOR_KGF_CONTRACT_EVIDENCE/);
  assert.match(report, /VEYVIZ_SERVICE_CLIENT_BOOTSTRAP_EVIDENCE/);
  assert.match(report, /VEYVIZ_WRONG_TENANT_DENIAL_EVIDENCE/);
  assert.match(report, /serviceClientBootstrap/);
  assert.match(report, /wrongTenantDenied/);
  assert.match(report, /--vendor-return/);
  assert.match(report, /--evidence-file/);
  assert.doesNotMatch(report, /FORENSICS_SERVICE_AUTH_TOKEN|WATCHLIST_WEBHOOK_SIGNING_SECRET/);
});

test('vendor return correction report accepts fully corrected evidence', () => {
  const report = buildVendorReturnCorrectionReport(
    `
    Tenant ID: kgf-studio
    Browser/bootstrap host: https://hub.veyviz.com
    Ingest/callback host: https://hubingest.veyviz.com
    AI base URL: https://kgfaiservices.veyviz.com
    Watchlist webhook URL: https://kgfaiservices.veyviz.com/api/watchlist/webhook
    Topology mode: no-push. Vendor confirms topology push is not required and snapshot/delta pull will be used.
    Forensics callback URL: https://hubingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results
    X-Veyviz-Tenant-Id: kgf-studio
    Certificate SAN: urn:veyviz:service-client:kgf-studio:kgf-studio-ai-service
    Contract confirmation reference: vendor-ticket-kgf-contract-1
    Service-client bootstrap success reference: bootstrap-log-kgf-1
    Service-client SAN reference: san-log-kgf-1
    Wrong-tenant denial reference: denial-log-403-kgf-1
    Watchlist webhook receipt reference: watchlist-event-kgf-1
    Topology webhook receipt reference, or no-push decision reference: topology-no-push-ticket-kgf-1
    `,
    expected,
  );

  assert.match(report, /VERDICT: ACCEPTED/);
  assert.match(report, /The returned checklist matches the current Veyviz production contract/);
  assert.match(report, /This accepts the corrected contract values only/);
  assert.match(report, /Live canary evidence is still required before production activation/);
  assert.match(report, /check:vendor-integration:strict-readiness/);
  assert.match(report, /--evidence-pack/);
});

test('package exposes vendor return correction report command', () => {
  const packageJson = JSON.parse(readFileSync('package.json', 'utf8'));

  assert.equal(
    packageJson.scripts['check:vendor-return-correction-report'],
    'node tools/quality/vendor-return-correction-report.mjs',
  );
});
