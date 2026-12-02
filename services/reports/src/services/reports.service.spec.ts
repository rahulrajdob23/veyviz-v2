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
import { firstValueFrom, from, of } from 'rxjs';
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
import type { ReportRunContext } from './report-run-context';
import { reportOwnerSummaryFixture } from './__fixtures__/report-owner-summary.fixture';
import { createHash } from 'node:crypto';
import { hashDeliveryRecipient } from '@veyviz/shared/dist/domain/delivery-outbox-hash';
import { reportArtifactBinding, reportArtifactObjectKey } from './report-artifact';
import type { ReportRunEntity } from '../models/report-run.model';
import type { ReportDeliveryDispatchContext } from './delivery-outbox.service';
import { DeliveryProviderError } from '@veyviz/shared/dist/domain/delivery-outbox';

// Existing journal fixtures explicitly exercise the legacy mode. Production defaults to owner.
const previousIncidentSourceMode=process.env.REPORTS_INCIDENT_SOURCE_MODE;
beforeEach(()=>{process.env.REPORTS_INCIDENT_SOURCE_MODE='legacy';});
afterEach(()=>{if(previousIncidentSourceMode===undefined)delete process.env.REPORTS_INCIDENT_SOURCE_MODE;else process.env.REPORTS_INCIDENT_SOURCE_MODE=previousIncidentSourceMode;});

it('shares same-run printer work while retaining each caller email choice', async () => {
  const fixture = createReportsServiceFixture();
  const service = fixture.service as any;
  let release!: () => void;
  let entered!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<void>(resolve => { entered = resolve; });
  let prepared = 0;
  let bothReady!: () => void;
  const bothPrepared = new Promise<void>(resolve => { bothReady = resolve; });
  const build = service.buildTemplateData.bind(service);
  jest.spyOn(service, 'buildTemplateData').mockImplementation(async (...args: any[]) => {
    const data = await build(...args);
    if (++prepared === 2) bothReady();
    return data;
  });
  let printing = false;
  const render = jest.spyOn(service, 'renderBrandedPdf').mockImplementation(async () => {
    if (printing) throw new Error('Isolated report printer refused PDF (status 429)');
    printing = true;
    entered();
    await held;
    printing = false;
    return { pdfBuffer: Buffer.from('%PDF-printer-regression'), filename: 'frozen.pdf' };
  });
  jest.spyOn(service, 'storePdf').mockResolvedValue('https://test.invalid/frozen.pdf');
  const send = jest.spyOn(service, 'sendEmail').mockResolvedValue([]);
  const context = { ...OWNER_DAY_CONTEXT, reportRunId: 'RPT-printer-concurrency' };
  const withoutEmail = fixture.service.run(OWNER_DAY_WINDOW_MS, 'site-a', false, 'tenant-1', undefined, undefined, context);
  const withEmail = fixture.service.run(OWNER_DAY_WINDOW_MS, 'site-a', true, 'tenant-1', ['ops@example.com'], undefined, context);
  await Promise.all([started, bothPrepared]);
  await Promise.resolve();
  release();
  const [first, second] = await Promise.all([withoutEmail, withEmail]);
  expect(render).toHaveBeenCalledTimes(1);
  expect(first.reportId).toBe(context.reportRunId);
  expect(second.reportId).toBe(context.reportRunId);
  expect(first.delivery.email.requested).toBe(false);
  expect(second.delivery.email.requested).toBe(true);
  expect(send).toHaveBeenCalledTimes(1);
});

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
it.each(['scope-directory', 'window-observations', 'analytics-observations'] as const)(
  'starts independent %s reads together and waits for every scoped result', async (stage) => {
    const fixture = createReportsServiceFixture();
    const log = jest.fn();
    reportsTestAccess(fixture.service).logger = { ...testLogger(), log };
    const models = stage === 'scope-directory'
      ? [fixture.agents.model, fixture.cameras.model]
      : stage === 'window-observations'
        ? [fixture.occupancy.model, fixture.alerts.model]
        : [fixture.perimeters.model, fixture.perimeterEvents.model];
    const expected = stage === 'scope-directory' ? 2 : 4;
    const release: Array<() => void> = [];
    let allStarted!: () => void;
    const started = new Promise<void>((resolve) => { allStarted = resolve; });
    if (stage === 'window-observations') {
      const read = fixture.cameraStatusRead.getMockImplementation()!;
      fixture.cameraStatusRead.mockImplementation((request) => {
        return new Promise<void>(resolve => {
          release.push(resolve);
          if (release.length === expected) allStarted();
        }).then(() => read(request));
      });
    }
    for (const model of models) {
      const original = model.find.getMockImplementation()!;
      model.find.mockImplementation((query = {}) => {
        const chain = original(query);
        if (stage === 'analytics-observations' && !query.type) return chain;
        const exec = chain.exec;
        chain.exec = async () => {
          await new Promise<void>((resolve) => {
            release.push(resolve);
            if (release.length === expected) allStarted();
          });
          return exec();
        };
        return chain;
      });
    }
    let completed = false;
    const pending = fixture.service.buildTemplateData(WINDOW_MS, 'site-a', 'tenant-1')
      .then((data) => { completed = true; return data; });
    await started;
    expect(release).toHaveLength(expected);
    expect(completed).toBe(false);
    release.slice(0, -1).forEach((resolve) => resolve());
    await Promise.resolve();
    expect(completed).toBe(false);
    release[expected - 1]();
    const data = await pending;
    expect(data.meta.siteName).toBeDefined();
    expect(models.flatMap((model) => model.find.mock.calls).every(([query]) => query?.tenantId === 'tenant-1')).toBe(true);
    expect(log).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`^Report fact stage=${stage} outcome=completed elapsedMs=\\d+$`)));
    expect(log.mock.calls.flat().join(' ')).not.toContain('tenant-1');
    expect(log.mock.calls.flat().join(' ')).not.toContain('site-a');
  },
);

it('propagates an independent query rejection without proceeding to dependent scope reads', async () => {
  const fixture = createReportsServiceFixture();
  const failure = new Error('directory unavailable');
  const log = jest.fn();
  reportsTestAccess(fixture.service).logger = { ...testLogger(), log };
  const original = fixture.cameras.model.find.getMockImplementation()!;
  fixture.cameras.model.find.mockImplementation((query = {}) => {
    const chain = original(query);
    chain.exec = async () => { throw failure; };
    return chain;
  });
  await expect(fixture.service.buildTemplateData(WINDOW_MS, 'site-a', 'tenant-1')).rejects.toBe(failure);
  expect(fixture.agents.model.find).toHaveBeenCalledWith({ tenantId: 'tenant-1', siteId: 'site-a' });
  expect(fixture.perimeters.model.find).not.toHaveBeenCalled();
  expect(log).toHaveBeenCalledWith(expect.stringMatching(/^Report fact stage=scope-directory outcome=failed elapsedMs=\d+$/));
});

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

describe('archived Site report admission', () => {
  function currentSite(fixture: ReturnType<typeof createReportsServiceFixture>, status: 'active' | 'archived') {
    const access = fixture.service as any;
    access.resolveAuthoritativeCameras = Object.getPrototypeOf(fixture.service).resolveAuthoritativeCameras.bind(fixture.service);
    access.readSiteOwner = jest.fn(async (_owner: string, command: string) => command === 'sites.list'
      ? {data:[{id:'site-a', tenantId:'tenant-1', name:'Community A1', status}]}
      : command === 'cameras.list'
        ? {data:[{id:'registry-a',cameraId:'cam-a-1',siteId:'site-a',tenantId:'tenant-1'}],meta:{page:1,limit:200}}
        : undefined);
    return access;
  }

  async function frozenArtifact() {
    const fixture = createReportsServiceFixture();
    const context = {...OWNER_DAY_CONTEXT, reportRunId:'report-run-1'};
    const before = await fixture.service.buildTemplateData(OWNER_DAY_WINDOW_MS,'site-a','tenant-1',undefined,context);
    const frozen = await fixture.reportSnapshots.readRun('tenant-1',context.reportRunId);
    const {access,row} = committedDeliveryFixture(fixture.service);
    Object.assign(row,structuredClone(frozen));
    row.artifact!.reportBinding = reportArtifactBinding(row,'test-renderer-v1');
    currentSite(fixture,'archived');
    access.logger = testLogger();
    return {fixture,context,before,access,row};
  }

  it('generates for an active Site using a single validated inventory receipt', async () => {
    const fixture = createReportsServiceFixture();
    const owner = currentSite(fixture,'active');
    const access = reportsTestAccess(fixture.service);
    jest.spyOn(access,'renderBrandedPdf').mockResolvedValue({pdfBuffer:Buffer.from('%PDF'),filename:'active.pdf'});
    jest.spyOn(access,'storePdf').mockResolvedValue('https://test.invalid/active.pdf');
    const result = await fixture.service.run(OWNER_DAY_WINDOW_MS,'site-a',false,'tenant-1',undefined,undefined,
      {...OWNER_DAY_CONTEXT,reportRunId:'active-run'});
    expect(result).toMatchObject({reportId:'active-run',filename:'active.pdf',delivery:{email:{requested:false}}});
    expect(owner.readSiteOwner.mock.calls.filter((call: unknown[])=>call[1]==='sites.list')).toHaveLength(1);
    expect(fixture.reportSnapshots.freeze).toHaveBeenCalledTimes(1);
  });

  it.each(['preview','run'])('denies a fresh %s for an authoritative archived Site before freeze or render', async mode => {
    const fixture = createReportsServiceFixture();
    currentSite(fixture,'archived');
    const access = reportsTestAccess(fixture.service);
    const render = jest.spyOn(access,'renderBrandedPdf');
    const send = jest.spyOn(access,'sendEmail');
    const context = {...OWNER_DAY_CONTEXT,reportRunId:'fresh-archived'};
    await expect(mode === 'run'
      ? fixture.service.run(OWNER_DAY_WINDOW_MS,'site-a',true,'tenant-1',undefined,undefined,context)
      : fixture.service.buildTemplateData(OWNER_DAY_WINDOW_MS,'site-a','tenant-1',undefined,context)
    ).rejects.toMatchObject({status:403});
    expect(fixture.reportSnapshots.freeze).not.toHaveBeenCalled();
    expect(fixture.incidentFactsSend).not.toHaveBeenCalled();
    expect(render).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('keeps frozen reads independent of current Site status and returns immutable retry bytes without new effects', async () => {
    const {fixture,context,before,access,row} = await frozenArtifact();
    const owner = fixture.service as any;
    owner.readSiteOwner.mockClear();
    expect(await fixture.service.buildTemplateData(OWNER_DAY_WINDOW_MS,'site-a','tenant-1',undefined,context)).toEqual(before);
    expect(owner.readSiteOwner).not.toHaveBeenCalled();
    const storedBefore = structuredClone(row);
    const render = jest.spyOn(access,'renderBrandedPdf');
    const send = jest.spyOn(access,'sendEmail');
    const generated = jest.spyOn(access,'publishReportGeneratedEvent');
    const job = {id:'existing-job',status:'queued',providerAcceptanceState:'not_started',recipientMasked:'o***s@example.com'};
    access.deliveryOutbox = {enqueueAndSend:jest.fn(),listForTenant:jest.fn(async()=>[job])};
    const result = await fixture.service.run(OWNER_DAY_WINDOW_MS,'site-a',true,'tenant-1',['ops@example.com'],undefined,context);
    expect(result).toMatchObject({reportId:context.reportRunId,filename:row.artifact!.filename,
      link:'https://test.invalid/original.pdf',delivery:{email:{status:'queued',jobs:[{deliveryJobId:'existing-job'}]}}});
    expect(row).toEqual(storedBefore);
    expect(fixture.reportSnapshots.freeze).toHaveBeenCalledTimes(1);
    expect(access.reportSnapshots.saveArtifact).not.toHaveBeenCalled();
    expect(render).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(access.deliveryOutbox.enqueueAndSend).not.toHaveBeenCalled();
    expect(generated).not.toHaveBeenCalled();
  });

  it.each(['uncommitted','missing-object','unfinished-summary'])('refuses archived %s recovery without rendering or delivery',async state=>{
    const {fixture,context,access,row} = await frozenArtifact();
    if (state==='uncommitted') row.artifact=undefined;
    if (state==='missing-object') access.storage.inspectReportArtifact.mockResolvedValue(null);
    if (state==='unfinished-summary') {
      const frozen = await fixture.reportSnapshots.read('tenant-1',context.reportRunId,row.scope);
      frozen!.summary=undefined;
    }
    const render = jest.spyOn(access,'renderBrandedPdf');
    const send = jest.spyOn(access,'sendEmail');
    await expect(fixture.service.run(OWNER_DAY_WINDOW_MS,'site-a',true,'tenant-1',undefined,undefined,context))
      .rejects.toMatchObject({status:403});
    expect(render).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(access.reportSnapshots.saveArtifact).not.toHaveBeenCalled();
  });

  it('rejects an archived retry with changed scope before artifact access',async()=>{
    const {fixture,context,access} = await frozenArtifact();
    await expect(fixture.service.run(OWNER_DAY_WINDOW_MS,'site-a',false,'tenant-1',undefined,undefined,
      {...context,to:'2026-03-27T01:30:00.000Z'})).rejects.toThrow('Report retry key belongs to a different report scope');
    expect(access.storage.inspectReportArtifact).not.toHaveBeenCalled();
  });
});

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
      if (command === 'lpr.report_summary' || command === 'recordings.report_summary')
        return reportOwnerSummaryFixture(command,payload,total);
      if (command === 'watchlist.report_summary')
        return reportOwnerSummaryFixture(command,payload,total);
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

it('keeps whole-site facts unavailable when topology authority fails instead of treating empty copies as zero', async () => {
  const fixture = createReportsServiceFixture({cameraDocs:[],agentDocs:[]});
  (fixture.service as any).resolveAuthoritativeCameras = jest.fn(async()=>{throw new Error('topology unavailable');});
  const data = await fixture.service.buildTemplateData(60_000,'site-a','tenant-1');
  expect(data.siteFacts?.sources.lpr.status).toBe('unavailable');
  expect(data.siteFacts?.sources.recordings.status).toBe('unavailable');
  expect(data.siteFacts?.sources.systemHealth.status).toBe('unavailable');
  expect(data.evidence?.claims.find(claim=>claim.id==='C-002')?.status).toBe('partial');
});

it('counts authoritative current cameras even when Reports legacy copies have not replicated', async () => {
  const fixture = createReportsServiceFixture({cameraDocs:[],agentDocs:[]});
  (fixture.service as any).resolveAuthoritativeCameras = jest.fn(async()=>({
    aliases:new Map([['canonical-new','canonical-new'],['local-new','canonical-new']]),
    keys:new Map([['canonical-new',['canonical-new','local-new']]])}));
  const data = await fixture.service.buildTemplateData(60_000,'site-a','tenant-1');
  expect(data.kpis.cameraTotal).toBe(1);
  expect(data.siteFacts?.scope.cameraIds).toEqual(['canonical-new']);
  expect(data.siteFacts?.sources.systemHealth).toMatchObject({status:'partial',metrics:{configuredCameras:1,unreportedCameras:1,confirmedOfflineCameras:0}});
});

it('reads fresh owner camera status instead of the empty Reports copy and excludes foreign scope', async () => {
  const fixture = createReportsServiceFixture({ liveStateDocs: [], cameraStates: [
    { id: 'cam-a-1', site: 'site-a', status: 'online' },
    { id: 'foreign-camera', site: 'site-a', status: 'offline' },
    { id: 'cam-b-1', site: 'site-b', status: 'offline' },
  ] });
  const data = await fixture.service.buildTemplateData(WINDOW_MS, 'site-a', 'tenant-1');
  expect(fixture.cameraStatusRead).toHaveBeenCalledWith({ tenantId: 'tenant-1', siteId: 'site-a' });
  expect(data.siteFacts?.sources.systemHealth).toMatchObject({
    source: 'topology.cameras + gateway.live.camera-status', status: 'available',
    observedFrom: null, dataThrough: null,
    metrics: { configuredCameras: 1, onlineCameras: 1, confirmedOfflineCameras: 0, unreportedCameras: 0 },
  });
  expect(data.kpis.cameraHealth).toBe(100);
  expect(data.analytics.systemUptimePct).toBeUndefined();
  expect(data.analytics.offlineCameras).toEqual([]);
});

it('reads projected camera status through the authenticated fixed HTTPS bridge', async () => {
  const fixture = createReportsServiceFixture({ liveStateDocs: [] });
  fixture.cameraGatewayRead.mockRestore();
  const previousBase = process.env.REPORTS_GATEWAY_BASE_URL;
  const previousToken = process.env.INTERNAL_SERVICE_TOKEN;
  process.env.REPORTS_GATEWAY_BASE_URL = 'https://staging.veyviz.com';
  process.env.INTERNAL_SERVICE_TOKEN = 'fixture-report-token';
  const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => ({
    tenantId: 'tenant-1', siteId: 'site-a', capturedAt: new Date(FIXED_NOW).toISOString(),
    cameras: [{ id: 'cam-a-1', status: 'online' }],
  }) } as Response);
  try {
    const data = await fixture.service.buildTemplateData(WINDOW_MS, 'site-a', 'tenant-1');
    expect(data.kpis.cameraHealth).toBe(100);
    expect(data.siteFacts?.sources.systemHealth).toMatchObject({
      source: 'topology.cameras + gateway.live.camera-status', capturedAt: new Date(FIXED_NOW).toISOString(),
      observedFrom: null, dataThrough: null, metrics: { onlineCameras: 1 },
    });
    expect(fetchMock).toHaveBeenCalledWith(new URL('https://staging.veyviz.com/api/internal/reports/camera-status'),
      expect.objectContaining({ redirect: 'error', headers: {
        'content-type': 'application/json', 'x-internal-token': 'fixture-report-token',
      }, body: JSON.stringify({ tenantId: 'tenant-1', siteId: 'site-a' }) }));
  } finally {
    fetchMock.mockRestore();
    if (previousBase === undefined) delete process.env.REPORTS_GATEWAY_BASE_URL; else process.env.REPORTS_GATEWAY_BASE_URL = previousBase;
    if (previousToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = previousToken;
  }
});

it.each([
  { tenantId: 'foreign', siteId: 'site-a', cameras: [{ id: 'cam-a-1', status: 'online' }] },
  { tenantId: 'tenant-1', siteId: 'foreign', cameras: [{ id: 'cam-a-1', status: 'online' }] },
  { tenantId: 'tenant-1', siteId: 'site-a', cameras: [{ id: 'cam-a-1', status: 'online' }, { id: 'cam-a-1', status: 'offline' }] },
])('refuses a projected response with foreign scope or duplicate identities', async reply => {
  const fixture = createReportsServiceFixture();
  fixture.cameraStatusRead.mockResolvedValue({ ...reply, capturedAt: new Date(FIXED_NOW).toISOString() });
  const data = await fixture.service.buildTemplateData(WINDOW_MS, 'site-a', 'tenant-1');
  expect(data.siteFacts?.sources.systemHealth.status).toBe('unavailable');
  expect(data.kpis.cameraHealth).toBeUndefined();
});

it.each([
  { cameraStatesError: new Error('owner unavailable') },
  { cameraStates: { items: [] } },
  { cameraStates: [{ id: 'cam-a-1', site: 'site-a', status: 'made-up' }] },
])('does not fall back to stale Reports camera data after an invalid owner read', async options => {
  const fixture = createReportsServiceFixture({ ...options,
    liveStateDocs: [{ tenantId: 'tenant-1', cameraId: 'cam-a-1', status: 'online', updatedAt: FIXED_NOW }],
  });
  const data = await fixture.service.buildTemplateData(WINDOW_MS, 'site-a', 'tenant-1');
  expect(data.siteFacts?.sources.systemHealth.status).toBe('unavailable');
  expect(data.kpis.cameraHealth).toBeUndefined();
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
  process.env.REPORTS_INCIDENT_SOURCE_MODE='owner';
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

it('restricts legacy aggregate incidents only for owner-scoped downloadable reports', async () => {
  const fixture = createReportsServiceFixture();
  const events = ['cam-a-1', 'removed-camera'].map((cameraId, index) => ({
    tenantId: 'tenant-1', revision: index + 1, sourceEventId: `event-${index}`,
    incidentId: `incident-${index}`, occurredAt: FIXED_FROM + 1000,
    cameraId, siteId: 'site-a', type: 'queue', severity: 'high',
  }));
  fixture.incidentFactsSend.mockReturnValue(of({events, afterRevision: 0, nextCursor: 2,
    highWatermark: 2, retainedFromRevision: 1, hasMore: false, resetRequired: false, baselineComplete: true}));
  const service = fixture.service as any;
  const historical = await service.readIncidentFactsSource('tenant-1', 'all', ['cam-a-1'], FIXED_FROM, FIXED_NOW, 'UTC', 'legacy');
  const scoped = await service.readIncidentFactsSource('tenant-1', 'all', ['cam-a-1'], FIXED_FROM, FIXED_NOW, 'UTC', 'legacy', true);
  expect(historical.detectionTotal).toBe(2);
  expect(scoped.detectionTotal).toBe(1);
  expect(scoped.reportSnapshot.identityEvidence.sourceEventIds).toEqual(['event-0']);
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

it('freezes the complete owned multi-site union and excludes orphan camera observations', async () => {
  const aggregateClock = jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);
  try {
  const fixture = createReportsServiceFixture({occupancyDocs: [
    ...DEFAULT_REPORT_FIXTURE_DOCS.occupancyDocs,
    {tenantId: 'tenant-1', cameraId: 'orphan', floorId: 'floor-a', peopleCount: 999,
      ts: FIXED_FROM + 1000},
  ]});
  const owner = fixture.service as any;
  const originalRead = owner.readSiteOwner;
  owner.resolveAuthoritativeCameras = Object.getPrototypeOf(fixture.service).resolveAuthoritativeCameras.bind(owner);
  owner.readSiteOwner = jest.fn(async (service: string, command: string, request: any) => {
    if (command === 'sites.list') return {data: ['site-a', 'site-b'].map(id => ({id, tenantId: 'tenant-1'}))};
    if (command === 'cameras.list') return {data: DEFAULT_REPORT_FIXTURE_DOCS.cameraDocs,
      meta: {page: request.query.page, limit: 200}};
    return originalRead(service, command, request);
  });
  const data = await fixture.service.buildTemplateData(WINDOW_MS, 'all', 'tenant-1');
  const saved = fixture.reportSnapshots.freeze.mock.calls[0][3];
  expect(saved.accessScope).toEqual({basis: 'topology_tenant_owner_v1', tenantId: 'tenant-1', siteId: 'all',
    siteIds: ['site-a', 'site-b'], cameraIds: ['floor-a-cam-a', 'floor-b-cam-b']});
  expect(saved.template.sourceAvailability.scope).toBe('available');
  expect(data.siteFacts?.scope.siteIds).toEqual(['site-a', 'site-b']);
  expect(fixture.occupancy.model.find.mock.calls[0][0]).toMatchObject({tenantId: 'tenant-1', cameraId: {
    $in: ['cam-a-1', 'cam-b-1', 'floor-a-cam-a', 'floor-b-cam-b'],
  }});
  const selectedRows = await fixture.occupancy.model.find.mock.results[0].value.lean().exec();
  expect(selectedRows.map((row: {cameraId: string}) => row.cameraId)).toEqual(['cam-a-1']);
  } finally { aggregateClock.mockRestore(); }
});

it('refuses a new aggregate freeze when current tenant inventory is unavailable', async () => {
  const fixture = createReportsServiceFixture();
  (fixture.service as any).resolveAuthoritativeCameras = jest.fn(async () => {throw new Error('owner unavailable');});
  await expect(fixture.service.buildTemplateData(WINDOW_MS, 'all', 'tenant-1'))
    .rejects.toThrow('Aggregate report camera authority is unavailable');
  expect(fixture.reportSnapshots.freeze).not.toHaveBeenCalled();
});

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
    listForTenant?: jest.Mock;
  };
  reportSettings: {
    getSettings: jest.Mock;
  };
  reportSnapshots: { readRun: jest.Mock; saveArtifact?: jest.Mock };
  storage: { isEnabled: jest.Mock; inspectReportArtifact: jest.Mock; signReportArtifact?: jest.Mock };
  publishReportGeneratedEvent: (...args: unknown[]) => Promise<void>;
  publishReportFailedEvent: (...args: unknown[]) => Promise<void>;
  readSiteOwner: jest.Mock;
  createReportEmailAdapter: (config: {
    host: string; user: string; pass: string; from: string;
  }) => { send: (payload: Record<string, unknown>, context?: ReportDeliveryDispatchContext) => Promise<unknown> };
};

function reportsTestAccess(service: unknown): ReportsServiceTestAccess {
  return service as ReportsServiceTestAccess;
}

// Only the persisted-run/storage leaf is controlled here. Native owner + SMTP integration is
// proved separately; these checks exercise the actual shared send-time authorization path.
function committedDeliveryFixture(service: unknown, reportRunId = 'report-run-1',
  filename = 'report.pdf', bytes = Buffer.from('%PDF-1.4')) {
  const access = reportsTestAccess(service);
  const row = { tenantId: 'tenant-1', reportRunId, scope: 'frozen-scope', summary: 'Frozen owner summary',
    snapshot: { template: {}, summaryValidation: 'fact-id-v1', accessScope: {
      basis: 'topology_owner_v1', tenantId: 'tenant-1', siteId: 'site-a', cameraIds: ['registry-a'],
    } } } as unknown as ReportRunEntity;
  row.artifact = { bucket: 'test-only-report-objects', objectKey: reportArtifactObjectKey('tenant-1', reportRunId),
    generation: '1', sha256: createHash('sha256').update(bytes).digest('hex'), sizeBytes: bytes.length,
    contentType: 'application/pdf', filename, createdAt: '2026-10-02T10:00:00.000Z',
    rendererVersion: 'test-renderer-v1', reportBinding: reportArtifactBinding(row, 'test-renderer-v1') };
  access.reportSnapshots.readRun = jest.fn(async () => row);
  access.reportSnapshots.saveArtifact = jest.fn(async () => row.artifact);
  access.reportSettings = { getSettings: jest.fn(async () => ({ emails: ['ops@example.com'], delivery: { email: {
    enabled: true, recipients: ['ops@example.com'], useConfiguredRecipients: true,
    recipientSites: [{ email: 'ops@example.com', siteIds: ['site-a'] }],
  } } })) };
  access.storage = { isEnabled: jest.fn(() => true), inspectReportArtifact: jest.fn(async () => ({ artifact: row.artifact, buffer: bytes })),
    signReportArtifact: jest.fn(async () => 'https://test.invalid/original.pdf') };
  const context: ReportDeliveryDispatchContext = { tenantId: 'tenant-1', sourceDomain: 'reports', sourceId: reportRunId,
    recipientHash: hashDeliveryRecipient('ops@example.com') };
  const attachment = { filename, contentBase64: bytes.toString('base64'), contentType: 'application/pdf' };
  return { access, row, context, attachment };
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
    expect(html).toContain('Current verified snapshot; not a report-period total.');
    expect(html).toContain('Food Court');
    expect(html).toContain('People reading — Food Court: 87');
    expect(html).toContain('Main Door');
    expect(html).toContain('Latest entries — Main Door: 3');
    expect(html).toContain('Latest exits — Main Door: 1');
    expect(html).toContain('Reporting-day entries — Main Door: 1,245');
    expect(html).toContain('Reporting-day exits — Main Door: 1,015');
    expect(html).toContain('People estimate — Main Door: 230');
    expect(html).toContain('Latest movement; not a daily total.');
    expect(html).toContain('Observed:');

    // The downloadable PDF prints this same enterprise HTML. The delivery email reads the same
    // canonical data, so both customer outputs must preserve the same meanings.
    const email = renderReportDeliveryEmail({ report: data });
    expect(email.text).toContain('People reading — Food Court: 87');
    expect(email.text).toContain('Latest entries — Main Door: 3');
    expect(email.text).toContain('Latest exits — Main Door: 1');
    expect(email.text).toContain('Reporting-day entries — Main Door: 1,245');
    expect(email.text).toContain('Reporting-day exits — Main Door: 1,015');
    expect(email.text).toContain('People estimate — Main Door: 230');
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
    expect(data.reportFactCatalogue).not.toHaveProperty('C-003');
    expect(data.reportFactCatalogue).not.toHaveProperty('C-004');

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
    expect(html).not.toContain('Reporting-day entries — Main Door: 1,245');
    expect(html).not.toContain('People estimate — Main Door: 230');

    // The PDF renderer consumes this same canonical enterprise HTML, so this verifies its source
    // as well as the downloadable HTML before Playwright prints it.
    const email = renderReportDeliveryEmail({ report: data });
    expect(email.text).toContain('Verified people-count data is unavailable.');
    expect(email.text).not.toContain('Reporting-day entries — Main Door: 1,245');
    expect(email.text).not.toContain('People estimate — Main Door: 230');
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
    expect(renderReportDeliveryEmail({ report: data }).text).toContain('Reporting-day entry totals are unavailable');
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
    expect(renderReportDeliveryEmail({ report: arabicData }).text).toContain('إجمالي الدخول ليوم التقرير غير متاح');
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
    expect(data.reportFactCatalogue).not.toHaveProperty('C-003');
    expect(data.reportFactCatalogue).not.toHaveProperty('C-004');
    expect(renderReportDeliveryEmail({ report: data }).text).toContain('Verified people-count data is unavailable.');
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('Analytics owner facts are unavailable'),
    );
  });

  it('builds canonical report data from the selected site and previous window metrics', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);
    const { service, reportSummaryLlm, reportSnapshots } = createReportsServiceFixture();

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
      byType: [{ type: 'motion', count: 1, label: 'Alert type unavailable' }],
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
        lastHeartbeat: 'Unknown',
      }),
    ]);
    expect(reportSummaryLlm.generateSummary).not.toHaveBeenCalled();
    expect(data.reportPresentationVersion).toBe('plain-v1');
    expect(data.reportCoverage?.schemaVersion).toBe('report.coverage.v1');
    expect(data.reportCoverage?.snapshotHash).toMatch(/^[a-f0-9]{64}$/);
    expect([...(data.reportCoverage?.expectedFactIds ?? [])].sort()).toEqual(Object.keys(data.reportFactCatalogue ?? {}).sort());
    expect(reportSnapshots.freeze.mock.calls[0][3].summaryInput).toEqual(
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
            byType: [{ type: 'motion', count: 1, label: 'Alert type unavailable' }],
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
      { tenantId: 'tenant-1', cameraId: 'cam-online', status: 'online', updatedAt: FIXED_NOW - 4 * 3600000 },
      { tenantId: 'tenant-1', cameraId: 'cam-online', status: 'online', updatedAt: FIXED_NOW - 3600000 },
      { tenantId: 'tenant-1', cameraId: 'cam-degraded', status: 'degraded', updatedAt: FIXED_NOW - 2 * 3600000 },
      { tenantId: 'tenant-1', cameraId: 'cam-offline', status: 'offline', updatedAt: FIXED_NOW - 3 * 3600000 },
      { tenantId: 'other-tenant', cameraId: 'foreign-camera', status: 'offline', updatedAt: FIXED_NOW + 3600000 },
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
      observedFrom: null,
      dataThrough: null,
      metrics: {
        configuredCameras: 4,
        onlineCameras: 1,
        degradedCameras: 1,
        confirmedOfflineCameras: 1,
        unreportedCameras: 1,
      },
    });
    expect(systemHealth?.timeBasis).toMatch(/captured at \d{4}-\d{2}-\d{2}T/);
    expect(systemHealth?.capturedAt).not.toBe(systemHealth?.dataThrough);
    expect(systemHealth?.timeBasis).toContain('Current owner camera status snapshot');
    expect(systemHealth?.reason).toContain('historical uptime');

    const frozen = fixture.reportSnapshots.freeze.mock.calls[0][3];
    expect(frozen.template.siteFacts.sources.systemHealth).toEqual(systemHealth);
  });

  it.each([[undefined, 'online'], [Number.NaN, 'online'], [Number.NaN, 'offline']])('does not turn an absent or invalid retained timestamp into collection time (%s, %s)', async (updatedAt, status) => {
    const cameraDocs = [{
      ...DEFAULT_REPORT_FIXTURE_DOCS.cameraDocs[0],
      id: 'floor-a-camera-observation',
      cameraId: 'camera-observation',
    }];
    const fixture = createReportsServiceFixture({
      cameraDocs,
      liveStateDocs: [{ tenantId: 'tenant-1', cameraId: 'camera-observation', status, updatedAt }],
    });
    const data = await fixture.service.buildTemplateData(
      OWNER_DAY_WINDOW_MS, 'site-a', 'tenant-1', undefined,
      { ...OWNER_DAY_CONTEXT, reportRunId: 'camera-observation-unknown' },
    );
    expect(data.siteFacts?.sources.systemHealth).toMatchObject({
      status: 'available', observedFrom: null, dataThrough: null,
      metrics: { configuredCameras: 1, onlineCameras: status === 'online' ? 1 : 0, confirmedOfflineCameras: status === 'offline' ? 1 : 0 },
    });
    expect(data.siteFacts?.sources.systemHealth.timeBasis).toContain('source observation times are unavailable');
    expect(data.analytics.systemUptimePct).toBeUndefined();
    if (status === 'offline') expect(data.analytics.offlineCameras?.[0].lastHeartbeat).toBe('Unknown');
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

        const data = await service.buildTemplateData(WINDOW_MS, 'all', 'tenant-1');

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

        const data = await service.buildTemplateData(WINDOW_MS, 'all', 'tenant-1');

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
        expect(data.meta.preparedFor).toBe('Site stakeholders');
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
    const { service, reportSummaryLlm, reportSnapshots } = createReportsServiceFixture({
      alertDocs: [...DEFAULT_REPORT_FIXTURE_DOCS.alertDocs, invalidAlert],
    });

    const data = await service.buildTemplateData(WINDOW_MS, 'site-a', 'tenant-1');

    expect(data.alerts.total).toBe(2);
    expect(data.alerts.byCategory).toEqual([{ category: 'operational', count: 1 }]);
    expect(reportSummaryLlm.generateSummary).not.toHaveBeenCalled();
    expect(reportSnapshots.freeze.mock.calls[0][3].summaryInput).toEqual(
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
    const { service, reportSummaryLlm, reportSnapshots } = createReportsServiceFixture({
      alertDocs: [...DEFAULT_REPORT_FIXTURE_DOCS.alertDocs, queueAlert, otherTenantQueueAlert],
    });

    const data = await service.buildTemplateData(WINDOW_MS, 'site-a', 'tenant-1');

    expect(data.alerts.total).toBe(2);
    expect(data.alerts.queueBreaches).toEqual([
      {
        alertType: 'ai_rule_queue_threshold',
        alertLabel: 'Queue threshold exceeded',
        category: 'operational',
        severity: 'high',
        cameraId: 'cam-a-1',
        cameraName: 'A Cam 1',
        zoneName: 'A Zone',
        testReplay: false,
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
    expect(reportSummaryLlm.generateSummary).not.toHaveBeenCalled();
    expect(reportSnapshots.freeze.mock.calls[0][3].summaryInput).toEqual(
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

  it('keeps new localized freezes on the grounded local fallback despite provider content', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);
    const { service, reportSummaryLlm, reportSnapshots } = createReportsServiceFixture({
      summaryText: 'localized summary text for the current site',
    });

    const data = await service.buildTemplateData(WINDOW_MS, 'site-a', 'tenant-1', {
      locale: 'ar',
    });

    expect(reportSummaryLlm.generateSummary).not.toHaveBeenCalled();
    expect(reportSnapshots.freeze.mock.calls[0][3].summaryInput).toEqual(
      expect.objectContaining({ locale: 'ar' }),
    );
    expect(data.summary.text).not.toBe('localized summary text for the current site');
    expect(data.reportPresentationVersion).toBe('plain-v1');
    expect(data.summary.text).toContain('سُجلت');
    expect(data.reportCoverage?.schemaVersion).toBe('report.coverage.v1');
    expect(data.reportCoverage?.snapshotHash).toMatch(/^[a-f0-9]{64}$/);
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

  it('returns the original committed report after a wrong-site recipient refusal, with no delivery job or generation failure', async () => {
    const {service} = createReportsServiceFixture();
    const {access,row} = committedDeliveryFixture(service);
    access.logger = testLogger();
    access.reportSettings.getSettings.mockResolvedValue({emails:['ops@example.com'],delivery:{email:{enabled:true,
      recipientSites:[{email:'ops@example.com',siteIds:['site-b']}]}}});
    access.deliveryOutbox = {enqueueAndSend:jest.fn(),listForTenant:jest.fn(async()=>[])};
    const before = structuredClone(row);
    const render = jest.spyOn(access,'renderBrandedPdf');
    const generated = jest.spyOn(access,'publishReportGeneratedEvent');
    const failed = jest.spyOn(access,'publishReportFailedEvent');
    const context = {...OWNER_DAY_CONTEXT,reportRunId:'report-run-1'};
    const result = await service.run(OWNER_DAY_WINDOW_MS,'site-a',true,'tenant-1',['ops@example.com'],undefined,context);
    expect(result).toMatchObject({reportId:'report-run-1',filename:row.artifact!.filename,
      link:'https://test.invalid/original.pdf',delivery:{email:{requested:true,status:'failed',
        providerAcceptanceState:'rejected',retryable:false,recipientCount:0,jobs:[]}}});
    expect(access.deliveryOutbox.enqueueAndSend).not.toHaveBeenCalled();
    expect(render).not.toHaveBeenCalled();
    expect(row).toEqual(before);
    expect(generated).toHaveBeenCalledWith(expect.objectContaining({runContext:expect.objectContaining({...context,
      timezone:new Intl.DateTimeFormat('en-US',{timeZone:context.timezone}).resolvedOptions().timeZone}),emailRequested:true}));
    expect(failed).not.toHaveBeenCalled();
  });

  it.each([
    [new DeliveryProviderError('authorization owner unavailable',{retryable:true}),'unknown','not_started',true],
    [new DeliveryProviderError('acknowledgement lost',{acceptanceIndeterminate:true}),'unknown',undefined,false],
    [new Error('unclassified delivery fault'),'unknown',undefined,false],
  ])('keeps a saved report after delivery failure without inventing a queue or provider acceptance',async(error,status,acceptance,retryable)=>{
    const {service} = createReportsServiceFixture();
    const {access,row} = committedDeliveryFixture(service);
    access.logger = testLogger();
    jest.spyOn(access,'sendEmail').mockRejectedValue(error);
    const before = structuredClone(row);
    const result = await service.run(OWNER_DAY_WINDOW_MS,'site-a',true,'tenant-1',['ops@example.com'],undefined,
      {...OWNER_DAY_CONTEXT,reportRunId:'report-run-1'});
    expect(result.delivery.email).toMatchObject({status,providerAcceptanceState:acceptance,retryable,jobs:[]});
    expect(row).toEqual(before);
  });

  it.each([
    ['queued','not_started','queued'],['retry_scheduled','rejected','retry_scheduled'],
    ['retry_dead','rejected','failed'],['retry_dead','indeterminate','unknown'],
  ])('reads actual %s jobs after a lost enqueue response instead of substituting an empty queue',async(status,acceptance,expected)=>{
    const {service} = createReportsServiceFixture();
    const {access} = committedDeliveryFixture(service);
    access.logger = testLogger();
    jest.spyOn(access,'sendEmail').mockRejectedValue(new Error('enqueue acknowledgement lost'));
    const job = {id:'job-1',status,providerAcceptanceState:acceptance,recipientMasked:'o***s@example.com'};
    access.deliveryOutbox = {enqueueAndSend:jest.fn(),listForTenant:jest.fn(async()=>[job])};
    const result = await service.run(OWNER_DAY_WINDOW_MS,'site-a',true,'tenant-1',['ops@example.com'],undefined,
      {...OWNER_DAY_CONTEXT,reportRunId:'report-run-1'});
    expect(result.delivery.email).toMatchObject({status:expected,retryable:false,recipientCount:1,
      jobs:[{deliveryJobId:'job-1',status,providerAcceptanceState:acceptance}]});
    expect(access.deliveryOutbox.listForTenant).toHaveBeenCalledWith({tenantId:'tenant-1',sourceDomain:'reports',
      sourceId:'report-run-1',channel:'email'});
  });

  it('still rejects artifact generation failure without attempting delivery',async()=>{
    const {service} = createReportsServiceFixture();
    const access = reportsTestAccess(service);
    access.logger = testLogger();
    jest.spyOn(access,'renderBrandedPdf').mockRejectedValue(new Error('renderer unavailable'));
    const send = jest.spyOn(access,'sendEmail');
    const failed = jest.spyOn(access,'publishReportFailedEvent');
    await expect(service.run(WINDOW_MS,'site-a',true,'tenant-1',['ops@example.com'])).rejects.toThrow('renderer unavailable');
    expect(send).not.toHaveBeenCalled();expect(failed).toHaveBeenCalledTimes(1);
  });

  it('reuses one execution context for a run without recomputing the time window', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);

    try {
      const { service, reportSummaryLlm, reportSnapshots } = createReportsServiceFixture({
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
            status: 'unknown',
            retryable: false,
            providerAcceptanceState: 'not_started',
            recipientCount: 0,
            jobs: [],
            semantics: 'Report generated; email delivery status is unavailable',
          },
        },
      });

      expect(reportSummaryLlm.generateSummary).not.toHaveBeenCalled();
    expect(reportSnapshots.freeze.mock.calls[0][3].summaryInput).toEqual(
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
        'explicit',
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
          text: expect.stringContaining('1 of 1 configured cameras were confirmed offline.'),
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
    expect(html).toContain('Business and operations report');
    expect(html).toContain('Limits of the conclusion');
    expect(html).not.toContain('Evidence Appendix');
    expect(html).not.toContain('E-001');
    expect(html).toContain('Reporting-day entries');
    expect(html).toContain('Latest movement; not a daily total.');
    expect(html).not.toContain('Traffic &amp; Occupancy');
    expect(html).toContain('Recorded incidents');
    // Only owner incident buckets are charted; legacy traffic/occupancy meanings remain excluded.
    expect(html).toContain('Distinct incidents per interval');
    expect(html).toMatch(/<svg[^>]+role="img"|<caption>/);
    expect(html).not.toContain('data:image/svg+xml;base64,');
    expect(html).not.toContain('Entries over time');
    expect(html).not.toContain('People readings over time');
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

  describe('send-time report recipient authority', () => {
    const config = { host: 'smtp.example.com', user: 'smtp-user', pass: 'smtp-pass', from: 'reports@example.com' };
    const payload = { tenantId: 'tenant-1', to: 'Ops@Example.com', subject: 'Frozen report', attachments: [{ filename: 'report.pdf', contentType: 'application/pdf', contentBase64: Buffer.from('%PDF-1.4').toString('base64') }] };
    const context: ReportDeliveryDispatchContext = { tenantId: 'tenant-1', sourceDomain: 'reports',
      sourceId: 'report-run-1', recipientHash: hashDeliveryRecipient('ops@example.com') };
    const authorized = { emails: ['ops@example.com'], delivery: { email: { enabled: true,
      recipientSites: [{email: 'ops@example.com', siteIds: ['site-a']}] } } };

    it.each([['different site', [{email: 'ops@example.com', siteIds: ['site-b']}]],
      ['missing assignments', undefined], ['empty assignments', []]])('refuses %s before SMTP', async (_label, recipientSites) => {
      const { access } = committedDeliveryFixture(createReportsServiceFixture().service);
      access.reportSettings.getSettings.mockResolvedValue({ ...authorized, delivery: { email: { enabled: true, recipientSites } } });
      const transport = jest.spyOn(nodemailer, 'createTransport');
      await expect(access.createReportEmailAdapter(config).send(payload, context)).rejects.toMatchObject({ retryable: false });
      expect(transport).not.toHaveBeenCalled();
    });

    it('requires stored run authority and refuses forged recipients, scope, or original PDF bytes', async () => {
      const { access, row } = committedDeliveryFixture(createReportsServiceFixture().service);
      const transport = jest.spyOn(nodemailer, 'createTransport');
      await expect(access.createReportEmailAdapter(config).send({ ...payload, to: 'other@example.com', site: 'site-a' }, context))
        .rejects.toMatchObject({ retryable: false, message: 'Report recipient authorization context unavailable' });
      await expect(access.createReportEmailAdapter(config).send({ ...payload, site: 'site-b', attachments: [{
        ...payload.attachments[0], contentBase64: Buffer.from('changed PDF').toString('base64'),
      }] }, context)).rejects.toMatchObject({ retryable: false, message: 'Report delivery PDF does not match the original run' });
      delete row.snapshot.accessScope;
      await expect(access.createReportEmailAdapter(config).send({ ...payload, site: 'site-a' }, context))
        .rejects.toMatchObject({ retryable: false, message: 'Report delivery requires the frozen owner site scope' });
      expect(transport).not.toHaveBeenCalled();
    });

    it('uses actual tenant site inventory for assignment writes and refuses foreign or unavailable inventory', async () => {
      const fixture = createReportsServiceFixture();
      const access = reportsTestAccess(fixture.service);
      access.readSiteOwner = jest.fn(async () => ({data: [{id: 'site-a', tenantId: 'tenant-1'}]}));
      await fixture.service.validateReportRecipientSites('tenant-1', [{email: 'ops@example.com', siteIds: ['site-a']}]);
      expect(access.readSiteOwner).toHaveBeenCalledWith('topology', 'sites.list', {tenantId: 'tenant-1'});
      await expect(fixture.service.validateReportRecipientSites('tenant-1', [{email: 'ops@example.com', siteIds: ['site-b']}]))
        .rejects.toThrow('Report recipient sites must belong to this tenant');
      access.readSiteOwner.mockResolvedValueOnce({data: [{id: 'site-a', tenantId: 'tenant-2'}]});
      await expect(fixture.service.validateReportRecipientSites('tenant-1', [{email: 'ops@example.com', siteIds: ['site-a']}]))
        .rejects.toThrow('Report recipient site inventory is unavailable');
      access.readSiteOwner.mockRejectedValueOnce(new Error('private lookup failure'));
      await expect(fixture.service.validateReportRecipientSites('tenant-1', [{email: 'ops@example.com', siteIds: ['site-a']}]))
        .rejects.toThrow('Report recipient site inventory is unavailable');
    });

    it('filters configured recipients by the frozen scope but refuses explicit unassigned members before queueing', async () => {
      const fixture = createReportsServiceFixture();
      const data = await fixture.service.buildTemplateData(WINDOW_MS, 'site-a', 'tenant-1');
      const { access } = committedDeliveryFixture(fixture.service);
      access.reportSettings.getSettings.mockResolvedValue({ emails: ['ops@example.com', 'other@example.com'], delivery: { email: {
        enabled: true, recipientSites: [{email: 'ops@example.com', siteIds: ['site-a']},
          {email: 'other@example.com', siteIds: ['site-b']}],
      } } });
      access.deliveryOutbox = {enqueueAndSend: jest.fn(async () => ({status: 'queued'}))};
      const runContext = {tenantId: 'tenant-1', reportRunId: 'report-run-1', site: 'site-b'};
      await expect(access.sendEmail(data, null, 'report.pdf', Buffer.from('%PDF-1.4'),
        ['ops@example.com', 'other@example.com'], runContext, 'explicit'))
        .rejects.toMatchObject({retryable: false, message: 'Report recipient is not assigned to the frozen report site'});
      expect(access.deliveryOutbox.enqueueAndSend).not.toHaveBeenCalled();
      await access.sendEmail(data, null, 'report.pdf', Buffer.from('%PDF-1.4'),
        ['ops@example.com', 'other@example.com'], runContext, 'configured');
      expect(access.deliveryOutbox.enqueueAndSend).toHaveBeenCalledTimes(1);
      expect(access.deliveryOutbox.enqueueAndSend.mock.calls[0][0]).toMatchObject({recipient: 'ops@example.com', sourceId: 'report-run-1'});
      access.deliveryOutbox.enqueueAndSend.mockClear();
      access.reportSettings.getSettings.mockResolvedValue({emails: ['ops@example.com'], delivery: {email: {
        enabled: true, recipientSites: [],
      }}});
      await expect(access.sendEmail(data, null, 'report.pdf', Buffer.from('%PDF-1.4'),
        ['ops@example.com'], runContext, 'configured')).rejects.toThrow('No report recipients are assigned');
      expect(access.deliveryOutbox.enqueueAndSend).not.toHaveBeenCalled();
    });

    it('retains original run authority after cold reconstruction and distinguishes missing objects from infrastructure outages', async () => {
      const first = committedDeliveryFixture(createReportsServiceFixture().service);
      const cold = committedDeliveryFixture(createReportsServiceFixture().service);
      cold.access.reportSnapshots.readRun.mockResolvedValue(structuredClone(first.row));
      const transport = jest.spyOn(nodemailer, 'createTransport');
      cold.access.storage.inspectReportArtifact.mockRejectedValueOnce(Object.assign(new Error('Missing object'), {code: 404}));
      await expect(cold.access.createReportEmailAdapter(config).send(payload, first.context))
        .rejects.toMatchObject({retryable: false, message: 'Report delivery original PDF lookup unavailable'});
      cold.access.storage.inspectReportArtifact.mockRejectedValueOnce(new Error('private storage failure'));
      await expect(cold.access.createReportEmailAdapter(config).send(payload, first.context))
        .rejects.toMatchObject({retryable: true, message: 'Report delivery original PDF lookup unavailable'});
      expect(transport).not.toHaveBeenCalled();
      expect(cold.access.reportSnapshots.readRun).toHaveBeenCalledWith('tenant-1', 'report-run-1');
    });

    it.each([
      ['withdrawn', { emails: [], delivery: { email: { enabled: true } } }],
      ['replaced', { emails: ['replacement@example.com'], delivery: { email: { enabled: true } } }],
      ['disabled', { ...authorized, delivery: { email: { enabled: false } } }],
      ['missing settings', undefined],
    ])('refuses %s recipients before SMTP without redirecting', async (_label, settings) => {
      const { access } = committedDeliveryFixture(createReportsServiceFixture().service);
      access.reportSettings = { getSettings: jest.fn(async () => settings) };
      const transport = jest.spyOn(nodemailer, 'createTransport');
      const adapter = access.createReportEmailAdapter(config);

      await expect(adapter.send(payload, context)).rejects.toMatchObject({
        message: 'Report recipient is no longer authorized', retryable: false,
      });
      expect(access.reportSettings.getSettings).toHaveBeenCalledWith('tenant-1');
      expect(transport).not.toHaveBeenCalled();
      expect(payload.to).toBe('Ops@Example.com');
    });

    it('fails closed on recipient lookup outage without exposing its error', async () => {
      const { access } = committedDeliveryFixture(createReportsServiceFixture().service);
      access.reportSettings = { getSettings: jest.fn(async () => { throw new Error('database credential detail'); }) };
      const transport = jest.spyOn(nodemailer, 'createTransport');

      await expect(access.createReportEmailAdapter(config).send(payload, context)).rejects.toMatchObject({
        message: 'Report recipient authorization lookup unavailable', retryable: true,
      });
      expect(transport).not.toHaveBeenCalled();
    });

    it('refuses messages without trusted dispatch tenant authority', async () => {
      const { access } = committedDeliveryFixture(createReportsServiceFixture().service);
      access.reportSettings = { getSettings: jest.fn(async () => authorized) };
      const transport = jest.spyOn(nodemailer, 'createTransport');

      await expect(access.createReportEmailAdapter(config).send({ to: payload.to })).rejects.toMatchObject({
        message: 'Report recipient authorization context unavailable', retryable: false,
      });
      expect(access.reportSettings.getSettings).not.toHaveBeenCalled();
      expect(transport).not.toHaveBeenCalled();
    });

    it('authorizes an old queued payload using the stored dispatch tenant', async () => {
      const { access } = committedDeliveryFixture(createReportsServiceFixture().service);
      access.reportSettings = { getSettings: jest.fn(async () => authorized) };
      const sendMail = jest.fn(async () => ({ messageId: 'legacy-accepted' }));
      jest.spyOn(nodemailer, 'createTransport').mockReturnValue({ sendMail } as unknown as ReturnType<typeof nodemailer.createTransport>);

      await expect(access.createReportEmailAdapter(config).send({ to: payload.to, attachments: payload.attachments }, context))
        .resolves.toEqual({ providerMessageId: 'legacy-accepted' });
      expect(access.reportSettings.getSettings).toHaveBeenCalledWith('tenant-1');
      expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: payload.to }));
    });

    it('refuses payload tenant disagreement before any settings lookup or SMTP', async () => {
      const { access } = committedDeliveryFixture(createReportsServiceFixture().service);
      access.reportSettings = { getSettings: jest.fn(async () => authorized) };
      const transport = jest.spyOn(nodemailer, 'createTransport');

      await expect(access.createReportEmailAdapter(config).send({ ...payload, tenantId: 'tenant-2' }, context))
        .rejects.toMatchObject({ message: 'Report recipient authorization tenant mismatch', retryable: false });
      expect(access.reportSettings.getSettings).not.toHaveBeenCalled();
      expect(transport).not.toHaveBeenCalled();
    });

    it('rechecks still-authorized provider retries and retains the original destination', async () => {
      const { access } = committedDeliveryFixture(createReportsServiceFixture().service);
      access.reportSettings = { getSettings: jest.fn(async () => authorized) };
      const sendMail = jest.fn().mockRejectedValueOnce(new Error('temporary SMTP failure'))
        .mockResolvedValueOnce({ messageId: 'retry-accepted' });
      jest.spyOn(nodemailer, 'createTransport').mockReturnValue({ sendMail } as unknown as ReturnType<typeof nodemailer.createTransport>);
      const adapter = access.createReportEmailAdapter(config);

      await expect(adapter.send(payload, context)).rejects.toThrow('temporary SMTP failure');
      await expect(adapter.send(payload, context)).resolves.toEqual({ providerMessageId: 'retry-accepted' });
      expect(access.reportSettings.getSettings).toHaveBeenCalledTimes(2);
      expect(sendMail).toHaveBeenNthCalledWith(2, expect.objectContaining({ to: payload.to }));
    });

    it('refuses withdrawal between provider attempts before a second SMTP submission', async () => {
      const { access } = committedDeliveryFixture(createReportsServiceFixture().service);
      access.reportSettings = { getSettings: jest.fn().mockResolvedValueOnce(authorized)
        .mockResolvedValueOnce({ emails: ['replacement@example.com'], delivery: { email: { enabled: true } } }) };
      const sendMail = jest.fn().mockRejectedValueOnce(new Error('temporary SMTP failure'));
      jest.spyOn(nodemailer, 'createTransport').mockReturnValue({ sendMail } as unknown as ReturnType<typeof nodemailer.createTransport>);
      const adapter = access.createReportEmailAdapter(config);

      await expect(adapter.send(payload, context)).rejects.toThrow('temporary SMTP failure');
      await expect(adapter.send(payload, context)).rejects.toMatchObject({ retryable: false, message: 'Report recipient is no longer authorized' });
      expect(sendMail).toHaveBeenCalledTimes(1);
    });

    it('guards direct local attachment delivery with the same current authority', async () => {
      await withEnv({ NODE_ENV: 'test', SMTP_HOST: config.host, SMTP_USER: config.user,
        SMTP_PASS: config.pass, SMTP_FROM: config.from }, async () => {
        const { access } = committedDeliveryFixture(createReportsServiceFixture().service);
        access.reportSettings = { getSettings: jest.fn(async () => ({ emails: [], delivery: { email: { enabled: false } } })) };
        access.logger = testLogger();
        const transport = jest.spyOn(nodemailer, 'createTransport');

        await expect(access.sendAttachmentOnlyEmail('report.pdf', Buffer.from('%PDF-1.4'),
          'site-a', ['ops@example.com'], undefined, {tenantId: context.tenantId, reportRunId: context.sourceId})).rejects.toMatchObject({
          message: 'Report recipient is not assigned to the frozen report site', retryable: false,
        });
        expect(transport).not.toHaveBeenCalled();
      });
    });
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
          const { access: serviceAccess } = committedDeliveryFixture(service, "report-run-1", "Veyviz_Report_test.pdf");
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
            undefined,
            { tenantId: 'tenant-1', reportRunId: 'report-run-1' },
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
        const { access: serviceAccess } = committedDeliveryFixture(service, "RPT-1", "Veyviz_Report_RPT-1.pdf");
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
              tenantId: 'tenant-1',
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
        const { access: serviceAccess } = committedDeliveryFixture(service, "RPT-1", "Veyviz_Report_RPT-1.pdf");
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

  it('refuses an uncommitted generated PDF before durable SMTP enqueue', async () => {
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
        const {access: serviceAccess, row} = committedDeliveryFixture(service, 'RPT-tenant1-20260325T120000-000');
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

        // The reduced renderer returns bytes without a committed receipt. It must not send.
        delete row.artifact;
        serviceAccess.storage.isEnabled.mockReturnValue(false);
        await expect(service.run(WINDOW_MS, 'site-a', true, 'tenant-1', ['ops@example.com']))
          .resolves.toMatchObject({delivery:{email:{status:'failed',providerAcceptanceState:'rejected',jobs:[],retryable:false}}});

        expect(renderBrandedPdfSpy).toHaveBeenCalled();
        expect(storePdfSpy).toHaveBeenCalledWith(
          Buffer.from('%PDF-1.4'),
          'Veyviz_Report_RPT-tenant1.pdf',
          'tenant-1',
        );
        expect(deliveryOutbox.enqueueAndSend).not.toHaveBeenCalled();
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
        const { access: serviceAccess } = committedDeliveryFixture(service, "RPT tenant 1", "Veyviz_Report_test.pdf");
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
        const { access: serviceAccess } = committedDeliveryFixture(service, "report-run-1", "report.pdf");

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
          recipientSites: [{ email: 'ops@example.com', siteIds: ['tenant-one-site'] }],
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
      undefined,
      'configured',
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
          recipientSites: [{ email: 'ops@example.com', siteIds: ['tenant-one-site'] }],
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
      undefined,
      'configured',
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
          recipientSites: [{ email: 'ops@example.com', siteIds: ['site-a'] }],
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
            site: args[1] as string,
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
      withEnv({ REPORT_TENANT_CATALOG_JSON: JSON.stringify({ 'tenant-1': { siteScope: 'site-a' } }) }, fn);

    function schedulerAccess(service: unknown) {
      return service as {
        claimScheduledTick: (tenant: string, key: string, now: number, context?: ReportRunContext) => Promise<string | undefined>;
        buildExecutionContext: (input: { tenantId: string; site: string; windowMs: number; now: number;
          localeInput: { locale: string; timezone: string } }) => ReportRunContext;
        shouldRunScheduledReport: (tenant: string, settings: unknown, now: number) => { tickKey: string };
      };
    }

    async function leaveClaim(replica: ReturnType<typeof createReplicas>['replicas'][number], now = FIXED_NOW, tenantId = 'tenant-1', site = 'site-a') {
      const settings = { ...SCHEDULED_SETTINGS, schedule: { ...SCHEDULED_SETTINGS.schedule, cron: '0 * * * *' } };
      replica.access.reportSettings.getSettings.mockResolvedValue(settings);
      const owner = schedulerAccess(replica.service);
      const context = owner.buildExecutionContext({ tenantId, site, windowMs: 60 * 60 * 1000, now,
        localeInput: { locale: 'en', timezone: 'UTC' } });
      const { tickKey } = owner.shouldRunScheduledReport(tenantId, settings, now);
      await owner.claimScheduledTick(tenantId, tickKey, now, context);
      return { context, settings, tickKey };
    }

    it('recovers an expired hourly firing outside its due minute using its persisted interval', async () => {
      const { replicas, scheduledTicks } = createReplicas(2);
      const { context, settings } = await leaveClaim(replicas[0]);
      replicas[1].access.reportSettings.getSettings.mockResolvedValue(settings);
      jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW + 6 * 60 * 1000);
      await withEnv({ REPORT_WINDOW_MS: String(2 * 60 * 60 * 1000) }, () => withCatalog(() => replicas[1].service.runScheduled()));
      expect(replicas[1].runSpy).toHaveBeenCalledWith(60 * 60 * 1000, 'site-a', true, 'tenant-1', SCHEDULED_SETTINGS.emails,
        { locale: 'en', timezone: 'UTC' }, context, undefined, 'configured');
      expect(Array.from(scheduledTicks.docs.values())[0].completedAt).toBeInstanceOf(Date);
      expect(scheduledTicks.find).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-1', completedAt: { $exists: false } }));
    });

    it.each([true,false])('only recovers the original saved firing when its initial delivery failure is retryable=%s',async retryable=>{
      const {replicas,scheduledTicks} = createReplicas(2);
      const {context,settings} = await leaveClaim(replicas[0]);
      replicas[1].access.reportSettings.getSettings.mockResolvedValue(settings);
      replicas[1].runSpy.mockResolvedValueOnce({reportId:context.reportRunId,filename:'scheduled.pdf',link:null,
        window:{from:FIXED_FROM,to:FIXED_NOW},site:'site-a',delivery:{email:{retryable,jobs:[]}}} as never);
      jest.spyOn(Date,'now').mockReturnValue(FIXED_NOW+6*60*1000);
      await withCatalog(()=>replicas[1].service.runScheduled());
      const tick = Array.from(scheduledTicks.docs.values())[0];
      if(retryable){
        expect(tick.completedAt).toBeUndefined();expect(tick.lastError).toBe('scheduled_tick_delivery_unavailable');
        expect(tick.claimToken).toBeUndefined();
        await withCatalog(()=>replicas[1].service.runScheduled());
        expect(replicas[1].runSpy).toHaveBeenCalledTimes(2);
        expect(replicas[1].runSpy.mock.calls[1][6]).toEqual(context);
        expect(tick.completedAt).toBeInstanceOf(Date);
      }else{
        expect(tick.completedAt).toBeInstanceOf(Date);
        await withCatalog(()=>replicas[1].service.runScheduled());
        expect(replicas[1].runSpy).toHaveBeenCalledTimes(1);
      }
    });

    it('leaves an existing active hourly lease exclusive outside the firing minute', async () => {
      const { replicas, scheduledTicks } = createReplicas(2);
      const { settings } = await leaveClaim(replicas[0]);
      replicas[1].access.reportSettings.getSettings.mockResolvedValue(settings);
      jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW + 60 * 1000);
      await withCatalog(() => replicas[1].service.runScheduled());
      expect(replicas[1].runSpy).not.toHaveBeenCalled();
      expect(scheduledTicks.findOneAndUpdate).not.toHaveBeenCalled();
      expect(Array.from(scheduledTicks.docs.values())[0].completedAt).toBeUndefined();
    });

    it('replays generation before a missing completion receipt with the same natural delivery identity', async () => {
      const { replicas, scheduledTicks, deliveryJobs } = createReplicas(2);
      const { context, settings } = await leaveClaim(replicas[0]);
      await replicas[0].service.run(60 * 60 * 1000, 'site-a', true, 'tenant-1', settings.emails,
        { locale: 'en', timezone: 'UTC' }, context);
      replicas[1].access.reportSettings.getSettings.mockResolvedValue(settings);
      jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW + 6 * 60 * 1000);
      await withCatalog(() => replicas[1].service.runScheduled());
      expect(replicas[1].runSpy).toHaveBeenCalledTimes(1);
      expect(replicas[1].runSpy.mock.calls[0][6]).toEqual(context);
      expect(deliveryJobs.size).toBe(1);
      expect(Array.from(scheduledTicks.docs.values())[0].completedAt).toBeInstanceOf(Date);
    });

    it('recovers a legacy insert-only expiry only when its UTC minute reproduces the exact tick key', async () => {
      const { replicas, scheduledTicks } = createReplicas(2);
      const { context, settings } = await leaveClaim(replicas[0]);
      const tick = Array.from(scheduledTicks.docs.values())[0];
      delete tick.scheduledAt; delete tick.executionContext;
      replicas[1].access.reportSettings.getSettings.mockResolvedValue(settings);
      jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW + 6 * 60 * 1000);
      await withEnv({ REPORT_WINDOW_MS: String(60 * 60 * 1000) }, () => withCatalog(() => replicas[1].service.runScheduled()));
      expect(replicas[1].runSpy.mock.calls[0][6]).toEqual(context);
      expect(tick.completedAt).toBeInstanceOf(Date);
    });

    it('refuses ambiguous legacy provenance before reclaiming or generating and retains a reason', async () => {
      const { replicas, scheduledTicks } = createReplicas(2);
      const { settings } = await leaveClaim(replicas[0]);
      const tick = Array.from(scheduledTicks.docs.values())[0];
      delete tick.scheduledAt; delete tick.executionContext;
      tick.expiresAt = new Date(tick.expiresAt.getTime() + 2 * 60 * 1000);
      replicas[1].access.reportSettings.getSettings.mockResolvedValue(settings);
      jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW + 6 * 60 * 1000);
      await withCatalog(() => replicas[1].service.runScheduled());
      expect(replicas[1].runSpy).not.toHaveBeenCalled();
      expect(scheduledTicks.findOneAndUpdate).not.toHaveBeenCalled();
      expect(tick.lastError).toBe('scheduled_tick_schedule_withdrawn_or_mismatched');
      expect(tick.completedAt).toBeUndefined();
    });

    it.each(['schedule withdrawal', 'site scope change'])('refuses recovery after %s without generating old facts into a new scope', async reason => {
      const { replicas, scheduledTicks } = createReplicas(2);
      const { settings } = await leaveClaim(replicas[0]);
      replicas[1].access.reportSettings.getSettings.mockResolvedValue(reason === 'schedule withdrawal'
        ? { ...settings, schedule: { ...settings.schedule, enabled: false } } : settings);
      jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW + 6 * 60 * 1000);
      await withEnv({ REPORT_TENANT_CATALOG_JSON: JSON.stringify({ 'tenant-1': { siteScope: reason === 'site scope change' ? 'different-site' : 'site-a' } }) },
        () => replicas[1].service.runScheduled());
      const tick = Array.from(scheduledTicks.docs.values())[0];
      expect(replicas[1].runSpy).not.toHaveBeenCalled();
      expect(tick.lastError).toBe(reason === 'schedule withdrawal' ? 'scheduled_tick_schedule_withdrawn_or_mismatched' : 'scheduled_tick_scope_changed');
      expect(tick.completedAt).toBeUndefined();
    });

    it('keeps an existing due firing bound to its original site after a catalog change', async () => {
      const { replicas, scheduledTicks, deliveryJobs } = createReplicas(2);
      const { context, settings } = await leaveClaim(replicas[0], FIXED_NOW, 'tenant-1', 'site-a');
      const tick = Array.from(scheduledTicks.docs.values())[0];
      tick.claimExpiresAt = new Date(FIXED_NOW - 1);
      replicas[1].access.reportSettings.getSettings.mockResolvedValue({
        ...settings, delivery: { email: { ...settings.delivery.email,
          recipientSites: [{ email: 'ops@example.com', siteIds: ['site-a', 'site-b'] }],
        } },
      });
      jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW + 1000);

      await withEnv({ REPORT_TENANT_CATALOG_JSON: JSON.stringify({ 'tenant-1': { siteScope: 'site-b' } }) },
        () => replicas[1].service.runScheduled());
      expect(replicas[1].runSpy).not.toHaveBeenCalled();
      expect(deliveryJobs.size).toBe(0);
      expect(tick.executionContext).toEqual(context);
      expect(tick.lastError).toBe('scheduled_tick_scope_changed');
      expect(tick.completedAt).toBeUndefined();

      await withEnv({ REPORT_TENANT_CATALOG_JSON: JSON.stringify({ 'tenant-1': { siteScope: 'site-a' } }) },
        () => replicas[1].service.runScheduled());
      expect(replicas[1].runSpy).toHaveBeenCalledTimes(1);
      expect(replicas[1].runSpy).toHaveBeenCalledWith(60 * 60 * 1000, 'site-a', true, 'tenant-1', settings.emails,
        { locale: 'en', timezone: 'UTC' }, context, undefined, 'configured');
      expect(deliveryJobs.size).toBe(1);
      expect(tick.completedAt).toBeInstanceOf(Date);
    });

    it('bounds recovery to ten existing tenant ticks per pass and never catches up absent firings', async () => {
      const { replicas, scheduledTicks, deliveryJobs } = createReplicas(2);
      for (let hour = 0; hour < 14; hour += 1) await leaveClaim(replicas[0], FIXED_NOW - hour * 60 * 60 * 1000);
      await leaveClaim(replicas[0], FIXED_NOW, 'other-tenant');
      const { settings } = await leaveClaim(replicas[0]);
      replicas[1].access.reportSettings.getSettings.mockResolvedValue(settings);
      jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW + 6 * 60 * 1000);
      await withCatalog(() => replicas[1].service.runScheduled());
      expect(replicas[1].runSpy).toHaveBeenCalledTimes(10);
      await withCatalog(() => replicas[1].service.runScheduled());
      expect(replicas[1].runSpy).toHaveBeenCalledTimes(14);
      expect(deliveryJobs.size).toBe(14);
      expect(Array.from(scheduledTicks.docs.values()).filter(row => row.completedAt)).toHaveLength(14);
      expect(scheduledTicks.docs.get('other-tenant::0 * * * *|UTC|2026-03-25T12:00')?.completedAt).toBeUndefined();
      await withCatalog(() => replicas[1].service.runScheduled());
      expect(replicas[1].runSpy).toHaveBeenCalledTimes(14);
    });

    it('claims a fresh firing only for recipients assigned to its selected site', async () => {
      const { replicas: [{ service, access, runSpy }], scheduledTicks, deliveryJobs } = createReplicas(1);
      jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);
      const other = 'other@example.com';
      const base = SCHEDULED_SETTINGS;
      const otherAssignment = { email: other, siteIds: ['site-b'] };
      const settings = {
        ...base,
        emails: [...base.emails, other],
        delivery: { email: { ...base.delivery.email, recipientSites: [otherAssignment] } },
      };
      access.reportSettings.getSettings.mockResolvedValue(settings);
      await withCatalog(() => service.runScheduled());
      expect(scheduledTicks.findOneAndUpdate).not.toHaveBeenCalled();
      expect(runSpy).not.toHaveBeenCalled();
      expect(deliveryJobs.size).toBe(0);

      access.reportSettings.getSettings.mockResolvedValue({
        ...settings,
        delivery: { email: { ...settings.delivery.email,
          recipientSites: [...base.delivery.email.recipientSites, otherAssignment],
        } },
      });
      await withCatalog(() => service.runScheduled());
      expect(runSpy).toHaveBeenCalledTimes(1);
      expect(runSpy.mock.calls[0].slice(1, 5)).toEqual(['site-a', true, 'tenant-1', base.emails]);
      expect(deliveryJobs.size).toBe(1);
    });

    it('leaves an expired firing unclaimed when its site recipient was withdrawn', async () => {
      const { replicas, scheduledTicks, deliveryJobs } = createReplicas(2);
      const { settings } = await leaveClaim(replicas[0]);
      const receiver = replicas[1];
      receiver.access.reportSettings.getSettings.mockResolvedValue({
        ...settings,
        delivery: { email: { ...settings.delivery.email, recipientSites: [] } },
      });
      jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW + 6 * 60 * 1000);
      await withCatalog(() => receiver.service.runScheduled());

      expect(scheduledTicks.findOneAndUpdate).not.toHaveBeenCalled();
      expect(receiver.runSpy).not.toHaveBeenCalled();
      expect(deliveryJobs.size).toBe(0);
      const tick = Array.from(scheduledTicks.docs.values())[0];
      expect(tick.completedAt).toBeUndefined();
      expect(tick.lastError).toBe('scheduled_tick_recipients_unavailable');
    });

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
      expect(tick.scheduledAt).toEqual(new Date(FIXED_NOW));
      expect(tick.executionContext).toEqual(expect.objectContaining({ reportRunId: 'RPT-tenant1-20260325T120000-000', locale: 'en' }));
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
      scheduledTicks.create.mockRejectedValue(new Error('replica set unreachable'));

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
      email: { enabled: true, recipients: ['ops@example.com'], useConfiguredRecipients: true,
        recipientSites: [{ email: 'ops@example.com', siteIds: ['live-site', 'nine-site', 'deployed-site'] }] },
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
        const data = await service.buildTemplateData(WINDOW_MS, 'all', 'tenant-1');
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

    const data = await service.buildTemplateData(WINDOW_MS, 'all', 'tenant-1');

    expect(data.meta.siteName).toBe('Spaced Mall');
  });
});


describe('frozen report presentation scope', () => {
  it.each([['site-a', 'site-a'], ['all', 'Tenant Brand']])('labels %s without substituting tenant branding for a selected site', async (site, expectedSiteName) => {
    await withEnv({REPORT_TENANT_CATALOG_JSON: JSON.stringify({'tenant-1': {siteName: 'Tenant Brand', siteLocation: 'Brand Location', preparedFor: 'Tenant Operations'}}), REPORT_SITE_NAME: 'Conflicting Global Brand'}, async () => {
      const {service} = createReportsServiceFixture();
      const context: ReportRunContext = {tenantId: 'tenant-1', site, reportRunId: 'presentation-' + site, locale: 'en', timezone: 'America/New_York', from: '2026-10-03T07:23:00.000Z', to: '2026-10-03T08:23:00.000Z', generatedAt: '2026-10-03T08:23:00.000Z'};
      const data = await service.buildTemplateData(3600000, site, 'tenant-1', {locale: 'en', timezone: 'UTC'}, context);
      expect(data.meta).toMatchObject({siteName: expectedSiteName, siteLocation: site === 'all' ? 'Brand Location' : undefined, preparedFor: site === 'all' ? 'Tenant Operations' : 'Site stakeholders', window: '03:23 - 04:23 (America/New_York)', dateFrom: context.from, dateTo: context.to, generatedAt: context.generatedAt});
      expect(data.meta.runContext).toEqual(context);
    });
  });
});

describe('owner transport and presentation regressions', () => {
  it.each([
    ['topology', 'tcp://10.53.8.6:7001', 7001], ['topology', ' 7100 ', 7100],
    ['analytics', 'tcp://10.53.8.7:7001', 7001], ['analytics', '7100', 7100],
    ['alerts', 'tcp://10.53.8.8:7001', 7001], ['alerts', '7100', 7100],
  ] as const)('uses a valid %s owner port for %s', async (owner, input, expectedPort) => {
    await withEnv({ [`${owner.toUpperCase()}_SERVICE_PORT`]: input }, async () => {
      const fixture = createReportsServiceFixture({ enableOwnerReads: true });
      const service = fixture.service as any;
      service.analyticsFactsClient = undefined;
      service.alertsFactsClient = undefined;
      const tls = { minVersion: 'TLSv1.2', rejectUnauthorized: true, servername: `${owner}-service` };
      const tlsSpy = jest.spyOn(service, 'internalTlsOptions').mockReturnValue(tls);
      const client = { send: owner === 'alerts' ? fixture.incidentFactsSend : jest.fn(() => of({ ok: true })), close: jest.fn() };
      const create = jest.spyOn(ClientProxyFactory, 'create').mockReturnValue(client as any);
      try {
        if (owner === 'topology') await service.readSiteOwner('topology', 'sites.list', { tenantId: 'tenant-1' });
        else if (owner === 'analytics') service.analyticsOwnerClient();
        else await service.readIncidentFactsSource('tenant-1', 'site-a', ['cam-1'], FIXED_FROM, FIXED_NOW, 'UTC', 'legacy');
        expect(create).toHaveBeenCalledWith(expect.objectContaining({ options: {
          host: `${owner}-service`, port: expectedPort, tlsOptions: tls,
        } }));
        expect(tlsSpy).toHaveBeenCalledWith(`${owner}-service`, [`${owner.toUpperCase()}_SERVICE_TLS_ENABLED`]);
      } finally { create.mockRestore(); tlsSpy.mockRestore(); }
    });
  });

  it('uses the validated site name without importing unbound location or recipient branding', async () => {
    await withEnv({ REPORT_TENANT_CATALOG_JSON: JSON.stringify({ 'tenant-1': {
      siteName: 'Tenant Brand', siteLocation: 'Unbound City', preparedFor: 'Unbound Operations',
    } }) }, async () => {
      const { service } = createReportsServiceFixture();
      const access = service as any;
      access.resolveAuthoritativeCameras = Object.getPrototypeOf(service).resolveAuthoritativeCameras.bind(service);
      access.readSiteOwner = jest.fn(async (_owner: string, command: string) => command === 'sites.list'
        ? { data: [{ id: 'site-a', tenantId: 'tenant-1', name: '  Community A1  ' }] }
        : command === 'cameras.list'
          ? { data: [{ id: 'canonical-1', cameraId: 'cam-1', siteId: 'site-a', tenantId: 'tenant-1' }], meta: { page: 1, limit: 200 } }
          : undefined);
      const data = await service.buildTemplateData(WINDOW_MS, 'site-a', 'tenant-1');
      expect(data.meta).toMatchObject({ siteName: '  Community A1  ', siteLocation: undefined, preparedFor: 'Site stakeholders' });
      expect(data.meta.runContext?.site).toBe('site-a');
      expect(data.siteFacts?.scope.cameraIds).toEqual(['canonical-1']);
      expect(access.readSiteOwner.mock.calls.filter((call: unknown[]) => call[1] === 'sites.list')).toHaveLength(1);
    });
  });

  it('does not turn unavailable authoritative camera scope into a zero configured camera count', async () => {
    const { service } = createReportsServiceFixture();
    (service as any).resolveAuthoritativeCameras = jest.fn(async () => { throw new Error('owner unreachable'); });
    const data = await service.buildTemplateData(WINDOW_MS, 'site-a', 'tenant-1');
    expect(data.kpis.cameraTotal).toBeUndefined();
    expect(data.kpis.cameraOffline).toBeUndefined();
    expect(data.kpis.cameraHealth).toBeUndefined();
    expect(data.evidence?.claims.find(claim => claim.id === 'C-001')).toMatchObject({
      status: 'unavailable', text: expect.stringContaining('no offline camera count is established'),
    });
  });
});


describe('current report generation camera intersection', () => {
  it.each(['all', 'site-a'])('distinguishes a genuinely empty selection from denied cameras for %s', async site => {
    const { service } = createReportsServiceFixture();
    const owner = service as any;
    owner.resolveAuthoritativeCameras = Object.getPrototypeOf(service).resolveAuthoritativeCameras.bind(owner);
    const camera = { id: 'registry-a', cameraId: 'local-a', siteId: 'site-a', tenantId: 'tenant-1' };
    const sites = [{ id: 'site-a', tenantId: 'tenant-1', status: 'active' }];
    let cameras: typeof camera[] = [];
    owner.readSiteOwner = jest.fn(async (_owner: string, command: string) => command === 'sites.list'
      ? { data: sites }
      : { data: cameras, meta: { page: 1, limit: 200 } });
    const authority = { tenantId: 'tenant-1', principalId: 'viewer', allowedCameraIds: [], tenantWideAuthority: true };

    await expect(service.resolveSummaryCameraAuthority(site, 'tenant-1', authority)).resolves.toMatchObject({ keys: new Map() });
    cameras = [camera];
    await expect(service.resolveSummaryCameraAuthority(site, 'tenant-1', authority)).rejects.toThrow('No current authorized report cameras');
    cameras = [{ ...camera, tenantId: 'foreign' }];
    await expect(service.resolveSummaryCameraAuthority(site, 'tenant-1', authority)).rejects.toThrow('Report camera authority is unavailable');
  });

  it.each(['site-a','all'])('intersects same-site and all-site registry aliases for %s', async site => {
    const fixture = createReportsServiceFixture();
    const owner = fixture.service as any;
    owner.resolveAuthoritativeCameras = Object.getPrototypeOf(fixture.service).resolveAuthoritativeCameras.bind(owner);
    owner.readSiteOwner = jest.fn(async (_owner:string, command:string) => command === 'sites.list'
      ? {data:[{id:'site-a',tenantId:'tenant-1',status:'active'}]}
      : {data:[{id:'registry-a',cameraId:'local-a',siteId:'site-a',tenantId:'tenant-1',agentId:'agent-a'},
        {id:'registry-b',cameraId:'local-b',siteId:'site-a',tenantId:'tenant-1',agentId:'agent-a'}],meta:{page:1,limit:200}});
    const authority = {tenantId:'tenant-1',principalId:'viewer',allowedCameraIds:['registry-a'],tenantWideAuthority:false};
    const inventory = await owner.resolveAuthoritativeCameras(site,'tenant-1',authority);
    expect([...inventory.keys.keys()]).toEqual(['registry-a']);
    expect([...inventory.aliases.keys()].sort()).toEqual(['local-a','registry-a']);
    expect([...inventory.cameras.keys()]).toEqual(['registry-a']);
    await expect(owner.resolveAuthoritativeCameras(site,'tenant-1',{...authority,tenantId:'foreign'})).rejects.toThrow();
    await expect(owner.resolveAuthoritativeCameras(site,'tenant-1',{...authority,allowedCameraIds:['unknown']})).rejects.toThrow('No current authorized report cameras');
  });
});


describe('cold background incident owner reader', () => {
  it('initializes its own Alerts transport before the first interactive report', async () => {
    const fixture=createReportsServiceFixture(); const owner=fixture.service as any;
    owner.alertsFactsClient=undefined;
    const client={send:jest.fn(()=>of({throughRevision:7})),close:jest.fn()};
    const create=jest.spyOn(ClientProxyFactory,'create').mockReturnValue(client as never);
    const priorCa=process.env.INTERNAL_SERVICE_CA_CERT_FILE;
    const directory=mkdtempSync(join(tmpdir(),'reports-background-reader-'));
    const ca=join(directory,'fixture-ca.pem'); writeFileSync(ca,'fixture CA transport metadata');
    process.env.INTERNAL_SERVICE_CA_CERT_FILE=ca;
    try {
      const reader=fixture.service.incidentProjectionReader();
      await expect(reader.readPage({tenantId:'tenant-a',afterRevision:0,limit:250})).resolves.toEqual({throughRevision:7});
      expect(create).toHaveBeenCalledTimes(1);
      expect(create).toHaveBeenCalledWith(expect.objectContaining({options:expect.objectContaining({
        tlsOptions:expect.objectContaining({rejectUnauthorized:true,minVersion:'TLSv1.2',ca:[Buffer.from('fixture CA transport metadata')]})})}));
      expect(client.send).toHaveBeenCalledWith({cmd:'alerts.incidents.changes.page.v2'},expect.objectContaining({tenantId:'tenant-a'}));
    } finally {
      create.mockRestore();
      if(priorCa===undefined)delete process.env.INTERNAL_SERVICE_CA_CERT_FILE;else process.env.INTERNAL_SERVICE_CA_CERT_FILE=priorCa;
      rmSync(directory,{recursive:true,force:true});
    }
  });
  it('reuses a cold Alerts summary client across calls and the later projection reader', async () => {
    const fixture=createReportsServiceFixture({enableOwnerReads:true}); const service=fixture.service as any;
    service.alertsFactsClient=undefined;
    const client={send:jest.fn(()=>of({ok:true})),close:jest.fn()};
    const tls=jest.spyOn(service,'internalTlsOptions').mockReturnValue({rejectUnauthorized:true,minVersion:'TLSv1.2'});
    const create=jest.spyOn(ClientProxyFactory,'create').mockReturnValue(client as never);
    try {
      await service.readSiteOwner('alerts','reports.notification-deliveries.summary',{tenantId:'tenant-a'});
      await service.readSiteOwner('alerts','reports.notification-deliveries.summary',{tenantId:'tenant-a'});
      await fixture.service.incidentProjectionReader().readPage({tenantId:'tenant-a',afterRevision:0,limit:250});
      expect(create).toHaveBeenCalledTimes(1); expect(client.send).toHaveBeenCalledTimes(3);
      expect(service.alertsFactsClient).toBe(client);
      fixture.service.onModuleDestroy(); expect(client.close).toHaveBeenCalledTimes(1);
    } finally {create.mockRestore();tls.mockRestore();}
  });

});
