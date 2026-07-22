import assert from 'node:assert/strict';
import test from 'node:test';
import { MobileV1RecordingQuerySchema } from '../dist/mobile-v1.js';

test('recording query accepts canonical filters and stable ordering', () => {
  assert.deepEqual(
    MobileV1RecordingQuerySchema.parse({
      siteId: 'kgf-studio-site',
      cameraResourceId: 'kgf-studio-ground-cam-02',
      from: 10,
      to: 20,
      order: 'startedAt_asc',
    }),
    {
      page: 1,
      limit: 20,
      siteId: 'kgf-studio-site',
      cameraResourceId: 'kgf-studio-ground-cam-02',
      from: 10,
      to: 20,
      order: 'startedAt_asc',
    },
  );
});

test('recording query keeps cameraId only as an exact canonical alias', () => {
  assert.equal(
    MobileV1RecordingQuerySchema.safeParse({
      cameraResourceId: 'kgf-studio-ground-cam-02',
      cameraId: 'cam-02',
    }).success,
    false,
  );
  assert.equal(MobileV1RecordingQuerySchema.safeParse({ from: 20, to: 10 }).success, false);
});
