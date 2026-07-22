import {
  MobileAlertDetailSchema,
  MobileAlertListItemSchema,
  type MobileAlertDetail,
  type MobileAlertListItem,
} from '@veyviz/contracts';
type AlertRow = Record<string, unknown> & { mobileP0?: unknown };

export function parseAlertRows(rows: readonly AlertRow[]) {
  const accepted: MobileAlertListItem[] = [];
  let rejected = 0;
  for (const row of rows) {
    const parsed = MobileAlertListItemSchema.safeParse(row.mobileP0);
    if (parsed.success) accepted.push(parsed.data);
    else rejected += 1;
  }
  return { accepted, rejected };
}

export function parseAlertDetail(value: object): MobileAlertDetail | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as unknown as Record<string, unknown>;
  const parsed = MobileAlertDetailSchema.safeParse(row.p0);
  return parsed.success ? parsed.data : null;
}

export function privatePreviewReference(alert: MobileAlertListItem) {
  if (!alert.evidence.hasStill || !alert.evidence.previewPath) return null;
  return { alertId: alert.alertId, kind: 'preview' as const, path: alert.evidence.previewPath };
}

export function privateClipReference(alert: MobileAlertListItem) {
  if (!alert.evidence.hasClip || !alert.evidence.clipPath) return null;
  return { alertId: alert.alertId, kind: 'clip' as const, path: alert.evidence.clipPath };
}
