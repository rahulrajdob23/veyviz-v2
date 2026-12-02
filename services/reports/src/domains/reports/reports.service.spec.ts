import { ReportsDomainService } from './reports.service';
import type { ReportSettingsService } from '../../services/report-settings.service';
import type { ReportsService } from '../../services/reports.service';
import type { DeliveryOutboxService } from '../../services/delivery-outbox.service';
import { createReportsServiceFixture, FIXED_NOW } from '../../services/__fixtures__/reports-service.fixture';

const generationScope = (tenantId: string) => ({ tenantId, principalId: 'test-operator',
  allowedCameraIds: ['cam-a-1', 'cam-b-1'], tenantWideAuthority: true });
const configuredCameraAuthority = { keys: new Map([['cam-a-1', ['cam-a-1']]]) };

function createService(reportSettings: object, reports: object, deliveryOutbox: object = {}) {
  return new ReportsDomainService(
    reportSettings as unknown as ReportSettingsService,
    reports as unknown as ReportsService,
    deliveryOutbox as unknown as DeliveryOutboxService,
  );
}

describe('ReportsDomainService', () => {
  it('queues only authenticated owner scope and returns no authority metadata', async () => {
    const oldToken = process.env.INTERNAL_SERVICE_TOKEN, oldFlag = process.env.REPORTS_FIXED_WATERMARK_REPORTS_ENABLED;
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token'; process.env.REPORTS_FIXED_WATERMARK_REPORTS_ENABLED = 'true';
    try {
      const reports = { resolveGenerationCameras: jest.fn(async () => ({ cameraIds: ['camera-a'],
        cameraAliases: [{ registryId: 'camera-a', aliases: ['camera-a', 'local-a'] }] })) };
      const requests = { enqueueInteractive: jest.fn(async (request: any) => ({ row: { reportRunId: request.reportRunId, state: 'waiting' }, created: true })) };
      const service = new ReportsDomainService({} as never, reports as never, {} as never, requests as never, {} as never);
      const authority = { tenantId: 'tenant-a', principalId: 'user-a', allowedCameraIds: ['camera-a'], tenantWideAuthority: false };
      const result = await service.templateData({ tenantId: 'tenant-a', internalToken: 'test-token', generationScope: authority,
        generationRequest: { operation: 'queue', input: { idempotencyKey: 'same-key-1', site: 'site-a',
          from: '2026-01-01T00:00:00.000Z', to: '2026-01-01T01:00:00.000Z', timezone: 'UTC', targetRevision: 7 } } });
      expect(result).toEqual({ reportRunId: expect.any(String), state: 'waiting' });
      expect(requests.enqueueInteractive).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-a', actorId: 'user-a',
        targetRevision: 7, scope: expect.objectContaining({ cameraIds: ['camera-a'], tenantWideAuthority: false }) }));
      expect(JSON.stringify(result)).not.toContain('local-a');
    } finally {
      if (oldToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = oldToken;
      if (oldFlag === undefined) delete process.env.REPORTS_FIXED_WATERMARK_REPORTS_ENABLED; else process.env.REPORTS_FIXED_WATERMARK_REPORTS_ENABLED = oldFlag;
    }
  });

  it('does not reattach a captured request when its camera alias authority changed', async () => {
    const oldToken = process.env.INTERNAL_SERVICE_TOKEN, oldFlag = process.env.REPORTS_FIXED_WATERMARK_REPORTS_ENABLED;
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token'; process.env.REPORTS_FIXED_WATERMARK_REPORTS_ENABLED = 'true';
    try {
      const request = { tenantId: 'tenant-a', reportRunId: 'run-a', actorId: 'user-a',
        scope: { siteId: 'site-a', cameraIds: ['camera-a'], cameraAliases: [{ registryId: 'camera-a', aliases: ['camera-a', 'old-local'] }],
          tenantWideAuthority: false, from: 0, to: 1000, timezone: 'UTC' }, targetRevision: 1,
        locale: 'en', generatedAt: '2026-01-01T00:00:00.000Z', deadlineAt: '2026-01-01T00:05:00.000Z' };
      const requests = { read: jest.fn(async () => ({ reportRunId: 'run-a', state: 'captured', request })), claimCapturedForActor: jest.fn() };
      const reports = { resolveGenerationCameras: jest.fn(async () => ({ cameraIds: ['camera-a'],
        cameraAliases: [{ registryId: 'camera-a', aliases: ['camera-a', 'new-local'] }] })) };
      const service = new ReportsDomainService({} as never, reports as never, {} as never, requests as never, {} as never);
      await expect(service.templateData({ tenantId: 'tenant-a', internalToken: 'test-token',
        generationScope: { tenantId: 'tenant-a', principalId: 'user-a', allowedCameraIds: ['camera-a'], tenantWideAuthority: false },
        generationRequest: { operation: 'read', reportRunId: 'run-a' } })).rejects.toThrow('no longer authorized');
      expect(requests.claimCapturedForActor).not.toHaveBeenCalled();
    } finally {
      if (oldToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = oldToken;
      if (oldFlag === undefined) delete process.env.REPORTS_FIXED_WATERMARK_REPORTS_ENABLED; else process.env.REPORTS_FIXED_WATERMARK_REPORTS_ENABLED = oldFlag;
    }
  });

  it('fails closed when the fixed-watermark feature is disabled', async () => {
    const oldToken = process.env.INTERNAL_SERVICE_TOKEN, oldFlag = process.env.REPORTS_FIXED_WATERMARK_REPORTS_ENABLED;
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token'; delete process.env.REPORTS_FIXED_WATERMARK_REPORTS_ENABLED;
    try {
      const service = new ReportsDomainService({} as never, {} as never, {} as never, {} as never, {} as never);
      await expect(service.templateData({ tenantId: 'tenant-a', internalToken: 'test-token',
        generationScope: { tenantId: 'tenant-a', principalId: 'user-a', allowedCameraIds: ['camera-a'], tenantWideAuthority: false },
        generationRequest: { operation: 'read', reportRunId: 'run-a' } })).rejects.toThrow('Fixed-watermark reports are unavailable');
    } finally {
      if (oldToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = oldToken;
      if (oldFlag === undefined) delete process.env.REPORTS_FIXED_WATERMARK_REPORTS_ENABLED; else process.env.REPORTS_FIXED_WATERMARK_REPORTS_ENABLED = oldFlag;
    }
  });

  it('validates explicit assignments with actual owner authority before saving and retains emails-only semantics', async () => {
    const reportSettings = { setSettings: jest.fn(async (_tenant: string, value: unknown) => value) };
    const reports = { validateReportRecipientSites: jest.fn(async () => undefined) };
    const service = createService(reportSettings, reports);
    const input = { internalToken: 'test-token', tenantId: 'tenant-1', emails: ['ops@example.com'],
      delivery: { email: { recipientSites: [{ email: ' Ops@Example.com ', siteIds: ['site-b', 'site-a', 'site-a'] }] } } };
    await service.reportSettingsSet(input);
    expect(reports.validateReportRecipientSites).toHaveBeenCalledWith('tenant-1', [
      { email: 'ops@example.com', siteIds: ['site-a', 'site-b'] },
    ]);
    expect(reports.validateReportRecipientSites.mock.invocationCallOrder[0]).toBeLessThan(
      reportSettings.setSettings.mock.invocationCallOrder[0]);
    reports.validateReportRecipientSites.mockRejectedValueOnce(new Error('Site inventory unavailable'));
    await expect(service.reportSettingsSet(input)).rejects.toThrow('Site inventory unavailable');
    expect(reportSettings.setSettings).toHaveBeenCalledTimes(1);
    await service.reportSettingsSet({ internalToken: 'test-token', tenantId: 'tenant-1', emails: ['ops@example.com'] });
    expect(reports.validateReportRecipientSites).toHaveBeenCalledTimes(2);
    expect(reportSettings.setSettings.mock.calls[1][1]).not.toHaveProperty('delivery.email.recipientSites');
  });

  it('retains explicit versus configured recipient selection through the owner run', async () => {
    const reports = { run: jest.fn(async (..._args: Parameters<ReportsService['run']>) => ({ok: true})) };
    const service = createService({getEmails: jest.fn(async () => ['ops@example.com'])}, reports);
    const input = {internalToken: 'test-token', tenantId: 'tenant-1', site: 'site-a', email: true, generationScope: generationScope('tenant-1')};
    await service.run(input);
    expect(reports.run.mock.calls[0]).toHaveLength(10);
    expect(reports.run.mock.calls[0][9]).toEqual(generationScope('tenant-1'));
    expect(reports.run.mock.calls[0][8]).toBe('configured');
    await service.run({...input, recipients: ['ops@example.com'], delivery: {email: {recipients: []}}});
    expect(reports.run.mock.calls[1][8]).toBe('explicit');
  });
  const originalToken = process.env.INTERNAL_SERVICE_TOKEN;
  const originalIncidentSource = process.env.REPORTS_INCIDENT_SOURCE_MODE;

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    // These historical preview fixtures supply the legacy incident source explicitly.
    process.env.REPORTS_INCIDENT_SOURCE_MODE = 'legacy';
  });

  afterEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = originalToken;
    if (originalIncidentSource === undefined) delete process.env.REPORTS_INCIDENT_SOURCE_MODE;
    else process.env.REPORTS_INCIDENT_SOURCE_MODE = originalIncidentSource;
    jest.restoreAllMocks();
  });

  it.each([undefined, 'all', 'owned-site', 'foreign-site'])(
    'keeps manual report scope tenant-bound and independent of the scheduler site (%s)',
    async (site) => {
      const previousSite = process.env.REPORT_SITE;
      process.env.REPORT_SITE = 'another-tenants-scheduled-site';
      try {
        const reports = {
          resolveSummaryCameraAuthority: jest.fn(async () => configuredCameraAuthority),
          buildTemplateData: jest.fn(async (..._args: unknown[]) => ({
            meta: {}, summary: { status: 'ready', text: 'summary' },
          })),
          renderTemplateHtml: jest.fn(() => '<html>report</html>'),
          buildTemplateHtml: jest.fn(async (..._args: unknown[]) => '<html>report</html>'),
          run: jest.fn(async (..._args: unknown[]) => ({ ok: true })),
        };
        const service = createService({}, reports);
        const request = { internalToken: 'test-token', tenantId: 'realmtesting', generationScope: generationScope('realmtesting'),
          windowMs: 60_000, email: false, ...(site === undefined ? {} : { site }) };
        const expectedSite = site ?? 'all';
        await service.summary(request);
        await service.templateData(request);
        await service.templateHtml(request);
        await service.run(request);
        const expectedContext = expect.objectContaining({ tenantId: 'realmtesting', site: expectedSite });
        expect(reports.buildTemplateData).toHaveBeenNthCalledWith(1, 60_000, expectedSite, 'realmtesting', request,
          expectedContext, configuredCameraAuthority, undefined, generationScope('realmtesting'));
        expect(reports.buildTemplateData).toHaveBeenNthCalledWith(2, 60_000, expectedSite, 'realmtesting', request,
          expectedContext, undefined, undefined, generationScope('realmtesting'), undefined, true);
        expect(reports.buildTemplateHtml).toHaveBeenCalledWith(60_000, expectedSite, 'realmtesting', request,
          expect.objectContaining({ tenantId: 'realmtesting', site: expectedSite }), generationScope('realmtesting'), true);
        expect(reports.run).toHaveBeenCalledWith(60_000, expectedSite, false, 'realmtesting', undefined, request,
          expect.objectContaining({ tenantId: 'realmtesting', site: expectedSite }),
          expect.objectContaining({ tenantId: 'realmtesting', source: 'authenticated-tenant-context' }), 'configured', generationScope('realmtesting'));
      } finally {
        if (previousSite === undefined) delete process.env.REPORT_SITE;
        else process.env.REPORT_SITE = previousSite;
      }
    },
  );

  it.each(['summary', 'templateData', 'templateHtml', 'run'] as const)(
    '%s refuses missing, foreign and empty camera authority before owner work', async method => {
      const reports = { buildTemplateData: jest.fn(), buildTemplateHtml: jest.fn(), run: jest.fn() };
      const service = createService({}, reports);
      const base = { internalToken: 'test-token', tenantId: 'tenant-1', site: 'site-a', email: false };
      await expect(service[method](base)).rejects.toThrow();
      await expect(service[method]({ ...base, generationScope: generationScope('foreign-tenant') })).rejects.toThrow('camera authority');
      await expect(service[method]({ ...base, generationScope: {
        ...generationScope('tenant-1'), allowedCameraIds: [], tenantWideAuthority: method !== 'summary',
      } })).rejects.toThrow('camera authority');
      expect(reports.buildTemplateData).not.toHaveBeenCalled();
      expect(reports.buildTemplateHtml).not.toHaveBeenCalled();
      expect(reports.run).not.toHaveBeenCalled();
    },
  );

  it.each(['all', 'site-a'])('returns localized no-camera summary without deriving report facts for %s', async site => {
    const reports = {
      resolveSummaryCameraAuthority: jest.fn(async () => ({ keys: new Map(), siteStatus: 'active' })),
      buildTemplateData: jest.fn(),
    };
    const authority = { ...generationScope('tenant-1'), allowedCameraIds: [] };
    const request = { internalToken: 'test-token', tenantId: 'tenant-1', site, windowMs: 60_000,
      generationScope: authority };
    const service = createService({}, reports);
    const result = await service.summary(request);
    expect(result.site).toBe(site);
    expect(result.window.to - result.window.from).toBe(60_000);
    expect(result.display).toMatchObject({ status: 'No camera data', direction: 'ltr' });
    await expect(service.summary({ ...request, locale: 'ar' })).resolves.toMatchObject({
      display: { status: 'لا تتوفر بيانات كاميرات', locale: 'ar', direction: 'rtl' },
    });
    expect(reports.resolveSummaryCameraAuthority).toHaveBeenCalledWith(site, 'tenant-1', authority);

    reports.resolveSummaryCameraAuthority.mockResolvedValueOnce({ keys: new Map(), siteStatus: 'archived' });
    await expect(service.summary(request)).rejects.toThrow('Archived sites');
    reports.resolveSummaryCameraAuthority.mockRejectedValueOnce(new Error('Topology unavailable'));
    await expect(service.summary(request)).rejects.toThrow('Topology unavailable');
    expect(reports.buildTemplateData).not.toHaveBeenCalled();
  });

  it('artifact access requires authenticated internal scope and never accepts a caller site/storage key', async () => {
    const reports = {readArtifact: jest.fn().mockResolvedValue({reportId: 'run-a'}),
      artifactHistory: jest.fn().mockResolvedValue({data: []})};
    const service = createService({}, reports);
    const input = {internalToken: 'test-token', tenantId: 'tenant-a', reportRunId: 'run-a',
      allowedCameraIds: ['registry-a'], includeBytes: false};
    await expect(service.artifactRead(input)).resolves.toEqual({reportId: 'run-a'});
    expect(reports.readArtifact).toHaveBeenCalledWith('tenant-a', 'run-a', ['registry-a'], false);
    expect(() => service.artifactRead({...input, internalToken: 'wrong'})).toThrow();
    expect(() => service.artifactRead({...input, site: 'site-a'})).toThrow();
    expect(() => service.artifactRead({...input, objectKey: 'private'})).toThrow();
    expect(() => service.artifactRead({...input, allowedCameraIds: undefined})).toThrow();
    await service.artifactHistory({internalToken: 'test-token', tenantId: 'tenant-a', allowedCameraIds: []});
    expect(reports.artifactHistory).toHaveBeenCalledWith('tenant-a', [], undefined);
    expect(reports.readArtifact).toHaveBeenCalledTimes(1);
  });

  it('R01 returns preview data and HTML from one frozen run despite a later owner read', async () => {
    const fixture = createReportsServiceFixture();
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);
    const service = createService({}, fixture.service);
    const preview = await service.templateData({
      internalToken: 'test-token', tenantId: 'tenant-1', site: 'site-a', windowMs: 3_600_000, generationScope: generationScope('tenant-1'),
    });
    expect(preview).toHaveProperty('html');
    if (!('data' in preview) || !preview.data) throw new Error('Expected prepared report data');
    expect((preview as { html?: string }).html).toContain(preview.data.meta.reportId);
    expect(fixture.operatorFactsSend.mock.calls.map(([pattern]) => pattern.cmd).sort())
      .toEqual(['analytics.dashboard.site.history', 'analytics.operator_facts.current']);
    expect(fixture.cameraStatusRead).toHaveBeenCalledTimes(1);
    expect(fixture.reportSnapshots.freeze).toHaveBeenCalledTimes(1);
  });

  it('uses the scoped incident cache for a standalone preview and preserves generation facts', async () => {
    const oldReadMode = process.env.REPORTS_INCIDENT_READ_MODE;
    process.env.REPORTS_INCIDENT_READ_MODE = 'cached-preview';
    process.env.REPORTS_INCIDENT_SOURCE_MODE = 'owner';
    try {
      const fixture = createReportsServiceFixture();
      jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);
      const { incidentProjection } = fixture;
      const readFixtureFacts = incidentProjection.readFacts.getMockImplementation()!;
      const readCachedFacts = jest.fn(async (...args: Parameters<typeof readFixtureFacts>) => {
        const facts = await readFixtureFacts(...args);
        facts.completeness = 'partial';
        facts.reportSnapshot.completeness = 'partial';
        return facts;
      }).mockRejectedValueOnce(new Error('missing projection'));
      const requestRefresh = jest.fn(async () => undefined);
      Object.assign(incidentProjection, { requestRefresh, readCachedFacts });
      const prepareGeneration = jest.fn((...args: Parameters<ReportsService['run']>) =>
        fixture.service.buildTemplateData(args[0], args[1], args[3], args[5], args[6], undefined, undefined, args[9]),
      );
      const service = createService({}, {
        buildTemplateData: fixture.service.buildTemplateData.bind(fixture.service),
        buildBrowserSummaryTemplateData: fixture.service.buildBrowserSummaryTemplateData.bind(fixture.service),
        renderTemplateHtml: fixture.service.renderTemplateHtml.bind(fixture.service),
        run: async (...args: Parameters<ReportsService['run']>) => ({
          reportId: (await prepareGeneration(...args)).meta.reportId,
        }),
      });
      const request = { internalToken: 'test-token', tenantId: 'tenant-1',
        site: 'site-a', windowMs: 3_600_000, timezone: 'UTC', generationScope: generationScope('tenant-1') };
      const prepare = () => service.templateData(request);

      await expect(prepare()).rejects.toMatchObject({ error: { statusCode: 503, code: 'REPORT_PREVIEW_HISTORY_UNAVAILABLE' } });
      expect(fixture.reportSnapshots.freeze).not.toHaveBeenCalled();
      const preview = await prepare();
      expect(preview).toMatchObject({ data: { incidentFacts: { completeness: 'partial' } }, html: expect.any(String) });
      expect(requestRefresh).toHaveBeenCalledTimes(2);
      expect(requestRefresh).toHaveBeenCalledWith('tenant-1');
      expect(readCachedFacts).toHaveBeenCalledTimes(2);
      expect(incidentProjection.readFacts).not.toHaveBeenCalled();
      expect(fixture.reportSnapshots.freeze).toHaveBeenCalledTimes(1);

      const keyed = { ...request, idempotencyKey: 'prepare-to-generate', email: false };
      const assisted = await service.templateData({ ...keyed, browserSummary: { phase: 'prepare' } });
      expect(assisted).toMatchObject({ data: { incidentFacts: { completeness: 'complete' } } });
      if (!('data' in assisted) || !assisted.data) throw new Error('Expected a prepared report');
      expect(incidentProjection.readFacts).toHaveBeenCalledTimes(1);
      expect(fixture.reportSnapshots.freeze).toHaveBeenCalledTimes(2);
      const [savedTenant, savedId, , saved] = fixture.reportSnapshots.freeze.mock.calls[1];
      expect([savedTenant, savedId]).toEqual([request.tenantId, assisted.data.meta.reportId]);
      expect(saved.template.incidentFacts.completeness).toBe('complete');
      expect(preview).not.toMatchObject({ data: { meta: { reportId: savedId } } });

      const generated = await service.run(keyed);
      expect(generated.reportId).toBe(savedId);
      expect(prepareGeneration).toHaveBeenCalledTimes(1);
      await expect(prepareGeneration.mock.results[0].value).resolves.toMatchObject({
        incidentFacts: saved.template.incidentFacts,
      });
      expect(incidentProjection.readFacts).toHaveBeenCalledTimes(1);
      expect(readCachedFacts).toHaveBeenCalledTimes(2);
      expect(fixture.reportSnapshots.freeze).toHaveBeenCalledTimes(2);
    } finally {
      if (oldReadMode === undefined) delete process.env.REPORTS_INCIDENT_READ_MODE;
      else process.env.REPORTS_INCIDENT_READ_MODE = oldReadMode;
    }
  });

  it('R02 reuses the frozen relative window after a delayed identical retry and rejects a changed scope', async () => {
    const fixture = createReportsServiceFixture();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);
    const reports = {
      resolveSummaryCameraAuthority: fixture.service.resolveSummaryCameraAuthority.bind(fixture.service),
      buildTemplateData: fixture.service.buildTemplateData.bind(fixture.service),
      renderTemplateHtml: fixture.service.renderTemplateHtml.bind(fixture.service),
      run: (...args: Parameters<ReportsService['run']>) => fixture.service.buildTemplateData(
        args[0], args[1], args[3], args[5], args[6], undefined, undefined, args[9],
      ),
    };
    const service = createService({}, reports);
    const request = {
      internalToken: 'test-token', tenantId: 'tenant-1', site: 'site-a', windowMs: 3_600_000, generationScope: generationScope('tenant-1'),
      idempotencyKey: 'delayed-retry-42', email: false, timezone: 'UTC', locale: 'en',
    };
    const preview = await service.templateData(request);
    if (!('data' in preview) || !preview.data) throw new Error('Expected prepared report data');
    const first = await service.run(request);
    expect(first).toEqual(preview.data);
    clock.mockReturnValue(FIXED_NOW + 30_000);
    expect(await service.run(request)).toEqual(first);
    const summary = await service.summary(request);
    expect(summary.window).toEqual({
      from: Date.parse(preview.data.meta.runContext!.from!), to: Date.parse(preview.data.meta.runContext!.to!),
    });
    await expect(service.run({ ...request, site: 'site-b' })).rejects.toThrow('different report scope');
    await expect(service.run({ ...request, windowMs: 60_000 })).rejects.toThrow('different report scope');
    await expect(service.run({ ...request, locale: 'ar' })).rejects.toThrow('different report scope');
    await expect(service.run({ ...request, timezone: 'Asia/Kolkata' })).rejects.toThrow('different report scope');
    expect(fixture.reportSnapshots.freeze).toHaveBeenCalledTimes(1);
  });

  it('returns Arabic display text from localized template data', async () => {
    const reportSettings = {
      getEmails: jest.fn(),
      setEmails: jest.fn(),
    };
    const reports = {
      resolveSummaryCameraAuthority: jest.fn(async () => configuredCameraAuthority),
      aggregate: jest.fn(async () => ({ alerts: [], occupancy: [], uptime: [] })),
      buildTemplateData: jest.fn(async () => ({
        meta: {},
        summary: {
          status: 'لقطة تشغيلية',
          text: 'هذا ملخص عربي مولّد لتقرير التشغيل.',
        },
      })),
    };
    const service = createService(reportSettings, reports);

    const result = await service.summary({
      internalToken: 'test-token',
      tenantId: 'tenant-1',
      generationScope: generationScope('tenant-1'),
      locale: 'ar',
      site: 'site-a',
      windowMs: 60_000,
    });

    expect(result.display.locale).toBe('ar');
    expect(result.display.direction).toBe('rtl');
    expect(result.display.text).toBe('هذا ملخص عربي مولّد لتقرير التشغيل.');
    expect(result).not.toHaveProperty('summary');
    expect(reports.aggregate).not.toHaveBeenCalled();
    expect(reports.buildTemplateData).toHaveBeenCalledWith(
      60_000,
      'site-a',
      'tenant-1',
      expect.objectContaining({ locale: 'ar' }),
      expect.objectContaining({
        tenantId: 'tenant-1',
        site: 'site-a',
        locale: 'ar',
      }),
      configuredCameraAuthority, undefined, generationScope('tenant-1'),
    );
  });

  it('returns enterprise HTML from the canonical template-html seam', async () => {
    const reportSettings = {
      getEmails: jest.fn(),
      setEmails: jest.fn(),
    };
    const reports = {
      buildTemplateHtml: jest.fn(async () => '<!doctype html><html><body>ok</body></html>'),
    };
    const service = createService(reportSettings, reports);

    const result = await service.templateHtml({
      internalToken: 'test-token',
      tenantId: 'tenant-1',
      generationScope: generationScope('tenant-1'),
      locale: 'en',
      site: 'site-a',
      windowMs: 60_000,
    });

    expect(result).toEqual({ html: '<!doctype html><html><body>ok</body></html>' });
    expect(reports.buildTemplateHtml).toHaveBeenCalledWith(
      60_000,
      'site-a',
      'tenant-1',
      expect.objectContaining({ locale: 'en' }),
      expect.objectContaining({
        tenantId: 'tenant-1',
        site: 'site-a',
        locale: 'en',
      }),
      generationScope('tenant-1'), true,
    );
  });

  it('uses stored report recipients when run is requested without explicit recipients', async () => {
    const reportSettings = {
      getEmails: jest.fn(async () => ['oarlanzeraz@gmail.com']),
      setEmails: jest.fn(),
    };
    const reports = {
      run: jest.fn(async () => ({ ok: true })),
    };
    const service = createService(reportSettings, reports);

    await service.run({
      internalToken: 'test-token',
      tenantId: 'tenant-1',
      generationScope: generationScope('tenant-1'),
      email: true,
      site: 'site-a',
      windowMs: 60_000,
      context: {
        source: 'mobile-dashboard',
        trigger: 'explicit-user-action',
        reason: 'operator-requested',
        requestedBy: 'admin@example.com',
      },
    });

    expect(reportSettings.getEmails).toHaveBeenCalledWith('tenant-1');
    expect(reports.run).toHaveBeenCalledWith(
      60_000,
      'site-a',
      true,
      'tenant-1',
      ['oarlanzeraz@gmail.com'],
      expect.objectContaining({
        email: true,
        tenantId: 'tenant-1',
      }),
      expect.objectContaining({
        tenantId: 'tenant-1',
        site: 'site-a',
        source: 'mobile-dashboard',
        trigger: 'explicit-user-action',
        reason: 'operator-requested',
        requestedBy: 'admin@example.com',
      }),
      expect.objectContaining({
        tenantId: 'tenant-1',
        source: 'authenticated-tenant-context',
      }),
      'configured',
      generationScope('tenant-1'),
    );
  });

  it('rejects email delivery when tenant settings have no configured recipients', async () => {
    const reportSettings = {
      getEmails: jest.fn(async () => []),
      setEmails: jest.fn(),
    };
    const reports = {
      run: jest.fn(async () => ({ ok: true })),
    };
    const service = createService(reportSettings, reports);

    await expect(
      service.run({
        internalToken: 'test-token',
        tenantId: 'tenant-1',
      generationScope: generationScope('tenant-1'),
        email: true,
        site: 'site-a',
        windowMs: 60_000,
      }),
    ).rejects.toThrow('Report email delivery requires at least one configured recipient');

    expect(reports.run).not.toHaveBeenCalled();
  });

  it('rejects an explicit email request that opts out of configured recipients', async () => {
    const reportSettings = {
      getEmails: jest.fn(async () => ['ops@example.com']),
      setEmails: jest.fn(),
    };
    const reports = {
      run: jest.fn(async () => ({ ok: true })),
    };
    const service = createService(reportSettings, reports);

    await expect(
      service.run({
        internalToken: 'test-token',
        tenantId: 'tenant-1',
      generationScope: generationScope('tenant-1'),
        email: true,
        site: 'site-a',
        windowMs: 60_000,
        delivery: {
          email: {
            enabled: true,
            useConfiguredRecipients: false,
          },
        },
      }),
    ).rejects.toThrow('Report email delivery requires at least one configured recipient');

    expect(reportSettings.getEmails).not.toHaveBeenCalled();
    expect(reports.run).not.toHaveBeenCalled();
  });

  it('accepts expanded report settings without breaking emails-only callers', async () => {
    const reportSettings = {
      getEmails: jest.fn(),
      setSettings: jest.fn(
        async (_tenantId: string, settings: Record<string, unknown>) => settings,
      ),
    };
    const reports = {
      aggregate: jest.fn(async () => ({ alerts: [], occupancy: [], uptime: [] })),
      buildTemplateData: jest.fn(),
      run: jest.fn(),
    };
    const service = createService(reportSettings, reports);

    const result = await service.reportSettingsSet({
      internalToken: 'test-token',
      tenantId: 'tenant-1',
      emails: ['ops@example.com'],
      locale: 'en-US',
      timezone: 'Asia/Calcutta',
      schedule: {
        enabled: true,
        cron: '0 8 * * 1',
        timezone: 'Asia/Calcutta',
      },
      templateMetadata: {
        title: 'Weekly summary',
      },
      delivery: {
        email: {
          enabled: true,
          recipients: ['ops@example.com'],
          useConfiguredRecipients: false,
        },
      },
    });

    expect(reportSettings.setSettings).toHaveBeenCalledWith(
      'tenant-1',
      expect.objectContaining({
        emails: ['ops@example.com'],
        locale: 'en-US',
        timezone: 'Asia/Calcutta',
        schedule: {
          enabled: true,
          cron: '0 8 * * 1',
          timezone: 'Asia/Calcutta',
        },
        templateMetadata: {
          title: 'Weekly summary',
        },
        delivery: {
          email: {
            enabled: true,
            recipients: ['ops@example.com'],
            useConfiguredRecipients: false,
          },
        },
      }),
    );
    expect(result).toMatchObject({
      emails: ['ops@example.com'],
      locale: 'en-US',
      timezone: 'Asia/Calcutta',
      schedule: {
        enabled: true,
        cron: '0 8 * * 1',
        timezone: 'Asia/Calcutta',
      },
      templateMetadata: {
        title: 'Weekly summary',
      },
      delivery: {
        email: {
          enabled: true,
          recipients: ['ops@example.com'],
          useConfiguredRecipients: false,
        },
      },
    });
  });

  it('rejects ad hoc recipients that are not preconfigured for the tenant', async () => {
    const reportSettings = {
      getEmails: jest.fn(async () => ['ops@example.com']),
      setEmails: jest.fn(),
    };
    const reports = {
      run: jest.fn(async () => ({ ok: true })),
    };
    const service = createService(reportSettings, reports);

    await expect(
      service.run({
        internalToken: 'test-token',
        tenantId: 'tenant-1',
      generationScope: generationScope('tenant-1'),
        email: true,
        recipients: ['external@example.com'],
        site: 'site-a',
        windowMs: 60_000,
      }),
    ).rejects.toThrow('Ad hoc report recipients must already be configured for this tenant');
    expect(reports.run).not.toHaveBeenCalled();
  });

  it('rejects uploaded attachments that are not valid PDFs before storage or email delivery', async () => {
    const reportSettings = {
      getEmails: jest.fn(async () => ['ops@example.com']),
      setEmails: jest.fn(),
    };
    const reports = {
      storePdf: jest.fn(async () => 'https://files/report.pdf'),
      sendAttachmentOnlyEmail: jest.fn(async () => undefined),
    };
    const service = createService(reportSettings, reports);

    await expect(
      service.upload({
        internalToken: 'test-token',
        tenantId: 'tenant-1',
        email: true,
        pdfBase64: Buffer.from('not-a-pdf').toString('base64'),
        filename: 'report.pdf',
        site: 'site-a',
      }),
    ).rejects.toThrow('Uploaded report must be a valid PDF document');
    expect(reports.storePdf).not.toHaveBeenCalled();
    expect(reports.sendAttachmentOnlyEmail).not.toHaveBeenCalled();
  });

  it.each(['upload', 'sendAttachment'] as const)('%s forwards verified tenant context to attachment delivery', async (method) => {
    const buffer = Buffer.from('%PDF-1.4 attachment fixture');
    const reports = {
      storePdf: jest.fn(async () => 'https://files/report.pdf'),
      sendAttachmentOnlyEmail: jest.fn(async () => undefined),
    };
    const service = createService({ getEmails: jest.fn(async () => ['ops@example.com']) }, reports);
    // PDF decoding is independent of this caller-to-owner authority regression.
    jest.spyOn(service as unknown as {
      decodeUploadedPdf: (...args: unknown[]) => Promise<{ buffer: Buffer }>;
    }, 'decodeUploadedPdf').mockResolvedValue({ buffer });
    const payload = {
      internalToken: 'test-token', tenantId: 'tenant-1', email: true,
      filename: 'report.pdf', site: 'site-a', pdfBase64: buffer.toString('base64'),
    };

    await service[method](payload);

    expect(reports.sendAttachmentOnlyEmail).toHaveBeenCalledWith(
      'report.pdf', buffer, 'site-a', ['ops@example.com'], payload,
      { tenantId: 'tenant-1', reportRunId: 'report.pdf' },
    );
  });

  it('lists report delivery proof only inside the authenticated tenant', async () => {
    const deliveryOutbox = {
      listForTenant: jest.fn(async () => [{ id: 'delivery-1' }]),
    };
    const service = createService({}, {}, deliveryOutbox);

    await expect(
      service.listNotificationDeliveries({
        internalToken: 'test-token',
        tenantId: 'tenant-1',
        sourceDomain: 'reports',
        sourceId: 'report-run-1',
        channel: 'email',
        provider: 'smtp',
        status: 'sent',
      }),
    ).resolves.toEqual({ data: [{ id: 'delivery-1' }] });
    expect(deliveryOutbox.listForTenant).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      sourceDomain: 'reports',
      sourceId: 'report-run-1',
      deliveryJobId: undefined,
      channel: 'email',
      provider: 'smtp',
      status: 'sent',
    });
  });

  it('requeues retryable report deliveries inside the authenticated tenant', async () => {
    const deliveryOutbox = {
      retryForTenant: jest.fn(async () => ({ modifiedCount: 1 })),
    };
    const service = createService({}, {}, deliveryOutbox);

    await expect(
      service.retryNotificationDeliveries({
        internalToken: 'test-token',
        tenantId: 'tenant-1',
        sourceDomain: 'reports',
        sourceId: 'report-run-1',
        deliveryJobId: 'job-1',
      }),
    ).resolves.toEqual({ modifiedCount: 1 });
    expect(deliveryOutbox.retryForTenant).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      sourceDomain: 'reports',
      sourceId: 'report-run-1',
      deliveryJobId: 'job-1',
      retryAfter: expect.any(Date),
    });
  });

  it('resends report deliveries through the same tenant-scoped requeue path', async () => {
    const deliveryOutbox = {
      retryForTenant: jest.fn(async () => ({ modifiedCount: 1 })),
    };
    const service = createService({}, {}, deliveryOutbox);

    await expect(
      service.resendNotificationDeliveries({
        internalToken: 'test-token',
        tenantId: 'tenant-1',
        sourceDomain: 'reports',
        sourceId: 'report-run-1',
        deliveryJobId: 'job-1',
      }),
    ).resolves.toEqual({ modifiedCount: 1 });
    expect(deliveryOutbox.retryForTenant).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      sourceDomain: 'reports',
      sourceId: 'report-run-1',
      deliveryJobId: 'job-1',
      retryAfter: expect.any(Date),
    });
  });
  it('derives a stable tenant-scoped report run id from the request idempotency key', () => {
    const service = createService({}, {});
    const build = (
      service as unknown as {
        buildExecutionContext: (input: {
          tenantId: string;
          windowMs: number;
          site: string;
          idempotencyKey?: string;
        }) => { reportRunId: string };
      }
    ).buildExecutionContext.bind(service);
    const first = build({
      tenantId: 'tenant-1',
      windowMs: 60_000,
      site: 'all',
      idempotencyKey: 'send-report-42',
    });
    const replay = build({
      tenantId: 'tenant-1',
      windowMs: 60_000,
      site: 'all',
      idempotencyKey: 'send-report-42',
    });
    const otherTenant = build({
      tenantId: 'tenant-2',
      windowMs: 60_000,
      site: 'all',
      idempotencyKey: 'send-report-42',
    });

    expect(replay.reportRunId).toBe(first.reportRunId);
    expect(otherTenant.reportRunId).not.toBe(first.reportRunId);
    expect(first.reportRunId).toMatch(/^RPT-tenant1-IDEM-[a-f0-9]{24}$/);
  });
  it('ignores a caller-forged relative marker and run identity inside context', () => {
    const service = createService({}, {});
    const build = (service as any).buildExecutionContext.bind(service);
    const context = build({tenantId:'tenant-1',site:'site-a',windowMs:60_000,
      context:{relativeWindow:true,reportRunId:'RPT-tenant1-IDEM-0123456789abcdef01234567'}});
    expect(context).not.toHaveProperty('relativeWindow');
    expect(context.reportRunId).not.toContain('-IDEM-');
    const keyed = build({tenantId:'tenant-1',site:'site-a',windowMs:60_000,idempotencyKey:'trusted-top-level-key',
      context:{relativeWindow:false,reportRunId:'forged'}});
    expect(keyed.relativeWindow).toBe(true);
    expect(keyed.reportRunId).toMatch(/^RPT-tenant1-IDEM-[a-f0-9]{24}$/);
  });
});
