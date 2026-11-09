import type { CatalogCoverageResponse } from '@veyviz/contracts/dist/recording-catalog';
import { knownRecordingGaps } from './recording-window-coverage';
const coverage: CatalogCoverageResponse = {
  data: [{ cameraId: 'a', from: 20, to: 40 }, { cameraId: 'b', from: 0, to: 100 }, { cameraId: 'a', from: 80, to: 100 }],
  meta: { window: { from: 0, to: 100 }, complete: false, partial: true, dataThrough: 60, scannedRecords: 5000, scanLimit: 5000,
    consistency: 'live_metadata', intervalBasis: 'recording_capture_metadata_not_verified_media', sources: { recordings: { authorized: true, unknownBounds: 0 }, alerts: { authorized: true, captureBounds: 'unknown', occurrenceWindowCount: 20 } } },
};
it('reports known metadata gaps only within traversed UTC prefix and matching camera', () => {
  expect(knownRecordingGaps(coverage, 'a')).toEqual([{ from: 0, to: 20 }, { from: 40, to: 60 }]);
  expect(knownRecordingGaps({ ...coverage, meta: { ...coverage.meta, complete: true, partial: false, dataThrough: 100 } }, 'a')).toEqual([{ from: 0, to: 20 }, { from: 40, to: 80 }]);
});
it('keeps gaps unknown when access, bounds or scan prefix are missing; Alert counts never fill coverage', () => {
  for (const meta of [
    { ...coverage.meta, dataThrough: null },
    { ...coverage.meta, sources: { ...coverage.meta.sources, recordings: { authorized: false, unknownBounds: 0 } } },
    { ...coverage.meta, sources: { ...coverage.meta.sources, recordings: { authorized: true, unknownBounds: 1 } } },
  ]) expect(knownRecordingGaps({ ...coverage, meta }, 'a')).toEqual([]);
});
