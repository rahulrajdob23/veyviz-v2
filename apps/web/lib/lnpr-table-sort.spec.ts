import { sortLnprVisitsForTable, type LnprTableSortState } from './lnpr-table-sort';
import type { LnprVisitLedgerEntry } from './lnpr';

function visit(overrides: Partial<LnprVisitLedgerEntry>): LnprVisitLedgerEntry {
  return {
    id: overrides.id ?? 'visit-default',
    plateText: overrides.plateText ?? 'ZZ99ZZ9999',
    normalizedPlateText: overrides.normalizedPlateText ?? overrides.plateText ?? 'ZZ99ZZ9999',
    cameraId: overrides.cameraId ?? 'cam-default',
    cameraName: overrides.cameraName,
    agentId: overrides.agentId ?? 'floor-default',
    zoneName: overrides.zoneName,
    entryAt: overrides.entryAt ?? '2026-05-19T10:00:00.000Z',
    exitAt: overrides.exitAt,
    durationSeconds: overrides.durationSeconds,
    status: overrides.status ?? 'open',
    policyStatus: overrides.policyStatus ?? 'unconfigured',
    confidence: overrides.confidence ?? 0.5,
    direction: overrides.direction ?? 'unknown',
    watchlistStatus: overrides.watchlistStatus ?? 'unknown',
    snapshots: overrides.snapshots ?? [],
    visitorLog: overrides.visitorLog ?? [],
    visitDecisions: overrides.visitDecisions ?? [],
  };
}

describe('LNPR table sorting', () => {
  const visits = [
    visit({
      id: 'b',
      plateText: 'MH12AB7777',
      cameraName: 'Atrium Camera',
      status: 'inside',
      entryAt: '2026-05-19T10:00:00.000Z',
      exitAt: undefined,
      durationSeconds: undefined,
      confidence: 0.81,
    }),
    visit({
      id: 'a',
      plateText: 'DL10CV8821',
      cameraName: 'Gate Camera',
      status: 'exited',
      entryAt: '2026-05-19T09:00:00.000Z',
      exitAt: '2026-05-19T09:40:00.000Z',
      durationSeconds: 2400,
      confidence: 0.98,
    }),
    visit({
      id: 'c',
      plateText: 'KA03MN1111',
      cameraName: 'Basement Camera',
      status: 'open',
      entryAt: '2026-05-19T11:00:00.000Z',
      exitAt: undefined,
      durationSeconds: 60,
      confidence: 0.64,
    }),
  ];

  it('sorts by plate, camera, status, entry, exit, duration, and confidence without mutating input', () => {
    const cases: Array<[LnprTableSortState, string[]]> = [
      [{ key: 'plate', direction: 'asc' }, ['a', 'c', 'b']],
      [{ key: 'camera', direction: 'asc' }, ['b', 'c', 'a']],
      [{ key: 'status', direction: 'asc' }, ['a', 'b', 'c']],
      [{ key: 'entry', direction: 'desc' }, ['c', 'b', 'a']],
      [{ key: 'exit', direction: 'desc' }, ['a', 'b', 'c']],
      [{ key: 'duration', direction: 'desc' }, ['a', 'c', 'b']],
      [{ key: 'confidence', direction: 'asc' }, ['c', 'b', 'a']],
    ];

    for (const [state, expectedIds] of cases) {
      expect(sortLnprVisitsForTable(visits, state).map((entry) => entry.id)).toEqual(expectedIds);
    }
    expect(visits.map((entry) => entry.id)).toEqual(['b', 'a', 'c']);
  });
});
