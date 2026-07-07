import assert from 'node:assert/strict';
import test from 'node:test';
import {
  asArray,
  buildAlertsStatsPath,
  cameraAgentId,
  cameraRegistryId,
  cameraShortId,
  extractTrend,
  summarizeTrend,
} from './all-camera-redis-post-publish-readback.mjs';

test('asArray accepts common API envelope shapes', () => {
  assert.deepEqual(asArray([{ id: 'a' }]), [{ id: 'a' }]);
  assert.deepEqual(asArray({ items: [{ id: 'b' }] }), [{ id: 'b' }]);
  assert.deepEqual(asArray({ data: [{ id: 'c' }] }), [{ id: 'c' }]);
  assert.deepEqual(asArray({ data: { items: [{ id: 'd' }] } }), [{ id: 'd' }]);
  assert.deepEqual(asArray({ data: { cameras: [{ id: 'e' }] } }), [{ id: 'e' }]);
  assert.deepEqual(asArray({ empty: true }), []);
});

test('camera identity helpers keep canonical, short, and agent ids separate', () => {
  const camera = {
    id: 'full-screen-cinemas-ground-cam-03',
    cameraId: 'cam-03',
    agentId: 'full-screen-cinemas-ground',
  };
  assert.equal(cameraRegistryId(camera), 'full-screen-cinemas-ground-cam-03');
  assert.equal(cameraShortId(camera), 'cam-03');
  assert.equal(cameraAgentId(camera), 'full-screen-cinemas-ground');
});

test('extractTrend supports dashboard and analytics response variants', () => {
  assert.deepEqual(extractTrend({ data: { trend: [{ entries: 1 }] } }), [{ entries: 1 }]);
  assert.deepEqual(extractTrend({ trendData: [{ entries: 4 }] }), [{ entries: 4 }]);
  assert.deepEqual(extractTrend({ data: { trendData: [{ entries: 5 }] } }), [
    { entries: 5 },
  ]);
  assert.deepEqual(extractTrend({ history: [{ count: 2 }] }), [{ count: 2 }]);
  assert.deepEqual(extractTrend({ data: { points: [{ peopleCount: 3 }] } }), [
    { peopleCount: 3 },
  ]);
  assert.deepEqual(extractTrend({ data: { trend: null } }), []);
});

test('summarizeTrend reports total flow, occupancy, peak, and non-zero buckets', () => {
  assert.deepEqual(
    summarizeTrend([
      { entries: 3, trueOccupancy: 9, peakOccupancy: 16 },
      { flowVolume: 57, avg_occupancy: 10, peak_occupancy: 19 },
      { entries: 0, trueOccupancy: 0, peakOccupancy: 0 },
    ]),
    {
      trendCount: 3,
      nonZeroBuckets: 2,
      entries: 60,
      trueOccupancy: 19,
      peakOccupancy: 19,
    },
  );
});

test('buildAlertsStatsPath keeps alert stats time windows explicit', () => {
  assert.equal(
    buildAlertsStatsPath({ severity: 'all', from: 0, to: 123 }),
    '/web-api/alerts/stats?severity=all&from=0&to=123',
  );
  assert.equal(
    buildAlertsStatsPath({ severity: 'critical,high', from: 100, to: 200 }),
    '/web-api/alerts/stats?severity=critical%2Chigh&from=100&to=200',
  );
});
