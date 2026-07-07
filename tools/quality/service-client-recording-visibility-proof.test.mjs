import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  buildRecordingVisibilityProofPlan,
  evaluateRecordingVisibility,
} from './service-client-recording-visibility-proof.mjs';

const tmpDir = join(process.cwd(), '.tmp', 'service-client-recording-visibility-proof-test');

function writeProof(name, tenantId, recordingId) {
  mkdirSync(tmpDir, { recursive: true });
  const path = join(tmpDir, name);
  writeFileSync(
    path,
    `${JSON.stringify(
      {
        suite: 'external-service-lpr-recording-live-proof',
        ok: true,
        tenantId,
        requestSummary: {
          recordingId,
        },
      },
      null,
      2,
    )}\n`,
  );
  return path;
}

test('recording visibility proof plan resolves proof files without serializing passwords', () => {
  rmSync(tmpDir, { recursive: true, force: true });
  const kgfProof = writeProof('kgf.json', 'kgf-studio', 'kgf-recording-1');
  const pukProof = writeProof(
    'pukalakkatt.json',
    'pukalakkatt-builders',
    'puk-recording-1',
  );

  const plan = buildRecordingVisibilityProofPlan({
    tenants: [
      {
        tenantId: 'kgf-studio',
        username: 'kgf@example.test',
        password: 'secret-a',
        proofFile: kgfProof,
      },
      {
        tenantId: 'pukalakkatt-builders',
        username: 'puk@example.test',
        password: 'secret-b',
        proofFile: pukProof,
      },
    ],
  });

  assert.equal(plan.suite, 'service-client-recording-visibility-proof');
  assert.deepEqual(
    plan.tenants.map((tenant) => tenant.recordingId),
    ['kgf-recording-1', 'puk-recording-1'],
  );
  assert.equal(JSON.stringify(plan).includes('secret-a'), false);
  assert.equal(JSON.stringify(plan).includes('secret-b'), false);
});

test('recording visibility proof requires the expected recording and rejects leaks', () => {
  const result = evaluateRecordingVisibility({
    tenant: {
      tenantId: 'kgf-studio',
      recordingId: 'kgf-recording-1',
    },
    otherRecordingIds: ['puk-recording-1'],
    recordingsResponse: {
      status: 200,
      json: {
        data: [{ id: 'kgf-recording-1', cameraId: 'cam-03' }],
      },
      text: '{"id":"kgf-recording-1"}',
    },
    signedUrlResponse: {
      status: 200,
      json: {
        signedUrl: 'https://storage.googleapis.com/bucket/object?X-Goog-Signature=abc',
      },
      text: '{"signedUrl":"redacted"}',
    },
    signedFetchStatus: 200,
  });

  assert.equal(result.ok, true);
  assert.deepEqual(
    result.checks.map((check) => check.id),
    [
      'recordings-api-status',
      'own-recording-visible',
      'signed-recording-url-status',
      'signed-recording-url-present',
      'signed-recording-url-structure',
      'signed-recording-url-fetches',
      'other-tenant-recording-ids-absent',
    ],
  );

  const leaked = evaluateRecordingVisibility({
    tenant: {
      tenantId: 'kgf-studio',
      recordingId: 'kgf-recording-1',
    },
    otherRecordingIds: ['puk-recording-1'],
    recordingsResponse: {
      status: 200,
      json: {
        data: [{ id: 'kgf-recording-1' }, { id: 'puk-recording-1' }],
      },
      text: '{"id":"kgf-recording-1","other":"puk-recording-1"}',
    },
    signedUrlResponse: {
      status: 200,
      json: { signedUrl: 'https://storage.googleapis.com/bucket/object?X-Goog-Signature=abc' },
      text: '{}',
    },
    signedFetchStatus: 200,
  });

  assert.equal(leaked.ok, false);
  assert.match(
    leaked.checks.find((check) => check.id === 'other-tenant-recording-ids-absent').detail,
    /puk-recording-1/u,
  );
});

test('recording visibility proof records whether playback URL is really signed', () => {
  const result = evaluateRecordingVisibility({
    tenant: {
      tenantId: 'kgf-studio',
      recordingId: 'kgf-recording-1',
    },
    otherRecordingIds: [],
    recordingsResponse: {
      status: 200,
      json: {
        data: [{ id: 'kgf-recording-1', cameraId: 'cam-03' }],
      },
      text: '{"id":"kgf-recording-1"}',
    },
    signedUrlResponse: {
      status: 200,
      json: {
        signedUrl: 'https://storage.googleapis.com/bucket/tenants/kgf-studio/recordings/a.mp4',
      },
      text: '{"signedUrl":"redacted"}',
    },
    signedFetchStatus: 403,
  });

  const structure = result.checks.find((check) => check.id === 'signed-recording-url-structure');

  assert.equal(result.ok, false);
  assert.equal(structure.ok, false);
  assert.equal(structure.hasSigningQuery, false);
  assert.equal(structure.queryParamCount, 0);
});
