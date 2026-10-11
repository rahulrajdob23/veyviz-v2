import { readSiteReportFacts, type ReportOwnerRead } from './report-site-facts';
import { reportOwnerSummaryFixture } from './__fixtures__/report-owner-summary.fixture';

const scope = {
  tenantId: 'tenant-a',
  siteId: 'site-a',
  cameraIds: ['camera-a'],
  from: 100,
  to: 200,
};
const deliveryStates = {
  test_only: 0,
  queued: 0,
  sending: 0,
  submitted: 0,
  delivered: 0,
  read: 0,
  retrying: 0,
  failed: 0,
  unknown: 0,
};
function owner(
  notificationOverrides: Record<string, unknown> = {},
  forensicsOverrides: Record<string, unknown> = {},
) {
  return jest.fn<ReturnType<ReportOwnerRead>, Parameters<ReportOwnerRead>>(
    async (_owner, command, payload) => {
      if (command === 'lpr.report_summary') return reportOwnerSummaryFixture(command,payload,3);
      if (command === 'recordings.report_summary') return reportOwnerSummaryFixture(command,payload,4);
      if (command === 'forensics.report.site-summary')
        return { ...forensicsSummary(payload), ...forensicsOverrides };
      const emptyCameraScope = (payload.cameraIds as string[]).length === 0;
      if (command === 'watchlist.report_summary')
        {
          const result = reportOwnerSummaryFixture(command,payload);
          const counts = emptyCameraScope
            ? { matched: 0, belowThreshold: 0, indeterminate: 0, unknownDecision: 0 }
            : { matched: 3, belowThreshold: 2, indeterminate: 1, unknownDecision: 4 };
          return {...result,counts,matches:{...result.matches,counts}};
        }
      if (command === 'notification-deliveries.summary')
        return {
          ...ownerSummary(payload),
          sourceAlertCount: emptyCameraScope ? 0 : 101,
          unlinkedSourceAlerts: emptyCameraScope ? 0 : 1,
          deliveryJobs: emptyCameraScope ? 0 : 2,
          counts: {
            ...deliveryStates,
            ...(emptyCameraScope ? {} : { submitted: 1, delivered: 1 }),
          },
          byChannel: {
            email: { ...deliveryStates, ...(emptyCameraScope ? {} : { submitted: 1 }) },
            whatsapp: { ...deliveryStates, ...(emptyCameraScope ? {} : { delivered: 1 }) },
          },
          ...notificationOverrides,
        };
      throw new Error('Unexpected command');
    },
  );
}

it('requests scoped owner aggregates and retains only aggregate match and delivery evidence', async () => {
  const read = owner();
  const result = await readSiteReportFacts(scope, read);
  expect(read).toHaveBeenCalledWith('lpr', 'lpr.report_summary', {
    tenantId: 'tenant-a',
    siteId: 'site-a',cameraIds:['camera-a'],
    allowedCameraIds: ['camera-a'],
    from: 100,
    to: 200,
  });
  expect(read).toHaveBeenCalledWith('recordings', 'recordings.report_summary', {...scope,allowedCameraIds:scope.cameraIds});
  expect(read).toHaveBeenCalledWith('watchlist', 'watchlist.report_summary', {
    allowedCameraIds:['camera-a'],
    tenantId: 'tenant-a',
    siteId: 'site-a',
    cameraIds: ['camera-a'],
    from: 100,
    to: 200,
  });
  expect(read).toHaveBeenCalledWith('alerts', 'notification-deliveries.summary', {
    tenantId: 'tenant-a',
    siteId: 'site-a',
    cameraIds: ['camera-a'],
    from: 100,
    to: 200,
  });
  expect(read).toHaveBeenCalledWith('forensics', 'forensics.report.site-summary', {
    tenantId: 'tenant-a',
    siteRef: 'site-a',
    cameraRefs: ['camera-a'],
    from: new Date(100).toISOString(),
    to: new Date(200).toISOString(),
  });
  expect(result.sources.lpr.metrics?.totalVisits).toBe(3);
  expect(result.sources.recordings.metrics?.recordingSegments).toBe(4);
  expect(result.sources.watchlist).toMatchObject({
    status: 'partial',
    metrics: {
      confirmedMatchAlerts: 3,
      belowThresholdMatchAlerts: 2,
      indeterminateMatchAlerts: 1,
      unknownDecisionMatchAlerts: 4,
    },
  });
  expect(result.sources.notifications.metrics).toMatchObject({
    sourceAlerts: 101,
    unlinkedSourceAlerts: 1,
    deliveryJobs: 2,
    submitted: 1,
    delivered: 1,
    email_submitted: 1,
    whatsapp_delivered: 1,
    test_only: 0,
  });
  expect(result.sources.forensics).toMatchObject({
    status: 'partial',
    metrics: {
      searches_total: 2,
      searches_queued: 1,
      searches_completed: 1,
      person_tasks_total: 3,
      person_tasks_pending: 1,
      person_tasks_completed_without_results: 1,
      result_count: 2,
    },
  });
  expect(result.sources.systemHealth.status).toBe('unavailable');
  expect(JSON.stringify(result)).not.toContain('recipient');
});

it('states empty retained Forensics coverage once and keeps the actual owner capture time', async () => {
  const result = await readSiteReportFacts({ ...scope, cameraIds: [] }, owner());
  const facts = result.sources.forensics;
  expect(facts.capturedAt).toBe('2026-03-25T12:10:00.000Z');
  expect(facts.basis).toBe('retained_search_rows');
  expect(facts.reason.split('No retained search rows were found in the report window.')).toHaveLength(2);
  expect(facts.reason).not.toContain('no retained rows to no retained rows');
  expect(facts.reason).toContain('pending and failed tasks are separate');
  expect(facts.reason).toContain('Result totals include completed tasks only');
  expect(facts.metrics?.searches_total).toBe(0);
});

it('keeps distinct retained endpoints and partial Forensics caveats for nonempty coverage', async () => {
  const result = await readSiteReportFacts(scope, owner());
  expect(result.sources.forensics.status).toBe('partial');
  expect(result.sources.forensics.reason).toContain('1970-01-01T00:00:00.100Z to 1970-01-01T00:00:00.199Z');
  expect(result.sources.forensics.reason).not.toContain('No retained search rows');
  expect(result.sources.forensics.reason).toContain('pending and failed tasks are separate');
});

it('marks mismatched tenant, camera, window, and malformed owner facts unavailable', async () => {
  const read: ReportOwnerRead = async (_owner, command, payload) => {
    if (command === 'lpr.report_summary') return {...reportOwnerSummaryFixture(command,payload),scope:{...ownerScope(payload),tenantId:'other-tenant'}};
    if (command === 'recordings.report_summary') return { meta: { total: -1 } };
    if (command === 'watchlist.report_summary')
      return {
        ...ownerSummary(payload),
        counts: { matched: 1, belowThreshold: 0, indeterminate: 0, unknownDecision: 0 },
        scope: { ...ownerScope(payload), cameraIds: ['other-camera'] },
      };
    if (command === 'notification-deliveries.summary')
      return { ...ownerSummary(payload), scope: { ...ownerScope(payload), to: 201 } };
    throw new Error('Unexpected command');
  };
  const result = await readSiteReportFacts(scope, read);
  expect(result.sources.lpr.status).toBe('unavailable');
  expect(result.sources.recordings.status).toBe('unavailable');
  expect(result.sources.watchlist.status).toBe('unavailable');
  expect(result.sources.notifications.status).toBe('unavailable');
  expect(result.sources.forensics.status).toBe('unavailable');
});

it('does one owner summary read for 101+ alert source records without a report-side cap', async () => {
  const read = owner();
  const result = await readSiteReportFacts(scope, read);
  expect(
    read.mock.calls.filter(([, command]) => command === 'notification-deliveries.summary'),
  ).toHaveLength(1);
  expect(result.sources.notifications.metrics?.sourceAlerts).toBe(101);
  expect(result.sources.notifications.metrics?.deliveryJobs).toBe(2);
});

it('preserves a verified zero for empty camera scope without widening to tenant scope', async () => {
  const read = owner();
  const result = await readSiteReportFacts({ ...scope, cameraIds: [] }, read);
  expect(result.sources.notifications.status).toBe('available');
  expect(
    read.mock.calls.find(([, command]) => command === 'watchlist.report_summary')?.[2],
  ).toEqual({
    allowedCameraIds:[],
    tenantId: 'tenant-a',
    siteId: 'site-a',
    cameraIds: [],
    from: 100,
    to: 200,
  });
  expect(result.sources.watchlist.metrics?.confirmedMatchAlerts).toBe(0);
  expect(result.sources.forensics.status).toBe('available');
  expect(result.sources.forensics.metrics?.searches_total).toBe(0);
  expect(
    read.mock.calls.find(([, command]) => command === 'forensics.report.site-summary')?.[2],
  ).toMatchObject({ cameraRefs: [] });
});

it('records a timestamped scoped camera snapshot and keeps missing state separate from offline', async () => {
  const result = await readSiteReportFacts(scope, owner(), {
    capturedAt: '2026-03-25T12:00:00.000Z',
    observedFrom: '2026-03-25T10:00:00.000Z',
    dataThrough: '2026-03-25T11:00:00.000Z',
    configuredCameras: 4,
    onlineCameras: 1,
    degradedCameras: 1,
    confirmedOfflineCameras: 1,
    unreportedCameras: 1,
  });

  expect(result.sources.systemHealth).toMatchObject({
    status: 'partial',
    source: 'topology.cameras + live_state.current_status',
    capturedAt: '2026-03-25T12:00:00.000Z',
    observedFrom: '2026-03-25T10:00:00.000Z',
    dataThrough: '2026-03-25T11:00:00.000Z',
    timeBasis: expect.stringContaining('2026-03-25T12:00:00.000Z'),
    metrics: {
      configuredCameras: 4,
      onlineCameras: 1,
      degradedCameras: 1,
      confirmedOfflineCameras: 1,
      unreportedCameras: 1,
    },
  });
  expect(result.sources.systemHealth.reason).toContain('not offline');
  expect(result.sources.systemHealth.timeBasis).toContain('Retained camera status snapshot');
  expect(result.sources.systemHealth.timeBasis).toContain('2026-03-25T10:00:00.000Z');
  expect(result.sources.systemHealth.timeBasis).toContain('2026-03-25T11:00:00.000Z');
  expect(result.sources.systemHealth.reason).toContain('does not establish historical uptime');
});

it('keeps missing observation times unknown instead of substituting collection capture', async () => {
  const result = await readSiteReportFacts(scope, owner(), {
    capturedAt: '2026-03-25T12:00:00.000Z',
    configuredCameras: 1,
    onlineCameras: 1,
    degradedCameras: 0,
    confirmedOfflineCameras: 0,
    unreportedCameras: 0,
  });
  expect(result.sources.systemHealth).toMatchObject({
    status: 'available',
    capturedAt: '2026-03-25T12:00:00.000Z',
    observedFrom: null,
    dataThrough: null,
  });
  expect(result.sources.systemHealth.timeBasis).toContain('source observation times are unavailable');
});

it('rejects malformed observation timestamps without presenting fresh camera evidence', async () => {
  const result = await readSiteReportFacts(scope, owner(), {
    capturedAt: '2026-03-25T12:00:00.000Z',
    observedFrom: 'not-a-timestamp',
    dataThrough: '2026-03-25T11:00:00.000Z',
    configuredCameras: 1,
    onlineCameras: 1,
    degradedCameras: 0,
    confirmedOfflineCameras: 0,
    unreportedCameras: 0,
  });
  expect(result.sources.systemHealth.status).toBe('unavailable');
  expect(result.sources.systemHealth.metrics).toBeUndefined();
  expect(result.sources.systemHealth.dataThrough).toBeUndefined();
});

it('rejects delivery totals and camera snapshots whose component counts do not reconcile', async () => {
  const result = await readSiteReportFacts(scope, owner({ deliveryJobs: 3 }), {
    capturedAt: '2026-03-25T12:00:00.000Z',
    configuredCameras: 4,
    onlineCameras: 1,
    degradedCameras: 1,
    confirmedOfflineCameras: 1,
    unreportedCameras: 0,
  });

  expect(result.sources.notifications).toMatchObject({ status: 'unavailable' });
  expect(result.sources.notifications.metrics).toBeUndefined();
  expect(result.sources.systemHealth).toMatchObject({ status: 'unavailable' });
  expect(result.sources.systemHealth.metrics).toBeUndefined();
});

it('fails closed on inconsistent Forensics totals without turning pending tasks into zero results', async () => {
  const result = await readSiteReportFacts(
    scope,
    owner(
      {},
      {
        personTasks: {
          total: 3,
          pending: 1,
          completed: 1,
          failed: 1,
          completedWithResults: 0,
          completedWithoutResults: 2,
        },
      },
    ),
  );

  expect(result.sources.forensics).toMatchObject({ status: 'unavailable' });
  expect(result.sources.forensics.metrics).toBeUndefined();
});

it('rejects Forensics replies containing per-person or evidence data', async () => {
  const result = await readSiteReportFacts(
    scope,
    owner(
      {},
      { personName: 'must-not-enter-report', evidenceUrl: 'https://private.example/evidence' },
    ),
  );

  expect(result.sources.forensics.status).toBe('unavailable');
  expect(result.sources.forensics.metrics).toBeUndefined();
  expect(JSON.stringify(result)).not.toContain('must-not-enter-report');
  expect(JSON.stringify(result)).not.toContain('private.example');
});

it('marks owner read failures unavailable without repeating the scope request', async () => {
  const read = jest.fn().mockRejectedValue(new Error('owner offline')) as ReportOwnerRead;
  const result = await readSiteReportFacts(scope, read);
  expect(read).toHaveBeenCalledTimes(5);
  expect(result.sources.watchlist.status).toBe('unavailable');
  expect(result.sources.notifications.status).toBe('unavailable');
  expect(result.sources.forensics.status).toBe('unavailable');
  expect(result.sources.forensics.metrics).toBeUndefined();
});

it('separates current tenant inventory from partial period facts and preserves capture audit', async () => {
  const result = await readSiteReportFacts(scope,owner());
  expect(result.sources.lprPolicies).toMatchObject({status:'available',attribution:'tenant_wide',metrics:{policyInventory:2},capturedAt:'2026-03-25T12:00:00.000Z',dataThrough:null});
  expect(result.sources.lpr).toMatchObject({status:'partial',metrics:{totalVisits:3},basis:'retained_owner_records'});
  expect(result.sources.lprDecisions.metrics).toMatchObject({decisionEvents:0,distinctDecidedVisits:0});
  expect(result.sources.watchlistProfiles).toMatchObject({attribution:'tenant_wide',metrics:{profileInventory:3}});
  expect(result.sources.recordings.metrics).toMatchObject({indexedCoverageMs:80,indexedGapsMs:20});
  expect(result.sources.recordingMedia.metrics).toMatchObject({mediaCoverageMs:0,unknownSegments:4});
  expect(result.sources.recordingPlayback).toMatchObject({status:'unavailable'});
  expect(result.sources.recordingPlayback.metrics).toBeUndefined();
});

it.each(['camera coverage','media coverage','counts'] as const)('rejects invalid owner %s entirely', async scenario => {
  const read:ReportOwnerRead = async (_owner,command,payload) => {
    const result = reportOwnerSummaryFixture(command,payload,4);
    if (command === 'recordings.report_summary') {
      if (scenario === 'camera coverage') result.indexed.cameras[0].cameraId = 'other';
      if (scenario === 'media coverage') result.mediaAvailable.cameras[0] = {cameraId:'camera-a',durationMs:100,gapsMs:0};
      if (scenario === 'counts') result.mediaAvailable.unknownSegments = 10;
    }
    return result;
  };
  const result = await readSiteReportFacts(scope,read);
  expect(result.sources.recordings.status).toBe('unavailable');
  expect(result.sources.recordingMedia.status).toBe('unavailable');
});

it('keeps absent older owner actor/policy-hit sections unavailable without inventing zero counts', async () => {
  const facts = await readSiteReportFacts(scope, owner());
  expect(facts.sources.lprActors).toMatchObject({ status: 'unavailable', reason: expect.stringContaining('did not provide verified actor') });
  expect(facts.sources.lprPolicyHits).toMatchObject({ status: 'unavailable', reason: expect.stringContaining('immutable historical') });
  expect(facts.sources.lprActors.metrics).toBeUndefined();
  expect(facts.sources.lprPolicyHits.metrics).toBeUndefined();
});

it('admits only count-based actor evidence and retains the historical policy-hit authority gap', async () => {
  const base = owner();
  const read: ReportOwnerRead = async (ownerName, command, payload) => {
    if (command !== 'lpr.report_summary') return base(ownerName, command, payload);
    const result = reportOwnerSummaryFixture(command, payload, 3);
    return { ...result, decisions: { ...result.decisions, events: 3, distinctVisits: 2,
      byDecision: { ...result.decisions.byDecision, resolved: 3 } },
      actors: { capturedAt: result.decisions.capturedAt, dataThrough: null, completeness: 'partial', reason: 'Retained history has no completeness watermark.', basis: 'decision_time_retained_principals', events: 3, distinctActors: 2, unknownActorEvents: 1 },
      policyHits: { capturedAt: result.decisions.capturedAt, dataThrough: null, completeness: 'unavailable', basis: 'historical_policy_evaluations_not_retained', reason: 'Immutable evaluated-policy history is not retained.' } };
  };
  const facts = await readSiteReportFacts(scope, read);
  expect(facts.sources.lprActors).toMatchObject({ status: 'partial', basis: 'decision_time_retained_principals', metrics: { decisionEvents: 3, distinctActors: 2, unknownActorEvents: 1 } });
  expect(facts.sources.lprPolicyHits).toMatchObject({ status: 'unavailable', reason: expect.stringContaining('Immutable') });
  expect(facts.sources.lprPolicyHits.metrics).toBeUndefined();
});

it.each(['valid', 'bad-count', 'raw-ID'] as const)('admits only reconciled partial first-processing policy observations (%s)', async scenario => {
  const base = owner(), evaluatedFrom='2026-10-03T00:00:00.000Z',evaluatedThrough='2026-10-03T00:01:00.000Z';
  const read: ReportOwnerRead = async (name, command, payload) => {
    const result = await base(name,command,payload);
    if(command !== 'lpr.report_summary') return result;
    const policyHits = { capturedAt: '2026-10-03T00:02:00.000Z',dataThrough:null,completeness:'partial',
      basis:'first_commit_retained_policy_observations',reason:'Partial retained first-processing observations; legacy records unknown.',
      total:6,evaluated:5,matched:4,noMatch:1,unknown:1,byMode:{log_only:1,monitor:1,restrict:1,auto_allow:1},evaluatedFrom,evaluatedThrough };
    return {...result as object, policyHits:{...policyHits,...(scenario==='bad-count'?{matched:5}:{}),...(scenario==='raw-ID'?{policyIds:['private-policy']}:{} )}};
  };
  const facts = await readSiteReportFacts(scope,read),hits=facts.sources.lprPolicyHits;
  if(scenario !== 'valid') {expect(hits.status).toBe('unavailable');expect(hits.metrics).toBeUndefined();return;}
  expect(hits).toMatchObject({status:'partial',dataThrough:null,evaluatedFrom,evaluatedThrough,metrics:{
    recognitionEvents:6,evaluatedRecognitionEvents:5,policyHitEvents:4,noPolicyMatchEvents:1,unknownPolicyEvaluationEvents:1,
    log_only:1,monitor:1,restrict:1,auto_allow:1 }});
  expect(hits.timeBasis).toContain('[from,to)');expect(hits.timeBasis).toContain('not necessarily in force');
  expect(hits.timeBasis).toContain(evaluatedFrom);expect(JSON.stringify(hits)).not.toContain('private-policy');
});

it.each(['partial', 'unavailable', 'absent'] as const)('retains tenant-wide profile-sync evidence honestly (%s)', async state => {
  const base = owner();
  const read: ReportOwnerRead = async (ownerName, command, payload) => {
    const result = await base(ownerName, command, payload) as Record<string, any>;
    if (command !== 'watchlist.report_summary' || state === 'absent') return result;
    return { ...result, profileChanges: { capturedAt: result.matches.capturedAt, dataThrough: null,
      completeness: state, basis: 'retained_profile_sync_events', attribution: 'tenant_wide',
      reason: state === 'partial' ? 'Retained tenant-wide synchronization events only; stream trimming and projection gaps prevent complete profile mutation history. Upserts combine creates and updates.' : 'Retained synchronization stream unavailable.',
      ...(state === 'partial' ? { total: 4, upserted: 3, deleted: 1 } : {}) } };
  };
  const facts = await readSiteReportFacts(scope, read);
  expect(facts.sources.watchlistProfiles.metrics?.profileInventory).toBe(3);
  expect(facts.sources.watchlist.metrics?.confirmedMatchAlerts).toBe(3);
  const changes = facts.sources.watchlistProfileChanges;
  expect(changes.status).toBe(state === 'partial' ? 'partial' : 'unavailable');
  expect(changes.attribution).toBe('tenant_wide');
  expect(changes.timeBasis).toContain('[from,to)');
  if (state === 'partial') {
    expect(changes.metrics).toEqual({ profileChangeEvents: 4, profileUpserts: 3, profileDeletions: 1 });
    expect(changes.reason).toContain('stream trimming and projection gaps');
    expect(changes.dataThrough).toBeNull();
  } else {
    expect(changes.metrics).toBeUndefined();
    expect(changes.reason).toContain(state === 'absent' ? 'did not provide' : 'unavailable');
  }
});

function ownerScope(payload: Record<string, unknown>) {
  return {
    tenantId: String(payload.tenantId),
    siteId: String(payload.siteId),
    cameraIds: payload.cameraIds as string[],
    from: Number(payload.from),
    to: Number(payload.to),
  };
}

function ownerSummary(payload: Record<string, unknown>) {
  return {
    scope: ownerScope(payload),
    coverage: 'retained_owner_records',
    sourceAlertCount: 1,
    unlinkedSourceAlerts: 0,
    deliveryJobs: 0,
    counts: deliveryStates,
    byChannel: { email: deliveryStates, whatsapp: deliveryStates },
  };
}

function forensicsSummary(payload: Record<string, unknown>) {
  const cameraRefs = payload.cameraRefs as string[];
  const emptyScope = cameraRefs.length === 0;
  const from = String(payload.from);
  const to = String(payload.to);
  return {
    tenantId: payload.tenantId,
    siteRef: payload.siteRef,
    cameraRefs,
    interval: { from, to },
    capturedAt: '2026-03-25T12:10:00.000Z',
    retainedCoverage: {
      earliestEventAt: emptyScope ? null : from,
      latestEventAt: emptyScope ? null : new Date(Date.parse(to) - 1).toISOString(),
      basis: 'retained_search_rows',
      complete: false,
    },
    searches: emptyScope
      ? { total: 0, queued: 0, running: 0, completed: 0, failed: 0 }
      : { total: 2, queued: 1, running: 0, completed: 1, failed: 0 },
    personTasks: emptyScope
      ? {
          total: 0,
          pending: 0,
          completed: 0,
          failed: 0,
          completedWithResults: 0,
          completedWithoutResults: 0,
        }
      : {
          total: 3,
          pending: 1,
          completed: 2,
          failed: 0,
          completedWithResults: 1,
          completedWithoutResults: 1,
        },
    resultCount: emptyScope ? 0 : 2,
  };
}
