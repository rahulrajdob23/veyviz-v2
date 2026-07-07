export type AlertsTableSortKey =
  | 'time'
  | 'camera'
  | 'severity'
  | 'category'
  | 'snapshot'
  | 'summary';

export type AlertsTableSortDirection = 'asc' | 'desc';

export type AlertsTableSortState = {
  key: AlertsTableSortKey;
  direction: AlertsTableSortDirection;
};

export type AlertsTableSortableAlert = {
  id?: string;
  tsValue?: number;
  ts?: string;
  cameraName?: string;
  cameraId?: string;
  typeLabel?: string;
  type?: string;
  severity?: string;
  category?: string;
  snapshotUrl?: string;
  snapshotBucket?: string;
  snapshotObjectKey?: string;
  payloadShort?: string;
};

const severityRank: Record<string, number> = {
  low: 1,
  medium: 2,
  attention: 2,
  warning: 2,
  high: 3,
  critical: 4,
};

export function sortAlertsForTable<T extends AlertsTableSortableAlert>(
  alerts: readonly T[],
  state: AlertsTableSortState,
): T[] {
  const direction = state.direction === 'asc' ? 1 : -1;

  return alerts
    .map((alert, index) => ({ alert, index }))
    .sort((left, right) => {
      const compared = compareAlertValues(left.alert, right.alert, state.key);
      if (compared !== 0) {
        return compared * direction;
      }
      return left.index - right.index;
    })
    .map(({ alert }) => alert);
}

function compareAlertValues(
  left: AlertsTableSortableAlert,
  right: AlertsTableSortableAlert,
  key: AlertsTableSortKey,
) {
  if (key === 'time') {
    return (
      numberValue(left.tsValue ?? dateValue(left.ts)) -
      numberValue(right.tsValue ?? dateValue(right.ts))
    );
  }
  if (key === 'severity') {
    return severityValue(left.severity) - severityValue(right.severity);
  }
  if (key === 'snapshot') {
    return snapshotValue(left) - snapshotValue(right);
  }
  return textValue(left, key).localeCompare(textValue(right, key), undefined, {
    numeric: true,
    sensitivity: 'base',
  });
}

function dateValue(value?: string) {
  if (!value) return 0;
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

function numberValue(value?: number) {
  return Number.isFinite(value) ? Number(value) : 0;
}

function severityValue(value?: string) {
  return severityRank[value?.toLowerCase?.() ?? ''] ?? 0;
}

function snapshotValue(alert: AlertsTableSortableAlert) {
  return alert.snapshotUrl || alert.snapshotBucket || alert.snapshotObjectKey ? 1 : 0;
}

function textValue(alert: AlertsTableSortableAlert, key: AlertsTableSortKey) {
  if (key === 'camera') {
    return `${alert.cameraName ?? alert.cameraId ?? ''} ${alert.typeLabel ?? alert.type ?? ''}`;
  }
  if (key === 'category') {
    return alert.category ?? '';
  }
  if (key === 'summary') {
    return alert.payloadShort ?? '';
  }
  return '';
}
