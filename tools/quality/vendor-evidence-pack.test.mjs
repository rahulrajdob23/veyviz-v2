import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { createVendorEvidencePack } from './vendor-evidence-pack.mjs';

const SECRET_LOOKING_PATTERN =
  /xsmtpsib-|TWILIO_AUTH_TOKEN\s*[:=]\s*["']?[A-Za-z0-9]{16,}|-----BEGIN (?!CERTIFICATE REQUEST)[A-Z ]+-----|Authorization:\s*Bearer\s+(?!<)[A-Za-z0-9._~+/=-]{16,}/u;

test('vendor evidence pack creates the corrected return and live evidence files', () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'veyviz-vendor-evidence-pack-'));
  try {
    const result = createVendorEvidencePack({
      outputRoot: tempDir,
      runId: '20260626T120000Z',
    });

    assert.equal(result.runId, '20260626T120000Z');
    assert.equal(path.basename(result.outputDir), 'vendor-integration-20260626T120000Z');
    assert.deepEqual(result.files.map((file) => path.basename(file)).sort(), [
      'README.md',
      'vendor-live-canary-evidence.json',
      'vendor-return-checklist.md',
      'veyviz-service-client-vendor-integration-bible-v1.md',
      'veyviz-vendor-corrected-return-template-v1.md',
    ]);

    const returnChecklist = readFileSync(
      path.join(result.outputDir, 'vendor-return-checklist.md'),
      'utf8',
    );
    const evidenceJson = JSON.parse(
      readFileSync(path.join(result.outputDir, 'vendor-live-canary-evidence.json'), 'utf8'),
    );
    const readme = readFileSync(path.join(result.outputDir, 'README.md'), 'utf8');
    const correctedReturnTemplate = readFileSync(
      path.join(result.outputDir, 'veyviz-vendor-corrected-return-template-v1.md'),
      'utf8',
    );
    const bible = readFileSync(
      path.join(result.outputDir, 'veyviz-service-client-vendor-integration-bible-v1.md'),
      'utf8',
    );

    assert.match(returnChecklist, /Tenant ID: kgf-studio/);
    assert.match(returnChecklist, /https:\/\/hub\.veyviz\.com/);
    assert.match(returnChecklist, /https:\/\/hubingest\.veyviz\.com/);
    assert.match(returnChecklist, /urn:veyviz:service-client:kgf-studio:<clientId>/);
    assert.equal(evidenceJson.liveCanaryEvidence.vendorKgfContract, '');
    assert.equal(evidenceJson.liveCanaryEvidence.serviceClientBootstrap, '');
    assert.equal(evidenceJson.liveCanaryEvidence.wrongTenantDenied, '');
    assert.equal(evidenceJson.liveCanaryEvidence.watchlistWebhook, '');
    assert.match(readme, /check:vendor-return-checklist/);
    assert.match(readme, /check:vendor-integration:live-canary/);
    assert.match(readme, /check:vendor-integration:strict-readiness/);
    assert.match(readme, /check:vendor-integration:strict-readiness-report/);
    assert.match(readme, /latest-strict-readiness-summary\.json/);
    assert.match(readme, /check:vendor-integration:webhook-live-canary/);
    assert.match(readme, /check:vendor-integration:validate-evidence-pack/);
    assert.match(readme, /VEYVIZ_VENDOR_WEBHOOK_SIGNING_SECRET/);
    assert.match(readme, /EVIDENCE/);
    assert.match(readme, /tenant, canary event id, accepted status, and endpoint URL/);
    assert.match(readme, /serviceClientBootstrap/);
    assert.match(readme, /wrongTenantDenied/);
    assert.match(readme, /FORENSICS_CALLBACK_CLIENT_ID/);
    assert.match(readme, /real registered callback service-client id/);
    assert.match(readme, /--topology-mode push/);
    assert.match(readme, /--topology-mode no-push/);
    assert.match(readme, /VEYVIZ_VENDOR_EVIDENCE_PACK_DIR/);
    assert.match(readme, /--evidence-pack "\."/);
    assert.match(
      readme,
      /check:vendor-return-checklist -- "veyviz-vendor-corrected-return-template-v1\.md"/,
    );
    assert.match(readme, /--vendor-return "veyviz-vendor-corrected-return-template-v1\.md"/);
    assert.match(readme, /--evidence-file "vendor-live-canary-evidence\.json"/);
    assert.match(readme, /veyviz-vendor-corrected-return-template-v1\.md/);
    assert.match(readme, /Folder-level strict readiness uses this file as the vendor return/);
    assert.match(readme, /veyviz-service-client-vendor-integration-bible-v1\.md/);
    assert.match(correctedReturnTemplate, /Tenant ID: kgf-studio/);
    assert.match(correctedReturnTemplate, /VEYVIZ_SERVICE_CLIENT_BOOTSTRAP_EVIDENCE/);
    assert.match(correctedReturnTemplate, /liveCanaryEvidence\.serviceClientBootstrap/);
    assert.match(bible, /check:vendor-integration:webhook-live-canary/);
    assert.match(bible, /VEYVIZ_VENDOR_WEBHOOK_SIGNING_SECRET/);
    assert.match(bible, /kgf-studio/);
    assert.match(bible, /https:\/\/hub\.veyviz\.com/);
    assert.match(bible, /https:\/\/hubingest\.veyviz\.com/);
    assert.match(bible, /FORENSICS_CALLBACK_CLIENT_ID/);
    assert.match(bible, /pending-forensics-processor/);
    assert.match(bible, /exact service-client id/);
    assert.doesNotMatch(
      `${returnChecklist}\n${JSON.stringify(evidenceJson)}\n${readme}\n${bible}`,
      SECRET_LOOKING_PATTERN,
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('vendor evidence pack can include a correction review for a returned file', () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'veyviz-vendor-evidence-pack-'));
  try {
    const vendorReturnPath = path.join(tempDir, 'stale-return.md');
    writeFileSync(
      vendorReturnPath,
      [
        '# Returned Contract',
        '',
        'Tenant: kgf',
        'Product host: https://kgf.veyviz.com',
        'AI service: https://kgfaiservices.veyviz.com',
      ].join('\n'),
    );

    const result = createVendorEvidencePack({
      outputRoot: tempDir,
      runId: 'with-review',
      vendorReturnPath,
    });

    assert.deepEqual(result.files.map((file) => path.basename(file)).sort(), [
      'README.md',
      'vendor-live-canary-evidence.json',
      'vendor-return-checklist.md',
      'vendor-return-review.md',
      'veyviz-service-client-vendor-integration-bible-v1.md',
      'veyviz-vendor-corrected-return-template-v1.md',
    ]);

    const review = readFileSync(path.join(result.outputDir, 'vendor-return-review.md'), 'utf8');
    const readme = readFileSync(path.join(result.outputDir, 'README.md'), 'utf8');

    assert.match(review, /VERDICT: REJECTED/);
    assert.match(review, /Use tenant id `kgf-studio`/);
    assert.match(review, /https:\/\/hubingest\.veyviz\.com/);
    assert.match(readme, /vendor-return-review\.md/);
    assert.doesNotMatch(review, SECRET_LOOKING_PATTERN);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('vendor evidence pack can prefill safe live evidence references', () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'veyviz-vendor-evidence-pack-'));
  try {
    const result = createVendorEvidencePack({
      outputRoot: tempDir,
      runId: 'prefill-safe',
      initialLiveCanaryEvidence: {
        serviceClientBootstrap:
          'artifact:artifacts/live-war-room/current/service-client-proof.json#tenantSan',
        wrongTenantDenied:
          'artifact:artifacts/live-war-room/current/service-client-proof.json#wrongTenantStatus400',
      },
    });

    const evidenceJson = JSON.parse(
      readFileSync(path.join(result.outputDir, 'vendor-live-canary-evidence.json'), 'utf8'),
    );
    const readme = readFileSync(path.join(result.outputDir, 'README.md'), 'utf8');

    assert.equal(
      evidenceJson.liveCanaryEvidence.serviceClientBootstrap,
      'artifact:artifacts/live-war-room/current/service-client-proof.json#tenantSan',
    );
    assert.equal(
      evidenceJson.liveCanaryEvidence.wrongTenantDenied,
      'artifact:artifacts/live-war-room/current/service-client-proof.json#wrongTenantStatus400',
    );
    assert.equal(evidenceJson.liveCanaryEvidence.vendorKgfContract, '');
    assert.match(readme, /prefilled with already accepted evidence references/);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('vendor evidence pack accepts BOM-prefixed evidence JSON from PowerShell', () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'veyviz-vendor-evidence-pack-'));
  try {
    const evidencePath = path.join(tempDir, 'accepted-evidence.json');
    writeFileSync(
      evidencePath,
      `\uFEFF${JSON.stringify({
        liveCanaryEvidence: {
          serviceClientBootstrap:
            'artifact:artifacts/live-war-room/current/service-client-proof.json#tenantSan',
        },
      })}`,
    );

    const result = createVendorEvidencePack({
      outputRoot: tempDir,
      runId: 'prefill-bom',
      evidenceFilePath: evidencePath,
    });

    const evidenceJson = JSON.parse(
      readFileSync(path.join(result.outputDir, 'vendor-live-canary-evidence.json'), 'utf8'),
    );

    assert.equal(
      evidenceJson.liveCanaryEvidence.serviceClientBootstrap,
      'artifact:artifacts/live-war-room/current/service-client-proof.json#tenantSan',
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('vendor evidence pack rejects unsafe prefilled evidence references', () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'veyviz-vendor-evidence-pack-'));
  try {
    assert.throws(
      () =>
        createVendorEvidencePack({
          outputRoot: tempDir,
          runId: 'prefill-unsafe',
          initialLiveCanaryEvidence: {
            alertEmail: 'Authorization: Bearer abcdefghijklmnopqrstuvwxyz123456',
          },
        }),
      /unsafe live evidence reference for alertEmail/u,
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('package exposes vendor evidence pack command', () => {
  const packageJson = JSON.parse(readFileSync('package.json', 'utf8'));

  assert.equal(
    packageJson.scripts['check:vendor-integration:prepare-evidence-pack'],
    'node tools/quality/vendor-evidence-pack.mjs',
  );
});
