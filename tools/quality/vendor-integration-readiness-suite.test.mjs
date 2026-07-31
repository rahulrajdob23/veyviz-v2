import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import {
  buildReadinessSteps,
  parseArgs,
  summarizeReadinessResults,
  writeReadinessSummaryFile,
} from './vendor-integration-readiness-suite.mjs';

test('default readiness suite runs all Veyviz-side non-mutating gates in order', () => {
  const steps = buildReadinessSteps({});

  assert.deepEqual(
    steps.map((step) => step.name),
    [
      'webhook mock canary',
      'webhook delivery mock canary',
      'provider mock canary',
      'forensics mock canary',
      'settings UX contract',
      'live-safe runtime gate',
    ],
  );
  assert.deepEqual(
    steps.map((step) => step.args[0]),
    [
      'tools/quality/vendor-integration-mock-canary.mjs',
      'tools/quality/vendor-webhook-delivery-mock-canary.mjs',
      'tools/quality/vendor-provider-mock-canary.mjs',
      'tools/quality/forensics-processor-mock-canary.mjs',
      '--test',
      'tools/quality/vendor-integration-live-safe-check.mjs',
    ],
  );
  assert.deepEqual(steps[4].args, ['--test', 'tools/quality/settings-ux-contract.test.mjs']);
});

test('strict readiness suite requires a returned checklist path', () => {
  assert.throws(
    () => buildReadinessSteps({ strict: true }),
    /--vendor-return or --evidence-pack is required in strict mode/u,
  );
});

test('strict readiness suite can derive checklist and evidence paths from evidence pack', () => {
  const packDir = path.join('artifacts', 'vendor-integration', 'vendor-integration-20260626');
  const correctedReturnPath = path.join(packDir, 'veyviz-vendor-corrected-return-template-v1.md');
  const steps = buildReadinessSteps({
    strict: true,
    evidencePackDir: packDir,
  });

  assert.deepEqual(
    steps.map((step) => step.name),
    [
      'vendor evidence pack',
      'vendor return checklist',
      'webhook mock canary',
      'webhook delivery mock canary',
      'provider mock canary',
      'forensics mock canary',
      'settings UX contract',
      'live-safe runtime gate',
      'strict live-canary evidence gate',
    ],
  );
  assert.deepEqual(steps[0].args, ['tools/quality/vendor-evidence-pack-validate.mjs', packDir]);
  assert.deepEqual(steps[1].args, [
    'tools/quality/vendor-return-checklist.mjs',
    correctedReturnPath,
  ]);
  assert.deepEqual(steps.at(-1).args, [
    'tools/quality/vendor-integration-live-safe-check.mjs',
    '--require-live-canaries',
    '--evidence-file',
    path.join(packDir, 'vendor-live-canary-evidence.json'),
  ]);
});

test('strict readiness suite lets explicit paths override evidence pack derived paths', () => {
  const packDir = path.join('artifacts', 'vendor-integration', 'vendor-integration-20260626');
  const steps = buildReadinessSteps({
    strict: true,
    evidencePackDir: packDir,
    vendorReturnPath: 'artifacts/manual-vendor-return.md',
    evidenceFilePath: 'artifacts/manual-evidence.json',
  });

  assert.deepEqual(steps[1].args, [
    'tools/quality/vendor-return-checklist.mjs',
    'artifacts/manual-vendor-return.md',
  ]);
  assert.deepEqual(steps.at(-1).args, [
    'tools/quality/vendor-integration-live-safe-check.mjs',
    '--require-live-canaries',
    '--evidence-file',
    'artifacts/manual-evidence.json',
  ]);
});

test('strict readiness suite validates returned checklist and live-canary evidence', () => {
  const steps = buildReadinessSteps({
    strict: true,
    vendorReturnPath: 'artifacts/vendor-return.md',
    evidenceFilePath: 'artifacts/vendor-live-canary-evidence.json',
  });

  assert.deepEqual(
    steps.map((step) => step.name),
    [
      'vendor return checklist',
      'webhook mock canary',
      'webhook delivery mock canary',
      'provider mock canary',
      'forensics mock canary',
      'settings UX contract',
      'live-safe runtime gate',
      'strict live-canary evidence gate',
    ],
  );

  assert.deepEqual(steps[0].args, [
    'tools/quality/vendor-return-checklist.mjs',
    'artifacts/vendor-return.md',
  ]);
  assert.deepEqual(steps.at(-1).args, [
    'tools/quality/vendor-integration-live-safe-check.mjs',
    '--require-live-canaries',
    '--evidence-file',
    'artifacts/vendor-live-canary-evidence.json',
  ]);
});

test('strict readiness suite can read vendor return and evidence paths from env', () => {
  const options = parseArgs(['--strict'], {
    VEYVIZ_VENDOR_RETURN_FILE: 'artifacts/vendor-return.md',
    VEYVIZ_VENDOR_CANARY_EVIDENCE_FILE: 'artifacts/vendor-live-canary-evidence.json',
  });

  assert.equal(options.strict, true);
  assert.equal(options.vendorReturnPath, 'artifacts/vendor-return.md');
  assert.equal(options.evidenceFilePath, 'artifacts/vendor-live-canary-evidence.json');
  assert.doesNotThrow(() => buildReadinessSteps(options));
});

test('strict readiness suite can read an evidence pack path from env', () => {
  const packDir = path.join('artifacts', 'vendor-integration', 'vendor-integration-20260626');
  const correctedReturnPath = path.join(packDir, 'veyviz-vendor-corrected-return-template-v1.md');
  const options = parseArgs(['--strict'], {
    VEYVIZ_VENDOR_EVIDENCE_PACK_DIR: packDir,
  });

  assert.equal(options.strict, true);
  assert.equal(options.evidencePackDir, packDir);
  assert.equal(options.vendorReturnPath, correctedReturnPath);
  assert.equal(options.evidenceFilePath, path.join(packDir, 'vendor-live-canary-evidence.json'));
  assert.doesNotThrow(() => buildReadinessSteps(options));
});

test('readiness suite can write an archival JSON summary', () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'veyviz-readiness-summary-'));
  try {
    const summaryPath = path.join(tempDir, 'activation-summary.json');
    const summary = summarizeReadinessResults(
      [
        { name: 'webhook mock canary', ok: true, status: 0 },
        { name: 'live-safe runtime gate', ok: true, status: 0 },
      ],
      {
        strict: false,
        evidencePackDir: 'artifacts/vendor-integration/vendor-integration-demo',
      },
    );

    assert.equal(writeReadinessSummaryFile(summary, summaryPath), summaryPath);

    const written = JSON.parse(readFileSync(summaryPath, 'utf8'));
    assert.equal(written.veyvizSideReady, true);
    assert.equal(written.productionActivationReady, false);
    assert.equal(written.evidencePackDir, 'artifacts/vendor-integration/vendor-integration-demo');
    assert.ok(
      written.activationBlockers.includes(
        'corrected vendor return checklist accepted by check:vendor-return-checklist',
      ),
    );
    assert.match(written.generatedAt, /^\d{4}-\d{2}-\d{2}T/u);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('readiness summary fails closed when any gate fails', () => {
  const summary = summarizeReadinessResults([
    { name: 'webhook mock canary', ok: true, status: 0 },
    { name: 'live-safe runtime gate', ok: false, status: 1 },
  ]);

  assert.equal(summary.ok, false);
  assert.equal(summary.veyvizSideReady, false);
  assert.equal(summary.productionActivationReady, false);
  assert.deepEqual(summary.failedSteps, ['live-safe runtime gate']);
  assert.deepEqual(summary.activationBlockers, [
    'Fix failed readiness gates: live-safe runtime gate',
  ]);
  assert.equal(summary.mode, 'non-strict');
  assert.equal(summary.evidencePackDir, null);
});

test('readiness summary carries failed gate check details for release evidence', () => {
  const summary = summarizeReadinessResults([
    {
      name: 'vendor return checklist',
      ok: false,
      status: 1,
      stdout: [
        'PASS browser host uses current app host - Expected https://hub.veyviz.com.',
        'FAIL tenant id uses current value - Expected kgf-studio and no standalone kgf tenant alias.',
        'FAIL ingest host uses current edge - Expected https://hubingest.veyviz.com.',
      ].join('\n'),
      stderr: '',
    },
  ]);

  assert.deepEqual(summary.failedSteps, ['vendor return checklist']);
  assert.deepEqual(summary.failedGateDetails, [
    {
      step: 'vendor return checklist',
      checks: [
        {
          name: 'tenant id uses current value',
          detail: 'Expected kgf-studio and no standalone kgf tenant alias.',
        },
        {
          name: 'ingest host uses current edge',
          detail: 'Expected https://hubingest.veyviz.com.',
        },
      ],
    },
  ]);
});

test('readiness summary keeps pending external evidence explicit in non-strict mode', () => {
  const summary = summarizeReadinessResults(
    [
      { name: 'webhook mock canary', ok: true, status: 0 },
      { name: 'provider mock canary', ok: true, status: 0 },
      { name: 'forensics mock canary', ok: true, status: 0 },
      { name: 'live-safe runtime gate', ok: true, status: 0 },
    ],
    { strict: false },
  );

  assert.equal(summary.ok, true);
  assert.equal(summary.veyvizSideReady, true);
  assert.equal(summary.productionActivationReady, false);
  assert.match(summary.generatedAt, /^\d{4}-\d{2}-\d{2}T/u);
  assert.equal(summary.mode, 'non-strict');
  assert.ok(
    summary.pendingExternalEvidence.includes(
      'corrected vendor return checklist accepted by check:vendor-return-checklist',
    ),
  );
  assert.ok(summary.pendingExternalEvidence.includes('vendor KGF tenant/host contract evidence'));
  assert.ok(
    summary.pendingExternalEvidence.includes(
      'service-client bootstrap and tenant-scoped SAN evidence',
    ),
  );
  assert.ok(
    summary.pendingExternalEvidence.includes('wrong-tenant service-client denial evidence'),
  );
  assert.ok(
    summary.pendingExternalEvidence.includes('topology endpoint or no-push decision evidence'),
  );
  assert.ok(summary.pendingExternalEvidence.includes('watchlist webhook receiver evidence'));
  assert.ok(
    summary.pendingExternalEvidence.includes(
      'topology webhook receiver evidence when push mode is used',
    ),
  );
  assert.ok(summary.pendingExternalEvidence.includes('alert email delivery evidence'));
  assert.ok(summary.pendingExternalEvidence.includes('alert WhatsApp delivery evidence'));
  assert.ok(summary.pendingExternalEvidence.includes('report SMTP auth preflight evidence'));
  assert.ok(summary.pendingExternalEvidence.includes('report email delivery evidence'));
  assert.ok(
    summary.pendingExternalEvidence.includes(
      'forensics processor activation and callback evidence',
    ),
  );
  assert.deepEqual(summary.activationBlockers, summary.pendingExternalEvidence);
  assert.match(summary.operatorNextStep, /collect the pending external evidence/iu);
  assert.match(summary.operatorNextStep, /--evidence-pack/u);
});

test('readiness summary removes pending evidence that already has current references', () => {
  const summary = summarizeReadinessResults(
    [
      { name: 'webhook mock canary', ok: true, status: 0 },
      { name: 'provider mock canary', ok: true, status: 0 },
      { name: 'forensics mock canary', ok: true, status: 0 },
      { name: 'live-safe runtime gate', ok: true, status: 0 },
    ],
    {
      strict: false,
      liveCanaryEvidence: {
        serviceClientBootstrap:
          'artifact:artifacts/live-war-room/current/service-client-proof.json#tenantSan',
        wrongTenantDenied:
          'artifact:artifacts/live-war-room/current/service-client-proof.json#wrongTenantStatus400',
      },
    },
  );

  assert.equal(summary.ok, true);
  assert.equal(summary.productionActivationReady, false);
  assert.ok(
    !summary.pendingExternalEvidence.includes(
      'service-client bootstrap and tenant-scoped SAN evidence',
    ),
  );
  assert.ok(
    !summary.pendingExternalEvidence.includes('wrong-tenant service-client denial evidence'),
  );
  assert.ok(summary.pendingExternalEvidence.includes('vendor KGF tenant/host contract evidence'));
  assert.deepEqual(summary.activationBlockers, summary.pendingExternalEvidence);
  assert.deepEqual(summary.satisfiedExternalEvidence, [
    {
      key: 'serviceClientBootstrap',
      label: 'service-client bootstrap and tenant-scoped SAN evidence',
      reference: 'artifact:artifacts/live-war-room/current/service-client-proof.json#tenantSan',
    },
    {
      key: 'wrongTenantDenied',
      label: 'wrong-tenant service-client denial evidence',
      reference:
        'artifact:artifacts/live-war-room/current/service-client-proof.json#wrongTenantStatus400',
    },
  ]);
});

test('readiness summary removes vendor return blocker after checklist gate passes', () => {
  const summary = summarizeReadinessResults(
    [
      { name: 'vendor return checklist', ok: true, status: 0 },
      { name: 'webhook mock canary', ok: true, status: 0 },
      { name: 'provider mock canary', ok: true, status: 0 },
      { name: 'forensics mock canary', ok: true, status: 0 },
      { name: 'live-safe runtime gate', ok: true, status: 0 },
    ],
    { strict: false, vendorReturnPath: 'artifacts/vendor-return.md' },
  );

  assert.equal(summary.ok, true);
  assert.equal(summary.productionActivationReady, false);
  assert.ok(
    !summary.pendingExternalEvidence.includes(
      'corrected vendor return checklist accepted by check:vendor-return-checklist',
    ),
  );
  assert.ok(summary.pendingExternalEvidence.includes('vendor KGF tenant/host contract evidence'));
  assert.deepEqual(summary.activationBlockers, summary.pendingExternalEvidence);
});

test('readiness summary reports failed gates even when evidence file cannot be read', () => {
  const summary = summarizeReadinessResults(
    [
      { name: 'vendor evidence pack', ok: false, status: 1 },
      { name: 'live-safe runtime gate', ok: true, status: 0 },
    ],
    {
      strict: false,
      evidenceFilePath: 'artifacts/missing-evidence-file.json',
      liveCanaryEvidence: {
        serviceClientBootstrap:
          'artifact:artifacts/live-war-room/current/service-client-proof.json#tenantSan',
      },
    },
  );

  assert.equal(summary.ok, false);
  assert.deepEqual(summary.failedSteps, ['vendor evidence pack']);
  assert.deepEqual(summary.activationBlockers, [
    'Fix failed readiness gates: vendor evidence pack',
  ]);
});

test('strict readiness summary marks production activation ready only when all strict gates pass', () => {
  const summary = summarizeReadinessResults(
    [
      { name: 'vendor return checklist', ok: true, status: 0 },
      { name: 'webhook mock canary', ok: true, status: 0 },
      { name: 'strict live-canary evidence gate', ok: true, status: 0 },
    ],
    { strict: true },
  );

  assert.equal(summary.ok, true);
  assert.equal(summary.veyvizSideReady, true);
  assert.equal(summary.productionActivationReady, true);
  assert.equal(summary.mode, 'strict');
  assert.deepEqual(summary.pendingExternalEvidence, []);
  assert.deepEqual(summary.activationBlockers, []);
  assert.deepEqual(summary.failedGateDetails, []);
  assert.match(summary.operatorNextStep, /production activation evidence is complete/iu);
});

test('package exposes non-strict and strict vendor integration readiness commands', () => {
  const packageJson = JSON.parse(readFileSync('package.json', 'utf8'));

  assert.equal(
    packageJson.scripts['check:vendor-integration:webhook-delivery-mock-canary'],
    'node tools/quality/vendor-webhook-delivery-mock-canary.mjs',
  );
  assert.equal(
    packageJson.scripts['check:vendor-integration:webhook-live-canary'],
    'node tools/quality/vendor-webhook-live-canary.mjs',
  );
  assert.equal(
    packageJson.scripts['check:vendor-integration:readiness'],
    'node tools/quality/vendor-integration-readiness-suite.mjs',
  );
  assert.equal(
    packageJson.scripts['check:vendor-integration:readiness-report'],
    'node tools/quality/vendor-integration-readiness-suite.mjs --summary-out artifacts/vendor-integration/latest-readiness-summary.json',
  );
  assert.equal(
    packageJson.scripts['check:vendor-integration:strict-readiness'],
    'node tools/quality/vendor-integration-readiness-suite.mjs --strict',
  );
  assert.equal(
    packageJson.scripts['check:vendor-integration:strict-readiness-report'],
    'node tools/quality/vendor-integration-readiness-suite.mjs --strict --summary-out artifacts/vendor-integration/latest-strict-readiness-summary.json',
  );
});
