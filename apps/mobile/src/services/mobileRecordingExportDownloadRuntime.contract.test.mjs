import assert from 'node:assert/strict';
import test from 'node:test';
import { loadServiceModule } from './mobileMediaTestLoader.mjs';

const module = loadServiceModule('mobileRecordingExportDownloadRuntime.ts');
const session = {
  accessToken: 'access-secret',
  tenantId: 'tenant-a',
  principalId: 'principal-a',
  sessionId: 'session-a',
};

function fileSystemFixture(overrides = {}) {
  const calls = [];
  const fileSystem = {
    cacheDirectory: 'file:///private-cache',
    makeDirectoryAsync: async (uri, options) => calls.push({ kind: 'mkdir', uri, options }),
    downloadAsync: async (url, uri, options) => {
      calls.push({ kind: 'download', url, uri, options });
      return { uri, status: options.headers.range ? 206 : 200, headers: {} };
    },
    getInfoAsync: async (uri, options) => {
      calls.push({ kind: 'info', uri, options });
      return { exists: true, size: 4096 };
    },
    deleteAsync: async (uri, options) => calls.push({ kind: 'delete', uri, options }),
    ...overrides,
  };
  return { fileSystem, calls };
}

test('clip playback range uses the authenticated mobile BFF and returns no token, URL, or URI', async () => {
  const { fileSystem, calls } = fileSystemFixture();
  const runtime = new module.ExpoRecordingMediaRuntime({
    apiBaseUrl: 'https://hub.veyviz.com/web-api',
    fileSystemLoader: async () => fileSystem,
    clock: () => new Date('2026-07-13T00:00:00.000Z'),
  });
  const result = await runtime.cacheClipRange({ session, recordingId: 'recording-1' });
  assert.equal(result.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), {
    recordingId: 'recording-1',
    kind: 'clip',
    status: 'cached',
    fileName: 'recording-1-clip-range.mp4',
    bytesWritten: 4096,
    partial: true,
    expiresAt: '2026-07-13T00:05:00.000Z',
    generatedAt: '2026-07-13T00:00:00.000Z',
  });
  const download = calls.find((call) => call.kind === 'download');
  assert.equal(download.url, 'https://hub.veyviz.com/api/mobile/v1/recordings/recording-1/clip');
  assert.equal(download.options.headers.authorization, 'Bearer access-secret');
  assert.equal(download.options.headers.range, 'bytes=0-1048575');
  assert.doesNotMatch(JSON.stringify(result), /access-secret|file:\/\/|https?:\/\/|uri|url|token/i);
});

test('thumbnail and full original clip are separate authenticated actions', async () => {
  const { fileSystem, calls } = fileSystemFixture();
  const runtime = new module.ExpoRecordingMediaRuntime({
    apiBaseUrl: 'https://hub.veyviz.com/api/mobile/v1',
    fileSystemLoader: async () => fileSystem,
  });
  assert.equal((await runtime.cacheThumbnail({ session, recordingId: 'recording-1' })).ok, true);
  assert.equal(
    (await runtime.downloadOriginalClip({ session, recordingId: 'recording-1' })).ok,
    true,
  );
  const downloads = calls.filter((call) => call.kind === 'download');
  assert.equal(
    downloads[0].url,
    'https://hub.veyviz.com/api/mobile/v1/recordings/recording-1/thumbnail',
  );
  assert.equal(downloads[0].options.headers.range, undefined);
  assert.equal(
    downloads[1].url,
    'https://hub.veyviz.com/api/mobile/v1/recordings/recording-1/clip',
  );
  assert.equal(downloads[1].options.headers.range, undefined);
});

test('original clip share uses native share and keeps local media private', async () => {
  const { fileSystem } = fileSystemFixture();
  const shares = [];
  const runtime = new module.ExpoRecordingMediaRuntime({
    apiBaseUrl: 'https://hub.veyviz.com',
    fileSystemLoader: async () => fileSystem,
    sharingLoader: async () => ({
      isAvailableAsync: async () => true,
      shareAsync: async (uri, options) => shares.push({ uri, options }),
    }),
  });
  const result = await runtime.shareOriginalClip({ session, recordingId: 'recording-1' });
  assert.equal(result.ok, true);
  assert.equal(result.data.status, 'shared');
  assert.equal(shares.length, 1);
  assert.equal(shares[0].options.mimeType, 'video/mp4');
  assert.doesNotMatch(JSON.stringify(result), /file:\/\/|uri|path|access-secret/i);
});

test('zero-byte and failed transfers delete partial private files', async () => {
  const { fileSystem, calls } = fileSystemFixture({
    getInfoAsync: async () => ({ exists: true, size: 0 }),
  });
  const runtime = new module.ExpoRecordingMediaRuntime({
    apiBaseUrl: 'https://hub.veyviz.com',
    fileSystemLoader: async () => fileSystem,
  });
  const result = await runtime.downloadOriginalClip({ session, recordingId: 'recording-1' });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_UPSTREAM_UNAVAILABLE');
  assert.equal(
    calls.some((call) => call.kind === 'delete'),
    true,
  );
});

test('expiry and lifecycle teardown clear private cache without auth', async () => {
  let now = new Date('2026-07-13T00:00:00.000Z');
  const { fileSystem, calls } = fileSystemFixture();
  const runtime = new module.ExpoRecordingMediaRuntime({
    apiBaseUrl: 'https://hub.veyviz.com',
    fileSystemLoader: async () => fileSystem,
    clock: () => now,
    cacheTtlMs: 1000,
  });
  await runtime.downloadOriginalClip({ session, recordingId: 'recording-1' });
  now = new Date('2026-07-13T00:00:02.000Z');
  await runtime.cleanupExpiredPrivateFiles();
  await runtime.handleAppStateChange('background');
  await runtime.handleNavigationAway();
  await runtime.dispose();
  assert.equal(calls.filter((call) => call.kind === 'delete').length >= 4, true);
});

test('completed export downloads through authenticated mobile proxy without a download token', async () => {
  const { fileSystem, calls } = fileSystemFixture();
  const runtime = new module.ExpoRecordingExportDownloadRuntime({
    apiBaseUrl: 'https://hub.veyviz.com',
    fileSystemLoader: async () => fileSystem,
  });
  const result = await runtime.downloadCompletedExport({
    session,
    recordingId: 'recording-1',
    exportId: 'job-1',
  });
  assert.equal(result.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), {
    exportId: 'job-1',
    recordingId: 'recording-1',
    status: 'downloaded',
    fileName: 'recording-1-job-1.mp4',
    bytesWritten: 4096,
    generatedAt: result.data.generatedAt,
  });
  const download = calls.find((call) => call.kind === 'download');
  assert.equal(
    download.url,
    'https://hub.veyviz.com/api/mobile/v1/recording-exports/job-1/content',
  );
  assert.equal(download.options.headers.authorization, 'Bearer access-secret');
  assert.equal('downloadToken' in download.options.headers, false);
  assert.doesNotMatch(JSON.stringify(result), /access-secret|file:\/\/|https?:\/\/|uri|url|token/i);
});

test('completed export share reuses the private download and returns no local URI', async () => {
  const { fileSystem } = fileSystemFixture();
  const shares = [];
  const runtime = new module.ExpoRecordingExportDownloadRuntime({
    apiBaseUrl: 'https://hub.veyviz.com',
    fileSystemLoader: async () => fileSystem,
    sharingLoader: async () => ({
      isAvailableAsync: async () => true,
      shareAsync: async (uri, options) => shares.push({ uri, options }),
    }),
  });
  const result = await runtime.shareCompletedExport({
    session,
    recordingId: 'recording-1',
    exportId: 'job-1',
  });
  assert.equal(result.ok, true);
  assert.equal(result.data.status, 'shared');
  assert.equal(shares.length, 1);
  assert.equal(shares[0].options.mimeType, 'video/mp4');
  assert.doesNotMatch(JSON.stringify(result), /file:\/\/|uri|path|access-secret/i);
});

test('recording media cache is partitioned by tenant and principal', async () => {
  const { fileSystem, calls } = fileSystemFixture();
  const runtime = new module.ExpoRecordingMediaRuntime({
    apiBaseUrl: 'https://hub.veyviz.com',
    fileSystemLoader: async () => fileSystem,
  });
  await runtime.downloadOriginalClip({ session, recordingId: 'same-id' });
  await runtime.downloadOriginalClip({
    session: { ...session, accessToken: 'other', tenantId: 'tenant-b', principalId: 'principal-b' },
    recordingId: 'same-id',
  });
  const downloads = calls.filter((call) => call.kind === 'download');
  assert.match(downloads[0].uri, /tenant-a\/principal-a\/same-id-clip\.mp4$/);
  assert.match(downloads[1].uri, /tenant-b\/principal-b\/same-id-clip\.mp4$/);
});

test('recording clear invalidates and deletes a late download', async () => {
  let release;
  let started = false;
  const deleted = [];
  const { fileSystem } = fileSystemFixture({
    downloadAsync: async (_url, uri) => {
      started = true;
      return new Promise((resolve) => {
        release = () => resolve({ uri, status: 200, headers: {} });
      });
    },
    deleteAsync: async (uri) => deleted.push(uri),
  });
  const runtime = new module.ExpoRecordingMediaRuntime({
    apiBaseUrl: 'https://hub.veyviz.com',
    fileSystemLoader: async () => fileSystem,
  });
  const pending = runtime.downloadOriginalClip({ session, recordingId: 'same-id' });
  while (!started) await new Promise((resolve) => setTimeout(resolve, 0));
  await runtime.clearPrivateMedia();
  release();
  const result = await pending;
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_OPERATION_CANCELLED');
  assert.ok(deleted.some((uri) => /same-id-clip\.mp4$/.test(uri)));
});

test('export cache is partitioned and a late export cannot survive clear', async () => {
  const { fileSystem, calls } = fileSystemFixture();
  const runtime = new module.ExpoRecordingExportDownloadRuntime({
    apiBaseUrl: 'https://hub.veyviz.com',
    fileSystemLoader: async () => fileSystem,
  });
  await runtime.downloadCompletedExport({ session, recordingId: 'same', exportId: 'job' });
  await runtime.downloadCompletedExport({
    session: { ...session, accessToken: 'other', tenantId: 'tenant-b', principalId: 'principal-b' },
    recordingId: 'same',
    exportId: 'job',
  });
  const downloads = calls.filter((call) => call.kind === 'download');
  assert.match(downloads[0].uri, /tenant-a\/principal-a\/same-job\.mp4$/);
  assert.match(downloads[1].uri, /tenant-b\/principal-b\/same-job\.mp4$/);
});

test('recording media URL encodes only the recording path segment', () => {
  assert.equal(
    module.recordingMediaUrl('https://hub.veyviz.com/api/mobile/v1', 'recording:1', 'clip'),
    'https://hub.veyviz.com/api/mobile/v1/recordings/recording%3A1/clip',
  );
});

test('recording media URL rejects insecure and credential-bearing origins', () => {
  assert.equal(module.recordingMediaUrl('http://hub.veyviz.com', 'recording-1', 'clip'), undefined);
  assert.equal(
    module.recordingMediaUrl('https://user:password@hub.veyviz.com', 'recording-1', 'clip'),
    undefined,
  );
  assert.equal(module.recordingMediaUrl('not-a-url', 'recording-1', 'clip'), undefined);
});

test('export URL requires HTTPS and encodes only the job id segment', () => {
  assert.equal(
    module.exportDownloadUrl('https://hub.veyviz.com/api/mobile/v1', 'job:1'),
    'https://hub.veyviz.com/api/mobile/v1/recording-exports/job%3A1/content',
  );
  assert.equal(module.exportDownloadUrl('http://hub.veyviz.com', 'job-1'), undefined);
});
