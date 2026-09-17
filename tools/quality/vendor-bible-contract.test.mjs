import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const biblePath = 'docs/vendor/veyviz-service-client-vendor-integration-bible-v1.md';
const bible = readFileSync(biblePath, 'utf8');
const ingestSpec = readFileSync('docs/external-service-ingest-spec.md', 'utf8');
const recoveryHandoff = readFileSync('docs/vendor/veyviz-ai-service-recovery-handoff.md', 'utf8');
const returnChecklist = readFileSync(
  'docs/vendor/veyviz-vendor-service-client-return-checklist-v1.md',
  'utf8',
);

test('vendor bible names the Settings UI and Helm allowlist contract', () => {
  assert.match(bible, /Settings > Service-clients/);
  assert.match(bible, /integration-sync-allowed-webhook-base-urls/);
  assert.match(bible, /watchlist-sync-allowed-webhook-base-urls/);
  assert.match(bible, /topology-sync-allowed-webhook-base-urls/);
});

test('vendor bible explains webhooks, callbacks, Redis, and live feed boundaries', () => {
  assert.match(bible, /Webhook Push Delivery/i);
  assert.match(bible, /Forensics Processor Callbacks/i);
  assert.match(bible, /Redis is not a standard vendor interface/);
  assert.match(bible, /Hub-issued short-lived read ticket/);
  assert.match(bible, /X-Veyviz-Tenant-Id/);
  assert.match(bible, /tenantId` in the body/);
});

test('vendor bible documents Settings sync routes and payload fields', () => {
  assert.match(bible, /Settings > Service-clients > <clientId> > Watchlist sync/);
  assert.match(bible, /\/web-api\/service-clients\/:clientId\/watchlist-sync/);
  assert.match(bible, /\/web-api\/service-clients\/:clientId\/topology-sync/);
  assert.match(bible, /\/api\/service-clients\/:clientId\/watchlist-sync/);
  assert.match(bible, /\/api\/service-clients\/:clientId\/topology-sync/);
  for (const field of [
    'enabled',
    'webhookUrl',
    'signingSecret',
    'signingSecretRef',
    'clearSigningSecret',
    'subscribedEvents',
    'replayWindowSeconds',
  ]) {
    assert.match(bible, new RegExp(field));
  }
  assert.match(bible, /watchlist\.person\.upsert/);
  assert.match(bible, /watchlist\.person\.delete/);
  assert.match(bible, /topology\.camera\.upsert/);
  assert.match(bible, /topology\.camera\.delete/);
  assert.match(bible, /snapshot plus delta recovery/i);
});

test('vendor bible documents topology push and no-push production proof modes', () => {
  assert.match(bible, /Production Proof Mode/);
  assert.match(bible, /VEYVIZ_TOPOLOGY_WEBHOOK_MODE=push/);
  assert.match(bible, /VEYVIZ_TOPOLOGY_WEBHOOK_MODE=no-push/);
  assert.match(bible, /VEYVIZ_TOPOLOGY_WEBHOOK_ENDPOINT_DECISION_EVIDENCE/);
  assert.match(bible, /VEYVIZ_TOPOLOGY_WEBHOOK_CANARY_EVIDENCE/);
  assert.match(bible, /snapshot\/delta APIs/);
  assert.match(bible, /check:vendor-integration:mock-canary/);
  assert.match(bible, /check:vendor-integration:webhook-delivery-mock-canary/);
  assert.match(bible, /check:vendor-integration:live-canary/);
  assert.match(bible, /check:vendor-integration:strict-readiness/);
  assert.match(bible, /VEYVIZ_VENDOR_RETURN_FILE/);
  assert.match(bible, /VEYVIZ_VENDOR_CANARY_EVIDENCE_FILE/);
  assert.match(bible, /VEYVIZ_VENDOR_EVIDENCE_PACK_DIR/);
  assert.match(bible, /veyviz-vendor-corrected-return-template-v1\.md/);
  assert.match(
    bible,
    /Folder-level strict readiness uses that file as the corrected vendor return/,
  );
  assert.match(bible, /VEYVIZ_VENDOR_KGF_CONTRACT_EVIDENCE/);
  assert.match(bible, /VEYVIZ_SERVICE_CLIENT_BOOTSTRAP_EVIDENCE/);
  assert.match(bible, /VEYVIZ_WRONG_TENANT_DENIAL_EVIDENCE/);
  assert.match(bible, /VEYVIZ_TOPOLOGY_WEBHOOK_ENDPOINT_DECISION_EVIDENCE/);
  assert.match(bible, /VEYVIZ_WATCHLIST_WEBHOOK_CANARY_EVIDENCE/);
  assert.match(bible, /VEYVIZ_ALERT_EMAIL_CANARY_EVIDENCE/);
  assert.match(bible, /VEYVIZ_ALERT_WHATSAPP_CANARY_EVIDENCE/);
  assert.match(bible, /VEYVIZ_REPORT_EMAIL_CANARY_EVIDENCE/);
  assert.match(bible, /VEYVIZ_FORENSICS_PROCESSOR_CANARY_EVIDENCE/);
  assert.match(bible, /liveCanaryEvidence\.vendorKgfContract/);
  assert.match(bible, /liveCanaryEvidence\.serviceClientBootstrap/);
  assert.match(bible, /liveCanaryEvidence\.wrongTenantDenied/);
  assert.match(bible, /liveCanaryEvidence\.topologyEndpointDecision/);
  assert.match(bible, /liveCanaryEvidence\.watchlistWebhook/);
  assert.match(bible, /liveCanaryEvidence\.alertEmail/);
  assert.match(bible, /liveCanaryEvidence\.alertWhatsApp/);
  assert.match(bible, /liveCanaryEvidence\.reportEmail/);
  assert.match(bible, /liveCanaryEvidence\.forensicsProcessor/);
  assert.match(bible, /final release gate/);
  assert.match(bible, /FORENSICS_PROCESSOR_ENABLED=false/);
});

test('vendor bible documents opt-in live webhook canary execution', () => {
  assert.match(bible, /check:vendor-integration:webhook-live-canary/);
  assert.match(bible, /VEYVIZ_VENDOR_WEBHOOK_SIGNING_SECRET/);
  assert.match(bible, /--topology-mode push/);
  assert.match(bible, /--topology-mode no-push/);
  assert.match(bible, /intentionally calls the vendor/i);
  assert.match(bible, /not part of the default readiness suite/i);
  assert.match(bible, /vendor-live-canary-evidence\.json/);
});

test('vendor bible distinguishes forensics callbacks from sync webhooks', () => {
  assert.match(bible, /forensics_callbacks/);
  assert.match(bible, /\/ingest-api\/api\/forensics\/webhook/);
  assert.match(bible, /\/ingest-api\/api\/forensics\/callbacks\/search-results/);
  assert.match(bible, /FORENSICS_CALLBACK_CLIENT_ID/);
  assert.match(bible, /pending-forensics-processor/);
  assert.match(bible, /exact service-client id/);
  assert.match(bible, /FORENSICS_PROCESSOR_BASE_URL/);
  assert.match(bible, /FORENSICS_ALLOWED_PROCESSOR_BASE_URLS/);
  assert.match(bible, /FORENSICS_PROCESSOR_CALLBACK_BASE_URL/);
  assert.match(bible, /forensics-processor-base-url/);
  assert.match(bible, /Forensics processor URLs are controlled by Veyviz deployment configuration/);
  assert.match(bible, /check:vendor-integration:forensics-mock-canary/);
  assert.match(bible, /forensics processor request and callback contract/);
});

test('vendor bible documents alert notification and report recipient boundaries', () => {
  assert.match(bible, /\/api\/alerts\/notification-routing/);
  assert.match(bible, /channel": "email/);
  assert.match(bible, /channel": "whatsapp/);
  assert.match(bible, /Vendors do not choose email or WhatsApp recipients/);
  assert.match(bible, /\/api\/reports\/recipients/);
  assert.match(bible, /report\.recipients\.configure/);
  assert.match(bible, /There is no global recipient fallback/);
  assert.match(bible, /check:vendor-integration:provider-mock-canary/);
  assert.match(bible, /check:vendor-integration:provider-live-canary/);
  assert.match(bible, /provider delivery envelope contract/);
  assert.match(bible, /alertEmailRecipientsEnv/);
  assert.match(
    bible,
    /POST https:\/\/hubingest\.veyviz\.com\/ingest-api\/api\/media\/alerts\/upload-url/,
  );
  assert.match(bible, /VEYVIZ_ALERT_EMAIL_CANARY_EVIDENCE/);
  assert.match(bible, /VEYVIZ_ALERT_WHATSAPP_CANARY_EVIDENCE/);
  assert.match(bible, /VEYVIZ_REPORT_EMAIL_CANARY_EVIDENCE/);
  assert.match(
    bible,
    /provider logs prove the outside provider actually accepted and delivered it/,
  );
  assert.match(bible, /Do not use `service-client-ca\.pem` as the HTTPS server trust bundle/);
  assert.match(bible, /serverCaFile/);
  assert.match(bible, /registryCameraId/);
  assert.match(bible, /<floorId>-<cameraId>/);
});

test('vendor bible documents operator SMTP and Twilio setup', () => {
  for (const key of [
    'alerts-email-enabled',
    'alerts-twilio-enabled',
    'alerts-smtp-user',
    'alerts-twilio-account-sid',
    'alerts-twilio-whatsapp-from',
    'report-email-enabled',
    'TWILIO_AUTH_TOKEN_FILE',
    'SMTP_PASSWORD_FILE',
    'SMTP_USER_FILE',
    'SMTP_PASS_FILE',
  ]) {
    assert.match(bible, new RegExp(key));
  }
  assert.match(bible, /Terraform-managed Secret Manager versions/);
});

test('vendor bible documents Redis publisher separation', () => {
  assert.match(bible, /\/settings\/redis-publishers/);
  assert.match(bible, /Redis TLS/);
  assert.match(bible, /ACL username and password/);
  assert.match(bible, /Service-client mTLS certificates are not Redis credentials/);
  assert.match(bible, /Do not use `service-client-ca\.pem` for Redis/);
});

test('vendor bible documents tenant-scoped service-client behavior', () => {
  assert.match(bible, /urn:veyviz:service-client:<tenantId>:<clientId>/);
  assert.match(bible, /urn:veyviz:service-client:kgf-studio:<clientId>/);
  assert.match(bible, /urn:veyviz:device:<tenantId>:<deviceId>/);
  assert.match(bible, /Wrong-tenant camera ID is requested/);
  assert.match(bible, /Wrong-tenant denial/);
  assert.match(bible, /received `401` or `403`/);
  assert.match(bible, /tenant comes from the certificate and authenticated session/);
  assert.match(bible, /Same `clientId` tested under two tenants remains isolated/);
});

test('vendor bible pins current KGF tenant and callback values', () => {
  assert.match(bible, /Veyviz tenant ID\s+\|\s+`kgf-studio`/);
  assert.match(bible, /Approved AI service base URL\s+\|\s+`https:\/\/kgfaiservices\.veyviz\.com`/);
  assert.match(
    bible,
    /Veyviz forensics callback URL sent to AI\s+\|\s+`https:\/\/hubingest\.veyviz\.com\/ingest-api\/api\/forensics\/callbacks\/search-results`/,
  );
  assert.match(bible, /`kgf` and `https:\/\/kgf\.veyviz\.com` are not valid values/);
  assert.match(bible, /X-Veyviz-Tenant-Id: kgf-studio/);
});

test('vendor bible documents checklist validation and correction report workflow', () => {
  assert.match(bible, /check:vendor-return-checklist/);
  assert.match(bible, /check:vendor-return-correction-report/);
  assert.match(bible, /VERDICT: REJECTED/);
  assert.match(bible, /safe correction report/);
});

test('vendor bible separates instruction artifacts from accepted vendor returns', () => {
  assert.match(bible, /instruction artifact/i);
  assert.match(bible, /not a completed vendor return/i);
  assert.match(bible, /choose exactly one topology/i);
  assert.match(bible, /delete the unused option/i);
  assert.match(bible, /Do not return both topology choices/);
  assert.match(bible, /VERDICT: ACCEPTED/);
  assert.match(bible, /Live canary evidence is still required before production activation/);
});

test('vendor docs pin Watchlist match identity and private media rules', () => {
  for (const doc of [bible, ingestSpec, recoveryHandoff]) {
    assert.match(doc, /watchlist_match/);
    assert.match(doc, /watchlistPersonId/);
    assert.match(doc, /matchedPersonId/);
    assert.match(doc, /same tenant/i);
    assert.match(doc, /authenticated .*media proxy/i);
  }

  assert.match(
    bible,
    /Clicking a Watchlist person opens the person evidence view with all match entries/,
  );
  assert.match(ingestSpec, /Do not rely on this fallback as the production contract/);
  assert.match(recoveryHandoff, /Plain English: Watchlist sync gives AI the person id/);
  assert.match(returnChecklist, /Watchlist match proof, if applicable/);
  assert.match(returnChecklist, /explicit Watchlist person id field/);

  for (const doc of [bible, ingestSpec, recoveryHandoff]) {
    assert.doesNotMatch(doc, /Veyviz creates fresh signed read URL/);
    assert.doesNotMatch(doc, /signed read URLs for authorized dashboard/i);
    assert.doesNotMatch(doc, /signed-or-approved-snapshot-url/);
  }
});

test('vendor docs make camera identity and stream payload contract authoritative', () => {
  for (const doc of [bible, ingestSpec]) {
    assert.match(doc, /preferred `camera\.id` is `topology\.cameras\[\]\.id`/i);
    assert.match(
      doc,
      /short `camera\.id`\/`cameraId` fallback is accepted only when `floor\.id` equals `agentId`/i,
    );
    assert.match(doc, /wrong-tenant camera ids are denied/i);
    assert.match(
      doc,
      /Stream and analytics payloads must include `tenant_id`, `agent_id`, and `camera_id`/i,
    );
    assert.match(
      doc,
      /Calibration readiness and AI-rule measurement events must include `tenantId`, `siteId`, `agentId`, `registryId`, `cameraId`, `calibrationVersion`, and the relevant `geometryId`\/`ruleId` identifiers/i,
    );
    assert.match(
      doc,
      /`agentId` must equal (?:the selected topology camera's|that camera's topology) agent\/floor id/i,
    );
    assert.match(
      doc,
      /If a `watchlist_match` omits a stable Watchlist person id, Veyviz treats the alert only as unlinked evidence and does not create or count a Watchlist person match/i,
    );
    assert.match(doc, /full-screen-cinemas-ground-cam-03/);
    assert.match(doc, /pukalakkatt-builders-edappally-stairs-cam-01/);
  }
});
