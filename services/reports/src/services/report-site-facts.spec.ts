import { readSiteReportFacts, type ReportOwnerRead } from './report-site-facts';

const scope = {
  tenantId: 'tenant-a',
  siteId: 'site-a',
  cameraIds: ['camera-a'],
  from: 100,
  to: 200,
};
const visit = {
  tenantId: 'tenant-a',
  totalVisits: 3,
  uniqueVehicles: 2,
  monitoredHits: 1,
  restrictedHits: 0,
  averageDwellMinutes: 2.5,
};
const delivery = {
  id: 'job-1',
  tenantId: 'tenant-a',
  sourceDomain: 'alerts',
  sourceId: 'alert-a',
  state: 'submitted',
  channel: 'email',
  recipientMasked: 'private@example.com',
};
function owner() {
  return jest.fn<ReturnType<ReportOwnerRead>, Parameters<ReportOwnerRead>>(
    async (_owner, command, payload) => {
      if (command === 'lpr.visit_summary') return visit;
      if (command === 'recordings.list') return { meta: { total: 4 } };
      if (command === 'watchlist.alert_match_ids')
        return { alertIds: ['alert-a', 'other-site-alert', 'alert-a'] };
      if (command === 'notification-deliveries.list')
        return {
          data: [{ ...delivery, sourceId: payload.sourceId, id: `job-${payload.sourceId}` }],
        };
      throw new Error('Unexpected command');
    },
  );
}

it('requests camera and time scoped owner facts and retains only aggregate linked delivery and match evidence', async () => {
  const read = owner();
  const result = await readSiteReportFacts(scope, ['alert-a', 'alert-a'], read);
  expect(read).toHaveBeenCalledWith('lpr', 'lpr.visit_summary', {
    tenantId: 'tenant-a',
    allowedCameraIds: ['camera-a'],
    from: '100',
    to: '200',
  });
  expect(read).toHaveBeenCalledWith('recordings', 'recordings.list', {
    tenantId: 'tenant-a',
    query: { page: 1, limit: 1, cameraIds: ['camera-a'], from: 100, to: 200 },
  });
  expect(read).toHaveBeenCalledWith('alerts', 'notification-deliveries.list', {
    tenantId: 'tenant-a',
    sourceDomain: 'alerts',
    sourceId: 'alert-a',
  });
  expect(result.sources.lpr.metrics?.totalVisits).toBe(3);
  expect(result.sources.recordings.metrics?.recordingSegments).toBe(4);
  expect(result.sources.watchlist).toMatchObject({
    status: 'partial',
    metrics: { confirmedLinkedMatchAlerts: 1 },
  });
  expect(result.sources.notifications.metrics).toMatchObject({
    checkedAlertIds: 1,
    submitted: 1,
    delivered: 0,
    test_only: 0,
  });
  expect(result.sources.systemHealth.status).toBe('unavailable');
  expect(JSON.stringify(result)).not.toContain('private@example.com');
});

it('fails closed on mismatched tenant or alert and malformed owner totals', async () => {
  const read: ReportOwnerRead = async (_owner, command) => {
    if (command === 'lpr.visit_summary') return { ...visit, tenantId: 'other-tenant' };
    if (command === 'recordings.list') return { meta: { total: -1 } };
    if (command === 'watchlist.alert_match_ids') throw new Error('offline');
    return { data: [{ ...delivery, sourceId: 'other-alert' }] };
  };
  const result = await readSiteReportFacts(scope, ['alert-a'], read);
  for (const source of Object.values(result.sources)) {
    expect(source.status).toBe('unavailable');
    expect(source.metrics).toBeUndefined();
  }
});

it('caps notification reads and labels verified partial evidence rather than claiming a site total', async () => {
  const read = owner();
  const result = await readSiteReportFacts(
    scope,
    Array.from({ length: 105 }, (_, i) => `a-${i}`),
    read,
  );
  expect(
    read.mock.calls.filter(([, command]) => command === 'notification-deliveries.list'),
  ).toHaveLength(100);
  expect(result.sources.notifications).toMatchObject({
    status: 'partial',
    metrics: { scopedAlertIds: 105, checkedAlertIds: 100, deliveryJobs: 100 },
  });
});

it('preserves zero owner counts while retaining unavailable and partial distinctions', async () => {
  const read = owner();
  const result = await readSiteReportFacts({ ...scope, cameraIds: [] }, [], read);
  expect(result.sources.notifications.metrics?.deliveryJobs).toBe(0);
  expect(result.sources.notifications.status).toBe('partial');
  expect(
    read.mock.calls.find(([, command]) => command === 'lpr.visit_summary')?.[2].allowedCameraIds,
  ).toEqual([]);
  expect(result.sources.watchlist.metrics?.confirmedLinkedMatchAlerts).toBe(0);
  expect(result.sources.watchlist.reason).toContain('Zero does not prove no matches');
});

it('stops repeated notification requests after an entirely failed batch', async () => {
  const read = owner();
  read.mockImplementation(async () => {
    throw new Error('owner offline');
  });
  const result = await readSiteReportFacts(
    scope,
    Array.from({ length: 100 }, (_, i) => `a-${i}`),
    read,
  );
  expect(
    read.mock.calls.filter(([, command]) => command === 'notification-deliveries.list'),
  ).toHaveLength(8);
  expect(result.sources.notifications).toMatchObject({ status: 'unavailable' });
  expect(result.sources.notifications.metrics).toBeUndefined();
});
