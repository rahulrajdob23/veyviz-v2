import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import {
  evaluateSnapshot,
  mergeLiveCanaryEvidence,
} from './vendor-integration-live-safe-check.mjs';

const allowlist = 'https://kgfaiservices.veyviz.com';
const forensicsProcessorBaseUrl = 'https://kgfaiservices.veyviz.com/api';

const completeEvidence = {
  vendorKgfContract: 'vendor-contract-ack-1',
  serviceClientBootstrap: 'service-client-bootstrap-log-1',
  wrongTenantDenied: 'wrong-tenant-denial-log-1',
  topologyEndpointDecision: 'vendor-topology-decision-1',
  watchlistWebhook: 'vendor-log-1',
  topologyWebhook: 'vendor-log-2',
  alertEmail: 'brevo-message-1',
  alertWhatsApp: 'twilio-message-1',
  reportSmtpAuth: 'reports-smtp-auth-preflight-1',
  reportEmail: 'brevo-message-2',
  forensicsProcessor: 'processor-task-1',
};

function readyDeployment() {
  return { desired: 1, updated: 1, available: 1, ready: 1 };
}

function baseSnapshot(overrides = {}) {
  const deployments = Object.fromEntries(
    [
      'alerts-service',
      'reports-service',
      'integration-dispatcher',
      'forensics-service',
      'api-gateway-core',
      'api-gateway-alerts',
      'web',
    ].map((name) => [name, readyDeployment()]),
  );
  const syncConfig = {
    INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS: allowlist,
    TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS: allowlist,
    WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS: allowlist,
  };
  return {
    helmStatusText: 'STATUS: deployed',
    healthStatus: 200,
    webhookPolicyStatus: 307,
    notificationRoutingStatus: 307,
    reportRecipientsStatus: 307,
    serviceClientWatchlistSyncStatus: 307,
    serviceClientTopologySyncStatus: 307,
    deployments,
    liveDeploymentImages: Object.fromEntries(
      Object.keys(deployments).map((name) => [name, `registry.example.com/${name}@sha256:${name}`]),
    ),
    helmDeploymentImages: Object.fromEntries(
      Object.keys(deployments).map((name) => [name, `registry.example.com/${name}@sha256:${name}`]),
    ),
    configMaps: {
      'topology-service-config': { ...syncConfig },
      'integration-dispatcher-config': { ...syncConfig },
      'alerts-service-config': {
        ALERTS_EMAIL_ENABLED: 'true',
        ALERTS_TWILIO_ENABLED: 'true',
        ALERTS_NOTIFICATION_PROVIDER_MODE: 'live',
        TWILIO_WHATSAPP_FROM: 'whatsapp:+14155238886',
        SMTP_HOST: 'smtp-relay.brevo.com',
        SMTP_FROM: 'product.services@veyviz.com',
        SMTP_USER: 'product.services@veyviz.com',
        TWILIO_ACCOUNT_SID: 'AC00000000000000000000000000000000',
      },
      'reports-service-config': {
        REPORT_EMAIL_ENABLED: 'true',
        SMTP_HOST: 'smtp-relay.brevo.com',
        SMTP_FROM: 'product.services@veyviz.com',
      },
      'forensics-service-config': {
        FORENSICS_PROCESSOR_ENABLED: 'false',
        FORENSICS_PROCESSOR_CALLBACK_BASE_URL: 'https://hubingest.veyviz.com',
        FORENSICS_CALLBACK_ROUTE_REF: '/ingest-api/api/forensics/callbacks/search-results',
      },
    },
    helmConfigMaps: {
      'topology-service-config': { ...syncConfig },
      'integration-dispatcher-config': { ...syncConfig },
      'alerts-service-config': {
        ALERTS_EMAIL_ENABLED: 'true',
        ALERTS_TWILIO_ENABLED: 'true',
        ALERTS_NOTIFICATION_PROVIDER_MODE: 'live',
        TWILIO_WHATSAPP_FROM: 'whatsapp:+14155238886',
        SMTP_HOST: 'smtp-relay.brevo.com',
        SMTP_FROM: 'product.services@veyviz.com',
        SMTP_USER: 'product.services@veyviz.com',
        TWILIO_ACCOUNT_SID: 'AC00000000000000000000000000000000',
      },
      'reports-service-config': {
        REPORT_EMAIL_ENABLED: 'true',
        SMTP_HOST: 'smtp-relay.brevo.com',
        SMTP_FROM: 'product.services@veyviz.com',
      },
      'forensics-service-config': {
        FORENSICS_PROCESSOR_ENABLED: 'false',
        FORENSICS_PROCESSOR_CALLBACK_BASE_URL: 'https://hubingest.veyviz.com',
        FORENSICS_CALLBACK_ROUTE_REF: '/ingest-api/api/forensics/callbacks/search-results',
      },
    },
    envByDeployment: {
      'alerts-service': {
        SMTP_PASSWORD_FILE: '/run/secrets/veyviz/SMTP_PASSWORD',
        TWILIO_AUTH_TOKEN_FILE: '/run/secrets/veyviz/TWILIO_AUTH_TOKEN',
      },
      'reports-service': {
        SMTP_USER_FILE: '/run/secrets/veyviz/SMTP_USER',
        SMTP_PASS_FILE: '/run/secrets/veyviz/SMTP_PASS',
      },
    },
    secretVersions: {
      'vevyiz-tenants-premium-cell-alerts-twilio-auth-token': 1,
      'vevyiz-tenants-premium-cell-alerts-smtp-password': 1,
      'vevyiz-tenants-premium-cell-reports-smtp-user': 1,
      'vevyiz-tenants-premium-cell-reports-smtp-pass': 1,
      'vevyiz-tenants-premium-cell-forensics-processor-bearer-token': 0,
    },
    liveCanaryEvidence: {},
    ...overrides,
  };
}

function withForensicsProcessorEnabled(overrides = {}) {
  const snapshot = baseSnapshot();
  const forensicsServiceConfig = {
    FORENSICS_PROCESSOR_ENABLED: 'true',
    FORENSICS_PROCESSOR_BASE_URL: forensicsProcessorBaseUrl,
    FORENSICS_ALLOWED_PROCESSOR_BASE_URLS: forensicsProcessorBaseUrl,
    FORENSICS_ALLOWED_SOURCE_HOSTS: 'hub.veyviz.com,hubingest.veyviz.com',
    FORENSICS_PROCESSOR_CALLBACK_BASE_URL: 'https://hubingest.veyviz.com',
    FORENSICS_CALLBACK_ROUTE_REF: '/ingest-api/api/forensics/callbacks/search-results',
    FORENSICS_CALLBACK_CLIENT_ID: 'kgf-studio-ai-service',
    ...(overrides.configMaps?.['forensics-service-config'] || {}),
  };
  return baseSnapshot({
    ...overrides,
    configMaps: {
      ...snapshot.configMaps,
      'forensics-service-config': forensicsServiceConfig,
      ...(overrides.configMaps || {}),
    },
    helmConfigMaps: {
      ...snapshot.helmConfigMaps,
      'forensics-service-config': forensicsServiceConfig,
      ...(overrides.helmConfigMaps || {}),
    },
    envByDeployment: {
      ...snapshot.envByDeployment,
      'forensics-service': {
        FORENSICS_PROCESSOR_BEARER_TOKEN:
          'valueFrom:secretKeyRef/forensics-service-secrets-placeholder/FORENSICS_PROCESSOR_BEARER_TOKEN',
        ...(overrides.envByDeployment?.['forensics-service'] || {}),
      },
      ...(overrides.envByDeployment || {}),
    },
    secretVersions: {
      ...snapshot.secretVersions,
      'vevyiz-tenants-premium-cell-forensics-processor-bearer-token': 1,
      ...(overrides.secretVersions || {}),
    },
  });
}

test('live-safe check passes runtime wiring while listing external canaries as pending', () => {
  const result = evaluateSnapshot(baseSnapshot(), { allowlistBaseUrl: allowlist });

  assert.equal(result.ok, true, JSON.stringify(result.failed));
  assert.equal(result.failed.length, 0);
  assert.ok(result.pending.some((item) => item.name === 'Alert WhatsApp delivery'));
  assert.ok(result.pending.some((item) => item.name === 'Forensics processor activation'));
});

test('live-safe check fails when webhook allowlist drifts from Helm policy', () => {
  const snapshot = baseSnapshot({
    configMaps: {
      ...baseSnapshot().configMaps,
      'integration-dispatcher-config': {
        INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS: 'https://wrong.example.com',
        TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS: allowlist,
        WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS: allowlist,
      },
    },
  });

  const result = evaluateSnapshot(snapshot, { allowlistBaseUrl: allowlist });

  assert.equal(result.ok, false, JSON.stringify(result.checks));
  assert.ok(
    result.failed.some(
      (check) =>
        check.name === 'integration-dispatcher-config INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS',
    ),
  );
});

test('live-safe check fails when webhook allowlist contains unsafe local or credentialed bases', () => {
  const snapshot = baseSnapshot({
    configMaps: {
      ...baseSnapshot().configMaps,
      'topology-service-config': {
        INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS: `${allowlist}, https://localhost:8443`,
        TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS: `${allowlist}, https://user:pass@kgfaiservices.veyviz.com`,
        WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS: `${allowlist}, https://10.0.0.10/watchlist`,
      },
    },
  });

  const result = evaluateSnapshot(snapshot, { allowlistBaseUrl: allowlist });

  assert.equal(result.ok, false);
  assert.ok(
    result.failed.some(
      (check) =>
        check.name ===
        'topology-service-config INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS safe external HTTPS bases',
    ),
  );
  assert.ok(
    result.failed.some(
      (check) =>
        check.name ===
        'topology-service-config TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS safe external HTTPS bases',
    ),
  );
  assert.ok(
    result.failed.some(
      (check) =>
        check.name ===
        'topology-service-config WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS safe external HTTPS bases',
    ),
  );
});

test('live-safe check fails when delivery Settings routes are public or missing', () => {
  const result = evaluateSnapshot(
    baseSnapshot({
      notificationRoutingStatus: 200,
      reportRecipientsStatus: 404,
      serviceClientWatchlistSyncStatus: 200,
      serviceClientTopologySyncStatus: 404,
    }),
    { allowlistBaseUrl: allowlist },
  );

  assert.equal(result.ok, false);
  assert.ok(
    result.failed.some((check) => check.name === 'alert notification routing route is protected'),
  );
  assert.ok(result.failed.some((check) => check.name === 'report recipients route is protected'));
  assert.ok(
    result.failed.some(
      (check) => check.name === 'service-client watchlist sync route is protected',
    ),
  );
  assert.ok(
    result.failed.some((check) => check.name === 'service-client topology sync route is protected'),
  );
});

test('live-safe check fails when a live deployment image drifts from Helm release manifest', () => {
  const result = evaluateSnapshot(
    baseSnapshot({
      liveDeploymentImages: {
        ...baseSnapshot().liveDeploymentImages,
        'integration-dispatcher': 'registry.example.com/integration-dispatcher@sha256:manual',
      },
    }),
    { allowlistBaseUrl: allowlist },
  );

  assert.equal(result.ok, false);
  assert.ok(
    result.failed.some(
      (check) => check.name === 'integration-dispatcher image matches Helm release',
    ),
  );
});

test('live-safe check fails when live ConfigMap data drifts from Helm release manifest', () => {
  const snapshot = baseSnapshot();
  const result = evaluateSnapshot(
    baseSnapshot({
      configMaps: {
        ...snapshot.configMaps,
        'alerts-service-config': {
          ...snapshot.configMaps['alerts-service-config'],
          ALERTS_TWILIO_ENABLED: 'false',
        },
      },
    }),
    { allowlistBaseUrl: allowlist },
  );

  assert.equal(result.ok, false);
  assert.ok(
    result.failed.some((check) => check.name === 'alerts-service-config matches Helm release'),
  );
});

test('strict canary mode fails until external proof references are supplied', () => {
  const result = evaluateSnapshot(baseSnapshot(), {
    allowlistBaseUrl: allowlist,
    requireLiveCanaries: true,
  });

  assert.equal(result.ok, false);
  assert.ok(result.failed.some((check) => check.severity === 'live-canary'));
});

test('strict canary mode fails if forensics processor is still disabled', () => {
  const result = evaluateSnapshot(
    baseSnapshot({
      liveCanaryEvidence: completeEvidence,
    }),
    {
      allowlistBaseUrl: allowlist,
      requireLiveCanaries: true,
    },
  );

  assert.equal(result.ok, false);
  assert.ok(result.failed.some((check) => check.name === 'forensics processor activation'));
});

test('strict canary mode accepts recorded external proof references', () => {
  const result = evaluateSnapshot(
    withForensicsProcessorEnabled({
      liveCanaryEvidence: completeEvidence,
    }),
    {
      allowlistBaseUrl: allowlist,
      requireLiveCanaries: true,
    },
  );

  assert.equal(result.ok, true);
  assert.equal(result.failed.length, 0);
});

test('strict canary mode fails when report SMTP auth preflight evidence is missing', () => {
  const { reportSmtpAuth, ...evidenceWithoutSmtpAuth } = completeEvidence;
  assert.equal(reportSmtpAuth, 'reports-smtp-auth-preflight-1');

  const result = evaluateSnapshot(
    withForensicsProcessorEnabled({
      liveCanaryEvidence: evidenceWithoutSmtpAuth,
    }),
    {
      allowlistBaseUrl: allowlist,
      requireLiveCanaries: true,
    },
  );

  assert.equal(result.ok, false);
  assert.ok(result.failed.some((check) => check.name === 'Report SMTP auth preflight evidence'));
});

test('strict canary mode allows topology no-push decision without topology delivery evidence', () => {
  const result = evaluateSnapshot(
    withForensicsProcessorEnabled({
      liveCanaryEvidence: {
        ...completeEvidence,
        topologyEndpointDecision: 'vendor-no-push-ticket-1',
        topologyWebhook: '',
      },
    }),
    {
      allowlistBaseUrl: allowlist,
      requireLiveCanaries: true,
      topologyWebhookMode: 'no-push',
    },
  );

  assert.equal(result.ok, true);
  assert.equal(result.failed.length, 0);
  assert.ok(result.checks.some((check) => check.name === 'topology webhook delivery not required'));
});

test('strict canary mode fails when forensics processor is enabled without endpoint and token source', () => {
  const result = evaluateSnapshot(
    withForensicsProcessorEnabled({
      liveCanaryEvidence: completeEvidence,
      configMaps: {
        ...baseSnapshot().configMaps,
        'forensics-service-config': {
          FORENSICS_PROCESSOR_ENABLED: 'true',
          FORENSICS_PROCESSOR_CALLBACK_BASE_URL: 'https://hubingest.veyviz.com',
          FORENSICS_CALLBACK_ROUTE_REF: '/ingest-api/api/forensics/callbacks/search-results',
        },
      },
      envByDeployment: {
        ...baseSnapshot().envByDeployment,
        'forensics-service': {},
      },
    }),
    {
      allowlistBaseUrl: allowlist,
      requireLiveCanaries: true,
    },
  );

  assert.equal(result.ok, false);
  assert.ok(result.failed.some((check) => check.name === 'forensics processor base URL safe'));
  assert.ok(result.failed.some((check) => check.name === 'forensics processor allowlist'));
  assert.ok(result.failed.some((check) => check.name === 'forensics approved source hosts'));
  assert.ok(result.failed.some((check) => check.name === 'forensics processor token source'));
});

test('strict canary mode fails when enabled forensics processor token has no enabled Secret Manager version', () => {
  const result = evaluateSnapshot(
    withForensicsProcessorEnabled({
      liveCanaryEvidence: completeEvidence,
      secretVersions: {
        ...baseSnapshot().secretVersions,
        'vevyiz-tenants-premium-cell-forensics-processor-bearer-token': 0,
      },
    }),
    {
      allowlistBaseUrl: allowlist,
      requireLiveCanaries: true,
    },
  );

  assert.equal(result.ok, false);
  assert.ok(
    result.failed.some(
      (check) =>
        check.name ===
        'vevyiz-tenants-premium-cell-forensics-processor-bearer-token has enabled version',
    ),
  );
});

test('strict canary mode fails when forensics processor base URL is not HTTPS', () => {
  const result = evaluateSnapshot(
    withForensicsProcessorEnabled({
      liveCanaryEvidence: completeEvidence,
      configMaps: {
        ...baseSnapshot().configMaps,
        'forensics-service-config': {
          FORENSICS_PROCESSOR_ENABLED: 'true',
          FORENSICS_PROCESSOR_BASE_URL: 'http://kgfaiservices.veyviz.com/api',
          FORENSICS_ALLOWED_PROCESSOR_BASE_URLS: 'http://kgfaiservices.veyviz.com/api',
          FORENSICS_PROCESSOR_CALLBACK_BASE_URL: 'https://hubingest.veyviz.com',
          FORENSICS_CALLBACK_ROUTE_REF: '/ingest-api/api/forensics/callbacks/search-results',
        },
      },
    }),
    {
      allowlistBaseUrl: allowlist,
      requireLiveCanaries: true,
    },
  );

  assert.equal(result.ok, false);
  assert.ok(result.failed.some((check) => check.name === 'forensics processor base URL safe'));
});

test('strict canary mode fails when forensics callback client id is a placeholder', () => {
  const result = evaluateSnapshot(
    withForensicsProcessorEnabled({
      liveCanaryEvidence: completeEvidence,
      configMaps: {
        ...baseSnapshot().configMaps,
        'forensics-service-config': {
          FORENSICS_PROCESSOR_ENABLED: 'true',
          FORENSICS_PROCESSOR_BASE_URL: forensicsProcessorBaseUrl,
          FORENSICS_ALLOWED_PROCESSOR_BASE_URLS: forensicsProcessorBaseUrl,
          FORENSICS_ALLOWED_SOURCE_HOSTS: 'hub.veyviz.com,hubingest.veyviz.com',
          FORENSICS_PROCESSOR_CALLBACK_BASE_URL: 'https://hubingest.veyviz.com',
          FORENSICS_CALLBACK_ROUTE_REF: '/ingest-api/api/forensics/callbacks/search-results',
          FORENSICS_CALLBACK_CLIENT_ID: 'pending-forensics-processor',
        },
      },
    }),
    {
      allowlistBaseUrl: allowlist,
      requireLiveCanaries: true,
    },
  );

  assert.equal(result.ok, false);
  assert.ok(result.failed.some((check) => check.name === 'forensics callback client id concrete'));
});

test('live-safe check rejects unknown topology webhook mode', () => {
  const result = evaluateSnapshot(baseSnapshot(), {
    allowlistBaseUrl: allowlist,
    topologyWebhookMode: 'maybe',
  });

  assert.equal(result.ok, false);
  assert.ok(result.failed.some((check) => check.name === 'topology webhook mode is valid'));
});

test('live canary evidence can be loaded from a JSON evidence file', () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'vendor-canary-evidence-'));
  try {
    const evidenceFile = path.join(tempDir, 'evidence.json');
    writeFileSync(evidenceFile, `${JSON.stringify({ liveCanaryEvidence: completeEvidence })}\n`);

    const evidence = mergeLiveCanaryEvidence({
      evidenceFilePath: evidenceFile,
      env: {},
    });

    assert.deepEqual(evidence, completeEvidence);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('live canary evidence template is safe to copy and explains evidence rules', () => {
  const templateText = readFileSync(
    'docs/operations/vevyiz-tenants-vendor-live-canary-evidence.template.json',
    'utf8',
  );
  const template = JSON.parse(templateText);
  const evidence = mergeLiveCanaryEvidence({
    evidenceFilePath: 'docs/operations/vevyiz-tenants-vendor-live-canary-evidence.template.json',
    env: {},
  });

  assert.deepEqual(evidence, {
    vendorKgfContract: '',
    serviceClientBootstrap: '',
    wrongTenantDenied: '',
    topologyEndpointDecision: '',
    watchlistWebhook: '',
    topologyWebhook: '',
    alertEmail: '',
    alertWhatsApp: '',
    reportSmtpAuth: '',
    reportEmail: '',
    forensicsProcessor: '',
  });
  assert.match(template._instructions.acceptedEvidence, /ticket IDs, vendor log URLs/);
  assert.match(template._instructions.forbiddenEvidence, /tokens, private keys/);
  assert.match(template._instructions.topologyMode, /push.*no-push/);
  assert.match(template._instructions.serviceClientBootstrap, /tenant-scoped SAN/);
  assert.match(template._instructions.wrongTenantDenied, /must be denied/);
});

test('live canary evidence env vars override JSON evidence file values', () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'vendor-canary-evidence-'));
  try {
    const evidenceFile = path.join(tempDir, 'evidence.json');
    writeFileSync(evidenceFile, `${JSON.stringify({ liveCanaryEvidence: completeEvidence })}\n`);

    const evidence = mergeLiveCanaryEvidence({
      evidenceFilePath: evidenceFile,
      env: {
        VEYVIZ_ALERT_EMAIL_CANARY_EVIDENCE: 'brevo-message-override',
      },
    });

    assert.equal(evidence.alertEmail, 'brevo-message-override');
    assert.equal(evidence.watchlistWebhook, completeEvidence.watchlistWebhook);
    assert.equal(evidence.reportSmtpAuth, completeEvidence.reportSmtpAuth);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('live canary evidence file rejects secret material instead of accepting raw credentials', () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'vendor-canary-evidence-'));
  try {
    const evidenceFile = path.join(tempDir, 'evidence.json');
    writeFileSync(
      evidenceFile,
      `${JSON.stringify({
        liveCanaryEvidence: {
          ...completeEvidence,
          alertEmail: 'xsmtpsib-redacted-test-fixture-value-00000000000000000000',
          reportEmail:
            '-----BEGIN CERTIFICATE-----\\nMIIDRDCCAiygAwIBAgIQAQ==\\n-----END CERTIFICATE-----',
        },
      })}\n`,
    );

    assert.throws(
      () =>
        mergeLiveCanaryEvidence({
          evidenceFilePath: evidenceFile,
          env: {},
        }),
      /unsafe live canary evidence/iu,
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('live canary evidence env vars reject authorization headers and raw payloads', () => {
  assert.throws(
    () =>
      mergeLiveCanaryEvidence({
        env: {
          VEYVIZ_WATCHLIST_WEBHOOK_CANARY_EVIDENCE:
            'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
        },
      }),
    /unsafe live canary evidence/iu,
  );

  assert.throws(
    () =>
      mergeLiveCanaryEvidence({
        env: {
          VEYVIZ_TOPOLOGY_WEBHOOK_ENDPOINT_DECISION_EVIDENCE:
            '{"tenantId":"kgf-studio","rawPayload":true}',
        },
      }),
    /unsafe live canary evidence/iu,
  );
});

test('live canary evidence rejects placeholders and vague references', () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'vendor-canary-evidence-'));
  try {
    const evidenceFile = path.join(tempDir, 'evidence.json');
    writeFileSync(
      evidenceFile,
      `${JSON.stringify({
        liveCanaryEvidence: {
          ...completeEvidence,
          watchlistWebhook: '<vendor watchlist webhook delivery log or ticket>',
        },
      })}\n`,
    );

    assert.throws(
      () =>
        mergeLiveCanaryEvidence({
          evidenceFilePath: evidenceFile,
          env: {},
        }),
      /placeholder live canary evidence/iu,
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }

  assert.throws(
    () =>
      mergeLiveCanaryEvidence({
        env: {
          VEYVIZ_ALERT_EMAIL_CANARY_EVIDENCE: 'TBD after vendor test',
        },
      }),
    /placeholder live canary evidence/iu,
  );
});
