// apps/mobile/src/redesign-v2/home/attentionRanking.ts
//
// Decides what the owner is shown first. Pure logic, contract-tested.
//
// ponytail: the plan names this module's imports as `../state/cameraHealth`,
// `../state/nameResolution` and `../state/records` (foundation revision R1/R2). Those
// files do not exist in this repository yet, so this reads from the local `./records`
// module built for this task instead - see the task report for the full reasoning.
import {
  readCameraHealth,
  readString,
  resolveCameraName,
  resolveLocation,
  type NameMaps,
} from './records';

export type AttentionKind =
  | 'urgent-alert'
  | 'watchlist-match'
  | 'camera-fault'
  | 'vehicle-activity';

export type AttentionTarget =
  | { screen: 'AlertDetail'; alertId: string }
  | { screen: 'CameraDetail'; cameraId: string };

export type AttentionItem = {
  id: string;
  kind: AttentionKind;
  title: string;
  detail: string;
  occurredAt: string | null;
  severityRank: number;
  target: AttentionTarget | null;
};

const SEVERITY_RANK: Record<string, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  info: 4,
};

// There is no category lookup table here on purpose. projectedAlertSchema is .strict()
// and carries no category/type/alertTypeKey, so a table keyed on one would never hit and
// every alert would render its fallback string.

// Builds the human location line for a row. Every level that cannot be named is
// dropped; an identifier is never substituted for a name.
function locate(names: NameMaps, cameraName: string | null, row: unknown): string {
  return [cameraName, resolveLocation(names, row)].filter(Boolean).join(' \u00B7 ');
}

export function attentionFromAlert(names: NameMaps, alert: unknown): AttentionItem | null {
  // Single names only. projectedAlertSchema is .strict(), so alertId, type, category,
  // alertTypeKey, timestamp and createdAt cannot arrive; listing them would be dead code.
  const id = readString(alert, 'id');
  // Without an identifier the card could not be opened, so it is not shown at all.
  if (!id) return null;

  // typeKey is the only classification the row carries, and watchlist_match is the only
  // value this plan branches on.
  const watchlist = readString(alert, 'typeKey') === 'watchlist_match';
  const severity = readString(alert, 'severity');
  // An alert may carry cameraName; a camera row never does, so fall back to the map.
  const camera =
    readString(alert, 'cameraName') ?? resolveCameraName(names, readString(alert, 'cameraId'));

  return {
    id,
    kind: watchlist ? 'watchlist-match' : 'urgent-alert',
    // The row's own title is the only human headline that exists. typeKey is a machine
    // key and is never rendered.
    title: readString(alert, 'title') ?? 'Something needs review',
    detail: locate(names, camera, alert),
    occurredAt: readString(alert, 'occurredAt'),
    severityRank: severity ? (SEVERITY_RANK[severity] ?? 5) : 5,
    target: { screen: 'AlertDetail', alertId: id },
  };
}

export function attentionFromCameraFault(names: NameMaps, camera: unknown): AttentionItem | null {
  const id = readString(camera, 'id', 'cameraId');
  // Health is a three-state STRING enum, not a boolean (contracts.ts:303). 'offline' and
  // 'degraded' are both faults; only a status that could not be read at all is unknown,
  // and readCameraHealth returns null for that rather than inventing a fault.
  const health = readCameraHealth(camera);
  if (!id || health === null || health === 'online') return null;

  return {
    id: `camera-fault:${id}`,
    kind: 'camera-fault',
    title: health === 'offline' ? 'Camera unavailable' : 'Camera not working properly',
    detail: locate(names, resolveCameraName(names, id), camera),
    occurredAt: readString(camera, 'lastSeenAt', 'observedAt'),
    severityRank: 2,
    target: { screen: 'CameraDetail', cameraId: id },
  };
}

export function rankAttention(items: readonly AttentionItem[]): AttentionItem[] {
  return [...items].sort((left, right) => {
    if (left.severityRank !== right.severityRank) return left.severityRank - right.severityRank;
    const leftTime = left.occurredAt ? Date.parse(left.occurredAt) : Number.NaN;
    const rightTime = right.occurredAt ? Date.parse(right.occurredAt) : Number.NaN;
    // An unknown time cannot claim to be the most recent, so it sorts last.
    if (Number.isNaN(leftTime) && Number.isNaN(rightTime)) return 0;
    if (Number.isNaN(leftTime)) return 1;
    if (Number.isNaN(rightTime)) return -1;
    return rightTime - leftTime;
  });
}

const INCOMPLETE = 'Some information could not be loaded, so this is not the full picture.';

export function summariseAttention(
  items: readonly AttentionItem[],
  siteCount: number | null,
  unavailable: readonly string[],
): string {
  const found =
    items.length === 1
      ? '1 thing needs your attention.'
      : items.length > 1
        ? `${items.length} things need your attention.`
        : null;

  // Reassurance is a claim about everything, so it may only be made when everything
  // answered. A failed fetch is not an absence of trouble, and a portfolio the app
  // could not fully read is not a portfolio it can call normal.
  if (unavailable.length > 0) return found ? `${found} ${INCOMPLETE}` : INCOMPLETE;

  if (found) return found;
  if (siteCount === null) return 'Nothing needs your attention.';
  if (siteCount === 1) return 'Your site looks normal.';
  return `All ${siteCount} sites look normal.`;
}
