import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from './mobileMediaTestLoader.mjs';

const module = loadServiceModule('mobileRecordingPlaybackRuntime.ts');

test('creates an ephemeral authenticated progressive source without putting bearer material in the URL', async () => {
  const sources = [];
  const runtime = new module.ExpoRecordingPlaybackRuntime({
    apiBaseUrl: 'https://hub.veyviz.com/api',
    onSource: (source) => sources.push(source),
  });
  const result = await runtime.startPlayback({
    session: { accessToken: 'access-secret', tenantId: 'tenant-a' },
    recordingId: 'recording:1',
  });

  assert.equal(result.ok, true);
  assert.equal(
    sources[0].uri,
    'https://hub.veyviz.com/api/mobile/v1/recordings/recording%3A1/clip',
  );
  assert.equal(sources[0].headers.authorization, 'Bearer access-secret');
  assert.equal(sources[0].contentType, 'progressive');
  assert.equal(sources[0].useCaching, false);
  assert.doesNotMatch(sources[0].uri, /access-secret|token|sig=/i);
  assert.doesNotMatch(JSON.stringify(result), /access-secret|authorization|url|uri|token/i);

  runtime.clear();
  assert.equal(sources[1], undefined);
});

test('rejects insecure API roots and unsafe recording identifiers before exposing a source', async () => {
  const sources = [];
  const insecure = new module.ExpoRecordingPlaybackRuntime({
    apiBaseUrl: 'http://hub.veyviz.com',
    onSource: (source) => sources.push(source),
  });
  const result = await insecure.startPlayback({
    session: { accessToken: 'access-secret' },
    recordingId: '../other-tenant',
  });

  assert.equal(result.ok, false);
  assert.deepEqual(sources, [undefined]);
});
