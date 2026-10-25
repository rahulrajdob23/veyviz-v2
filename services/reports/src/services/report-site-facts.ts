import { z } from 'zod';
import { lprReportSummarySchema, watchlistReportSummarySchema, recordingsReportSummarySchema,
  reportOwnerSummaryRequestSchema } from '@veyviz/contracts';
import { CUSTOMER_DELIVERY_STATES } from '@veyviz/shared/dist/domain/delivery-outbox';

export type SiteReportSource = {
  status: 'available' | 'partial' | 'unavailable';
  source: string;
  reason: string;
  timeBasis: string;
  metrics?: Record<string, number>;
  capturedAt?: string;
  observedFrom?: string | null;
  evaluatedFrom?: string;
  evaluatedThrough?: string;
  dataThrough?: string | null;
  completeness?: 'complete' | 'partial' | 'unavailable';
  basis?: string;
  attribution?: 'tenant_wide';
};
export type SiteReportFacts = {
  scope: { tenantId: string; siteId: string; siteIds?: string[]; cameraIds: string[]; from: number; to: number };
  capturedAt: string;
  sources: Record<string, SiteReportSource>;
};
export type SiteCameraHealthSnapshot = {
  source?: 'analytics.live.cameras' | 'gateway.live.camera-status';
  capturedAt: string;
  observedFrom?: string | null;
  dataThrough?: string | null;
  configuredCameras: number;
  onlineCameras: number;
  degradedCameras: number;
  confirmedOfflineCameras: number;
  unreportedCameras: number;
};
export type ReportOwnerRead = (
  owner: 'lpr' | 'watchlist' | 'recordings' | 'alerts' | 'forensics' | 'topology',
  command: string,
  payload: Record<string, unknown>,
) => Promise<unknown>;

const count = z.number().int().nonnegative();
const reportScope = z.object({
  tenantId: z.string().min(1),
  siteId: z.string().min(1),
  cameraIds: z.array(z.string().min(1)),
  from: z.number().finite(),
  to: z.number().finite(),
});
const deliveryStateCounts = z.record(z.enum(CUSTOMER_DELIVERY_STATES), count);
const cameraHealthSnapshot = z.object({
  source: z.enum(['analytics.live.cameras', 'gateway.live.camera-status']).optional(),
  capturedAt: z.string().datetime(),
  observedFrom: z.string().datetime().nullable().optional(),
  dataThrough: z.string().datetime().nullable().optional(),
  configuredCameras: count,
  onlineCameras: count,
  degradedCameras: count,
  confirmedOfflineCameras: count,
  unreportedCameras: count,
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
  const request = {...scope, allowedCameraIds: scope.cameraIds};
  const section = (evidence: {capturedAt:string; dataThrough:string|null; completeness:'complete'|'partial'|'unavailable'; basis:string; reason:string|null},
    metrics: Record<string,number>, attribution?: 'tenant_wide'): Omit<SiteReportSource,'source'|'timeBasis'> => ({
      status:evidence.completeness === 'complete' ? 'available' : evidence.completeness,
      capturedAt:evidence.capturedAt, dataThrough:evidence.dataThrough, completeness:evidence.completeness,
      basis:evidence.basis, reason:evidence.reason ?? evidence.basis,
      ...(evidence.completeness === 'unavailable' ? {} : {metrics}), ...(attribution ? {attribution} : {}),
    });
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
      const children: Record<string,string[]> = {lpr:['lprPolicies','lprDecisions','lprActors','lprPolicyHits'],
        watchlist:['watchlistProfiles','watchlistProfileChanges'], recordings:['recordingMedia','recordingPlayback']};
      for (const child of children[name] ?? []) sources[child] = {...sources[name]};
    }
  };
  await Promise.all([
    capture(
      'lpr',
      'lpr.report_summary',
      'Visits whose entry time falls in the half-open report window [from, to).',
      async () => {
        reportOwnerSummaryRequestSchema.parse(request);
        const result = lprReportSummarySchema.parse(await read('lpr','lpr.report_summary',request));
        if (!hasSameScope(result.scope,scope) || sumCounts(result.policies.byMode) !== result.policies.total ||
          sumCounts(result.decisions.byDecision) !== result.decisions.events || result.decisions.distinctVisits > result.decisions.events)
          throw new Error('LPR scope or totals mismatch');
        sources.lprPolicies = {source:'lpr.report_summary',timeBasis:'Current tenant-wide policy inventory at capture time; no selected-site attribution.',
          ...section(result.policies,{policyInventory:result.policies.total,...result.policies.byMode},'tenant_wide')};
        sources.lprDecisions = {source:'lpr.report_summary',timeBasis:'Operator decision events by decision time in [from,to); distinct visits counted separately.',
          ...section(result.decisions,{decisionEvents:result.decisions.events,distinctDecidedVisits:result.decisions.distinctVisits,...result.decisions.byDecision})};
        sources.lprActors = {source:'lpr.report_summary',timeBasis:'Distinct verified principals on deduplicated operator decisions by decision time in [from,to); missing or invalid principals remain unknown.',
          ...(result.actors ? section(result.actors,{decisionEvents:result.actors.events,distinctActors:result.actors.distinctActors,unknownActorEvents:result.actors.unknownActorEvents}) : {
            status:'unavailable',reason:'The LPR owner report contract did not provide verified actor aggregates.'})};
        const hits = result.policyHits;
        sources.lprPolicyHits = {source:'lpr.report_summary',timeBasis:'Retained recognition identities by source occurrence time in [from,to); policy observed at first processing, not necessarily in force at earlier occurrence. Current policy inventory and operator decisions are separate facts.',
          ...(hits ? section(hits,hits.completeness === 'partial' ? {
            recognitionEvents:hits.total,evaluatedRecognitionEvents:hits.evaluated,policyHitEvents:hits.matched,
            noPolicyMatchEvents:hits.noMatch,unknownPolicyEvaluationEvents:hits.unknown,...hits.byMode,
          } : {}) : {
            status:'unavailable',reason:'The LPR owner report contract did not provide immutable historical policy-hit evidence.'})};
        if (hits?.completeness === 'partial') {
          sources.lprPolicyHits.evaluatedFrom = hits.evaluatedFrom;
          sources.lprPolicyHits.evaluatedThrough = hits.evaluatedThrough;
          sources.lprPolicyHits.timeBasis += ` First-processing observation times ${hits.evaluatedFrom} to ${hits.evaluatedThrough}.`;
        }
        return section(result.visits,{totalVisits:result.visits.total});
      },
    ),
    capture(
      'recordings',
      'recordings.report_summary',
      'Recording intervals overlapping the half-open report window [from, to).',
      async () => {
        reportOwnerSummaryRequestSchema.parse(request);
        const result = recordingsReportSummarySchema.parse(await read('recordings','recordings.report_summary',request));
        if (!hasSameScope(result.scope,scope)) throw new Error('Recording scope mismatch');
        const duration = scope.to-scope.from;
        for (const coverage of [result.indexed.cameras,result.mediaAvailable.cameras]) {
          if (!sameCameraScope(coverage.map(c=>c.cameraId),scope.cameraIds) || new Set(coverage.map(c=>c.cameraId)).size !== coverage.length ||
            coverage.some(c=>c.durationMs+c.gapsMs !== duration)) throw new Error('Recording coverage mismatch');
        }
        const indexByCamera = new Map(result.indexed.cameras.map(c=>[c.cameraId,c.durationMs]));
        if (result.mediaAvailable.cameras.some(c=>c.durationMs > indexByCamera.get(c.cameraId)!) ||
          result.mediaAvailable.confirmedSegments+result.mediaAvailable.missingSegments+result.mediaAvailable.unknownSegments > result.indexed.segments)
          throw new Error('Recording media evidence exceeds index');
        sources.recordingMedia = {source:'recordings.report_summary',timeBasis:'Confirmed media interval unions clipped to [from,to), summed separately per camera; unknown availability remains unknown.',
          ...section(result.mediaAvailable,{confirmedSegments:result.mediaAvailable.confirmedSegments,missingSegments:result.mediaAvailable.missingSegments,unknownSegments:result.mediaAvailable.unknownSegments,
            mediaCoverageMs:result.mediaAvailable.cameras.reduce((sum,c)=>sum+c.durationMs,0),mediaGapsMs:result.mediaAvailable.cameras.reduce((sum,c)=>sum+c.gapsMs,0)})};
        sources.recordingPlayback = {source:'recordings.report_summary',timeBasis:'Playback requires independent decoded media evidence; object keys and signed links are insufficient.',...section(result.playback,{})};
        return section(result.indexed,{recordingSegments:result.indexed.segments,indexedCoverageMs:result.indexed.cameras.reduce((sum,c)=>sum+c.durationMs,0),indexedGapsMs:result.indexed.cameras.reduce((sum,c)=>sum+c.gapsMs,0)});
      },
    ),
    capture(
      'watchlist',
      'watchlist.report_summary',
      'Watchlist decision records in the half-open report window [from, to).',
      async () => {
        reportOwnerSummaryRequestSchema.parse(request);
        const result = watchlistReportSummarySchema.parse(await read('watchlist','watchlist.report_summary',request));
        if (!hasSameScope(result.scope, scope)) throw new Error('Watchlist scope mismatch');
        const { counts } = result;
        if (Object.keys(counts).some(key=>counts[key as keyof typeof counts] !== result.matches.counts[key as keyof typeof counts])) throw new Error('Watchlist counts mismatch');
        sources.watchlistProfiles = {source:'watchlist.report_summary',timeBasis:'Current tenant-wide profile inventory at capture time; no selected-site attribution.',...section(result.profiles,{profileInventory:result.profiles.total},'tenant_wide')};
        sources.watchlistProfileChanges = {source:'watchlist.report_summary',timeBasis:'Retained tenant-wide profile synchronization events by occurrence time in [from,to); upserts combine creates and updates, without selected-site attribution.',
          ...(result.profileChanges ? section(result.profileChanges,result.profileChanges.completeness === 'partial' ? {profileChangeEvents:result.profileChanges.total,profileUpserts:result.profileChanges.upserted,profileDeletions:result.profileChanges.deleted} : {},'tenant_wide') : {
            status:'unavailable',attribution:'tenant_wide',reason:'The Watchlist owner report contract did not provide retained profile synchronization event evidence.'})};
        return {
          ...section(result.matches, {
            confirmedMatchAlerts: counts.matched,
            belowThresholdMatchAlerts: counts.belowThreshold,
            indeterminateMatchAlerts: counts.indeterminate,
            unknownDecisionMatchAlerts: counts.unknownDecision,
          }),
          reason:
            `Counts distinct Watchlist owner records by camera and [from, to). Only explicit matched decisions count as confirmed; below-threshold, indeterminate, and legacy or unknown decisions remain separate. ${result.matches.reason ?? result.matches.basis}`,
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
      'Forensics searches created in the half-open report window [from, to).',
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
          capturedAt: result.capturedAt,
          basis: retainedCoverage.basis,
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
          reason: `Forensics owner aggregates retained search rows only. ${retainedCoverage.earliestEventAt === null ? 'No retained search rows were found in the report window.' : `Retained search rows were observed from ${retainedCoverage.earliestEventAt} to ${retainedCoverage.latestEventAt}.`} Completed-without-results counts only done tasks; pending and failed tasks are separate. Result totals include completed tasks only. Person identities, search/task IDs, evidence and URLs are excluded.`,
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
        source: validCameraHealth.source
          ? `topology.cameras + ${validCameraHealth.source}` : 'topology.cameras + live_state.current_status',
        capturedAt: validCameraHealth.capturedAt,
        observedFrom: validCameraHealth.observedFrom ?? null,
        dataThrough: validCameraHealth.dataThrough ?? null,
        basis: validCameraHealth.source === 'gateway.live.camera-status' ? 'gateway_current_camera_status' : validCameraHealth.source === 'analytics.live.cameras' ? 'analytics_current_camera_status' : 'retained_live_state_observations',
        timeBasis: `${validCameraHealth.source ? 'Current owner camera status' : 'Retained camera status'} snapshot captured at ${validCameraHealth.capturedAt}; ${
          validCameraHealth.observedFrom && validCameraHealth.dataThrough
            ? `available dated source observations from ${validCameraHealth.observedFrom} through ${validCameraHealth.dataThrough}`
            : 'available dated source observation times are unavailable'
        }; missing or invalid source observation times remain unknown; historical uptime is unavailable.`,
        metrics: {
          configuredCameras: validCameraHealth.configuredCameras,
          onlineCameras: validCameraHealth.onlineCameras,
          degradedCameras: validCameraHealth.degradedCameras,
          confirmedOfflineCameras: validCameraHealth.confirmedOfflineCameras,
          unreportedCameras: validCameraHealth.unreportedCameras,
        },
        reason:
          'Counts are scoped to configured cameras at this site. Missing or unrecognized status is unreported, not offline. This snapshot does not establish historical uptime or guarantee video playback.',
      }
    : {
        status: 'unavailable',
        source: cameraHealth ? 'topology.cameras + live_state.current_status' : 'none',
        timeBasis: cameraHealth
          ? 'Retained camera status snapshot was rejected; historical uptime is unavailable.'
          : 'No site-scoped health history.',
        reason: cameraHealth
          ? 'Camera snapshot was invalid or its status counts did not sum to configured cameras.'
          : 'Existing health APIs expose global current service readiness, which cannot establish site health or historical uptime.',
      };
  return { scope, capturedAt: new Date().toISOString(), sources };
}
