import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { AiForensicsPhotoSearchInputSchema } = require('../dist/ai-wakeup-v1.js');

const input = { schemaVersion: 'veyviz.forensics.photo-search-input.v1',
  source: { type: 'registered_recording', recordingId: 'recording-1', cameraRef: 'camera-1', scopeRef: 'site-1',
    scopeKind: 'site', url: 'https://media.example/recording', interval: { from: '2026-11-10T00:00:00.000Z', to: '2026-11-10T00:01:00.000Z' } },
  subject: { photoSubjectRef: 'subject-1', objectVersion: 'generation-1', sha256: `sha256:${'a'.repeat(64)}`,
    contentType: 'image/png', byteLength: 4, policyRevision: 'policy-1' } };
test('photo claim input preserves the version-bound subject without a Watchlist person or photo URL', () => {
  assert.equal(AiForensicsPhotoSearchInputSchema.safeParse(input).success, true);
  for (const subject of [{ ...input.subject, personRef: 'person-1' }, { ...input.subject, photoUrl: 'https://media.example/photo' },
    { ...input.subject, sha256: 'client-asserted' }, { ...input.subject, byteLength: 25 * 1024 * 1024 + 1 }])
    assert.equal(AiForensicsPhotoSearchInputSchema.safeParse({ ...input, subject }).success, false);
});
