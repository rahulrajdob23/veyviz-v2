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
export type SiteCameraHealthSnapshot = {
  capturedAt: string;
  configuredCameras: number;
  onlineCameras: number;
  degradedCameras: number;
  confirmedOfflineCameras: number;
  unreportedCameras: number;
};
export type ReportOwnerRead = (
  owner: 'lpr' | 'watchlist' | 'recordings' | 'alerts' | 'forensics',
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
const reportScope = z.object({
  tenantId: z.string().min(1),
  siteId: z.string().min(1),
  cameraIds: z.array(z.string().min(1)),
  from: z.number().finite(),
  to: z.number().finite(),
});
const decisionCounts = z.object({
  matched: count,
  belowThreshold: count,
  indeterminate: count,
  unknownDecision: count,
});
const deliveryStateCounts = z.record(z.enum(CUSTOMER_DELIVERY_STATES), count);
const cameraHealthSnapshot = z.object({
  capturedAt: z.string().datetime(),
  configuredCameras: count,
  onlineCameras: count,
  degradedCameras: count,
  confirmedOfflineCameras: count,
  unreportedCameras: count,
});
const watchlistSummary = z.object({
  scope: reportScope,
  coverage: z.literal('retained_owner_records'),
  counts: decisionCounts,
});
const notificationSummary = z.object({
  scope: reportScope,
  coverage: z.literal('retained_owner_records'),
  sourceAlertCount: count,
  unlinkedSourceAlerts: count,
  deliveryJobs: count,
  counts: deliveryStateCounts,
  byChannel: z.object({ email: deliveryStateCounts, whatsapp: deliveryStateCounts }),
});
const forensicsSummary = z
  .object({
    tenantId: z.string().min(1),
    siteRef: z.string().min(1),
    cameraRefs: z.array(z.string().min(1)).max(100),
    interval: z.object({ from: z.string().datetime(), to: z.string().datetime() }).strict(),
    capturedAt: z.string().datetime(),
    retainedCoverage: z
      .object({
        earliestEventAt: z.string().datetime().nullable(),
        latestEventAt: z.string().datetime().nullable(),
        basis: z.literal('retained_search_rows'),
        complete: z.literal(false),
      })
      .strict(),
    searches: z
      .object({ total: count, queued: count, running: count, completed: count, failed: count })
      .strict(),
    personTasks: z
      .object({
        total: count,
        pending: count,
        completed: count,
        failed: count,
        completedWithResults: count,
        completedWithoutResults: count,
      })
      .strict(),
    resultCount: count,
  })
  .strict();

function hasSameScope(actual: z.infer<typeof reportScope>, expected: SiteReportFacts['scope']) {
  const actualCameraIds = [...new Set(actual.cameraIds)].sort();
  const expectedCameraIds = [...new Set(expected.cameraIds)].sort();
  return (
    actual.tenantId === expected.tenantId &&
    actual.siteId === expected.siteId &&
    actual.from === expected.from &&
    actual.to === expected.to &&
    actualCameraIds.length === expectedCameraIds.length &&
    actualCameraIds.every((cameraId, index) => cameraId === expectedCameraIds[index])
  );
}

function sumCounts(counts: Record<string, number>) {
  return Object.values(counts).reduce((sum, value) => sum + value, 0);
}

function sameCameraScope(actual: string[], expected: string[]) {
  const actualIds = [...new Set(actual)].sort();
  const expectedIds = [...new Set(expected)].sort();
  return (
    actualIds.length === expectedIds.length &&
    actualIds.every((id, index) => id === expectedIds[index])
  );
}

/** Retain aggregate evidence only; recipients, plates and watchlist identities never enter a report. */
export async function readSiteReportFacts(
  scope: SiteReportFacts['scope'],
  read: ReportOwnerRead,
  cameraHealth?: SiteCameraHealthSnapshot,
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
  await Promise.all([
    capture(
      'lpr',
      'lpr.visit_summary',
      'Visits whose entry time falls in the half-open report window [from, to).',
      async () => {
        const { tenantId, ...metrics } = visitSummary.parse(
          await read('lpr', 'lpr.visit_summary', {
            tenantId: scope.tenantId,
            allowedCameraIds: scope.cameraIds,
            from: String(scope.from),
            // LPR's owner API accepts an inclusive millisecond upper bound.
            to: String(scope.to - 1),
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
      'Recording intervals overlapping the half-open report window [from, to).',
      async () => {
        const result = z.object({ meta: z.object({ total: count }) }).parse(
          await read('recordings', 'recordings.list', {
            tenantId: scope.tenantId,
            query: {
              page: 1,
              limit: 1,
              cameraIds: scope.cameraIds,
              from: scope.from,
              to: scope.to - 1,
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
      'watchlist.report_summary',
      'Watchlist decision records in the half-open report window [from, to).',
      async () => {
        const result = watchlistSummary.parse(
          await read('watchlist', 'watchlist.report_summary', {
            tenantId: scope.tenantId,
            siteId: scope.siteId,
            cameraIds: scope.cameraIds,
            from: scope.from,
            to: scope.to,
          }),
        );
        if (!hasSameScope(result.scope, scope)) throw new Error('Watchlist scope mismatch');
        const { counts } = result;
        return {
          status: scope.cameraIds.length === 0 ? 'available' : 'partial',
          metrics: {
            confirmedMatchAlerts: counts.matched,
            belowThresholdMatchAlerts: counts.belowThreshold,
            indeterminateMatchAlerts: counts.indeterminate,
            unknownDecisionMatchAlerts: counts.unknownDecision,
          },
          reason:
            'Counts distinct Watchlist owner records by camera and [from, to). Only explicit matched decisions count as confirmed; below-threshold, indeterminate, and legacy or unknown decisions remain separate. Coverage is limited to records retained by the owner when this report ran.',
        };
      },
    ),
    capture(
      'notifications',
      'notification-deliveries.summary',
      'Alert-owned notification delivery states for source alerts in [from, to), captured at report generation.',
      async () => {
        const result = notificationSummary.parse(
          await read('alerts', 'notification-deliveries.summary', {
            tenantId: scope.tenantId,
            siteId: scope.siteId,
            cameraIds: scope.cameraIds,
            from: scope.from,
            to: scope.to,
          }),
        );
        if (!hasSameScope(result.scope, scope)) throw new Error('Delivery summary scope mismatch');
        if (
          result.unlinkedSourceAlerts > result.sourceAlertCount ||
          sumCounts(result.counts) !== result.deliveryJobs ||
          CUSTOMER_DELIVERY_STATES.some(
            (state) =>
              (result.byChannel.email[state] ?? 0) + (result.byChannel.whatsapp[state] ?? 0) !==
              (result.counts[state] ?? 0),
          )
        ) {
          throw new Error('Delivery summary totals mismatch');
        }
        const metrics: Record<string, number> = {
          sourceAlerts: result.sourceAlertCount,
          unlinkedSourceAlerts: result.unlinkedSourceAlerts,
          deliveryJobs: result.deliveryJobs,
        };
        for (const state of CUSTOMER_DELIVERY_STATES) {
          metrics[state] = result.counts[state] ?? 0;
          metrics[`email_${state}`] = result.byChannel.email[state] ?? 0;
          metrics[`whatsapp_${state}`] = result.byChannel.whatsapp[state] ?? 0;
        }
        return {
          status: scope.cameraIds.length === 0 ? 'available' : 'partial',
          metrics,
          reason:
            'Alert-owned delivery totals are scoped by tenant, camera, and [from, to). Submitted means provider acceptance, not delivery; authenticated callbacks establish delivery or read. Test-only, retrying, failed, and unlinked source alerts are counted separately. Totals cover retained owner records; report-email deliveries are excluded.',
        };
      },
    ),
    capture(
      'forensics',
      'forensics.report.site-summary',
      'Forensics searches created in the half-open report window [from, to); owner snapshot capturedAt.',
      async () => {
        if (scope.cameraIds.length > 100)
          throw new Error('Forensics summaries support at most 100 cameras');
        const from = new Date(scope.from).toISOString();
        const to = new Date(scope.to).toISOString();
        const result = forensicsSummary.parse(
          await read('forensics', 'forensics.report.site-summary', {
            tenantId: scope.tenantId,
            siteRef: scope.siteId,
            cameraRefs: scope.cameraIds,
            from,
            to,
          }),
        );
        if (
          result.tenantId !== scope.tenantId ||
          result.siteRef !== scope.siteId ||
          !sameCameraScope(result.cameraRefs, scope.cameraIds) ||
          result.interval.from !== from ||
          result.interval.to !== to
        ) {
          throw new Error('Forensics summary scope mismatch');
        }
        const { searches, personTasks, retainedCoverage } = result;
        if (
          searches.queued + searches.running + searches.completed + searches.failed !==
            searches.total ||
          personTasks.pending + personTasks.completed + personTasks.failed !== personTasks.total ||
          personTasks.completedWithResults + personTasks.completedWithoutResults !==
            personTasks.completed ||
          result.resultCount < personTasks.completedWithResults ||
          (retainedCoverage.earliestEventAt === null) !==
            (retainedCoverage.latestEventAt === null) ||
          (retainedCoverage.earliestEventAt !== null &&
            (retainedCoverage.earliestEventAt < from ||
              retainedCoverage.latestEventAt! < retainedCoverage.earliestEventAt ||
              retainedCoverage.latestEventAt! >= to))
        ) {
          throw new Error('Forensics summary totals or retained window mismatch');
        }
        return {
          status: scope.cameraIds.length === 0 ? 'available' : 'partial',
          metrics: {
            searches_total: searches.total,
            searches_queued: searches.queued,
            searches_running: searches.running,
            searches_completed: searches.completed,
            searches_failed: searches.failed,
            person_tasks_total: personTasks.total,
            person_tasks_pending: personTasks.pending,
            person_tasks_completed: personTasks.completed,
            person_tasks_failed: personTasks.failed,
            person_tasks_completed_with_results: personTasks.completedWithResults,
            person_tasks_completed_without_results: personTasks.completedWithoutResults,
            result_count: result.resultCount,
          },
          reason: `Forensics owner aggregates retained search rows only (${retainedCoverage.earliestEventAt ?? 'no retained rows'} to ${retainedCoverage.latestEventAt ?? 'no retained rows'}; captured ${result.capturedAt}). Completed-without-results counts only done tasks; pending and failed tasks are separate. Result totals include completed tasks only. Person identities, search/task IDs, evidence and URLs are excluded.`,
        };
      },
    ),
  ]);
  const parsedCameraHealth = cameraHealthSnapshot.safeParse(cameraHealth);
  const validCameraHealth =
    parsedCameraHealth.success &&
    parsedCameraHealth.data.onlineCameras +
      parsedCameraHealth.data.degradedCameras +
      parsedCameraHealth.data.confirmedOfflineCameras +
      parsedCameraHealth.data.unreportedCameras ===
      parsedCameraHealth.data.configuredCameras
      ? parsedCameraHealth.data
      : undefined;
  sources.systemHealth = validCameraHealth
    ? {
        status: validCameraHealth.unreportedCameras > 0 ? 'partial' : 'available',
        source: 'topology.cameras + live_state.current_status',
        timeBasis: `Current camera status snapshot captured at ${validCameraHealth.capturedAt}; historical uptime is unavailable.`,
        metrics: {
          configuredCameras: validCameraHealth.configuredCameras,
          onlineCameras: validCameraHealth.onlineCameras,
          degradedCameras: validCameraHealth.degradedCameras,
          confirmedOfflineCameras: validCameraHealth.confirmedOfflineCameras,
          unreportedCameras: validCameraHealth.unreportedCameras,
        },
        reason:
          'Counts are scoped to configured cameras at this site. Missing or unrecognized live state is unreported, not offline. This point-in-time snapshot does not establish historical uptime.',
      }
    : {
        status: 'unavailable',
        source: cameraHealth ? 'topology.cameras + live_state.current_status' : 'none',
        timeBasis: cameraHealth
          ? 'Current camera status snapshot was rejected; historical uptime is unavailable.'
          : 'No site-scoped health history.',
        reason: cameraHealth
          ? 'Camera snapshot was invalid or its status counts did not sum to configured cameras.'
          : 'Existing health APIs expose global current service readiness, which cannot establish site health or historical uptime.',
      };
  return { scope, capturedAt: new Date().toISOString(), sources };
}
