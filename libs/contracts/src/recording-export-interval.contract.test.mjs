import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { RecordingExportSelectedIntervalSchema, RecordingExportIntervalResultSchema, assertRecordingExportInterval } = require('../dist/recording-export-interval.js');

test('selected intervals preserve UTC epoch zero and have a bounded positive duration', () => {
  assert.deepEqual(RecordingExportSelectedIntervalSchema.parse({ from: 0, to: 1000 }), { from: 0, to: 1000 });
  for (const value of [{ from: 0, to: 0 }, { from: 10, to: 0 }, { from: 0, to: 15 * 60_000 + 1 }, { from: 0, to: 1, sourceUrl: 'rtsp://not-accepted' }]) {
    assert.equal(RecordingExportSelectedIntervalSchema.safeParse(value).success, false);
  }
  assert.throws(() => assertRecordingExportInterval({ from: 10, to: 30 }, { from: 20, to: 40 }));
});
test('frame readback must be inside requested UTC bounds and cannot advertise whole-object copy as trim', () => {
  const result = { selectedInterval: { from: 1000, to: 2000 }, actualFrameBounds: { from: 1020, to: 1980 }, durationMs: 1000, precision: 'decoded_frame_timestamps' };
  assert.equal(RecordingExportIntervalResultSchema.safeParse(result).success, true);
  assert.equal(RecordingExportIntervalResultSchema.safeParse({ ...result, actualFrameBounds: { from: 0, to: 1980 } }).success, false);
  assert.equal(RecordingExportIntervalResultSchema.safeParse({ ...result, actualFrameBounds: { from: 1020, to: 2000 } }).success, false);
  assert.equal(RecordingExportIntervalResultSchema.safeParse({ ...result, precision: 'whole_object' }).success, false);
});
