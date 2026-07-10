import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  runSelfTest,
  validateMobileV1ReleaseEvidenceManifest,
} from './mobile-v1-release-evidence-finalizer.mjs';
import { buildMobileV1ReleaseManifestTemplate } from './mobile-v1-release-manifest-template.mjs';

test('mobile v1 release evidence finalizer self-test passes', () => {
  const result = runSelfTest();
  assert.equal(result.status, 'passed');
  assert.ok(result.checks >= 30);
});

test('mobile v1 release evidence finalizer rejects unsafe incomplete manifest', () => {
  const result = validateMobileV1ReleaseEvidenceManifest({
    suite: 'mobile-v1-release-evidence-final',
    runId: 'bad',
    environment: 'production',
    status: 'passed',
    decision: 'advance',
    window: { startedAt: '2026-07-09T12:00:00.000Z', endedAt: '2026-07-09T13:00:00.000Z' },
    evidenceRefs: { endpointEvidence: 'artifact:artifacts/mobile-v1/endpoint-evidence/summary.json' },
    dodRows: [{ id: 1, status: 'partial', evidenceRefs: ['artifact:artifacts/mobile-v1/release-final/dod-1.json'] }],
    checks: { allDodRowsPassed: false },
    notes: 'rtsp://camera.example.test/private',
  });
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /dodRows row 1 must be passed/);
  assert.match(result.errors.join('\n'), /evidenceRefs.loadEvidence/);
  assert.match(result.errors.join('\n'), /forbidden evidence content/);
});
test('mobile v1 release evidence finalizer rejects smuggled direct URL refs and bare prefixes', () => {
  const manifest = {
    suite: 'mobile-v1-release-evidence-final',
    runId: 'mobile-v1-final-20260709-1200',
    environment: 'production',
    status: 'passed',
    decision: 'hold',
    window: { startedAt: '2026-07-09T12:00:00.000Z', endedAt: '2026-07-09T13:00:00.000Z' },
    evidenceRefs: {
      endpointEvidence: 'artifact:artifacts/mobile-v1/https://prod.example.test/evidence',
      loadEvidence: 'artifact:artifacts/mobile-v1/load-evidence/run/summary.json',
      uatEvidence: 'artifact:artifacts/mobile-v1/uat-evidence/run/summary.json',
      observabilityEvidence: 'artifact:artifacts/mobile-v1/observability-evidence/run/summary.json',
      canaryEvidence: 'artifact:artifacts/mobile-v1/canary-evidence/run/summary.json',
      webRegressionEvidence: 'artifact:artifacts/mobile-v1/web-regression/run/summary.json',
      nativeDeviceEvidence: 'artifact:artifacts/mobile-v1/native-device/run/summary.json',
      mediaEvidence: 'artifact:artifacts/mobile-v1/media/run/summary.json',
      pushEvidence: 'artifact:artifacts/mobile-v1/push/run/summary.json',
      storageExportEvidence: 'artifact:artifacts/mobile-v1/storage-export/run/summary.json',
      rollbackEvidence: 'artifact:artifacts/mobile-v1/rollback/run/summary.json',
    },
    dodRows: Array.from({ length: 13 }, (_, index) => ({
      id: index + 1,
      status: 'passed',
      evidenceRefs: [index === 0 ? 'evidence://mobile-v1/' : `artifact:artifacts/mobile-v1/release-final/dod-${index + 1}.json`],
    })),
    checks: {
      allDodRowsPassed: true,
      sameWindowEvidence: true,
      webRegressionPassed: true,
      tenantIsolationPassed: true,
      auditReadbackPassed: true,
      loadPassed: true,
      uatPassed: true,
      canaryRollbackReady: true,
      secretsRedacted: true,
      noGoConditionsAbsent: true,
    },
  };

  const result = validateMobileV1ReleaseEvidenceManifest(manifest);
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /evidenceRefs.endpointEvidence/);
  assert.match(result.errors.join('\n'), /dodRows row 1 has unsafe evidence ref/);
});

test('mobile v1 release evidence finalizer rejects broad ticket refs', () => {
  const result = validateMobileV1ReleaseEvidenceManifest({
    suite: 'mobile-v1-release-evidence-final',
    runId: 'mobile-v1-final-20260709-1200',
    environment: 'staging',
    status: 'passed',
    decision: 'hold',
    window: { startedAt: '2026-07-09T12:00:00.000Z', endedAt: '2026-07-09T13:00:00.000Z' },
    evidenceRefs: Object.fromEntries([
      'endpointEvidence',
      'loadEvidence',
      'uatEvidence',
      'observabilityEvidence',
      'canaryEvidence',
      'webRegressionEvidence',
      'nativeDeviceEvidence',
      'mediaEvidence',
      'pushEvidence',
      'storageExportEvidence',
      'rollbackEvidence',
    ].map((area) => [area, area === 'endpointEvidence' ? 'ticket://OPS-123' : `artifact:artifacts/mobile-v1/${area}/summary.json`])),
    dodRows: Array.from({ length: 13 }, (_, index) => ({
      id: index + 1,
      status: 'passed',
      evidenceRefs: [`artifact:artifacts/mobile-v1/release-final/dod-${index + 1}.json`],
    })),
    checks: {
      allDodRowsPassed: true,
      sameWindowEvidence: true,
      webRegressionPassed: true,
      tenantIsolationPassed: true,
      auditReadbackPassed: true,
      loadPassed: true,
      uatPassed: true,
      canaryRollbackReady: true,
      secretsRedacted: true,
      noGoConditionsAbsent: true,
    },
  });

  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /evidenceRefs.endpointEvidence/);
});
test('mobile v1 release evidence finalizer rejects non-bundle refs for final evidence areas', () => {
  const manifest = {
    suite: 'mobile-v1-release-evidence-final',
    runId: 'mobile-v1-final-20260709-1200',
    environment: 'staging',
    status: 'passed',
    decision: 'hold',
    window: { startedAt: '2026-07-09T12:00:00.000Z', endedAt: '2026-07-09T13:00:00.000Z' },
    evidenceRefs: {
      endpointEvidence: 'evidence://mobile-v1/not-the-bundle/endpoint',
      loadEvidence: 'artifact:artifacts/mobile-v1/load-evidence/run/summary.json',
      uatEvidence: 'artifact:artifacts/mobile-v1/uat-evidence/run/summary.json',
      observabilityEvidence: 'artifact:artifacts/mobile-v1/observability-evidence/run/summary.json',
      canaryEvidence: 'artifact:artifacts/mobile-v1/canary-evidence/run/summary.json',
      webRegressionEvidence: 'artifact:artifacts/mobile-v1/web-regression/run/summary.json',
      nativeDeviceEvidence: 'artifact:artifacts/mobile-v1/native-device/run/summary.json',
      mediaEvidence: 'artifact:artifacts/mobile-v1/media/run/summary.json',
      pushEvidence: 'artifact:artifacts/mobile-v1/push/run/summary.json',
      storageExportEvidence: 'artifact:artifacts/mobile-v1/storage-export/run/summary.json',
      rollbackEvidence: 'artifact:artifacts/mobile-v1/rollback/run/summary.json',
    },
    dodRows: Array.from({ length: 13 }, (_, index) => ({
      id: index + 1,
      status: 'passed',
      evidenceRefs: [`artifact:artifacts/mobile-v1/release-final/dod-${index + 1}.json`],
    })),
    checks: {
      allDodRowsPassed: true,
      sameWindowEvidence: true,
      webRegressionPassed: true,
      tenantIsolationPassed: true,
      auditReadbackPassed: true,
      loadPassed: true,
      uatPassed: true,
      canaryRollbackReady: true,
      secretsRedacted: true,
      noGoConditionsAbsent: true,
    },
  };

  const result = validateMobileV1ReleaseEvidenceManifest(manifest);
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /evidenceRefs\.endpointEvidence must be exact final bundle artifact ref/);
});

test('mobile v1 release evidence finalizer rejects missing referenced artifacts', () => {
  const artifactRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'veyviz-finalizer-missing-'));
  try {
    const manifest = buildMobileV1ReleaseManifestTemplate({
      runId: 'mobile-v1-final-20260710-1200',
      decision: 'advance',
      startedAt: '2026-07-10T12:00:00.000Z',
      endedAt: '2026-07-10T13:00:00.000Z',
    });
    const result = validateMobileV1ReleaseEvidenceManifest(manifest, { artifactRoot });
    assert.equal(result.ok, false);
    assert.match(result.errors.join('\n'), /endpointEvidence artifact does not exist/);
    assert.match(result.errors.join('\n'), /dodRows row 13 artifact does not exist/);
  } finally {
    fs.rmSync(artifactRoot, { recursive: true, force: true });
  }
});

test('mobile v1 release evidence finalizer rejects reversed windows and contradictory duplicate rows', () => {
  const manifest = buildMobileV1ReleaseManifestTemplate({
    runId: 'mobile-v1-final-20260710-1200',
    decision: 'advance',
    startedAt: '2026-07-10T14:00:00.000Z',
    endedAt: '2026-07-10T13:00:00.000Z',
  });
  manifest.dodRows.push({ ...manifest.dodRows[0], status: 'failed' });

  const result = validateMobileV1ReleaseEvidenceManifest(manifest, { requireArtifacts: false });
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /window.startedAt must not be after window.endedAt/);
  assert.match(result.errors.join('\n'), /dodRows row 1 must be unique/);
  assert.match(result.errors.join('\n'), /dodRows must contain exactly 13 rows/);
});
