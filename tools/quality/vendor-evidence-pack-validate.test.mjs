import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { createVendorEvidencePack } from './vendor-evidence-pack.mjs';
import { validateVendorEvidencePack } from './vendor-evidence-pack-validate.mjs';

function createPack(runId = 'validate-test', options = {}) {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'veyviz-vendor-pack-validate-'));
  const vendorReturnPath = options.vendorReturn
    ? path.join(tempDir, 'vendor-return-source.md')
    : undefined;
  if (vendorReturnPath) {
    writeFileSync(vendorReturnPath, options.vendorReturn);
  }
  const result = createVendorEvidencePack({
    outputRoot: tempDir,
    runId,
    vendorReturnPath,
  });
  return { tempDir, packDir: result.outputDir };
}

test('vendor evidence pack validator accepts a complete generated pack', () => {
  const { tempDir, packDir } = createPack();
  try {
    const result = validateVendorEvidencePack(packDir);

    assert.equal(result.ok, true);
    assert.equal(result.failed.length, 0);
    assert.match(result.checkedFiles.join('\n'), /vendor-return-checklist\.md/);
    assert.match(result.checkedFiles.join('\n'), /veyviz-vendor-corrected-return-template-v1\.md/);
    assert.match(
      result.checkedFiles.join('\n'),
      /veyviz-service-client-vendor-integration-bible-v1\.md/,
    );
    assert.match(result.checkedFiles.join('\n'), /vendor-live-canary-evidence\.json/);
    assert.match(result.checkedFiles.join('\n'), /README\.md/);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('vendor evidence pack validator rejects stale tenant and host contracts', () => {
  const { tempDir, packDir } = createPack('stale-contract');
  try {
    const checklistPath = path.join(packDir, 'vendor-return-checklist.md');
    const staleChecklist = readFileSync(checklistPath, 'utf8')
      .replaceAll('kgf-studio', 'kgf')
      .replaceAll('https://hub.veyviz.com', 'https://kgf.veyviz.com')
      .replaceAll('https://hubingest.veyviz.com', 'https://kgf.veyviz.com');
    writeFileSync(checklistPath, staleChecklist);

    assert.throws(
      () => validateVendorEvidencePack(packDir),
      /tenant id uses current value|browser host uses current app host|ingest host uses current edge/u,
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('vendor evidence pack validator requires corrected return template evidence keys', () => {
  const { tempDir, packDir } = createPack('bad-corrected-template');
  try {
    const templatePath = path.join(packDir, 'veyviz-vendor-corrected-return-template-v1.md');
    writeFileSync(
      templatePath,
      readFileSync(templatePath, 'utf8')
        .replaceAll('VEYVIZ_SERVICE_CLIENT_BOOTSTRAP_EVIDENCE', '')
        .replaceAll('liveCanaryEvidence.serviceClientBootstrap', ''),
    );

    assert.throws(
      () => validateVendorEvidencePack(packDir),
      /corrected return template names service-client bootstrap evidence/u,
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('vendor evidence pack validator requires complete live evidence mappings', () => {
  const { tempDir, packDir } = createPack('bad-live-evidence-mapping');
  try {
    const templatePath = path.join(packDir, 'veyviz-vendor-corrected-return-template-v1.md');
    writeFileSync(
      templatePath,
      readFileSync(templatePath, 'utf8').replace(
        'VEYVIZ_ALERT_WHATSAPP_CANARY_EVIDENCE -> liveCanaryEvidence.alertWhatsApp',
        'VEYVIZ_ALERT_WHATSAPP_CANARY_EVIDENCE',
      ),
    );

    const biblePath = path.join(packDir, 'veyviz-service-client-vendor-integration-bible-v1.md');
    writeFileSync(
      biblePath,
      readFileSync(biblePath, 'utf8').replace(
        'VEYVIZ_REPORT_EMAIL_CANARY_EVIDENCE -> liveCanaryEvidence.reportEmail',
        'VEYVIZ_REPORT_EMAIL_CANARY_EVIDENCE',
      ),
    );

    assert.throws(
      () => validateVendorEvidencePack(packDir),
      /corrected return template maps VEYVIZ_ALERT_WHATSAPP_CANARY_EVIDENCE|vendor Bible maps VEYVIZ_REPORT_EMAIL_CANARY_EVIDENCE/u,
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('vendor evidence pack validator requires mandatory corrected return evidence references', () => {
  const { tempDir, packDir } = createPack('bad-corrected-template-reference-instructions');
  try {
    const templatePath = path.join(packDir, 'veyviz-vendor-corrected-return-template-v1.md');
    const unsafeTemplate = readFileSync(templatePath, 'utf8')
      .replace(
        'The first six references below are mandatory. Use short concrete evidence references only: ticket IDs, vendor log URLs, provider message IDs, or callback references. Do not leave them blank and do not use placeholders such as `TBD`, `pending`, or `<log URL>`.',
        'Return evidence when available.',
      )
      .replace('- Service-client SAN reference:\n', '')
      .replace('- Topology webhook receipt reference, or no-push decision reference:\n', '');
    writeFileSync(templatePath, unsafeTemplate);

    assert.throws(
      () => validateVendorEvidencePack(packDir),
      /corrected return template mandatory evidence references|corrected return template includes Service-client SAN reference|corrected return template rejects placeholder evidence references/u,
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('vendor evidence pack validator rejects malformed evidence and missing canary contract docs', () => {
  const { tempDir, packDir } = createPack('bad-evidence');
  try {
    const evidencePath = path.join(packDir, 'vendor-live-canary-evidence.json');
    writeFileSync(
      evidencePath,
      JSON.stringify({ liveCanaryEvidence: { vendorKgfContract: 'ticket-123' } }, null, 2),
    );

    assert.throws(
      () => validateVendorEvidencePack(packDir),
      /liveCanaryEvidence key serviceClientBootstrap exists/u,
    );

    const biblePath = path.join(packDir, 'veyviz-service-client-vendor-integration-bible-v1.md');
    writeFileSync(
      biblePath,
      readFileSync(biblePath, 'utf8').replaceAll('VEYVIZ_VENDOR_WEBHOOK_SIGNING_SECRET', ''),
    );

    assert.throws(
      () => validateVendorEvidencePack(packDir),
      /vendor Bible documents webhook signing secret/u,
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('vendor evidence pack validator rejects placeholder and raw live evidence values', () => {
  const { tempDir, packDir } = createPack('bad-live-evidence-values');
  try {
    const evidencePath = path.join(packDir, 'vendor-live-canary-evidence.json');
    const evidence = JSON.parse(readFileSync(evidencePath, 'utf8'));
    evidence.liveCanaryEvidence.watchlistWebhook = '<vendor watchlist webhook log>';
    evidence.liveCanaryEvidence.alertEmail = '{"provider":"brevo","messageId":"raw"}';
    writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`);

    assert.throws(
      () => validateVendorEvidencePack(packDir),
      /watchlistWebhook concrete reference|alertEmail safe reference/u,
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('vendor evidence pack validator accepts short concrete evidence references', () => {
  const { tempDir, packDir } = createPack('concrete-live-evidence-values');
  try {
    const evidencePath = path.join(packDir, 'vendor-live-canary-evidence.json');
    const evidence = JSON.parse(readFileSync(evidencePath, 'utf8'));
    evidence.liveCanaryEvidence.watchlistWebhook =
      'watchlist live webhook accepted status=202 tenant=kgf-studio eventId=live-canary-watchlist-1 url=https://kgfaiservices.veyviz.com/api/watchlist/webhook';
    evidence.liveCanaryEvidence.alertEmail = 'brevo-message-id-20260626-1';
    evidence.liveCanaryEvidence.reportSmtpAuth = 'reports-smtp-auth-preflight-20260626-1';
    evidence.liveCanaryEvidence.reportEmail = 'report-email-ticket-20260626-1';
    writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`);

    const result = validateVendorEvidencePack(packDir);
    assert.equal(result.ok, true);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('vendor evidence pack validator requires traceable webhook canary evidence instructions', () => {
  const { tempDir, packDir } = createPack('bad-webhook-evidence-readme');
  try {
    const readmePath = path.join(packDir, 'README.md');
    writeFileSync(
      readmePath,
      readFileSync(readmePath, 'utf8').replace(
        'those references include the tenant, canary event id, accepted status, and endpoint URL so the vendor can match them to receiver logs.',
        'those references confirm delivery.',
      ),
    );

    assert.throws(
      () => validateVendorEvidencePack(packDir),
      /README documents traceable webhook canary evidence/u,
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('vendor evidence pack validator requires forensics callback identity contract docs', () => {
  const { tempDir, packDir } = createPack('bad-forensics-callback-docs');
  try {
    const biblePath = path.join(packDir, 'veyviz-service-client-vendor-integration-bible-v1.md');
    writeFileSync(
      biblePath,
      readFileSync(biblePath, 'utf8')
        .replaceAll('FORENSICS_CALLBACK_CLIENT_ID', 'FORENSICS_CALLBACK_ID_REMOVED')
        .replaceAll('pending-forensics-processor', 'pending-removed')
        .replaceAll('exact service-client id', 'service identity'),
    );

    assert.throws(
      () => validateVendorEvidencePack(packDir),
      /vendor Bible documents forensics callback client id/u,
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('vendor evidence pack validator rejects secret-looking material', () => {
  const { tempDir, packDir } = createPack('secret-material');
  try {
    const readmePath = path.join(packDir, 'README.md');
    writeFileSync(
      readmePath,
      `${readFileSync(readmePath, 'utf8')}\nTWILIO_AUTH_TOKEN = "1234567890abcdef1234567890abcdef"\n`,
    );

    assert.throws(
      () => validateVendorEvidencePack(packDir),
      /secret-looking material in README\.md/u,
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('vendor evidence pack validator validates optional return review when present', () => {
  const { tempDir, packDir } = createPack('with-review-validation', {
    vendorReturn: [
      '# Returned Contract',
      '',
      'Tenant: kgf',
      'Product host: https://kgf.veyviz.com',
      'AI service: https://kgfaiservices.veyviz.com',
    ].join('\n'),
  });
  try {
    const result = validateVendorEvidencePack(packDir);
    assert.match(result.checkedFiles.join('\n'), /vendor-return-review\.md/);

    const reviewPath = path.join(packDir, 'vendor-return-review.md');
    writeFileSync(
      reviewPath,
      `${readFileSync(reviewPath, 'utf8')}\nAuthorization: Bearer abcdefghijklmnopqrstuvwxyz123456\n`,
    );

    assert.throws(
      () => validateVendorEvidencePack(packDir),
      /secret-looking material in vendor-return-review\.md/u,
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('vendor evidence pack validator requires rejected review correction sections', () => {
  const { tempDir, packDir } = createPack('bad-review-corrections', {
    vendorReturn: [
      '# Returned Contract',
      '',
      'Tenant: kgf',
      'Product host: https://kgf.veyviz.com',
      'AI service: https://kgfaiservices.veyviz.com',
    ].join('\n'),
  });
  try {
    const reviewPath = path.join(packDir, 'vendor-return-review.md');
    writeFileSync(
      reviewPath,
      readFileSync(reviewPath, 'utf8')
        .replace('## Evidence Required After Correction', '## Evidence Later')
        .replace('## Final Activation Gate', '## Activation Later'),
    );

    assert.throws(
      () => validateVendorEvidencePack(packDir),
      /vendor-return-review documents final activation gate|vendor-return-review includes ## Evidence Required After Correction/u,
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('vendor evidence pack validator requires accepted review live-canary warning', () => {
  const { tempDir, packDir } = createPack('bad-accepted-review-warning', {
    vendorReturn: [
      '# Corrected Contract',
      '',
      'Tenant ID: kgf-studio',
      'Browser/bootstrap host: https://hub.veyviz.com',
      'Ingest/callback host: https://hubingest.veyviz.com',
      'AI base URL: https://kgfaiservices.veyviz.com',
      'Watchlist webhook URL: https://kgfaiservices.veyviz.com/api/watchlist/webhook',
      'Topology mode: no-push. Vendor confirms topology push is not required and snapshot/delta pull will be used.',
      'Forensics callback URL: https://hubingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results',
      'X-Veyviz-Tenant-Id: kgf-studio',
      'Certificate SAN: urn:veyviz:service-client:kgf-studio:kgf-studio-ai-service',
      'Contract confirmation reference: vendor-ticket-kgf-contract-1',
      'Service-client bootstrap success reference: bootstrap-log-kgf-1',
      'Service-client SAN reference: san-log-kgf-1',
      'Wrong-tenant denial reference: denial-log-403-kgf-1',
      'Watchlist webhook receipt reference: watchlist-event-kgf-1',
      'Topology webhook receipt reference, or no-push decision reference: topology-no-push-ticket-kgf-1',
    ].join('\n'),
  });
  try {
    const reviewPath = path.join(packDir, 'vendor-return-review.md');
    writeFileSync(
      reviewPath,
      readFileSync(reviewPath, 'utf8').replace(
        'Live canary evidence is still required before production activation.',
        'Production activation can proceed from this checklist.',
      ),
    );

    assert.throws(
      () => validateVendorEvidencePack(packDir),
      /vendor-return-review accepted verdict preserves live canary warning/u,
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('package exposes vendor evidence pack validation command', () => {
  const packageJson = JSON.parse(readFileSync('package.json', 'utf8'));

  assert.equal(
    packageJson.scripts['check:vendor-integration:validate-evidence-pack'],
    'node tools/quality/vendor-evidence-pack-validate.mjs',
  );
});
