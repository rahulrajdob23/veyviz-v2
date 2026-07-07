import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const planPath = 'docs/operations/vevyiz-tenants-vendor-production-readiness-plan.md';
const plan = readFileSync(planPath, 'utf8');

test('production vendor readiness plan keeps allowlist and Settings configuration explicit', () => {
  assert.match(plan, /https:\/\/kgfaiservices\.veyviz\.com/);
  assert.match(plan, /Settings > Service-clients/);
  assert.match(plan, /\/settings\/service-clients/);
  assert.match(plan, /\/settings\/redis-publishers/);
  assert.match(plan, /watchlist-sync-allowed-webhook-base-urls/);
  assert.match(plan, /topology-sync-allowed-webhook-base-urls/);
  assert.match(plan, /integration-sync-allowed-webhook-base-urls/);
});

test('production vendor readiness plan prevents secret leakage and requires Terraform secret path', () => {
  assert.match(plan, /must never be committed to Git/);
  assert.match(plan, /rotated before production use/);
  assert.match(plan, /runtime_secret_value_overrides/);
  assert.match(plan, /run-terraform-vevyiz-tenants-provider-secrets\.ps1/);
  assert.match(plan, /SMTP_PASSWORD_FILE/);
  assert.match(plan, /TWILIO_AUTH_TOKEN_FILE/);
  assert.match(plan, /SMTP_PASS_FILE/);
});

test('production vendor readiness plan separates sync webhooks from forensics processor callbacks', () => {
  assert.match(plan, /Sync webhook:/);
  assert.match(plan, /Processor endpoint:/);
  assert.match(plan, /FORENSICS_PROCESSOR_BASE_URL/);
  assert.match(plan, /FORENSICS_ALLOWED_PROCESSOR_BASE_URLS/);
  assert.match(plan, /FORENSICS_ALLOWED_SOURCE_HOSTS/);
  assert.match(plan, /FORENSICS_PROCESSOR_CALLBACK_BASE_URL/);
  assert.match(plan, /FORENSICS_CALLBACK_CLIENT_ID/);
  assert.match(plan, /pending-forensics-processor/);
  assert.match(plan, /real registered service-client id/);
  assert.match(plan, /FORENSICS_PROCESSOR_BEARER_TOKEN or FORENSICS_PROCESSOR_BEARER_TOKEN_FILE/);
  assert.match(plan, /Secret-backed processor bearer token source/);
  assert.match(plan, /\/ingest-api\/api\/forensics\/callbacks\/search-results/);
});

test('production vendor readiness plan requires notification and report delivery canaries', () => {
  assert.match(plan, /Alert Delivery Proof/);
  assert.match(plan, /Report Email Proof/);
  assert.match(plan, /Alert taxonomy says/);
  assert.match(plan, /Notification routing says/);
  assert.match(plan, /No global recipient fallback is used/);
});

test('production vendor readiness plan keeps Redis as a separate publisher contract', () => {
  assert.match(plan, /Redis access is not a normal service-client interface/);
  assert.match(plan, /Service-client certificates are not Redis credentials/);
  assert.doesNotMatch(plan, /tenant:kgf-studio:watchlist:change:stream/);
  assert.match(plan, /check:redis-publisher-activation-preflight/);
  assert.match(plan, /redisPublisherBridge\.enabled=true/);
  assert.match(plan, /redisPublisherGateway\.enabled=true/);
  assert.match(plan, /tenant:kgf-studio:analytics:perimeter/);
  assert.match(plan, /tenant:kgf-studio:analytics:footfall/);
  assert.match(plan, /tenant:kgf-studio:analytics:lnpr/);
  assert.match(plan, /tenant:kgf-studio:img:stream/);
});

test('production vendor readiness plan names final gates and vendor/operator inputs', () => {
  assert.match(plan, /Acceptance Criteria/);
  assert.match(plan, /Inputs Required From Vendor/);
  assert.match(plan, /Inputs Required From Veyviz Operator/);
  assert.match(plan, /check:tenant-isolation:release-gate/);
  assert.match(plan, /loadtest:auth:validate/);
  assert.match(plan, /runtime-slo-security-check\.mjs/);
  assert.match(plan, /check:vendor-return-checklist/);
  assert.match(plan, /vendor-return-correction-report/);
  assert.match(plan, /check:vendor-integration:mock-canary/);
  assert.match(plan, /check:vendor-integration:webhook-delivery-mock-canary/);
  assert.match(plan, /check:vendor-integration:webhook-live-canary/);
  assert.match(plan, /check:vendor-integration:provider-mock-canary/);
  assert.match(plan, /check:vendor-integration:provider-smtp-auth/);
  assert.match(plan, /check:vendor-integration:provider-live-canary/);
  assert.match(plan, /check:vendor-integration:forensics-mock-canary/);
  assert.match(plan, /check:vendor-integration:live-safe/);
  assert.match(plan, /check:vendor-integration:live-canary/);
  assert.match(plan, /check:vendor-integration:readiness/);
  assert.match(plan, /check:vendor-integration:strict-readiness/);
  assert.match(plan, /check:vendor-integration:prepare-evidence-pack/);
  assert.match(plan, /check:vendor-integration:validate-evidence-pack/);
  assert.match(plan, /--vendor-return/);
  assert.match(plan, /--evidence-file/);
  assert.match(plan, /prefill already\s+accepted evidence references/);
  assert.match(plan, /--evidence-pack/);
  assert.match(plan, /VEYVIZ_VENDOR_EVIDENCE_PACK_DIR/);
  assert.match(plan, /veyviz-service-client-vendor-integration-bible-v1\.md/);
  assert.match(plan, /veyviz-vendor-corrected-return-template-v1\.md/);
  assert.match(plan, /vendor-return-review\.md/);
  assert.match(plan, /Final production activation gate/);
  assert.match(
    plan,
    /strict-readiness` passes with the corrected vendor return and live evidence file/,
  );
  assert.match(plan, /concrete short evidence references/);
  assert.match(plan, /Contract confirmation reference/);
  assert.match(plan, /Service-client bootstrap success reference/);
  assert.match(plan, /Wrong-tenant denial reference/);
  assert.match(plan, /Watchlist webhook receipt reference/);
  assert.match(plan, /Topology webhook receipt reference, or no-push decision reference/);
  assert.match(plan, /vendor-integration-readiness-suite\.mjs/);
  assert.match(plan, /Settings UX contract/);
  assert.match(plan, /signed tenant-scoped webhook request contract/);
  assert.match(plan, /receiver-side webhook delivery contract/);
  assert.match(plan, /VEYVIZ_VENDOR_WEBHOOK_SIGNING_SECRET/);
  assert.match(plan, /provider delivery envelope contract/);
  assert.match(plan, /alertEmailRecipientsEnv/);
  assert.match(plan, /VEYVIZ_PROVIDER_CANARY_ALERT_EMAIL_RECIPIENTS/);
  assert.match(plan, /VEYVIZ_PROVIDER_CANARY_ALERT_WHATSAPP_RECIPIENTS/);
  assert.match(plan, /VEYVIZ_PROVIDER_CANARY_REPORT_EMAIL_RECIPIENTS/);
  assert.match(plan, /artifact proves live Veyviz submission only/);
  assert.match(plan, /run-terraform-vevyiz-tenants-reports-bucket-iam-repair\.ps1/);
  assert.match(plan, /Invalid login: 535 5\.7\.8 Authentication failed/);
  assert.match(plan, /non-sending SMTP auth\s+preflight/);
  assert.match(plan, /SMTP provider accepted non-sending auth verification/);
  assert.match(plan, /Plan: 1 to add, 0 to change, 0 to destroy/);
  assert.match(plan, /Do not apply a broad Terraform plan/);
  assert.match(plan, /Do not pass `service-client-ca\.pem` as the HTTPS server trust bundle/);
  assert.match(plan, /VEYVIZ_PROVIDER_CANARY_SERVER_CA_FILE/);
  assert.match(plan, /VEYVIZ_PROVIDER_CANARY_REGISTRY_CAMERA_ID/);
  assert.match(plan, /<floorId>-<cameraId>/);
  assert.match(plan, /forensics processor request and callback contract/);
  assert.match(plan, /VEYVIZ_TOPOLOGY_WEBHOOK_MODE/);
  assert.match(plan, /notification-routing route exists and is protected/);
  assert.match(plan, /service-client watchlist sync route exists and is protected/);
  assert.match(plan, /service-client topology sync route exists and is protected/);
  assert.match(plan, /report-recipient route exists and is protected/);
  assert.match(plan, /workload images match the Helm release manifest/);
  assert.match(plan, /manual image drift/);
  assert.match(plan, /ConfigMap data matches the Helm release manifest/);
  assert.match(plan, /provider flags, and forensics callback settings/);
  assert.match(plan, /VEYVIZ_VENDOR_KGF_CONTRACT_EVIDENCE/);
  assert.match(plan, /VEYVIZ_SERVICE_CLIENT_BOOTSTRAP_EVIDENCE/);
  assert.match(plan, /VEYVIZ_WRONG_TENANT_DENIAL_EVIDENCE/);
  assert.match(plan, /VEYVIZ_TOPOLOGY_WEBHOOK_ENDPOINT_DECISION_EVIDENCE/);
  assert.match(plan, /VEYVIZ_ALERT_WHATSAPP_CANARY_EVIDENCE/);
  assert.match(plan, /vevyiz-tenants-vendor-live-canary-evidence\.template\.json/);
  assert.match(plan, /ai-owned-api-team-required-corrections-2026-06-26\.md/);
  assert.match(plan, /--evidence-file/);
  assert.match(plan, /VEYVIZ_VENDOR_CANARY_EVIDENCE_FILE/);
  assert.match(plan, /environment variable overrides the file/);
  assert.match(plan, /template is intentionally blank/);
  assert.match(plan, /placeholders still fails strict readiness/);
  assert.match(plan, /rejects obvious placeholders/);
  assert.match(plan, /VEYVIZ_SIDE_READY/);
  assert.match(plan, /PRODUCTION_ACTIVATION_READY/);
  assert.match(plan, /satisfiedExternalEvidence/);
  assert.match(plan, /activationBlockers/);
  assert.match(plan, /failedGateDetails/);
  assert.match(plan, /exact failed check names and details/);
  assert.match(plan, /machine-readable activation summary/);
  assert.match(plan, /check:vendor-integration:readiness-report/);
  assert.match(plan, /check:vendor-integration:strict-readiness-report/);
  assert.match(plan, /latest-readiness-summary\.json/);
  assert.match(plan, /latest-strict-readiness-summary\.json/);
  assert.match(plan, /--summary-out/);
  assert.match(plan, /"service-client bootstrap and tenant-scoped SAN evidence"/);
  assert.match(plan, /"wrong-tenant service-client denial evidence"/);
  assert.match(plan, /"topology endpoint or no-push decision evidence"/);
  assert.match(plan, /"watchlist webhook receiver evidence"/);
  assert.match(plan, /"topology webhook receiver evidence when push mode is used"/);
  assert.match(plan, /"alert email delivery evidence"/);
  assert.match(plan, /"alert WhatsApp delivery evidence"/);
  assert.match(plan, /"report email delivery evidence"/);
  assert.match(plan, /"forensics processor activation and callback evidence"/);
  assert.match(plan, /guardrail against someone saying "Veyviz side is ready"/);
  assert.match(plan, /check:ci-release-gates -- --mode=release --hardening-profile=prod/);
  assert.match(plan, /VEYVIZ_VENDOR_RETURN_FILE/);
  assert.match(plan, /VEYVIZ_VENDOR_CANARY_EVIDENCE_FILE/);
  assert.match(plan, /For generated evidence packs, release mode can use one folder env var/);
  assert.match(plan, /folder-level strict readiness/);
  assert.match(
    plan,
    /uses `veyviz-vendor-corrected-return-template-v1\.md` and `vendor-live-canary-evidence\.json`/,
  );
  assert.match(plan, /Release mode runs strict readiness/);
  assert.match(plan, /strict report is the final activation record/);
  assert.match(plan, /release candidate should not pass the release gate/);
});

test('production vendor readiness plan pins current KGF contract corrections', () => {
  assert.match(plan, /Tenant ID: kgf-studio/);
  assert.match(plan, /Browser\/bootstrap host: https:\/\/app\.veyviz\.com/);
  assert.match(plan, /Ingest\/callback host: https:\/\/ingest\.veyviz\.com/);
  assert.match(plan, /https:\/\/kgfaiservices\.veyviz\.com\/api\/watchlist\/webhook/);
  assert.match(plan, /topology push is not required/);
  assert.match(plan, /snapshot\/delta pull/);
  assert.match(plan, /Do not use `kgf` or `https:\/\/kgf\.veyviz\.com`/);
  assert.match(
    plan,
    /Service-client bootstrap succeeded with SAN urn:veyviz:service-client:kgf-studio:<clientId>/,
  );
  assert.match(plan, /Wrong-tenant calls are denied with a non-2xx safe rejection/u);
  assert.match(plan, /400\/401\/403\/404 wrong-tenant denial log\/ticket/u);
});

test('production vendor readiness plan separates instruction artifacts from activation evidence', () => {
  assert.match(plan, /instruction artifact/i);
  assert.match(plan, /not a completed vendor return/i);
  assert.match(plan, /choose exactly one topology/i);
  assert.match(plan, /delete the unused option/i);
  assert.match(plan, /Do not return both topology choices/);
  assert.match(plan, /VERDICT: ACCEPTED/);
  assert.match(plan, /Live canary evidence is still required before production activation/);
});
