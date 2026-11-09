import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  buildProviderLiveCanaryPlan,
  extractAlertMediaUploadData,
  redactProviderArtifact,
  resolveProviderCanaryCamera,
} from './vendor-provider-live-canary.mjs';

const COMPLETE_TENANT = {
  tenantId: 'kgf-studio',
  label: 'KGF',
  username: 'kgf-studio-admin@veyviz.com',
  password: 'admin-password-do-not-leak',
  certFile: 'C:/tmp/kgf-service-client.crt',
  keyFile: 'C:/tmp/kgf-service-client.key',
  caFile: 'C:/tmp/service-client-ca.pem',
  cameraId: 'cam-03',
  floorId: 'full-screen-cinemas-ground',
  zoneId: 'ground-reception',
  alertEmailRecipients: ['ops@example.com', 'soc@example.com'],
  alertWhatsappRecipients: ['+14155238886'],
  reportEmailRecipients: ['reports@example.com'],
};

test('provider live canary plan requires explicit alert and report recipients', () => {
  assert.throws(
    () =>
      buildProviderLiveCanaryPlan({
        tenants: [
          {
            ...COMPLETE_TENANT,
            alertEmailRecipients: [],
            alertWhatsappRecipients: [],
            reportEmailRecipients: [],
          },
        ],
      }),
    /alertEmailRecipients, alertWhatsappRecipients, reportEmailRecipients/u,
  );
});

test('provider live canary plan hides private service-client and provider details from JSON output', () => {
  const plan = buildProviderLiveCanaryPlan({
    runId: 'Provider-Live-Proof-20260630T120000Z',
    tenants: [COMPLETE_TENANT],
  });
  const serialized = JSON.stringify(plan);

  assert.equal(plan.suite, 'vendor-provider-live-canary');
  assert.equal(plan.tenants[0].tenantId, 'kgf-studio');
  assert.equal(plan.tenants[0].alertEmailRecipientCount, 2);
  assert.equal(plan.tenants[0].alertWhatsappRecipientCount, 1);
  assert.equal(plan.tenants[0].reportEmailRecipientCount, 1);
  assert.equal(plan.privateTenants[0].password, 'admin-password-do-not-leak');
  assert.equal(Object.keys(plan).includes('privateTenants'), false);
  assert.doesNotMatch(serialized, /admin-password-do-not-leak/u);
  assert.doesNotMatch(serialized, /service-client\.key/u);
  assert.doesNotMatch(serialized, /ops@example\.com/u);
  assert.match(plan.canaryType, /^[A-Za-z0-9_]{1,64}$/u);
  assert.equal(plan.canaryType, plan.canaryType.toLowerCase());
});

test('provider live canary plan does not require service-client CA as HTTPS server trust', () => {
  const plan = buildProviderLiveCanaryPlan({
    tenants: [
      {
        ...COMPLETE_TENANT,
        caFile: undefined,
        serverCaFile: undefined,
      },
    ],
  });

  assert.equal(plan.tenants[0].tenantId, 'kgf-studio');
  assert.equal(plan.privateTenants[0].caFile, '');
  assert.equal(plan.privateTenants[0].serverCaFile, '');
});

test('provider live canary plan uses only the configured canonical lookup ID', () => {
  const plan = buildProviderLiveCanaryPlan({
    tenants: [
      {
        ...COMPLETE_TENANT,
        registryCameraId: 'full-screen-cinemas-ground-cam-03',
      },
    ],
  });

  assert.deepEqual(plan.privateTenants[0].cameraScopeIds, [
    'full-screen-cinemas-ground-cam-03',
  ]);
});

test('provider live canary plan never fabricates camera IDs by concatenating a floor', () => {
  const plan = buildProviderLiveCanaryPlan({
    tenants: [COMPLETE_TENANT],
  });

  assert.deepEqual(plan.privateTenants[0].cameraScopeIds, [
    'cam-03',
  ]);
});

test('actual canary scope comes from authoritative canonical topology rather than local aliases or configured floor guesses', () => {
  const plan = buildProviderLiveCanaryPlan({ tenants: [{ ...COMPLETE_TENANT, registryCameraId: 'canonical' }] });
  const snapshot = { data: { cameras: [{ id: 'canonical', cameraId: 'cam-03', siteId: 'site', agentId: 'actual-agent', zoneId: 'actual-zone' }] } };
  const resolved = resolveProviderCanaryCamera(plan.privateTenants[0], snapshot);
  assert.equal(resolved.cameraId, 'canonical'); assert.deepEqual(resolved.cameraScopeIds, ['canonical']);
  assert.equal(resolved.siteId, 'site'); assert.equal(resolved.floorId, 'actual-agent'); assert.equal(resolved.zoneId, 'actual-zone');
  assert.throws(() => resolveProviderCanaryCamera(buildProviderLiveCanaryPlan({ tenants: [COMPLETE_TENANT] }).privateTenants[0], snapshot));
  assert.equal(plan.baseURL, 'https://staging.veyviz.com'); assert.equal(plan.ingestBaseURL, 'https://ingest-staging.veyviz.com/ingest-api');
  assert.throws(() => buildProviderLiveCanaryPlan({ baseURL: 'https://unapproved.invalid', tenants: [COMPLETE_TENANT] }));
});

test('provider live canary plan supports matrix recipient env indirection', () => {
  const previous = {
    emails: process.env.PROVIDER_LIVE_TEST_EMAILS,
    whatsapp: process.env.PROVIDER_LIVE_TEST_WHATSAPP,
    reports: process.env.PROVIDER_LIVE_TEST_REPORTS,
  };
  process.env.PROVIDER_LIVE_TEST_EMAILS = 'ops@example.com,soc@example.com';
  process.env.PROVIDER_LIVE_TEST_WHATSAPP = '+14155238886';
  process.env.PROVIDER_LIVE_TEST_REPORTS = 'reports@example.com';
  try {
    const plan = buildProviderLiveCanaryPlan({
      tenants: [
        {
          ...COMPLETE_TENANT,
          alertEmailRecipients: undefined,
          alertWhatsappRecipients: undefined,
          reportEmailRecipients: undefined,
          alertEmailRecipientsEnv: 'PROVIDER_LIVE_TEST_EMAILS',
          alertWhatsappRecipientsEnv: 'PROVIDER_LIVE_TEST_WHATSAPP',
          reportEmailRecipientsEnv: 'PROVIDER_LIVE_TEST_REPORTS',
        },
      ],
    });

    assert.equal(plan.tenants[0].alertEmailRecipientCount, 2);
    assert.equal(plan.tenants[0].alertWhatsappRecipientCount, 1);
    assert.equal(plan.tenants[0].reportEmailRecipientCount, 1);
  } finally {
    if (previous.emails === undefined) delete process.env.PROVIDER_LIVE_TEST_EMAILS;
    else process.env.PROVIDER_LIVE_TEST_EMAILS = previous.emails;
    if (previous.whatsapp === undefined) delete process.env.PROVIDER_LIVE_TEST_WHATSAPP;
    else process.env.PROVIDER_LIVE_TEST_WHATSAPP = previous.whatsapp;
    if (previous.reports === undefined) delete process.env.PROVIDER_LIVE_TEST_REPORTS;
    else process.env.PROVIDER_LIVE_TEST_REPORTS = previous.reports;
  }
});

test('provider live canary artifact redaction removes credentials and hashes recipients', () => {
  const redacted = redactProviderArtifact({
    password: 'admin-password-do-not-leak',
    uploadUrl: 'https://storage.googleapis.com/signed?X-Goog-Signature=secret',
    certFile: 'C:/tmp/service-client.crt',
    nested: {
      reportEmailRecipients: ['reports@example.com'],
      alertWhatsappRecipients: ['+14155238886'],
    },
  });

  assert.equal(redacted.password, '<redacted>');
  assert.equal(redacted.uploadUrl, '<redacted>');
  assert.equal(redacted.certFile, '<redacted>');
  assert.equal(redacted.nested.reportEmailRecipients[0].length, 16);
  assert.notEqual(redacted.nested.reportEmailRecipients[0], 'reports@example.com');
  assert.equal(redacted.nested.alertWhatsappRecipients[0].length, 16);
});

test('provider live canary artifact keeps status codes while redacting signed URLs', () => {
  const redacted = redactProviderArtifact({
    uploadUrlStatus: 200,
    signedUploadUrl: 'https://storage.googleapis.com/signed?X-Goog-Signature=secret',
    signedUrl: 'https://storage.googleapis.com/signed?X-Goog-Signature=secret',
    link: 'https://storage.googleapis.com/reports-bucket/reports/report.pdf',
    publicLink: 'https://example.com/reports/report.pdf',
  });

  assert.equal(redacted.uploadUrlStatus, 200);
  assert.equal(redacted.signedUploadUrl, '<redacted>');
  assert.equal(redacted.signedUrl, '<redacted>');
  assert.equal(redacted.link, '<redacted>');
  assert.equal(redacted.publicLink, 'https://example.com/reports/report.pdf');
});

test('provider live canary upload parser accepts wrapped and direct upload-url responses', () => {
  assert.deepEqual(
    extractAlertMediaUploadData({ uploadUrl: 'direct', bucket: 'b', objectKey: 'o' }),
    {
      uploadUrl: 'direct',
      bucket: 'b',
      objectKey: 'o',
    },
  );
  assert.deepEqual(
    extractAlertMediaUploadData({
      data: { uploadUrl: 'wrapped', bucket: 'b', objectKey: 'o' },
    }),
    { uploadUrl: 'wrapped', bucket: 'b', objectKey: 'o' },
  );
});
