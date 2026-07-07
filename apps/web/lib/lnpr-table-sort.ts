import type { LnprVisitLedgerEntry } from './lnpr';

export type LnprTableSortKey =
  | 'plate'
  | 'status'
  | 'camera'
  | 'entry'
  | 'exit'
  | 'duration'
  | 'confidence';

export type LnprTableSortDirection = 'asc' | 'desc';

export type LnprTableSortState = {
  key: LnprTableSortKey;
  direction: LnprTableSortDirection;
};

function compareText(left: unknown, right: unknown) {
  return String(left ?? '').localeCompare(String(right ?? ''), undefined, {
    numeric: true,
    sensitivity: 'base',
  });
}

function compareNumber(left: unknown, right: unknown, direction: LnprTableSortDirection) {
  const leftNumber = typeof left === 'number' && Number.isFinite(left) ? left : null;
  const rightNumber = typeof right === 'number' && Number.isFinite(right) ? right : null;

  if (leftNumber === null && rightNumber === null) return 0;
  if (leftNumber === null) return 1;
  if (rightNumber === null) return -1;
  return (leftNumber - rightNumber) * (direction === 'asc' ? 1 : -1);
}

function compareTimestamp(left: unknown, right: unknown, direction: LnprTableSortDirection) {
  const leftTime = typeof left === 'string' ? Date.parse(left) : Number.NaN;
  const rightTime = typeof right === 'string' ? Date.parse(right) : Number.NaN;
  return compareNumber(
    Number.isFinite(leftTime) ? leftTime : null,
    Number.isFinite(rightTime) ? rightTime : null,
    direction,
  );
}

function compareVisit(
  left: LnprVisitLedgerEntry,
  right: LnprVisitLedgerEntry,
  state: LnprTableSortState,
) {
  switch (state.key) {
    case 'plate':
      return compareText(left.plateText, right.plateText);
    case 'status':
      return compareText(left.status, right.status);
    case 'camera':
      return compareText(left.cameraName ?? left.cameraId, right.cameraName ?? right.cameraId);
    case 'entry':
      return compareTimestamp(left.entryAt, right.entryAt, state.direction);
    case 'exit':
      return compareTimestamp(left.exitAt, right.exitAt, state.direction);
    case 'duration':
      return compareNumber(left.durationSeconds, right.durationSeconds, state.direction);
    case 'confidence':
      return compareNumber(left.confidence, right.confidence, state.direction);
  }
}

export function sortLnprVisitsForTable<T extends LnprVisitLedgerEntry>(
  visits: readonly T[],
  state: LnprTableSortState,
): T[] {
  const direction = state.direction === 'asc' ? 1 : -1;

  return visits
    .map((visit, index) => ({ visit, index }))
    .sort((left, right) => {
      const result = compareVisit(left.visit, right.visit, state);
      if (result !== 0) {
        return ['entry', 'exit', 'duration', 'confidence'].includes(state.key)
          ? result
          : result * direction;
      }
      return left.index - right.index;
    })
    .map(({ visit }) => visit);
}
