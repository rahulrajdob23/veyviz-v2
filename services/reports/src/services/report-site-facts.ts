import { z } from 'zod';
import { CUSTOMER_DELIVERY_STATES } from '@veyviz/shared/dist/domain/delivery-outbox';

export type SiteReportSource = {
  status: 'available' | 'partial' | 'unavailable';
  source: string;
  reason: string;
  timeBasis: string;
  metrics?: Record<string, number>;
};
export type SiteReportFacts = {
  scope: { tenantId: string; siteId: string; cameraIds: string[]; from: number; to: number };
  capturedAt: string;
  sources: Record<string, SiteReportSource>;
};
export type ReportOwnerRead = (
  owner: 'lpr' | 'watchlist' | 'recordings' | 'alerts',
  command: string,
  payload: Record<string, unknown>,
) => Promise<unknown>;

const count = z.number().int().nonnegative();
const visitSummary = z.object({
  tenantId: z.string(),
  totalVisits: count,
  uniqueVehicles: count,
  monitoredHits: count,
  restrictedHits: count,
  averageDwellMinutes: z.number().finite().nonnegative(),
});
const deliveries = z.object({
  data: z.array(
    z.object({
      id: z.string().min(1),
      tenantId: z.string(),
      sourceDomain: z.literal('alerts'),
      sourceId: z.string(),
      state: z.enum(CUSTOMER_DELIVERY_STATES),
      channel: z.enum(['email', 'whatsapp']),
    }),
  ),
});

/** Retain aggregate evidence only; recipients, plates and watchlist identities never enter a report. */
export async function readSiteReportFacts(
  scope: SiteReportFacts['scope'],
  alertIds: string[],
  read: ReportOwnerRead,
): Promise<SiteReportFacts> {
  const sources: SiteReportFacts['sources'] = {};
  const capture = async (
    name: string,
    source: string,
    timeBasis: string,
    run: () => Promise<Omit<SiteReportSource, 'source' | 'timeBasis'>>,
  ) => {
    try {
      sources[name] = { source, timeBasis, ...(await run()) };
    } catch {
      sources[name] = {
        source,
        timeBasis,
        status: 'unavailable',
        reason: 'Owner read failed or returned invalid scope or facts.',
      };
    }
  };
  const uniqueAlertIds = [...new Set(alertIds)].sort();
  await Promise.all([
    capture(
      'lpr',
      'lpr.visit_summary',
      'Visits whose entry time is within the inclusive report window.',
      async () => {
        const { tenantId, ...metrics } = visitSummary.parse(
          await read('lpr', 'lpr.visit_summary', {
            tenantId: scope.tenantId,
            allowedCameraIds: scope.cameraIds,
            from: String(scope.from),
            to: String(scope.to),
          }),
        );
        if (tenantId !== scope.tenantId) throw new Error('LPR tenant mismatch');
        // The owner defines dwell as the mean of visits with a positive duration; zero can mean none.
        return {
          status: 'available',
          metrics,
          reason:
            'Owner visit summary. Dwell averages only visits with positive duration; zero may mean no completed durations.',
        };
      },
    ),
    capture(
      'recordings',
      'recordings.list',
      'Recording intervals overlapping the inclusive report window.',
      async () => {
        const result = z.object({ meta: z.object({ total: count }) }).parse(
          await read('recordings', 'recordings.list', {
            tenantId: scope.tenantId,
            query: {
              page: 1,
              limit: 1,
              cameraIds: scope.cameraIds,
              from: scope.from,
              to: scope.to,
            },
          }),
        );
        return {
          status: 'available',
          metrics: { recordingSegments: result.meta.total },
          reason:
            'Owner count for registered site cameras; segments may overlap and do not imply continuous coverage.',
        };
      },
    ),
    capture(
      'watchlist',
      'watchlist.alert_match_ids',
      'Projected matches linked to scoped alert events in the report window.',
      async () => {
        const result = z.object({ alertIds: z.array(z.string()) }).parse(
          await read('watchlist', 'watchlist.alert_match_ids', {
            tenantId: scope.tenantId,
            limit: 500,
          }),
        );
        const scoped = new Set(uniqueAlertIds);
        return {
          status: 'partial',
          metrics: {
            confirmedLinkedMatchAlerts: new Set(result.alertIds.filter((id) => scoped.has(id)))
              .size,
          },
          reason:
            'Lower bound from at most 500 tenant projection IDs intersected with scoped alert IDs. Zero does not prove no matches; projection completeness is unavailable.',
        };
      },
    ),
    capture(
      'notifications',
      'notification-deliveries.list',
      'Current delivery state for selected alert events in the report window, captured at report generation.',
      async () => {
        // ponytail: cap owner reads at 100 alerts; replace with an owner aggregate API for complete high-volume reports.
        const selected = uniqueAlertIds.slice(0, 100);
        const metrics: Record<string, number> = {
          scopedAlertIds: uniqueAlertIds.length,
          checkedAlertIds: 0,
          deliveryJobs: 0,
        };
        for (const state of CUSTOMER_DELIVERY_STATES) metrics[state] = 0;
        const seen = new Set<string>();
        let failedReads = 0;
        for (let start = 0; start < selected.length; start += 8) {
          const checkedBefore = metrics.checkedAlertIds;
          await Promise.all(
            selected.slice(start, start + 8).map(async (sourceId) => {
              try {
                const result = deliveries.parse(
                  await read('alerts', 'notification-deliveries.list', {
                    tenantId: scope.tenantId,
                    sourceDomain: 'alerts',
                    sourceId,
                  }),
                );
                if (
                  result.data.some(
                    (row) => row.tenantId !== scope.tenantId || row.sourceId !== sourceId,
                  )
                )
                  throw new Error('Delivery scope mismatch');
                metrics.checkedAlertIds++;
                for (const row of result.data) {
                  if (seen.has(row.id)) continue;
                  seen.add(row.id);
                  metrics.deliveryJobs++;
                  metrics[row.state]++;
                }
              } catch {
                failedReads++;
              }
            }),
          );
          // A failed batch is enough evidence of an outage; do not spend every report retrying it.
          if (metrics.checkedAlertIds === checkedBefore) break;
        }
        if (selected.length && metrics.checkedAlertIds === 0)
          throw new Error('Delivery reads unavailable');
        return {
          status: 'partial',
          metrics,
          reason: `Linked alert evidence only, up to 100 scoped alert IDs; ${failedReads} owner reads failed. Submitted means provider acceptance, not delivery. Test-only jobs are separate. Report emails and unlinked jobs are excluded.`,
        };
      },
    ),
  ]);
  sources.systemHealth = {
    status: 'unavailable',
    source: 'none',
    timeBasis: 'No site-scoped health history.',
    reason:
      'Existing health APIs expose global current service readiness, which cannot establish site health or historical uptime.',
  };
  return { scope, capturedAt: new Date().toISOString(), sources };
}
