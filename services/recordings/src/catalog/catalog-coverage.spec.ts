import { catalogCoverage, CATALOG_COVERAGE_SCAN_LIMIT } from './catalog-coverage';

describe('bounded full-window capture metadata coverage', () => {
  it('clips to the requested UTC window and merges overlapping capture only within the same camera', () => {
    const result = catalogCoverage([
      { cameraId: 'a', tStart: 0, tEnd: 5 }, { cameraId: 'a', tStart: 5, tEnd: 8 },
      { cameraId: 'a', tStart: 9, tEnd: 30 }, { cameraId: 'b', tStart: 1, tEnd: 30 },
    ], 3, 20);
    expect(result.data).toEqual([{ cameraId: 'a', from: 3, to: 8 }, { cameraId: 'a', from: 9, to: 20 }, { cameraId: 'b', from: 3, to: 20 }]);
    expect(result).toMatchObject({ complete: true, partial: false, dataThrough: 20, scannedRecords: 4, unknownBounds: 0 });
  });
  it('never claims whole history for a cutoff page or unfinished timestamp ties', () => {
    const rows = Array.from({ length: CATALOG_COVERAGE_SCAN_LIMIT + 1 }, () => ({ cameraId: 'a', tStart: 50, tEnd: 100 }));
    const result = catalogCoverage(rows, 0, 100);
    expect(result).toMatchObject({ complete: false, partial: true, dataThrough: 49, scannedRecords: 5000 });
    expect(result.data).toEqual([{ cameraId: 'a', from: 50, to: 100 }]);
  });
  it('keeps dataThrough unknown when a pre-window cutoff has not established a fully traversed window prefix', () => {
    const rows = Array.from({ length: CATALOG_COVERAGE_SCAN_LIMIT + 1 }, () => ({ cameraId: 'a', tStart: 0, tEnd: 100 }));
    expect(catalogCoverage(rows, 20, 100)).toMatchObject({ complete: false, partial: true, dataThrough: null });
  });
  it('reports invalid capture bounds instead of manufacturing interval or playable coverage', () => {
    expect(catalogCoverage([{ cameraId: 'a', tStart: 30, tEnd: 20 }, { cameraId: 'a', tStart: NaN, tEnd: 20 }], 0, 100))
      .toMatchObject({ data: [], unknownBounds: 2 });
    expect(catalogCoverage([], 0, 0)).toMatchObject({ data: [], complete: true, partial: false, dataThrough: 0 });
  });
});
