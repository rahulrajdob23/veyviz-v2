import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from '../../../../../node_modules/.pnpm/node_modules/esbuild/lib/main.js';
import { pathToFileURL } from 'node:url';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const directory = await mkdtemp(join(tmpdir(), 'veyviz-recordings-'));
const outfile = join(directory, 'policy.mjs');
await build({
  entryPoints: [new URL('./recordingPresentation.ts', import.meta.url).pathname.slice(1)],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
});
const policy = await import(pathToFileURL(outfile).href);
const summary = {
  recordingId: 'rec-1',
  camera: { resourceId: 'camera-resource-1', cameraId: 'cam-1' },
  location: { cameraName: 'North entrance', siteName: 'Main site' },
  startedAt: '2026-07-21T10:00:00.000Z',
  endedAt: '2026-07-21T10:02:05.000Z',
  availability: 'available',
  freshness: { generatedAt: '2026-07-21T10:03:00.000Z', completeness: 'complete' },
  thumbnailPath: '/api/mobile/v1/recordings/rec-1/thumbnail',
};

test('accepts only owner-provided typed recording summaries', () => {
  assert.equal(
    policy.recordingSummaryFromOwner({ id: 'rec-1', mobileP0: summary }).recordingId,
    'rec-1',
  );
  assert.equal(policy.recordingSummaryFromOwner({ id: 'rec-1', cameraId: 'floor-cam' }), null);
});
test('does not construct or infer canonical camera identity', () => {
  assert.equal(
    policy.recordingSummaryFromOwner({
      id: 'rec-1',
      mobileP0: { ...summary, camera: { cameraId: 'cam-1' } },
    }),
    null,
  );
});
test('creates exact bounded time windows', () => {
  assert.deepEqual(policy.recordingTimeFilter('24h', 200_000_000), {
    from: 113_600_000,
    to: 200_000_000,
  });
  assert.deepEqual(policy.recordingTimeFilter('all', 10), {});
});
test('accepts typed detail and exact owner relationship only', () => {
  const detail = {
    ...summary,
    clipPath: '/api/mobile/v1/recordings/rec-1/clip',
    relationship: { cameraResourceId: 'camera-resource-1', alertId: 'alert-1', relation: 'direct' },
  };
  assert.equal(
    policy.recordingDetailFromOwner({
      recording: { id: 'rec-1' },
      media: { clipPath: '', thumbnailPath: '' },
      p0: detail,
    }).relationship.alertId,
    'alert-1',
  );
});
test('private media URL refuses non-HTTPS and non-recording paths', () => {
  assert.equal(
    policy.privateMediaUrl('https://app.veyviz.com', summary.thumbnailPath),
    `https://app.veyviz.com${summary.thumbnailPath}`,
  );
  assert.throws(() => policy.privateMediaUrl('http://app.veyviz.com', summary.thumbnailPath));
  assert.throws(() =>
    policy.privateMediaUrl('https://app.veyviz.com', '/api/mobile/v1/alerts/a/preview'),
  );
});
test('cache filenames do not contain owner identifiers', () => {
  const key = policy.privateMediaCacheKey('../tenant/recording', 'clip');
  assert.match(key, /^recording-[a-f0-9]+-clip\.mp4$/);
  assert.doesNotMatch(key, /tenant/);
});
test.after(async () => rm(directory, { recursive: true, force: true }));
