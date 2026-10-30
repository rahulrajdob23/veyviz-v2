import { readReportCameraHistory } from './report-camera-history-owner';
import { buildReportCameraHistory } from './report-camera-history';
import type { ReportOwnerRead } from './report-site-facts';

jest.mock('node:perf_hooks', () => ({ performance: { now: () => Date.now() } }));

const scope = { tenantId: 'tenant-a', siteId: 'site-a', cameraIds: ['camera-a'], from: 100, to: 200 };
const capturedAt = '2026-10-30T00:00:00.000Z';
const detection = (overrides: Record<string, unknown> = {}) => ({
  id: 'event-a', incidentId: 'incident-a', tenantId: scope.tenantId, siteId: scope.siteId,
  cameraId: 'camera-a', type: 'tamper', firstSeenAt: 120, lastSeenAt: 160, ruleVersion: 3,
  status: 'closed', closedAt: 190, closeReason: 'quiet_period', ...overrides,
});
const page = (data: unknown[], overrides: Record<string, unknown> = {}) => ({
  data, meta: { page: 1, limit: 100, total: data.length, window: { from: 100, to: 200 },
    hasMore: false, nextCursor: null, ...overrides },
});
const owner = (response: unknown) =>
  jest.fn<ReturnType<ReportOwnerRead>, Parameters<ReportOwnerRead>>(async () => response);

afterEach(() => jest.useRealTimers());

it('uses the read-only scoped summary command and retains observations without recovery or condition duration', async () => {
  const read = owner(page([detection({ firstSeenAt: 80 })]));
  const result = await readReportCameraHistory(scope, read, capturedAt);
  expect(read).toHaveBeenCalledWith('alerts', 'alerts.list', {
    tenantId: 'tenant-a', query: { view: 'incidents', projection: 'summary', pagination: 'cursor', timeBasis: 'last_seen',
      siteId: 'site-a', cameraIds: ['camera-a'], from: 100, to: 200, type: 'tamper,camera_offline', limit: 100 },
  });
  expect(result.events).toEqual([{
    id: 'alerts.incident:incident-a', tenantId: 'tenant-a', siteId: 'site-a', cameraId: 'camera-a',
    dimension: 'tamper', kind: 'detection', state: 'suspected', at: 80, endAt: 160,
    source: 'alerts.list:incidents:summary:last_seen', ruleVersion: '3',
  }]);
  expect(result).toMatchObject({ status: 'partial', coverage: [], requestedPages: 1, completedPages: 1, recordCount: 1, hasMore: false });
  expect(result.reason).toContain('last observed outside it may be absent');
  const built = buildReportCameraHistory({ scope, capturedAt, events: result.events, coverage: result.coverage });
  expect(built.cameras[0].dimensions.every(row => row.knownMs === 0 && row.unknownMs === 100)).toBe(true);
  expect(built.cameras[0].dimensions.find(row => row.dimension === 'tamper')?.durationsMs).toEqual({});
  expect(built.cameras[0].dimensions.find(row => row.dimension === 'tamper')?.detections[0])
    .toMatchObject({ from: 100, to: 160, clippedStart: true, clippedEnd: false, lifecycle: 'unknown' });
});

it.each([
  { tenantId: 'tenant-b' }, { siteId: 'site-b' }, { cameraId: 'camera-b', cameraName: 'camera-a' },
  { lastSeenAt: 99, firstSeenAt: 80 }, { lastSeenAt: 200 }, { firstSeenAt: 170, lastSeenAt: 160 },
  { firstSeenAt: NaN }, { lastSeenAt: Infinity }, { incidentId: '' },
])('excludes invalid or out-of-scope owner rows: %j', async mismatch => {
  const result = await readReportCameraHistory(scope, owner(page([detection(mismatch)])), capturedAt);
  expect(result.events).toEqual([]);
  expect(result.rejectedRecords).toBe(1);
  expect(result.reason).toContain('excluded');
});

it('does not turn unknown types or group outages into per-camera history', async () => {
  const result = await readReportCameraHistory(scope, owner(page([
    detection({ incidentId: 'group', type: 'cameras_offline' }),
    detection({ incidentId: 'recording', type: 'recording_unavailable' }),
    detection({ incidentId: 'unknown', type: 'motion_detected' }),
    detection({ incidentId: 'offline', type: 'camera_offline' }),
  ])), capturedAt);
  expect(result.events).toHaveLength(1);
  expect(result.events[0]).toMatchObject({ dimension: 'connectivity', state: 'offline', kind: 'detection' });
  expect(result.unsupportedRecords).toBe(3);
  expect(result.coverage).toEqual([]);
});

it('exhausts cursors and verifies the retained total', async () => {
  const read = owner(undefined)
    .mockResolvedValueOnce(page([detection({ lastSeenAt: 180 })], { total: 2, hasMore: true, nextCursor: 'cursor_a' }))
    .mockResolvedValueOnce(page([detection({ incidentId: 'incident-b' })], { total: 2 }));
  const result = await readReportCameraHistory(scope, read, capturedAt);
  expect(result).toMatchObject({ requestedPages: 2, completedPages: 2, recordCount: 2, hasMore: false });
  expect(result.events).toHaveLength(2);
  expect(read.mock.calls[1][2]).toMatchObject({ query: { cursor: 'cursor_a', cameraIds: ['camera-a'] } });
});

it('excludes repeated incident identities rather than double counting conflicting pages', async () => {
  const read = owner(undefined)
    .mockResolvedValueOnce(page([detection({ lastSeenAt: 180 })], { total: 2, hasMore: true, nextCursor: 'cursor_a' }))
    .mockResolvedValueOnce(page([detection()], { total: 2 }));
  const result = await readReportCameraHistory(scope, read, capturedAt);
  expect(result.events).toEqual([]);
  expect(result.rejectedRecords).toBe(1);
});

it('stops a repeated cursor and marks the remaining records unread', async () => {
  const read = owner(undefined)
    .mockResolvedValueOnce(page([detection({ lastSeenAt: 180 })], { total: 3, hasMore: true, nextCursor: 'cursor_a' }))
    .mockResolvedValueOnce(page([detection({ incidentId: 'incident-b' })], { total: 3, hasMore: true, nextCursor: 'cursor_a' }));
  const result = await readReportCameraHistory(scope, read, capturedAt);
  expect(read).toHaveBeenCalledTimes(2);
  expect(result.hasMore).toBe(true);
  expect(result.reason).toContain('repeated a cursor');
});

it.each([
  { window: { from: 0, to: 200 } }, { limit: 250 }, { hasMore: true, nextCursor: null },
  { hasMore: false, nextCursor: 'unexpected' }, { total: -1 },
])('rejects unverifiable page metadata: %j', async meta => {
  const result = await readReportCameraHistory(scope, owner(page([detection()], meta)), capturedAt);
  expect(result).toMatchObject({ status: 'unavailable', events: [], completedPages: 0, hasMore: true });
});

it('reports a missing final page rather than claiming enumeration is complete', async () => {
  const result = await readReportCameraHistory(scope, owner(page([detection()], { total: 2 })), capturedAt);
  expect(result.reason).toContain('did not match');
  expect(result.status).toBe('partial');
});

it('stops when totals change between pages', async () => {
  const read = owner(undefined)
    .mockResolvedValueOnce(page([detection({ lastSeenAt: 180 })], { total: 2, hasMore: true, nextCursor: 'cursor_a' }))
    .mockResolvedValueOnce(page([detection({ incidentId: 'incident-b' })], { total: 3 }));
  const result = await readReportCameraHistory(scope, read, capturedAt);
  expect(result).toMatchObject({ completedPages: 1, recordCount: 1, hasMore: true });
  expect(result.reason).toContain('totals changed');
});

it('retains safe prior pages when the owner becomes unavailable', async () => {
  const read = owner(undefined)
    .mockResolvedValueOnce(page([detection()], { total: 2, hasMore: true, nextCursor: 'cursor_a' }))
    .mockRejectedValueOnce(new Error('owner unavailable'));
  const result = await readReportCameraHistory(scope, read, capturedAt);
  expect(result).toMatchObject({ status: 'partial', completedPages: 1, requestedPages: 2, hasMore: true });
  expect(result.events).toHaveLength(1);
  expect(result.reason).toContain('owner read failed');
});

it('does not claim empty retained detections prove no historical incident', async () => {
  const result = await readReportCameraHistory(scope, owner(page([])), capturedAt);
  expect(result).toMatchObject({ status: 'partial', coverage: [], events: [], recordCount: 0, hasMore: false });
  expect(result.reason).toContain('No retained camera detections');
  expect(result.reason).toContain('does not establish absence');
});

it.each([{ cameraIds: [] }, { cameraIds: ['camera-a', 'camera-a'] }, { siteId: 'all' }, { from: 200 }])(
  'does not broaden invalid or empty camera authority: %j', async override => {
    const read = owner(page([]));
    const result = await readReportCameraHistory({ ...scope, ...override }, read, capturedAt);
    expect(read).not.toHaveBeenCalled();
    expect(result.status).toBe('unavailable');
  },
);

it('bounds each owner read to five seconds', async () => {
  jest.useFakeTimers();
  const read = owner(undefined).mockImplementation(() => new Promise(() => {}));
  const pending = readReportCameraHistory(scope, read, capturedAt);
  await jest.advanceTimersByTimeAsync(5_000);
  const result = await pending;
  expect(result).toMatchObject({ status: 'unavailable', requestedPages: 1, completedPages: 0, hasMore: true });
  expect(result.reason).toContain('deadline');
});

it('bounds the whole cursor traversal to ten seconds while retaining earlier valid evidence', async () => {
  jest.useFakeTimers();
  let index = 0;
  const read = owner(undefined).mockImplementation(() => new Promise(resolve => {
    index++;
    const row = detection({ incidentId: `incident-${index}`, lastSeenAt: 190 - index });
    setTimeout(() => resolve(page([row], { total: 10, hasMore: true, nextCursor: `cursor_${index}` })), 4_000);
  }));
  const pending = readReportCameraHistory(scope, read, capturedAt);
  await jest.advanceTimersByTimeAsync(10_000);
  const result = await pending;
  expect(result).toMatchObject({ status: 'partial', requestedPages: 3, completedPages: 2, hasMore: true });
  expect(result.events).toHaveLength(2);
  expect(result.reason).toContain('deadline');
});

it('reports the explicit page cap without silently truncating detection history', async () => {
  let index = 0;
  const read = owner(undefined).mockImplementation(async () => {
    index++;
    return page([detection({ incidentId: `incident-${index}`, lastSeenAt: 190 - index })],
      { total: 21, hasMore: true, nextCursor: `cursor_${index}` });
  });
  const result = await readReportCameraHistory(scope, read, capturedAt);
  expect(result).toMatchObject({ requestedPages: 20, completedPages: 20, hasMore: true });
  expect(result.reason).toContain('may be truncated');
});
