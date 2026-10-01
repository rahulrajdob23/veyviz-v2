import {
  DEFAULT_REPORT_FIXTURE_DOCS,
  FIXED_FROM,
  FIXED_NOW,
  createReportsServiceFixture,
  createScheduledTickStore,
} from './__fixtures__/reports-service.fixture';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ClientProxyFactory } from '@nestjs/microservices';
import nodemailer from 'nodemailer';
import { of } from 'rxjs';
import type { ReportOperatorFacts } from './report-metrics';
import { renderReportDeliveryEmail } from './report-email-renderer';
import {
  AlertsIncidentSnapshotSchema,
  deriveReportIncidentFacts,
  materializeReportIncidentFacts,
} from './report-incident-facts';
import type { ReportOwnerRead } from './report-site-facts';
import type { ReportIncidentOwnerReader } from './report-incident-projection.service';
import type { ReportIncidentProjectionService } from './report-incident-projection.service';

it('reads Forensics report facts only through the fixed HTTPS Gateway route', async () => {
  const fixture = createReportsServiceFixture({ enableOwnerReads: true });
  const previousBase = process.env.REPORTS_GATEWAY_BASE_URL;
  const previousToken = process.env.INTERNAL_SERVICE_TOKEN;
  process.env.REPORTS_GATEWAY_BASE_URL = 'https://staging.veyviz.com';
  process.env.INTERNAL_SERVICE_TOKEN = 'reports-test-token';
  const payload = {
    tenantId: 'tenant-1',
    siteRef: 'site-a',
    cameraRefs: ['camera-a'],
    from: '2026-03-25T01:30:00.000Z',
    to: '2026-03-26T01:30:00.000Z',
  };
  const summary = { tenantId: 'tenant-1', searches: { total: 0 } };
  const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: true,
    json: async () => summary,
  } as Response);
  try {
    const read = (fixture.service as unknown as { readSiteOwner: ReportOwnerRead }).readSiteOwner;
    await expect(read('forensics', 'forensics.report.site-summary', payload)).resolves.toEqual(
      summary,
    );
    expect(fetchMock).toHaveBeenCalledWith(
      new URL('https://staging.veyviz.com/api/internal/reports/forensics/site-summary'),
      expect.objectContaining({
        method: 'POST',
        redirect: 'error',
        headers: {
          'content-type': 'application/json',
          'x-internal-token': 'reports-test-token',
        },
        body: JSON.stringify(payload),
      }),
    );
  } finally {
    fetchMock.mockRestore();
    if (previousBase === undefined) delete process.env.REPORTS_GATEWAY_BASE_URL;
    else process.env.REPORTS_GATEWAY_BASE_URL = previousBase;
    if (previousToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = previousToken;
  }
});

it('rejects insecure Gateway origins and unsupported Forensics commands before fetching', async () => {
  const fixture = createReportsServiceFixture({ enableOwnerReads: true });
  const previousBase = process.env.REPORTS_GATEWAY_BASE_URL;
  const previousToken = process.env.INTERNAL_SERVICE_TOKEN;
  process.env.REPORTS_GATEWAY_BASE_URL = 'http://api-gateway-core:3001';
  process.env.INTERNAL_SERVICE_TOKEN = 'reports-test-token';
  const fetchMock = jest.spyOn(globalThis, 'fetch');
  try {
    const read = (fixture.service as unknown as { readSiteOwner: ReportOwnerRead }).readSiteOwner;
    await expect(
      read('forensics', 'forensics.report.site-summary', { tenantId: 'tenant-1' }),
    ).rejects.toThrow('must be an HTTPS origin');
    process.env.REPORTS_GATEWAY_BASE_URL = 'https://staging.veyviz.com';
    await expect(read('forensics', 'forensics.other-command', {})).rejects.toThrow(
      'Unsupported Forensics report command',
    );
    fetchMock.mockResolvedValueOnce({ ok: false, status: 403 } as Response);
    await expect(
      read('forensics', 'forensics.report.site-summary', { tenantId: 'tenant-1' }),
    ).rejects.toThrow('HTTP 403');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  } finally {
    fetchMock.mockRestore();
    if (previousBase === undefined) delete process.env.REPORTS_GATEWAY_BASE_URL;
    else process.env.REPORTS_GATEWAY_BASE_URL = previousBase;
    if (previousToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = previousToken;
  }
});

const WINDOW_MS = 60 * 60 * 1000;
const OWNER_DAY_WINDOW_MS = 24 * 60 * 60 * 1000;
const OWNER_DAY_CONTEXT = {
  tenantId: 'tenant-1',
  site: 'site-a',
  from: '2026-03-25T01:30:00.000Z',
  to: '2026-03-26T01:30:00.000Z',
  generatedAt: '2026-03-26T01:30:00.000Z',
  timezone: 'Asia/Kolkata',
  locale: 'en',
} as const;

it('rejects a report retry key reused with a different absolute time range', async () => {
  const fixture = createReportsServiceFixture();
  const context = { ...OWNER_DAY_CONTEXT, reportRunId: 'RPT-frozen-retry' };
  await fixture.service.buildTemplateData(
    OWNER_DAY_WINDOW_MS,
    'site-a',
    'tenant-1',
    undefined,
    context,
  );
  const sourceReads = fixture.alerts.model.find.mock.calls.length;
  for (const changedContext of [
    { ...context, from: '2026-03-24T01:30:00.000Z' },
    { ...context, to: '2026-03-27T01:30:00.000Z' },
    { ...context, timezone: 'America/New_York' },
  ]) {
    await expect(
      fixture.service.buildTemplateData(
        OWNER_DAY_WINDOW_MS,
        'site-a',
        'tenant-1',
        undefined,
        changedContext,
      ),
    ).rejects.toThrow('Report retry key belongs to a different report scope');
  }
  expect(fixture.alerts.model.find).toHaveBeenCalledTimes(sourceReads);
  expect(fixture.reportSnapshots.freeze).toHaveBeenCalledTimes(1);
  expect(JSON.parse(fixture.reportSnapshots.freeze.mock.calls[0][2])).toMatchObject({
    from: Date.parse(OWNER_DAY_CONTEXT.from),
    to: Date.parse(OWNER_DAY_CONTEXT.to),
    timezone: new Intl.DateTimeFormat('en-US', {
      timeZone: OWNER_DAY_CONTEXT.timezone,
    }).resolvedOptions().timeZone,
  });
});

it('freezes scoped owner facts before the summary and reuses them after owner data changes', async () => {
  const fixture = createReportsServiceFixture({ operatorFacts: ownerFactsFixture() });
  let total = 6;
  const read = jest.fn<ReturnType<ReportOwnerRead>, Parameters<ReportOwnerRead>>(
    async (_owner, command, payload) => {
      const scope = {
        tenantId: String(payload.tenantId),
        siteId: String(payload.siteId),
        cameraIds: payload.cameraIds as string[],
        from: Number(payload.from),
        to: Number(payload.to),
      };
      if (command === 'lpr.visit_summary')
        return {
          tenantId: 'tenant-1',
          totalVisits: total,
          uniqueVehicles: total,
          monitoredHits: 0,
          restrictedHits: 0,
          averageDwellMinutes: 0,
        };
      if (command === 'recordings.list') return { meta: { total } };
      if (command === 'watchlist.report_summary')
        return {
          scope,
          coverage: 'retained_owner_records',
          counts: { matched: total, belowThreshold: 0, indeterminate: 0, unknownDecision: 0 },
        };
      if (command === 'notification-deliveries.summary') {
        const states = {
          test_only: 0,
          queued: 0,
          sending: 0,
          submitted: total,
          delivered: 0,
          read: 0,
          retrying: 0,
          failed: 0,
          unknown: 0,
        };
        return {
          scope,
          coverage: 'retained_owner_records',
          sourceAlertCount: total,
          unlinkedSourceAlerts: 0,
          deliveryJobs: total,
          counts: states,
          byChannel: { email: states, whatsapp: { ...states, submitted: 0 } },
        };
      }
      return undefined;
    },
  );
  (fixture.service as unknown as { readSiteOwner: ReportOwnerRead }).readSiteOwner = read;
  const context = { ...OWNER_DAY_CONTEXT, reportRunId: 'owner-facts-frozen' };
  const first = await fixture.service.buildTemplateData(
    OWNER_DAY_WINDOW_MS,
    'site-a',
    'tenant-1',
    undefined,
    context,
  );
  const readCount = read.mock.calls.length;
  total = 99;
  const retry = await fixture.service.buildTemplateData(
    OWNER_DAY_WINDOW_MS,
    'site-a',
    'tenant-1',
    undefined,
    context,
  );
  expect(retry.siteFacts).toEqual(first.siteFacts);
  expect(retry.siteFacts?.sources.lpr.metrics?.totalVisits).toBe(6);
  expect(retry.siteFacts?.sources.watchlist.metrics?.confirmedMatchAlerts).toBe(6);
  expect(retry.siteFacts?.sources.notifications.metrics?.sourceAlerts).toBe(6);
  expect(read).toHaveBeenCalledTimes(readCount);
  const frozen = fixture.reportSnapshots.freeze.mock.calls[0][3];
  expect(frozen.template.siteFacts).toEqual(first.siteFacts);
  expect(frozen.summaryInput.facts.siteFacts).toEqual(first.siteFacts);
});

it('uses the owner grouped total rather than mirror detection rows and rejects wrong scope', async () => {
  const fixture = createReportsServiceFixture();
  const events = Array.from({ length: 21 }, (_, index) => ({
    tenantId: 'tenant-1',
    revision: index + 1,
    sourceEventId: `event-${index + 1}`,
    incidentId: `incident-${index % 7}`,
    occurredAt: FIXED_FROM + 10_000 + index,
    cameraId: 'cam-a-1',
    siteId: 'site-a',
    type: 'queue',
    category: 'operational',
    severity: 'high',
  }));
  fixture.incidentFactsSend.mockReturnValueOnce(
    of({
      events,
      afterRevision: 0,
      nextCursor: 21,
      highWatermark: 21,
      retainedFromRevision: 1,
      hasMore: false,
      resetRequired: false,
      baselineComplete: true,
    }),
  );
  const data = await fixture.service.buildTemplateData(WINDOW_MS, 'site-a', 'tenant-1', undefined, {
    tenantId: 'tenant-1',
    from: new Date(FIXED_FROM).toISOString(),
    to: new Date(FIXED_NOW).toISOString(),
  });
  expect(data.alerts.total).toBe(7);
  fixture.incidentFactsSend.mockReturnValueOnce(
    of({
      events: [{ ...events[0], tenantId: 'other-tenant' }],
      afterRevision: 0,
      nextCursor: 1,
      highWatermark: 1,
      retainedFromRevision: 1,
      hasMore: false,
      resetRequired: false,
      baselineComplete: true,
    }),
  );
  await expect(
    fixture.service.buildTemplateData(WINDOW_MS, 'site-a', 'tenant-1', undefined, {
      tenantId: 'tenant-1',
      from: new Date(FIXED_FROM).toISOString(),
      to: new Date(FIXED_NOW).toISOString(),
    }),
  ).rejects.toThrow('different tenant');
});

it('reads the tenant journal and freezes half-open grouped event facts with its cursor', async () => {
  const fixture = createReportsServiceFixture();
  const from = FIXED_NOW - WINDOW_MS;
  const to = FIXED_NOW;

  const data = await fixture.service.buildTemplateData(WINDOW_MS, 'site-a', 'tenant-1', undefined, {
    tenantId: 'tenant-1',
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
  });

  expect(fixture.incidentFactsSend).toHaveBeenCalledWith(
    { cmd: 'alerts.incidents.journal.page.v1' },
    expect.objectContaining({ tenantId: 'tenant-1', afterRevision: 0, limit: 250 }),
  );
  expect(fixture.incidentFactsSend.mock.calls[0][1]).not.toHaveProperty('from');
  expect(fixture.incidentFactsSend.mock.calls[0][1]).not.toHaveProperty('to');
  const incidentFacts = (data as unknown as { incidentFacts?: Record<string, unknown> })
    .incidentFacts;
  const reportSnapshot = incidentFacts?.reportSnapshot as Record<string, unknown> | undefined;
  expect(reportSnapshot).toMatchObject({
    schemaVersion: 'reports.incident-summary.v1',
    source: 'alerts.incidents.journal.page.v1',
    scope: { tenantId: 'tenant-1', siteId: 'site-a', from, to },
    completeness: 'complete',
    buckets: { hourly: 'available', daily: 'available' },
    journalCursor: { fromRevision: 0, throughRevision: 2, baselineComplete: true },
  });
  expect(reportSnapshot).toHaveProperty('capturedAt');
  expect(fixture.reportSnapshots.freeze.mock.calls[0][3].template.incidentFacts).toEqual(
    incidentFacts,
  );
});

it('reads and freezes the v2 owner snapshot and change page in the report run', async () => {
  const fixture = createReportsServiceFixture();
  const from = FIXED_NOW - WINDOW_MS;
  const to = FIXED_NOW;
  const ownerSnapshot = {
    tenantId: 'tenant-1',
    throughRevision: 4,
    capturedAt: '2026-03-25T12:00:00.000Z',
    detections: [
      {
        sourceEventId: 'detection-v2',
        incidentId: 'incident-v2',
        occurredAt: from + 15 * 60 * 1000,
        cameraId: 'cam-a-1',
        siteId: 'site-a',
        floorId: 'floor-a',
        floorName: 'Floor A',
        zoneId: 'zone-a',
        zoneName: 'A Zone',
        type: 'queue',
        category: 'operational',
        severity: 'high',
      },
    ],
    totalAlerts: 1,
    baselineComplete: true,
    overflow: false,
    resetRequired: false,
  };
  const ownerRead = jest.fn((pattern: { cmd: string }) =>
    of(
      pattern.cmd === 'alerts.incidents.changes.snapshot.v2'
        ? ownerSnapshot
        : {
            events: [],
            afterRevision: 4,
            nextCursor: 4,
            highWatermark: 4,
            retainedFromRevision: 1,
            hasMore: false,
            resetRequired: false,
          },
    ),
  );
  const serviceWithIncidentOverrides = fixture.service as unknown as {
    alertsFactsClient: { send: typeof ownerRead; close: () => void };
    incidentProjection: Pick<ReportIncidentProjectionService, 'readFacts'>;
  };
  serviceWithIncidentOverrides.alertsFactsClient = { send: ownerRead, close: jest.fn() };
  serviceWithIncidentOverrides.incidentProjection = {
    readFacts: async (
      scope: Parameters<ReportIncidentProjectionService['readFacts']>[0],
      generatedAt: string,
      owner: ReportIncidentOwnerReader,
    ) => {
      const snapshot = AlertsIncidentSnapshotSchema.parse(await owner.readSnapshot(scope.tenantId));
      await owner.readPage({
        tenantId: scope.tenantId,
        afterRevision: snapshot.throughRevision,
        limit: 250,
      });
      const facts = deriveReportIncidentFacts({
        events: snapshot.detections.map((event) => ({ ...event, tenantId: snapshot.tenantId })),
        scope,
        generatedAt,
        journalCursor: {
          fromRevision: snapshot.throughRevision,
          throughRevision: snapshot.throughRevision,
          baselineComplete: snapshot.baselineComplete,
        },
      });
      return materializeReportIncidentFacts(facts, scope, {
        source: 'alerts.incidents.changes.page.v2',
        schemaVersion: 'reports.incident-summary.v2',
        capturedAt: snapshot.capturedAt,
      });
    },
  };

  const data = await fixture.service.buildTemplateData(WINDOW_MS, 'site-a', 'tenant-1', undefined, {
    tenantId: 'tenant-1',
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
    reportRunId: 'v2-owner-facts',
  });
  const snapshot = (
    data as unknown as {
      incidentFacts: { reportSnapshot: Record<string, unknown> };
    }
  ).incidentFacts;

  expect(ownerRead.mock.calls.map(([pattern]) => pattern.cmd)).toEqual([
    'alerts.incidents.changes.snapshot.v2',
    'alerts.incidents.changes.page.v2',
  ]);
  expect(snapshot.reportSnapshot).toMatchObject({
    schemaVersion: 'reports.incident-summary.v2',
    source: 'alerts.incidents.changes.page.v2',
    completeness: 'complete',
    journalCursor: { throughRevision: 4 },
  });
  expect(fixture.reportSnapshots.freeze.mock.calls[0][3].template.incidentFacts).toEqual(snapshot);
});

it('replays after a cursor reset, pins pagination to one watermark, and freezes the final cursor', async () => {
  const fixture = createReportsServiceFixture();
  const event = (revision: number) => ({
    tenantId: 'tenant-1',
    revision,
    sourceEventId: `journal-event-${revision}`,
    incidentId: revision < 3 ? 'incident-a' : 'incident-b',
    occurredAt: FIXED_NOW - 10_000 + revision,
    cameraId: 'cam-a-1',
    siteId: 'site-a',
    type: 'queue',
    category: 'operational',
    severity: 'high',
  });
  fixture.incidentFactsSend
    .mockReturnValueOnce(
      of({
        events: [],
        afterRevision: 0,
        nextCursor: 0,
        highWatermark: 3,
        retainedFromRevision: 2,
        hasMore: false,
        resetRequired: true,
        baselineComplete: true,
      }),
    )
    .mockReturnValueOnce(
      of({
        events: [event(1), event(2)],
        afterRevision: 0,
        nextCursor: 2,
        highWatermark: 3,
        retainedFromRevision: 1,
        hasMore: true,
        resetRequired: false,
        baselineComplete: true,
      }),
    )
    .mockReturnValueOnce(
      of({
        events: [event(3)],
        afterRevision: 2,
        nextCursor: 3,
        highWatermark: 3,
        retainedFromRevision: 1,
        hasMore: false,
        resetRequired: false,
      }),
    );

  const data = await fixture.service.buildTemplateData(WINDOW_MS, 'site-a', 'tenant-1', undefined, {
    tenantId: 'tenant-1',
    from: new Date(FIXED_FROM).toISOString(),
    to: new Date(FIXED_NOW).toISOString(),
  });
  const requests = fixture.incidentFactsSend.mock.calls.map(([, request]) => request);

  expect(requests.map((request) => request.afterRevision)).toEqual([0, 0, 2]);
  expect(requests[2]).toMatchObject({ throughRevision: 3 });
  expect(data.alerts.total).toBe(2);
  expect(data.alerts.byCategory).toEqual([{ category: 'operational', count: 2 }]);
  const incidentFacts = (
    data as unknown as {
      incidentFacts: { reportSnapshot: { journalCursor: unknown } };
    }
  ).incidentFacts;
  expect(incidentFacts.reportSnapshot.journalCursor).toEqual({
    fromRevision: 0,
    throughRevision: 3,
    baselineComplete: true,
  });
  expect(fixture.reportSnapshots.freeze.mock.calls[0][3].template.incidentFacts).toEqual(
    incidentFacts,
  );
});

it('refuses to freeze report incident facts while an Alerts journal gap persists after replay', async () => {
  const fixture = createReportsServiceFixture();
  const reset = {
    events: [],
    afterRevision: 0,
    nextCursor: 0,
    highWatermark: 1,
    retainedFromRevision: 2,
    hasMore: false,
    resetRequired: true,
    baselineComplete: true,
  };
  fixture.incidentFactsSend.mockReturnValue(of(reset));

  await expect(fixture.service.buildTemplateData(WINDOW_MS, 'site-a', 'tenant-1')).rejects.toThrow(
    'cursor gap persisted after full replay',
  );
  expect(fixture.incidentFactsSend).toHaveBeenCalledTimes(2);
  expect(fixture.reportSnapshots.freeze).not.toHaveBeenCalled();
});

type TestLogger = {
  log: jest.Mock;
  warn: jest.Mock;
  error: jest.Mock;
};

type ReportsServiceTestAccess = {
  analyticsFactsClient?: unknown;
  analyticsOwnerClient: () => unknown;
  logger: TestLogger;
  renderBrandedPdf: (...args: unknown[]) => Promise<{ pdfBuffer: Buffer; filename: string }>;
  storePdf: (...args: unknown[]) => Promise<string>;
  sendEmail: (...args: unknown[]) => Promise<Array<Record<string, unknown>>>;
  sendAttachmentOnlyEmail: (
    filename: string,
    buffer: Buffer,
    site: string,
    recipients: string[],
    localeInput?: unknown,
    executionContext?: unknown,
  ) => Promise<void>;
  deliveryOutbox?: {
    enqueueAndSend: jest.Mock;
  };
  reportSettings: {
    getSettings: jest.Mock;
  };
};

function reportsTestAccess(service: unknown): ReportsServiceTestAccess {
  return service as ReportsServiceTestAccess;
}

function testLogger(): TestLogger {
  return {
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  };
}

function ownerFactsFixture(tenantId = 'tenant-1', siteId = 'site-a') {
  const fact = (metric: string, value: number | null, scope: Record<string, string>) => ({
    responseVersion: 'operator.fact.v1',
    contractVersion: 2,
    tenantId,
    metric,
    unit: metric.endsWith('_crossings') ? 'crossings' : 'people',
    calculation: metric === 'mall_occupancy_estimate' ? 'entry_exit_balance' : 'direct_reading',
    scope,
    status: value === null ? 'unavailable' : 'available',
    value,
    observedAt: value === null ? null : '2026-03-25T11:59:00.000Z',
    businessDate: value === null ? null : '2026-03-25',
    timezone: value === null ? null : 'Asia/Kolkata',
    timePolicyVersion: value === null ? null : 1,
    quality: { state: value === null ? 'unknown' : 'good' },
    source:
      value === null
        ? null
        : {
            perimeterOrBoundaryIds: [scope.id],
            methodVersion: 'fixture-v1',
            exactness: metric === 'area_people_count' ? 'direct_observation' : 'exact_post_cutover',
          },
    ...(value === null ? { reason: 'direct_reading_missing' } : {}),
  });
  const boundaryScope = { kind: 'boundary', id: 'main-door', label: 'Main Door' };
  return {
    responseVersion: 'operator.site-facts.v1',
    tenantId,
    siteId,
    siteLabel: 'Demo Mall',
    reportingTime: {
      status: 'available',
      ianaTimezone: 'Asia/Kolkata',
      businessDayStartsAt: '07:00',
      window: {
        businessDate: '2026-03-25',
        startInclusive: '2026-03-25T01:30:00.000Z',
        endExclusive: '2026-03-26T01:30:00.000Z',
        timezone: 'Asia/Kolkata',
        timePolicyVersion: 1,
      },
    },
    areas: [
      fact('area_people_count', 87, {
        kind: 'named_area',
        id: 'food-court',
        label: 'Food Court',
      }),
    ],
    boundaries: [
      {
        boundarySetId: 'main-door',
        label: 'Main Door',
        latestActivity: {
          entries: fact('entry_crossings', 3, boundaryScope),
          exits: fact('exit_crossings', 1, boundaryScope),
        },
        businessDayTotals: {
          entries: fact('entry_crossings', 1245, boundaryScope),
          exits: fact('exit_crossings', 1015, boundaryScope),
        },
        mallOccupancyEstimate: fact('mall_occupancy_estimate', 230, {
          kind: 'site',
          id: siteId,
          label: 'Demo Mall',
        }),
      },
    ],
  };
}

async function withEnv<T>(updates: Record<string, string | undefined>, fn: () => Promise<T>) {
  const previous = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(updates)) {
    previous.set(key, process.env[key]);
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }

  try {
    return await fn();
  } finally {
    for (const [key, value] of previous.entries()) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

describe('ReportsService regression coverage', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('uses the Analytics transport setting instead of the global internal TLS default', async () => {
    await withEnv(
      {
        ANALYTICS_SERVICE_TLS_ENABLED: 'false',
        INTERNAL_SERVICE_TLS_ENABLED: 'true',
      },
      async () => {
        const analyticsClient = { close: jest.fn() };
        const createClient = jest
          .spyOn(ClientProxyFactory, 'create')
          .mockReturnValue(analyticsClient as never);
        const { service } = createReportsServiceFixture();
        const subject = reportsTestAccess(service);
        subject.analyticsFactsClient = undefined;

        expect(subject.analyticsOwnerClient()).toBe(analyticsClient);
        expect(createClient).toHaveBeenCalledWith(
          expect.objectContaining({
            options: expect.objectContaining({
              host: 'analytics-service',
              port: 7001,
              tlsOptions: undefined,
            }),
          }),
        );
      },
    );
  });

  it('reads the trusted site facts itself and ignores caller-supplied report values', async () => {
    const { service, operatorFactsSend } = createReportsServiceFixture({
      operatorFacts: ownerFactsFixture(),
    });

    const data = await service.buildTemplateData(
      OWNER_DAY_WINDOW_MS,
      'site-a',
      'tenant-1',
      {
        locale: 'en',
        operatorFacts: ownerFactsFixture('wrong-tenant', 'wrong-site'),
      } as never,
      { ...OWNER_DAY_CONTEXT, timezone: 'America/New_York' },
    );
    const facts = (data as typeof data & { operatorFacts: ReportOperatorFacts }).operatorFacts;

    expect(operatorFactsSend).toHaveBeenCalledWith(
      { cmd: 'analytics.operator_facts.current' },
      {
        internalToken: process.env.INTERNAL_SERVICE_TOKEN,
        tenantId: 'tenant-1',
        siteId: 'site-a',
      },
    );
    expect(facts).toMatchObject({
      status: 'available',
      reportingTime: { ianaTimezone: 'Asia/Kolkata', businessDayStartsAt: '07:00' },
      areas: [{ label: 'Food Court', currentPeople: { value: 87 } }],
      boundaries: [
        {
          label: 'Main Door',
          latestEntries: { value: 3 },
          latestExits: { value: 1 },
          dayEntries: { value: 1245 },
          dayExits: { value: 1015 },
          mallEstimate: { value: 230 },
        },
      ],
    });
    expect(data.kpis.totalEntries).toBe(1245);
    expect(data.kpis.mallPeopleEstimate).toBe(230);
    expect(data.kpis.mallPeopleEstimate).not.toBe(4);
    expect(data.kpis.totalOccupancy).toBeUndefined();
  });

  it('keeps the current verified count snapshot in a rolling report and labels its time meaning', async () => {
    const { service } = createReportsServiceFixture({ operatorFacts: ownerFactsFixture() });
    const rollingContext = {
      tenantId: 'tenant-1',
      site: 'site-a',
      from: '2026-03-24T12:00:00.000Z',
      to: '2026-03-25T12:00:00.000Z',
      generatedAt: '2026-03-25T12:00:00.000Z',
      timezone: 'America/New_York',
      locale: 'en',
    } as const;

    const data = await service.buildTemplateData(
      OWNER_DAY_WINDOW_MS,
      'site-a',
      'tenant-1',
      { locale: 'en' },
      rollingContext,
    );

    expect(data.operatorFacts).toMatchObject({
      status: 'available',
      reportingTime: { ianaTimezone: 'Asia/Kolkata', businessDayStartsAt: '07:00' },
      areas: [{ label: 'Food Court', currentPeople: { value: 87 } }],
      boundaries: [
        {
          label: 'Main Door',
          latestEntries: { value: 3 },
          latestExits: { value: 1 },
          dayEntries: { value: 1245 },
          dayExits: { value: 1015 },
          mallEstimate: { value: 230 },
        },
      ],
    });
    expect(data.kpis.totalEntries).toBe(1245);
    expect(data.kpis.mallPeopleEstimate).toBe(230);
    expect(data.kpis.mallPeopleEstimate).not.toBe(4);

    const html = await service.buildTemplateHtml(
      OWNER_DAY_WINDOW_MS,
      'site-a',
      'tenant-1',
      { locale: 'en' },
      rollingContext,
    );
    expect(html).toContain('Current verified snapshot');
    expect(html).toContain('Food Court');
    expect(html).toContain('>87<');
    expect(html).toContain('Main Door');
    expect(html).toContain('Entries 3');
    expect(html).toContain('Exits 1');
    expect(html).toContain('Entries 1,245');
    expect(html).toContain('Exits 1,015');
    expect(html).toContain('>230<');

    // The downloadable PDF prints this same enterprise HTML. The delivery email reads the same
    // canonical data, so both customer outputs must preserve the same meanings.
    const email = renderReportDeliveryEmail({ report: data });
    expect(email.text).toContain('Food Court — People here now: 87');
    expect(email.text).toContain('Main Door — Latest movement: Entries 3 · Exits 1');
    expect(email.text).toContain('Main Door — Reporting-day totals: Entries 1,245 · Exits 1,015');
    expect(email.text).toContain('Main Door — Mall people estimate: 230');
  });

  it('omits current daily facts from a historical report in export, HTML, PDF source, and email', async () => {
    const { service } = createReportsServiceFixture({ operatorFacts: ownerFactsFixture() });
    const historicalContext = {
      tenantId: 'tenant-1',
      site: 'site-a',
      from: '2026-03-24T01:30:00.000Z',
      to: '2026-03-25T01:30:00.000Z',
      generatedAt: '2026-03-25T01:30:00.000Z',
      timezone: 'Asia/Kolkata',
      locale: 'en',
    } as const;

    const data = await service.buildTemplateData(
      OWNER_DAY_WINDOW_MS,
      'site-a',
      'tenant-1',
      { locale: 'en' },
      historicalContext,
    );

    expect(data.operatorFacts).toMatchObject({
      status: 'unavailable',
      reason: 'analytics_owner_facts_report_window_mismatch',
      areas: [],
      boundaries: [],
    });
    expect(data.kpis.totalEntries).toBeUndefined();
    expect(data.kpis.mallPeopleEstimate).toBeUndefined();
    expect(data.summary.text).toContain('unavailable');

    const exported = JSON.parse(JSON.stringify(data));
    expect(exported.operatorFacts.status).toBe('unavailable');
    expect(exported.kpis).not.toHaveProperty('totalEntries');
    expect(exported.kpis).not.toHaveProperty('mallPeopleEstimate');

    const html = await service.buildTemplateHtml(
      24 * 60 * 60 * 1000,
      'site-a',
      'tenant-1',
      { locale: 'en' },
      historicalContext,
    );
    expect(html).toContain('Verified people-count data is unavailable');
    expect(html).not.toContain('Entries 1,245');
    expect(html).not.toContain('>230<');

    // The PDF renderer consumes this same canonical enterprise HTML, so this verifies its source
    // as well as the downloadable HTML before Playwright prints it.
    const email = renderReportDeliveryEmail({ report: data });
    expect(email.text).toContain('Verified people counts: Unavailable');
    expect(email.text).not.toContain('Entries 1,245');
    expect(email.text).not.toContain('Mall people estimate: 230');
  });

  it('marks trusted counts unavailable when Analytics returns a malformed answer', async () => {
    const { service } = createReportsServiceFixture({ operatorFacts: { ok: true } });

    const data = await service.buildTemplateData(WINDOW_MS, 'site-a', 'tenant-1');
    const facts = (data as typeof data & { operatorFacts: ReportOperatorFacts }).operatorFacts;

    expect(facts).toMatchObject({
      status: 'unavailable',
      reason: 'analytics_owner_facts_unavailable',
    });
    expect(data.kpis.totalEntries).toBeUndefined();
    expect(data.kpis.mallPeopleEstimate).toBeUndefined();
    expect(data.kpis.totalOccupancy).toBeUndefined();
  });

  it('keeps reporting-day totals unavailable when the Analytics owner has no boundary', async () => {
    const ownerFacts = ownerFactsFixture();
    ownerFacts.boundaries = [];
    const { service } = createReportsServiceFixture({
      operatorFacts: ownerFacts,
      occupancyDocs: [],
      perimeterDocs: [],
      perimeterEventDocs: [],
    });

    const data = await service.buildTemplateData(
      OWNER_DAY_WINDOW_MS,
      'site-a',
      'tenant-1',
      { locale: 'en' },
      OWNER_DAY_CONTEXT,
    );

    expect(data.operatorFacts).toMatchObject({ status: 'available', boundaries: [] });
    expect(data.kpis.totalEntries).toBeUndefined();
    expect(data.kpis.mallPeopleEstimate).toBeUndefined();
    expect(data.timeAnalysis.hourly).toEqual([]);
    expect(data.analytics.hourlyFootfall).toEqual([]);
    expect(data.analytics.hourlyFootfallHasData).toBe(false);
    expect(data.summary.text).toContain('Reporting-day entry totals are unavailable');
    expect(data.summary.text).not.toContain('0 total entries');
    const reviewJson = JSON.parse(JSON.stringify(data));
    expect(reviewJson.kpis).not.toHaveProperty('totalEntries');
    expect(reviewJson.analytics.footfall).not.toHaveProperty('totalIn');
    expect(reviewJson.analytics.footfall).not.toHaveProperty('totalOut');
    expect(reviewJson.analytics.footfall).not.toHaveProperty('netTally');

    const arabicData = await service.buildTemplateData(
      OWNER_DAY_WINDOW_MS,
      'site-a',
      'tenant-1',
      { locale: 'ar' },
      { ...OWNER_DAY_CONTEXT, locale: 'ar' },
    );
    expect(arabicData.summary.text).toContain('إجمالي الدخول ليوم التقرير غير متاح');
  });

  it('keeps the report honest when the Analytics owner cannot be reached', async () => {
    const { service } = createReportsServiceFixture({
      operatorFactsError: new Error('analytics offline'),
    });
    const warn = jest.fn();
    reportsTestAccess(service).logger = { ...testLogger(), warn };

    const data = await service.buildTemplateData(WINDOW_MS, 'site-a', 'tenant-1');
    const facts = (data as typeof data & { operatorFacts: ReportOperatorFacts }).operatorFacts;

    expect(facts.status).toBe('unavailable');
    expect(data.summary.text).toContain('unavailable');
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('Analytics owner facts are unavailable'),
    );
  });

  it('builds canonical report data from the selected site and previous window metrics', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);
    const { service, reportSummaryLlm } = createReportsServiceFixture();

    const data = await service.buildTemplateData(WINDOW_MS, 'site-a', 'tenant-1');

    expect(data.meta).toMatchObject({
      reportId: expect.stringMatching(/^RPT-tenant1-20260325T120000-000-[0-9a-f-]+$/),
      siteName: 'site-a',
      generatedAt: new Date(FIXED_NOW).toISOString(),
      dateFrom: new Date(FIXED_FROM).toISOString(),
    });
    expect(data.meta.window).toEqual(expect.any(String));
    expect(data.meta.window.length).toBeGreaterThan(0);
    expect(data.kpis).toMatchObject({
      mallPeopleEstimate: 12,
      peakOccupancy: undefined,
      peakTime: undefined,
      cameraHealth: 0,
      cameraTotal: 1,
      cameraOffline: 1,
      totalEntries: 12,
      floorsMonitored: 1,
      activeZones: 2,
    });
    expect(data.kpis.totalOccupancy).toBeUndefined();
    expect(data.timeAnalysis.hourly).toEqual([{ time: '11:00', count: 12 }]);
    expect(data.timeAnalysis.segments[0]).toMatchObject({
      avgOccupancy: 12,
      trend: '+100%',
    });
    expect(data.floorPerformance).toEqual([
      expect.objectContaining({
        floor: 'Floor A',
        totalCount: 12,
        peakCount: 12,
        peakPeriod: '11:10',
        segments: { morning: 12, afternoon: 0, evening: 0 },
        topZone: 'A Zone',
        lowZone: 'A Zone',
        alertCount: 1,
      }),
    ]);
    expect(data.alerts).toEqual({
      total: 1,
      byCategory: [{ category: 'operational', count: 1 }],
      byType: [{ type: 'motion', count: 1 }],
      byZone: [{ zone: 'A Zone', floor: undefined, count: 1 }],
      byFloor: [{ floor: 'Floor A', count: 1 }],
    });
    expect(data.analytics.footfall).toEqual(
      expect.objectContaining({
        totalIn: 12,
        totalOut: 5,
        netTally: 7,
        peakHour: '11:00',
        entries: [
          expect.objectContaining({
            location: 'A Footfall',
            cameraId: 'cam-a-1',
            totalIn: 12,
            totalOut: 5,
            netTally: 7,
            busiestHour: '11:00',
          }),
        ],
      }),
    );
    expect(data.analytics.perimeters).toEqual([
      expect.objectContaining({
        zone: 'A Zone',
        cameraId: 'cam-a-1',
        avgOccupancy: 14,
        maxOccupancy: 14,
      }),
    ]);
    expect(data.analytics.hotColdZones?.hot[0]).toMatchObject({
      name: 'A Zone',
      flow: 14,
    });
    expect(data.analytics.leaderboards?.byVolume[0]).toMatchObject({
      name: 'A Footfall',
      entries: 12,
    });
    expect(data.analytics.leaderboards?.byDensity[0]).toMatchObject({
      name: 'A Zone',
      count: 14,
    });
    expect(data.analytics.systemUptimePct).toBeUndefined();
    expect(data.analytics.offlineCameras).toEqual([
      expect.objectContaining({
        cameraId: 'cam-a-1',
        location: 'A Cam 1',
        lastHeartbeat: '2026-03-25 11:55:00',
      }),
    ]);
    expect(reportSummaryLlm.generateSummary).toHaveBeenCalledWith(
      expect.objectContaining({
        locale: 'en',
        facts: expect.objectContaining({
          siteName: 'site-a',
          kpis: expect.objectContaining({
            totalEntries: 12,
            mallPeopleEstimate: 12,
            cameraHealth: 0,
            cameraOffline: 1,
            floorsMonitored: 1,
            activeZones: 2,
          }),
          alerts: expect.objectContaining({
            total: 1,
            byCategory: [{ category: 'operational', count: 1 }],
            byType: [{ type: 'motion', count: 1 }],
          }),
        }),
      }),
    );
  });

  it('freezes configured cameras and keeps missing live state unknown in the site health snapshot', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);
    const cameraIds = ['cam-online', 'cam-degraded', 'cam-offline', 'cam-unreported'];
    const cameraDocs = cameraIds.map((cameraId) => ({
      ...DEFAULT_REPORT_FIXTURE_DOCS.cameraDocs[0],
      id: `floor-a-${cameraId}`,
      cameraId,
      name: cameraId,
    }));
    const liveStateDocs = [
      { tenantId: 'tenant-1', cameraId: 'cam-online', status: 'online', updatedAt: FIXED_NOW },
      { tenantId: 'tenant-1', cameraId: 'cam-degraded', status: 'degraded', updatedAt: FIXED_NOW },
      { tenantId: 'tenant-1', cameraId: 'cam-offline', status: 'offline', updatedAt: FIXED_NOW },
    ];
    const fixture = createReportsServiceFixture({ cameraDocs, liveStateDocs });
    const context = { ...OWNER_DAY_CONTEXT, reportRunId: 'camera-health-partial' };

    const data = await fixture.service.buildTemplateData(
      OWNER_DAY_WINDOW_MS,
      'site-a',
      'tenant-1',
      undefined,
      context,
    );
    const systemHealth = data.siteFacts?.sources.systemHealth;

    expect(data.kpis).toMatchObject({ cameraTotal: 4, cameraOffline: 1 });
    expect(data.kpis.cameraHealth).toBeUndefined();
    expect(data.analytics.systemUptimePct).toBeUndefined();
    expect(data.analytics.offlineCameras).toEqual([
      expect.objectContaining({ cameraId: 'cam-offline' }),
    ]);
    expect(systemHealth).toMatchObject({
      status: 'partial',
      metrics: {
        configuredCameras: 4,
        onlineCameras: 1,
        degradedCameras: 1,
        confirmedOfflineCameras: 1,
        unreportedCameras: 1,
      },
    });
    expect(systemHealth?.timeBasis).toMatch(/captured at \d{4}-\d{2}-\d{2}T/);
    expect(systemHealth?.reason).toContain('historical uptime');

    const frozen = fixture.reportSnapshots.freeze.mock.calls[0][3];
    expect(frozen.template.siteFacts.sources.systemHealth).toEqual(systemHealth);
  });

  it('uses tenant-specific report identity from the premium shared catalog', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);

    await withEnv(
      {
        REPORT_TENANT_CATALOG_JSON: JSON.stringify({
          'tenant-1': {
            siteName: 'Full Screen Cinemas',
            siteLocation: 'Mumbai, India',
            preparedFor: 'Full Screen Cinemas Operations',
          },
        }),
        REPORT_SITE_NAME: 'Wrong Global Name',
        REPORT_SITE_LOCATION: 'Wrong Global Location',
        REPORT_PREPARED_FOR: 'Wrong Global Recipient',
      },
      async () => {
        const { service } = createReportsServiceFixture();

        const data = await service.buildTemplateData(WINDOW_MS, 'site-a', 'tenant-1');

        expect(data.meta).toMatchObject({
          siteName: 'Full Screen Cinemas',
          siteLocation: 'Mumbai, India',
          preparedFor: 'Full Screen Cinemas Operations',
        });
      },
    );
  });

  it('falls back to legacy report identity envs when tenant catalog does not include the tenant', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);

    await withEnv(
      {
        REPORT_TENANT_CATALOG_JSON: JSON.stringify({
          'tenant-2': { siteName: 'Oberon Mall' },
        }),
        REPORT_SITE_NAME: 'Legacy Mall',
        REPORT_SITE_LOCATION: 'Legacy City',
        REPORT_PREPARED_FOR: 'Legacy Operations',
      },
      async () => {
        const { service } = createReportsServiceFixture();

        const data = await service.buildTemplateData(WINDOW_MS, 'site-a', 'tenant-1');

        expect(data.meta).toMatchObject({
          siteName: 'Legacy Mall',
          siteLocation: 'Legacy City',
          preparedFor: 'Legacy Operations',
        });
      },
    );
  });

  it('ignores malformed tenant report catalog values without failing report generation', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);

    await withEnv(
      {
        REPORT_TENANT_CATALOG_JSON: '{"tenant-1":',
        REPORT_SITE_NAME: undefined,
        REPORT_SITE_LOCATION: undefined,
        REPORT_PREPARED_FOR: undefined,
      },
      async () => {
        const { service } = createReportsServiceFixture();
        const serviceAccess = reportsTestAccess(service);
        serviceAccess.logger = testLogger();

        const data = await service.buildTemplateData(WINDOW_MS, 'site-a', 'tenant-1');

        expect(data.meta.siteName).toBe('site-a');
        expect(data.meta.preparedFor).toBe('Mall Stakeholders');
        expect(serviceAccess.logger.warn).toHaveBeenCalledWith(
          expect.stringContaining('REPORT_TENANT_CATALOG_JSON is invalid JSON'),
        );
      },
    );
  });

  it('does not coerce alerts with missing categories into operational report totals', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);
    const invalidAlert = {
      tenantId: 'tenant-1',
      cameraId: 'cam-a-1',
      agentId: 'floor-a',
      siteId: 'site-a',
      floorId: 'floor-a',
      floorName: 'Floor A',
      zoneId: 'zone-a-2',
      zoneName: 'A Zone 2',
      type: 'custom_type',
      severity: 'medium',
      message: 'Unassigned alert',
      ts: FIXED_FROM + 20 * 60 * 1000,
    };
    const { service, reportSummaryLlm } = createReportsServiceFixture({
      alertDocs: [...DEFAULT_REPORT_FIXTURE_DOCS.alertDocs, invalidAlert],
    });

    const data = await service.buildTemplateData(WINDOW_MS, 'site-a', 'tenant-1');

    expect(data.alerts.total).toBe(2);
    expect(data.alerts.byCategory).toEqual([{ category: 'operational', count: 1 }]);
    expect(reportSummaryLlm.generateSummary).toHaveBeenCalledWith(
      expect.objectContaining({
        facts: expect.objectContaining({
          alerts: expect.objectContaining({
            total: 2,
            byCategory: [{ category: 'operational', count: 1 }],
          }),
        }),
      }),
    );
  });

  it('aggregates queue breach alert provenance into report data without crossing tenants', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);
    const queueAlert = {
      tenantId: 'tenant-1',
      cameraId: 'cam-a-1',
      agentId: 'floor-a',
      siteId: 'site-a',
      floorId: 'floor-a',
      floorName: 'Floor A',
      zoneId: 'zone-a',
      zoneName: 'A Zone',
      category: 'operational',
      type: 'ai_rule_queue_threshold',
      severity: 'high',
      message: 'Queue breach',
      ts: FIXED_FROM + 30 * 60 * 1000,
      alertTags: ['Queue breach', 'Lobby'],
      payload: {
        aiRule: {
          eventId: 'evt-queue-1',
          intent: 'queue_zone',
          ruleId: 'rule_queue_1',
          ruleName: 'Lobby queue breach',
          geometryId: 'cal_poly_queue_1',
          calibrationVersion: 12,
          criteriaHash: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
          criteriaSummary: 'queueDepth >= 10',
          metrics: {
            queueDepth: 12,
            occupancy: 18,
            subjectCount: 12,
          },
        },
      },
    };
    const otherTenantQueueAlert = {
      ...queueAlert,
      tenantId: 'tenant-2',
      cameraId: 'cam-a-1',
      ts: FIXED_FROM + 35 * 60 * 1000,
      payload: {
        aiRule: {
          ...queueAlert.payload.aiRule,
          eventId: 'evt-other-tenant',
          ruleId: 'rule_other_tenant',
        },
      },
    };
    const { service, reportSummaryLlm } = createReportsServiceFixture({
      alertDocs: [...DEFAULT_REPORT_FIXTURE_DOCS.alertDocs, queueAlert, otherTenantQueueAlert],
    });

    const data = await service.buildTemplateData(WINDOW_MS, 'site-a', 'tenant-1');

    expect(data.alerts.total).toBe(2);
    expect(data.alerts.queueBreaches).toEqual([
      {
        alertType: 'ai_rule_queue_threshold',
        category: 'operational',
        severity: 'high',
        cameraId: 'cam-a-1',
        zoneName: 'A Zone',
        occurredAt: new Date(queueAlert.ts).toISOString(),
        ruleId: 'rule_queue_1',
        ruleName: 'Lobby queue breach',
        intent: 'queue_zone',
        geometryId: 'cal_poly_queue_1',
        calibrationVersion: 12,
        criteriaHash: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        criteriaSummary: 'queueDepth >= 10',
        queueDepth: 12,
        occupancy: 18,
        subjectCount: 12,
      },
    ]);
    expect(JSON.stringify(data.alerts.queueBreaches)).not.toContain('rule_other_tenant');
    expect(reportSummaryLlm.generateSummary).toHaveBeenCalledWith(
      expect.objectContaining({
        facts: expect.objectContaining({
          alerts: expect.objectContaining({
            queueBreaches: [
              expect.objectContaining({
                ruleId: 'rule_queue_1',
                intent: 'queue_zone',
                queueDepth: 12,
              }),
            ],
          }),
        }),
      }),
    );
  });

  it('uses the llm summary text when the client returns localized content', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);
    const { service, reportSummaryLlm } = createReportsServiceFixture({
      summaryText: 'localized summary text for the current site',
    });

    const data = await service.buildTemplateData(WINDOW_MS, 'site-a', 'tenant-1', {
      locale: 'ar',
    });

    expect(reportSummaryLlm.generateSummary).toHaveBeenCalledWith(
      expect.objectContaining({ locale: 'ar' }),
    );
    expect(data.summary.text).toBe('localized summary text for the current site');
  });

  it('returns exact site-scoped aggregate totals for reporting windows', async () => {
    const { service, recordings, agents } = createReportsServiceFixture();

    const summary = await service.aggregate(FIXED_FROM, FIXED_NOW, 'site-a', 'tenant-1');

    expect(summary).toMatchObject({
      mallCapacity: 10,
      recordings: 1,
      site: 'site-a',
      window: { from: FIXED_FROM, to: FIXED_NOW },
    });
    expect(summary.occupancy).toEqual([
      {
        _id: {
          floorId: 'floor-a',
          hour: '2026-03-25T11:00:00Z',
        },
        avg: 12,
        peak: 12,
      },
    ]);
    expect(summary.alerts).toEqual([
      {
        _id: { category: 'operational', severity: 'high' },
        count: 1,
      },
    ]);
    expect(summary.uptime).toEqual([
      { _id: 'online', count: 1 },
      { _id: 'offline', count: 1 },
    ]);
    expect(summary.recordings).toBe(1);

    const recordingMatch = recordings.model.aggregate.mock.calls[0][0][0].$match;
    expect(recordingMatch).toMatchObject({
      tenantId: 'tenant-1',
      cameraId: { $in: ['cam-a-1'] },
    });

    const agentFilter = agents.model.find.mock.calls[0][0];
    expect(agentFilter).toMatchObject({ tenantId: 'tenant-1', siteId: 'site-a' });
  });

  it('reuses one execution context for a run without recomputing the time window', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);

    try {
      const { service, reportSummaryLlm } = createReportsServiceFixture({
        summaryText: null,
      });
      const serviceAccess = reportsTestAccess(service);
      serviceAccess.logger = testLogger();
      const renderBrandedPdfSpy = jest
        .spyOn(serviceAccess, 'renderBrandedPdf')
        .mockResolvedValue({ pdfBuffer: Buffer.from('pdf'), filename: 'Veyviz_Report_test.pdf' });
      const storePdfSpy = jest
        .spyOn(serviceAccess, 'storePdf')
        .mockResolvedValue('https://files/report.pdf');
      const sendEmailSpy = jest.spyOn(serviceAccess, 'sendEmail').mockResolvedValue([]);

      const result = await service.run(WINDOW_MS, 'site-a', true, 'tenant-1', ['ops@example.com']);

      const expectedWindow = {
        from: FIXED_NOW - WINDOW_MS,
        to: FIXED_NOW,
      };
      const expectedWindowIso = {
        from: new Date(FIXED_NOW - WINDOW_MS).toISOString(),
        to: new Date(FIXED_NOW).toISOString(),
      };
      const expectedReportId = `RPT-tenant1-${new Date(FIXED_NOW)
        .toISOString()
        .replace(/[-:]/g, '')
        .replace(/\..+$/, '')}-${String(FIXED_NOW % 1000).padStart(3, '0')}`;

      expect(result).toEqual({
        reportId: expectedReportId,
        filename: 'Veyviz_Report_test.pdf',
        link: 'https://files/report.pdf',
        window: expectedWindow,
        site: 'site-a',
        delivery: {
          email: {
            requested: true,
            status: 'queued',
            providerAcceptanceState: 'not_started',
            recipientCount: 0,
            jobs: [],
            semantics: 'Queued for provider submission; recipient delivery is not confirmed',
          },
        },
      });

      expect(reportSummaryLlm.generateSummary).toHaveBeenCalledWith(
        expect.objectContaining({
          context: expect.objectContaining({
            reportRunId: expectedReportId,
            tenantId: 'tenant-1',
            site: 'site-a',
            from: expectedWindowIso.from,
            to: expectedWindowIso.to,
            generatedAt: expectedWindowIso.to,
          }),
        }),
      );

      expect(renderBrandedPdfSpy).toHaveBeenCalledWith(
        expect.any(Object),
        undefined,
        expect.objectContaining({
          reportRunId: expectedReportId,
          from: expectedWindowIso.from,
          to: expectedWindowIso.to,
        }),
      );
      expect(sendEmailSpy).toHaveBeenCalledWith(
        expect.any(Object),
        'https://files/report.pdf',
        'Veyviz_Report_test.pdf',
        expect.any(Buffer),
        ['ops@example.com'],
        expect.objectContaining({
          reportRunId: expectedReportId,
          from: expectedWindowIso.from,
          to: expectedWindowIso.to,
        }),
      );
      expect(storePdfSpy).toHaveBeenCalledWith(
        Buffer.from('pdf'),
        'Veyviz_Report_test.pdf',
        'tenant-1',
      );
    } finally {
      jest.restoreAllMocks();
    }
  });

  it('drops the synthetic avgDwellTime placeholder from customer-facing KPI data', async () => {
    const { service } = createReportsServiceFixture();
    const data = await service.buildTemplateData(WINDOW_MS, 'site-a', 'tenant-1');

    expect(data.kpis.avgDwellTime).toBeUndefined();
  });

  it('attaches source-backed evidence for important report claims', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);
    const { service } = createReportsServiceFixture();

    const data = await service.buildTemplateData(WINDOW_MS, 'site-a', 'tenant-1');

    expect(data.evidence).toMatchObject({
      schemaVersion: 'veyviz.reportEvidence.v1',
      coverage: {
        unavailable: 0,
      },
    });
    expect(data.evidence?.sources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'E-001',
          label: 'Camera health snapshot',
          kind: 'aggregate',
          tenantId: 'tenant-1',
          site: 'site-a',
          recordCount: 1,
        }),
        expect.objectContaining({
          id: 'E-002',
          label: 'Grouped incident aggregate',
          kind: 'aggregate',
          recordCount: 1,
        }),
        expect.objectContaining({
          id: 'E-003',
          label: 'Analytics owner reporting-day crossings',
          kind: 'aggregate',
          recordCount: 1,
        }),
      ]),
    );
    expect(data.evidence?.claims).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'C-001',
          text: '1 of 1 cameras were offline at report end.',
          type: 'metric',
          evidenceIds: ['E-001'],
          status: 'supported',
        }),
        expect.objectContaining({
          id: 'C-002',
          text: '1 incident was recorded in the selected window.',
          evidenceIds: ['E-002'],
          status: 'supported',
        }),
        expect.objectContaining({
          id: 'C-003',
          text: '12 reporting-day entries were recorded by the analytics owner.',
          evidenceIds: ['E-003'],
          status: 'supported',
        }),
      ]),
    );
    expect(JSON.stringify(data.evidence)).not.toMatch(/signed|token|secret|password|bearer/i);
  });

  it('renders enterprise HTML from the canonical report payload', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);
    const { service } = createReportsServiceFixture();

    const html = await service.buildTemplateHtml(WINDOW_MS, 'site-a', 'tenant-1');

    expect(html).toContain('<!doctype html>');
    expect(html).toContain('Methodology & Caveats');
    expect(html).toContain('Evidence Appendix');
    expect(html).toContain('E-001');
    expect(html).toContain('Verified people counts');
    expect(html).toContain('Latest movement across the line');
    expect(html).not.toContain('Traffic &amp; Occupancy');
    expect(html).toContain('Alerts, Anomalies &amp; Infrastructure');
    // Legacy occupancy and traffic charts used different meanings, so this report omits them.
    expect(html).not.toContain('data:image/svg+xml;base64,');
    expect(html).not.toContain('quickchart');
    expect(html).not.toContain('~45 min (est)');
  });

  it('does not fall back to global email recipients when an empty recipient list is explicit', async () => {
    const originalEnv = {
      REPORT_EMAIL_ENABLED: process.env.REPORT_EMAIL_ENABLED,
      SMTP_HOST: process.env.SMTP_HOST,
      SMTP_USER: process.env.SMTP_USER,
      SMTP_PASS: process.env.SMTP_PASS,
      SMTP_FROM: process.env.SMTP_FROM,
      REPORT_EMAIL_TO: process.env.REPORT_EMAIL_TO,
    };
    process.env.REPORT_EMAIL_ENABLED = 'true';
    process.env.SMTP_HOST = 'smtp.example.com';
    process.env.SMTP_USER = 'smtp-user';
    process.env.SMTP_PASS = 'smtp-pass';
    process.env.SMTP_FROM = 'reports@example.com';
    process.env.REPORT_EMAIL_TO = 'fallback@example.com';

    try {
      const { service } = createReportsServiceFixture();
      const serviceAccess = reportsTestAccess(service);
      serviceAccess.logger = testLogger();

      const sendMail = jest.fn(async () => undefined);
      jest.spyOn(nodemailer, 'createTransport').mockReturnValue({
        sendMail,
      } as unknown as ReturnType<typeof nodemailer.createTransport>);

      await serviceAccess.sendAttachmentOnlyEmail(
        'Veyviz_Report_test.pdf',
        Buffer.from('%PDF-1.4'),
        'site-a',
        [],
      );

      expect(sendMail).not.toHaveBeenCalled();
    } finally {
      process.env.REPORT_EMAIL_ENABLED = originalEnv.REPORT_EMAIL_ENABLED;
      process.env.SMTP_HOST = originalEnv.SMTP_HOST;
      process.env.SMTP_USER = originalEnv.SMTP_USER;
      process.env.SMTP_PASS = originalEnv.SMTP_PASS;
      process.env.SMTP_FROM = originalEnv.SMTP_FROM;
      process.env.REPORT_EMAIL_TO = originalEnv.REPORT_EMAIL_TO;
    }
  });

  it('loads report SMTP credentials from mounted secret files', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reports-smtp-'));
    const userFile = join(dir, 'user');
    const passFile = join(dir, 'pass');
    writeFileSync(userFile, 'smtp-user-from-file');
    writeFileSync(passFile, 'smtp-pass-from-file');

    try {
      await withEnv(
        {
          REPORT_EMAIL_ENABLED: 'true',
          SMTP_HOST: 'smtp.example.com',
          SMTP_USER: undefined,
          SMTP_PASS: undefined,
          SMTP_USER_FILE: userFile,
          SMTP_PASS_FILE: passFile,
          SMTP_FROM: 'reports@example.com',
          REPORT_EMAIL_TO: 'fallback@example.com',
        },
        async () => {
          const { service } = createReportsServiceFixture();
          const serviceAccess = reportsTestAccess(service);
          serviceAccess.logger = testLogger();

          const sendMail = jest.fn(async () => undefined);
          jest.spyOn(nodemailer, 'createTransport').mockReturnValue({
            sendMail,
          } as unknown as ReturnType<typeof nodemailer.createTransport>);

          await serviceAccess.sendAttachmentOnlyEmail(
            'Veyviz_Report_test.pdf',
            Buffer.from('%PDF-1.4'),
            'site-a',
            ['ops@example.com'],
          );

          expect(nodemailer.createTransport).toHaveBeenCalledWith(
            expect.objectContaining({
              auth: {
                user: 'smtp-user-from-file',
                pass: 'smtp-pass-from-file',
              },
            }),
          );
          expect(sendMail).toHaveBeenCalledTimes(1);
        },
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('enqueues report PDF artifact delivery through the durable delivery outbox per recipient', async () => {
    await withEnv(
      {
        REPORT_EMAIL_ENABLED: 'false',
        SMTP_HOST: 'smtp.example.com',
        SMTP_USER: 'smtp-user',
        SMTP_PASS: 'smtp-pass',
        SMTP_FROM: 'reports@example.com',
        REPORT_EMAIL_TO: undefined,
      },
      async () => {
        const { service } = createReportsServiceFixture();
        const serviceAccess = reportsTestAccess(service);
        const deliveryOutbox = {
          enqueueAndSend: jest.fn(async () => ({
            status: 'sent',
            providerMessageId: 'smtp-report-1',
          })),
        };
        serviceAccess.deliveryOutbox = deliveryOutbox;

        const sendMail = jest.fn(async () => ({ messageId: 'direct-send' }));
        jest.spyOn(nodemailer, 'createTransport').mockReturnValue({
          sendMail,
        } as unknown as ReturnType<typeof nodemailer.createTransport>);

        await serviceAccess.sendAttachmentOnlyEmail(
          'Veyviz_Report_RPT-1.pdf',
          Buffer.from('%PDF-1.4'),
          'site-a',
          ['ops@example.com'],
          undefined,
          {
            reportRunId: 'RPT-1',
            tenantId: 'tenant-1',
            site: 'site-a',
            locale: 'en',
            timezone: 'UTC',
            from: '2026-07-04T07:00:00.000Z',
            to: '2026-07-04T08:00:00.000Z',
            generatedAt: '2026-07-04T08:00:00.000Z',
          },
        );

        expect(deliveryOutbox.enqueueAndSend).toHaveBeenCalledWith(
          expect.objectContaining({
            tenantId: 'tenant-1',
            sourceDomain: 'reports',
            sourceId: 'RPT-1',
            recipient: 'ops@example.com',
            channel: 'email',
            provider: 'smtp',
            idempotencyKey: 'tenant-1:reports:RPT-1:email:ops@example.com',
            payload: expect.objectContaining({
              reportArtifact: expect.objectContaining({
                filename: 'Veyviz_Report_RPT-1.pdf',
                contentType: 'application/pdf',
              }),
              attachments: [
                expect.objectContaining({
                  filename: 'Veyviz_Report_RPT-1.pdf',
                  contentBase64: Buffer.from('%PDF-1.4').toString('base64'),
                  contentType: 'application/pdf',
                }),
              ],
            }),
          }),
          expect.objectContaining({
            channel: 'email',
            provider: 'smtp',
          }),
        );
        expect(sendMail).not.toHaveBeenCalled();
      },
    );
  });

  it('links a stored generated report PDF artifact to its durable delivery job', async () => {
    await withEnv(
      {
        REPORT_EMAIL_ENABLED: 'false',
        SMTP_HOST: 'smtp.example.com',
        SMTP_USER: 'smtp-user',
        SMTP_PASS: 'smtp-pass',
        SMTP_FROM: 'reports@example.com',
        REPORT_EMAIL_TO: undefined,
      },
      async () => {
        const { service } = createReportsServiceFixture();
        const serviceAccess = reportsTestAccess(service);
        serviceAccess.logger = testLogger();
        serviceAccess.deliveryOutbox = {
          enqueueAndSend: jest.fn(async () => ({
            status: 'sent',
            providerMessageId: 'smtp-report-1',
          })),
        };

        const data = await service.buildTemplateData(WINDOW_MS, 'site-a', 'tenant-1');

        await serviceAccess.sendEmail(
          data,
          'https://storage.example.com/reports/Veyviz_Report_RPT-1.pdf',
          'Veyviz_Report_RPT-1.pdf',
          Buffer.from('%PDF-1.4'),
          ['ops@example.com'],
          {
            reportRunId: 'RPT-1',
            tenantId: 'tenant-1',
            site: 'site-a',
            locale: 'en',
            timezone: 'UTC',
            from: '2026-07-04T07:00:00.000Z',
            to: '2026-07-04T08:00:00.000Z',
            generatedAt: '2026-07-04T08:00:00.000Z',
          },
        );

        expect(serviceAccess.deliveryOutbox.enqueueAndSend).toHaveBeenCalledWith(
          expect.objectContaining({
            tenantId: 'tenant-1',
            sourceDomain: 'reports',
            sourceId: 'RPT-1',
            payload: expect.objectContaining({
              reportArtifact: {
                filename: 'Veyviz_Report_RPT-1.pdf',
                url: 'https://storage.example.com/reports/Veyviz_Report_RPT-1.pdf',
                contentType: 'application/pdf',
              },
            }),
          }),
          expect.objectContaining({
            channel: 'email',
            provider: 'smtp',
          }),
        );
      },
    );
  });

  it('runs the async report delivery flow from PDF generation to durable SMTP attempt', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);
    await withEnv(
      {
        REPORT_EMAIL_ENABLED: 'true',
        SMTP_HOST: 'smtp.example.com',
        SMTP_USER: 'smtp-user',
        SMTP_PASS: 'smtp-pass',
        SMTP_FROM: 'reports@example.com',
        REPORT_EMAIL_TO: undefined,
      },
      async () => {
        const { service } = createReportsServiceFixture();
        const serviceAccess = reportsTestAccess(service);
        serviceAccess.logger = testLogger();
        const deliveryOutbox = {
          enqueueAndSend: jest.fn(async () => ({
            status: 'sent',
            providerMessageId: 'smtp-report-1',
          })),
        };
        serviceAccess.deliveryOutbox = deliveryOutbox;
        const renderBrandedPdfSpy = jest
          .spyOn(serviceAccess, 'renderBrandedPdf')
          .mockResolvedValue({
            pdfBuffer: Buffer.from('%PDF-1.4'),
            filename: 'Veyviz_Report_RPT-tenant1.pdf',
          });
        const storePdfSpy = jest
          .spyOn(serviceAccess, 'storePdf')
          .mockResolvedValue('https://storage.example.com/reports/Veyviz_Report_RPT-tenant1.pdf');

        const result = await service.run(WINDOW_MS, 'site-a', true, 'tenant-1', [
          'ops@example.com',
        ]);

        expect(result).toMatchObject({
          filename: 'Veyviz_Report_RPT-tenant1.pdf',
          link: 'https://storage.example.com/reports/Veyviz_Report_RPT-tenant1.pdf',
        });
        expect(renderBrandedPdfSpy).toHaveBeenCalled();
        expect(storePdfSpy).toHaveBeenCalledWith(
          Buffer.from('%PDF-1.4'),
          'Veyviz_Report_RPT-tenant1.pdf',
          'tenant-1',
        );
        expect(deliveryOutbox.enqueueAndSend).toHaveBeenCalledWith(
          expect.objectContaining({
            tenantId: 'tenant-1',
            sourceDomain: 'reports',
            recipient: 'ops@example.com',
            provider: 'smtp',
            payload: expect.objectContaining({
              reportArtifact: {
                filename: 'Veyviz_Report_RPT-tenant1.pdf',
                url: 'https://storage.example.com/reports/Veyviz_Report_RPT-tenant1.pdf',
                contentType: 'application/pdf',
              },
            }),
          }),
          expect.objectContaining({
            channel: 'email',
            provider: 'smtp',
          }),
        );
        expect(storePdfSpy.mock.invocationCallOrder[0]).toBeLessThan(
          deliveryOutbox.enqueueAndSend.mock.invocationCallOrder[0],
        );
      },
    );
  });

  it('emits tenant-safe report delivery failure metrics when SMTP send fails', async () => {
    await withEnv(
      {
        REPORT_EMAIL_ENABLED: 'true',
        SMTP_HOST: 'smtp.example.com',
        SMTP_USER: 'smtp-user',
        SMTP_PASS: 'smtp-pass',
        SMTP_FROM: 'reports@example.com',
        REPORT_EMAIL_TO: undefined,
      },
      async () => {
        const { service } = createReportsServiceFixture();
        const serviceAccess = reportsTestAccess(service);
        serviceAccess.logger = testLogger();
        jest.spyOn(nodemailer, 'createTransport').mockReturnValue({
          sendMail: jest.fn(async () => {
            throw new Error('smtp password for ops@example.com failed');
          }),
        } as unknown as ReturnType<typeof nodemailer.createTransport>);

        await expect(
          serviceAccess.sendAttachmentOnlyEmail(
            'Veyviz_Report_test.pdf',
            Buffer.from('%PDF-1.4'),
            'site-a',
            ['ops@example.com'],
            undefined,
            {
              reportRunId: 'RPT tenant 1',
              tenantId: 'tenant-1',
            },
          ),
        ).rejects.toThrow('smtp password');

        const warnings = serviceAccess.logger.warn.mock.calls.flat().join('\n');
        expect(warnings).toContain('report_delivery_failures_total');
        expect(warnings).toContain('"flow":"attachment_only"');
        expect(warnings).toContain('"recipientCount":1');
        expect(warnings).toContain('"correlationId":"RPT_tenant_1"');
        expect(warnings).not.toContain('ops@example.com');
        expect(warnings).not.toContain('tenant-1');
        expect(warnings).not.toContain('smtp password');
      },
    );
  });

  it('fails closed in production instead of bypassing a missing durable outbox', async () => {
    await withEnv(
      {
        NODE_ENV: 'production',
        REPORT_EMAIL_ENABLED: 'true',
        SMTP_HOST: 'smtp.example.com',
        SMTP_USER: 'smtp-user',
        SMTP_PASS: 'smtp-pass',
        SMTP_FROM: 'reports@example.com',
      },
      async () => {
        const { service } = createReportsServiceFixture();
        const serviceAccess = reportsTestAccess(service);

        await expect(
          serviceAccess.sendAttachmentOnlyEmail(
            'report.pdf',
            Buffer.from('%PDF-1.4'),
            'site-a',
            ['ops@example.com'],
            undefined,
            { reportRunId: 'report-run-1', tenantId: 'tenant-1' },
          ),
        ).rejects.toThrow('Durable report delivery outbox unavailable');
      },
    );
  });

  it('honors stored scheduling, locale, and delivery settings for scheduled runs', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);
    const { service } = createReportsServiceFixture();
    const serviceAccess = reportsTestAccess(service);
    serviceAccess.logger = testLogger();
    serviceAccess.reportSettings = {
      getSettings: jest.fn(async () => ({
        emails: ['ops@example.com'],
        delivery: {
          email: {
            enabled: true,
            recipients: ['ops@example.com'],
            useConfiguredRecipients: true,
          },
        },
        locale: 'ar',
        timezone: 'Asia/Calcutta',
        schedule: {
          enabled: true,
          cron: '* * * * *',
          timezone: 'Asia/Calcutta',
        },
      })),
    };

    const runSpy = jest.spyOn(service, 'run').mockResolvedValue({
      reportId: 'scheduled-report-run',
      filename: 'scheduled.pdf',
      link: null,
      window: { from: FIXED_FROM, to: FIXED_NOW },
      site: 'all',
    } as never);

    await withEnv(
      {
        REPORT_TENANT_CATALOG_JSON: JSON.stringify({
          'tenant-1': { siteScope: 'tenant-one-site' },
        }),
      },
      async () => {
        await service.runScheduled();
      },
    );

    expect(runSpy).toHaveBeenCalledWith(
      24 * 60 * 60 * 1000,
      'tenant-one-site',
      true,
      'tenant-1',
      ['ops@example.com'],
      {
        locale: 'ar',
        timezone: 'Asia/Calcutta',
      },
      // Derived from the tick, not from Date.now(): the same firing produces the same
      // run id on every replica, so the delivery outbox sees one natural key.
      expect.objectContaining({ reportRunId: 'RPT-tenant1-20260325T120000-000' }),
    );
  });

  it('discovers scheduled report tenants from the catalog without querying the agent collection', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);
    const { service, agents } = createReportsServiceFixture();
    const distinct = jest.fn(() => ({
      exec: jest.fn(async () => ['tenant-from-db']),
    }));
    (agents.model as unknown as { distinct: jest.Mock }).distinct = distinct;
    const serviceAccess = reportsTestAccess(service);
    serviceAccess.logger = testLogger();
    serviceAccess.reportSettings = {
      getSettings: jest.fn(async () => ({
        emails: ['ops@example.com'],
        delivery: {
          email: {
            enabled: true,
            recipients: ['ops@example.com'],
            useConfiguredRecipients: true,
          },
        },
        schedule: {
          enabled: true,
          cron: '* * * * *',
          timezone: 'Asia/Calcutta',
        },
      })),
    };

    const runSpy = jest.spyOn(service, 'run').mockResolvedValue({
      reportId: 'scheduled-report-run',
      filename: 'scheduled.pdf',
      link: null,
      window: { from: FIXED_FROM, to: FIXED_NOW },
      site: 'all',
    } as never);

    await withEnv(
      {
        REPORT_TENANT_CATALOG_JSON: JSON.stringify({
          'tenant-1': { siteScope: 'tenant-one-site' },
        }),
      },
      async () => {
        await service.runScheduled();
      },
    );

    expect(runSpy).toHaveBeenCalledWith(
      24 * 60 * 60 * 1000,
      'tenant-one-site',
      true,
      'tenant-1',
      ['ops@example.com'],
      {
        timezone: 'Asia/Calcutta',
      },
      expect.objectContaining({ reportRunId: 'RPT-tenant1-20260325T120000-000' }),
    );
    expect(distinct).not.toHaveBeenCalled();
    expect(runSpy).toHaveBeenCalledTimes(1);
  });

  describe('scheduled tick lease', () => {
    const SCHEDULED_SETTINGS = {
      emails: ['ops@example.com'],
      delivery: {
        email: {
          enabled: true,
          recipients: ['ops@example.com'],
          useConfiguredRecipients: true,
        },
      },
      schedule: {
        enabled: true,
        cron: '* * * * *',
        timezone: 'UTC',
      },
    };

    /**
     * Two ReportsService instances sharing one tick store and one delivery job store:
     * two replicas, one database. `run` stands in for the whole generate-and-enqueue
     * path and writes the delivery job's natural key — tenant, sourceId, channel,
     * recipient — into a store that enforces the same uniqueness the
     * `delivery_job_tenant_idempotency_unique` index enforces in Mongo.
     */
    function createReplicas(count: number) {
      const scheduledTicks = createScheduledTickStore();
      const deliveryJobs = new Set<string>();
      const replicas = Array.from({ length: count }, () => {
        const { service } = createReportsServiceFixture({ scheduledTicks });
        const access = reportsTestAccess(service);
        access.logger = testLogger();
        access.reportSettings = { getSettings: jest.fn(async () => SCHEDULED_SETTINGS) };
        const runSpy = jest.spyOn(service, 'run').mockImplementation((async (
          ...args: unknown[]
        ) => {
          const tenantId = args[3] as string;
          const recipients = args[4] as string[];
          const executionContext = args[6] as { reportRunId?: string } | undefined;
          // What the real run() does: use the caller's run id, and mint one off the clock
          // when there is none. Minting is what makes two runs of one firing two jobs.
          const reportRunId = executionContext?.reportRunId ?? `RPT-minted-${Date.now()}`;
          for (const recipient of recipients) {
            deliveryJobs.add(`${tenantId}::${reportRunId}::email::${recipient}`);
          }
          return {
            reportId: reportRunId,
            filename: 'scheduled.pdf',
            link: null,
            window: { from: FIXED_FROM, to: FIXED_NOW },
            site: 'all',
          };
        }) as never);
        return { service, runSpy, access };
      });
      return { scheduledTicks, deliveryJobs, replicas };
    }

    /**
     * Two pods never tick on the same millisecond. The clock advances on every read, so
     * anything that takes its identity from the wall clock instead of from the firing
     * itself produces two different values — which is what a duplicated report looks like.
     * The steps stay well inside one minute, so the firing is still one firing.
     */
    function mockAdvancingClock() {
      let clock = FIXED_NOW;
      jest.spyOn(Date, 'now').mockImplementation(() => (clock += 137));
    }

    const withCatalog = <T>(fn: () => Promise<T>) =>
      withEnv({ REPORT_TENANT_CATALOG_JSON: JSON.stringify({ 'tenant-1': {} }) }, fn);

    it('lets exactly one replica run a firing when two tick at the same minute', async () => {
      mockAdvancingClock();
      const { replicas, deliveryJobs, scheduledTicks } = createReplicas(2);

      await withCatalog(async () => {
        await Promise.all(replicas.map(({ service }) => service.runScheduled()));
      });

      const runCount = replicas.reduce((total, { runSpy }) => total + runSpy.mock.calls.length, 0);
      expect(runCount).toBe(1);
      expect(deliveryJobs.size).toBe(1);
      expect(scheduledTicks.docs.size).toBe(1);
      const tick = Array.from(scheduledTicks.docs.values())[0];
      expect(tick.completedAt).toBeInstanceOf(Date);
      expect(tick.claimToken).toBeUndefined();
    });

    it('creates no second delivery job when a lapsed lease lets a second replica rerun the firing', async () => {
      mockAdvancingClock();
      const { replicas, deliveryJobs, scheduledTicks } = createReplicas(2);

      await withCatalog(async () => {
        await replicas[0].service.runScheduled();
        // The holder is killed mid-tick: the lease is left behind, unfinished, and
        // expires. Whoever ticks next inside the same minute retakes it.
        for (const tick of scheduledTicks.docs.values()) {
          delete tick.completedAt;
          tick.claimExpiresAt = new Date(FIXED_NOW - 1);
        }
        await replicas[1].service.runScheduled();
      });

      expect(replicas[0].runSpy).toHaveBeenCalledTimes(1);
      expect(replicas[1].runSpy).toHaveBeenCalledTimes(1);
      // Both ran. The run identity is derived from the firing, so both produced the same
      // natural key and the outbox's unique index has one job to show for it.
      expect(deliveryJobs.size).toBe(1);
    });

    it('does not run the report when the lock cannot be read', async () => {
      mockAdvancingClock();
      const { replicas, deliveryJobs, scheduledTicks } = createReplicas(1);
      scheduledTicks.findOneAndUpdate.mockImplementation(
        () =>
          ({
            lean: () => ({
              exec: async () => {
                throw new Error('replica set unreachable');
              },
            }),
          }) as never,
      );

      await withCatalog(async () => {
        await replicas[0].service.runScheduled();
      });

      expect(replicas[0].runSpy).not.toHaveBeenCalled();
      expect(deliveryJobs.size).toBe(0);
      expect(replicas[0].access.logger.error).toHaveBeenCalledWith(
        expect.stringContaining('replica set unreachable'),
      );
    });
  });
});

/* -------------------------------------------------------------------------------------------
 * The runtime tenant catalog (loose end T1-1, pack 03 WI-4 consumer 3).
 *
 * `REPORT_TENANT_CATALOG_JSON` is a deploy-time ConfigMap, so a customer created by the
 * provisioning saga is invisible to scheduled reports until somebody redeploys. These tests pin
 * what flipping `REPORT_TENANT_CATALOG_SOURCE=catalog` changes — the SOURCE of the tenant map —
 * and, just as importantly, what it does not change.
 * ------------------------------------------------------------------------------------------- */
describe('runtime tenant catalog source', () => {
  const SCHEDULED_SETTINGS = {
    emails: ['ops@example.com'],
    delivery: {
      email: { enabled: true, recipients: ['ops@example.com'], useConfiguredRecipients: true },
    },
    schedule: { enabled: true, cron: '* * * * *', timezone: 'UTC' },
  };

  function catalogReader(current: Record<string, unknown> | undefined) {
    return { refresh: jest.fn(async () => {}), current: jest.fn(() => current) };
  }

  function scheduledFixture(tenantCatalog?: ReturnType<typeof catalogReader>) {
    const { service } = createReportsServiceFixture({ tenantCatalog });
    const access = reportsTestAccess(service);
    access.logger = testLogger();
    access.reportSettings = { getSettings: jest.fn(async () => SCHEDULED_SETTINGS) };
    const runSpy = jest.spyOn(service, 'run').mockResolvedValue({
      reportId: 'scheduled-report-run',
      filename: 'scheduled.pdf',
      link: null,
      window: { from: FIXED_FROM, to: FIXED_NOW },
      site: 'all',
    } as never);
    return { service, runSpy, access };
  }

  // THE WHOLE POINT OF T1-1: a customer the saga created ten minutes ago is enumerated without a
  // redeploy, while the tenant the ConfigMap names keeps running.
  //
  // The catalog is a SUPERSET of the deployed list rather than a replacement for it, and that is
  // not a test convenience — `TenantReportCatalogReader` refuses to adopt a catalog that omits a
  // deployed tenant, so a served map that dropped 'tenant-1' would never reach this seam at all.
  //
  // MUTATION PROOF: read `parseTenantReportCatalog()` in `resolveTenantIdsFromReportCatalog` and
  // this goes red — only 'tenant-1' runs and the new customer is never scheduled.
  it('enumerates the tenants the runtime catalog carries, including ones the ConfigMap has never seen', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);
    const reader = catalogReader({
      'tenant-1': { siteScope: 'live-site' },
      'tenant-9': { siteScope: 'nine-site' },
    });
    const { service, runSpy } = scheduledFixture(reader);

    await withEnv(
      { REPORT_TENANT_CATALOG_JSON: JSON.stringify({ 'tenant-1': { siteScope: 'stale-site' } }) },
      async () => {
        await service.runScheduled();
      },
    );

    expect(reader.refresh).toHaveBeenCalled();
    expect(runSpy).toHaveBeenCalledTimes(2);
    expect(runSpy.mock.calls.map((call) => call[3])).toEqual(['tenant-1', 'tenant-9']);
    // The deployed tenant keeps running, and it runs on the CATALOG's scope, not the stale one.
    expect(runSpy.mock.calls.map((call) => call[1])).toEqual(['live-site', 'nine-site']);
  });

  // The bootstrap fallback, and the reason the flag is safe to merge: a reader that has not
  // answered yet leaves every existing behaviour exactly where it was.
  //
  // MUTATION PROOF: drop the `?? this.parseTenantReportCatalog()` fallback and this goes red —
  // the scheduler finds no tenants at all and logs 'no tenants found'.
  it('falls back to the deployed catalog while the runtime catalog has never answered', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);
    const { service, runSpy } = scheduledFixture(catalogReader(undefined));

    await withEnv(
      {
        REPORT_TENANT_CATALOG_JSON: JSON.stringify({ 'tenant-1': { siteScope: 'deployed-site' } }),
      },
      async () => {
        await service.runScheduled();
      },
    );

    expect(runSpy).toHaveBeenCalledTimes(1);
    expect(runSpy.mock.calls[0][3]).toBe('tenant-1');
    expect(runSpy.mock.calls[0][1]).toBe('deployed-site');
  });

  // FLIPPING THE FLAG MUST CHANGE WHERE THE VALUE COMES FROM AND NOTHING ELSE. The report identity
  // rules — per-field fallback to the legacy envs, then to a derived name — are untouched, and a
  // catalog entry with no `siteName` still produces a legible report rather than a blank header.
  it('takes report identity from the catalog entry and keeps every per-field fallback', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);
    const reader = catalogReader({
      'tenant-1': { siteName: 'Catalog Mall', preparedFor: 'Catalog Ops' },
    });
    const { service } = createReportsServiceFixture({ tenantCatalog: reader });

    await withEnv(
      {
        REPORT_TENANT_CATALOG_JSON: JSON.stringify({
          'tenant-1': { siteName: 'Deployed Mall', siteLocation: 'Deployed City' },
        }),
        REPORT_SITE_LOCATION: 'Legacy City',
      },
      async () => {
        const data = await service.buildTemplateData(WINDOW_MS, 'site-a', 'tenant-1');
        expect(data.meta).toMatchObject({
          siteName: 'Catalog Mall',
          preparedFor: 'Catalog Ops',
          // Absent from the catalog entry, so it falls back per field exactly as it always has —
          // to the legacy env, NOT to the deploy-time catalog the flag replaced.
          siteLocation: 'Legacy City',
        });
      },
    );

    expect(reader.refresh).toHaveBeenCalled();
  });

  // The catalog is a wire document, so its strings are whatever a producer put there. They go
  // through the same normalisation the deploy-time JSON does, or a padded name reaches a customer's
  // PDF header from one source and not the other.
  //
  // MUTATION PROOF: adopt the catalog map without normalising and this goes red with the padding
  // and the newline still in the site name.
  it('normalises catalog identity fields exactly as the deployed catalog is normalised', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);
    const reader = catalogReader({ 'tenant-1': { siteName: '  Spaced\n  Mall  ' } });
    const { service } = createReportsServiceFixture({ tenantCatalog: reader });

    const data = await service.buildTemplateData(WINDOW_MS, 'site-a', 'tenant-1');

    expect(data.meta.siteName).toBe('Spaced Mall');
  });
});
