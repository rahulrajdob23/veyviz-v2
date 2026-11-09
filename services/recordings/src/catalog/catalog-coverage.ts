export type CaptureBounds = { cameraId: string; tStart: number; tEnd: number };
export const CATALOG_COVERAGE_SCAN_LIMIT = 5000 as const;

export function catalogCoverage(rows: CaptureBounds[], from: number, to: number) {
  const partial = rows.length > CATALOG_COVERAGE_SCAN_LIMIT;
  const scanned = rows.slice(0, CATALOG_COVERAGE_SCAN_LIMIT);
  const intervals: { cameraId: string; from: number; to: number }[] = [];
  let unknownBounds = 0;
  for (const row of scanned) {
    if (!Number.isSafeInteger(row.tStart) || !Number.isSafeInteger(row.tEnd) || row.tStart < 0 || row.tEnd < row.tStart) {
      unknownBounds++;
      continue;
    }
    const start = Math.max(from, row.tStart);
    const end = Math.min(to, row.tEnd);
    if (start <= end) intervals.push({ cameraId: row.cameraId, from: start, to: end });
  }
  intervals.sort((a, b) => a.cameraId.localeCompare(b.cameraId) || a.from - b.from || a.to - b.to);
  const data: typeof intervals = [];
  for (const interval of intervals) {
    const prior = data[data.length - 1];
    if (prior?.cameraId === interval.cameraId && interval.from <= prior.to) prior.to = Math.max(prior.to, interval.to);
    else data.push({ ...interval });
  }
  // The owner orders by tStart then immutable _id. At a cutoff the last
  // timestamp may have unseen ties. Only strictly earlier timestamps are
  // fully traversed. A long pre-window capture may prevent any such claim.
  const cutoff = scanned[scanned.length - 1]?.tStart;
  const dataThrough = partial ? (typeof cutoff === 'number' && Number.isSafeInteger(cutoff) && cutoff > from ? Math.min(to, cutoff - 1) : null) : to;
  return { data, complete: !partial, partial, dataThrough, scannedRecords: scanned.length, unknownBounds };
}
