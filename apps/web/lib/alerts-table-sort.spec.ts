import { sortAlertsForTable, type AlertsTableSortState } from './alerts-table-sort';

type TestAlert = {
  id: string;
  tsValue: number;
  cameraName: string;
  typeLabel: string;
  severity: string;
  category?: string;
  snapshotUrl?: string;
  payloadShort: string;
};

describe('sortAlertsForTable', () => {
  const alerts: TestAlert[] = [
    {
      id: 'a',
      tsValue: 1000,
      cameraName: 'Zone B Camera',
      typeLabel: 'Intrusion',
      severity: 'low',
      category: 'operational',
      payloadShort: 'z summary',
    },
    {
      id: 'b',
      tsValue: 3000,
      cameraName: 'Zone A Camera',
      typeLabel: 'Loitering',
      severity: 'critical',
      category: 'suspicious',
      snapshotUrl: 'https://example.test/snapshot.jpg',
      payloadShort: 'a summary',
    },
    {
      id: 'c',
      tsValue: 2000,
      cameraName: 'Zone C Camera',
      typeLabel: 'Crowding',
      severity: 'high',
      category: 'operational',
      payloadShort: 'm summary',
    },
  ];

  it('sorts the default time column newest first', () => {
    const state: AlertsTableSortState = { key: 'time', direction: 'desc' };

    expect(sortAlertsForTable(alerts, state).map((alert) => alert.id)).toEqual(['b', 'c', 'a']);
  });

  it('sorts visible alert table columns ascending and descending', () => {
    const byCamera: AlertsTableSortState = { key: 'camera', direction: 'asc' };
    const bySeverity: AlertsTableSortState = { key: 'severity', direction: 'desc' };
    const bySnapshot: AlertsTableSortState = { key: 'snapshot', direction: 'desc' };
    const bySummary: AlertsTableSortState = { key: 'summary', direction: 'asc' };

    expect(sortAlertsForTable(alerts, byCamera).map((alert) => alert.id)).toEqual(['b', 'a', 'c']);
    expect(sortAlertsForTable(alerts, bySeverity).map((alert) => alert.id)).toEqual([
      'b',
      'c',
      'a',
    ]);
    expect(sortAlertsForTable(alerts, bySnapshot).map((alert) => alert.id)).toEqual([
      'b',
      'a',
      'c',
    ]);
    expect(sortAlertsForTable(alerts, bySummary).map((alert) => alert.id)).toEqual(['b', 'c', 'a']);
  });
});
