import { z } from 'zod';

export const ALERTS_DAILY_HISTORY_COMMAND = 'alerts.incidents.history.daily.v1' as const;
export const ALERTS_INCIDENT_HISTORY_SOURCE = 'alerts.incidents.changes.page.v2' as const;
const id = z.string().min(1).max(200).refine(value => value === value.trim());
const count = z.number().int().nonnegative().safe();
const scope = z.object({
  tenantId: id, siteId: id.refine(value => value !== 'all'),
  cameraIds: z.array(id).min(1).max(500).refine(value => new Set(value).size === value.length),
  timezone: id, from: count, to: count,
}).strict();

function localDay(at: number, formatter: Intl.DateTimeFormat) {
  const parts = formatter.formatToParts(at);
  const part = (type: string) => parts.find(value => value.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}
function dayStart(day: string, formatter: Intl.DateTimeFormat) {
  const at = Date.parse(`${day}T00:00:00.000Z`);
  let lo = at - 36 * 3600_000, hi = at + 36 * 3600_000;
  while (hi - lo > 1) {
    const mid = Math.floor((hi + lo) / 2);
    if (localDay(mid, formatter) >= day) hi = mid; else lo = mid;
  }
  return hi;
}
export const alertsDailyHistoryRequestSchema = scope.extend({ expectedRevision: count }).strict().superRefine((value, ctx) => {
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: value.timezone, calendar: 'iso8601',
      numberingSystem: 'latn', year: 'numeric', month: '2-digit', day: '2-digit' });
    const from = localDay(value.from, formatter), to = localDay(value.to, formatter);
    if (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`) !== 84 * 86400_000 ||
        dayStart(from, formatter) !== value.from || dayStart(to, formatter) !== value.to) {
      ctx.addIssue({ code: 'custom', message: 'History requires exactly 84 complete local calendar days' });
    }
  } catch { ctx.addIssue({ code: 'custom', message: 'History timezone or bounds are invalid' }); }
});
export type AlertsDailyHistoryRequest = z.infer<typeof alertsDailyHistoryRequestSchema>;
export const alertsHistoryCoverageSchema = z.object({
  checkpointId: id, verifiedFrom: z.string().datetime(), retentionFloor: z.string().datetime(),
  completeThrough: z.string().datetime(), throughRevision: count, valid: z.boolean(),
  sourceContractVersion: z.literal(ALERTS_INCIDENT_HISTORY_SOURCE),
}).strict();
export type AlertsHistoryCoverage = z.infer<typeof alertsHistoryCoverageSchema>;
export const alertsDailyHistorySchema = z.object({
  sourceContractVersion: z.literal(ALERTS_INCIDENT_HISTORY_SOURCE),
  scope, throughRevision: count, capturedAt: z.string().datetime(),
  status: z.enum(['available', 'unavailable']), reason: z.string().min(1).optional(),
  daily: z.array(z.object({ from: count, to: count, detectionCount: count }).strict()).max(84),
  historyCoverage: alertsHistoryCoverageSchema.optional(),
}).strict();
export type AlertsDailyHistory = z.infer<typeof alertsDailyHistorySchema>;
