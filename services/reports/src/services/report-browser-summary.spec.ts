import { ReportsDomainService } from '../domains/reports/reports.service';
import { createReportsServiceFixture, FIXED_NOW } from './__fixtures__/reports-service.fixture';
import { boundedBrowserSummaryCatalogue, selectReportSummary, type GenerateSummaryInput } from './report-summary-llm.service';

describe('REPORT-WEBGPU-001 frozen browser summary bridge', () => {
  const previousToken = process.env.INTERNAL_SERVICE_TOKEN;
  const previousMode = process.env.REPORTS_INCIDENT_SOURCE_MODE;
  const request = { internalToken: 'browser-summary-token', tenantId: 'tenant-1', site: 'site-a',
    windowMs: 3_600_000, timezone: 'UTC', locale: 'en', idempotencyKey: 'browser-summary-001' };
  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = request.internalToken;
    process.env.REPORTS_INCIDENT_SOURCE_MODE = 'legacy';
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);
  });
  afterEach(() => {
    if (previousToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = previousToken;
    if (previousMode === undefined) delete process.env.REPORTS_INCIDENT_SOURCE_MODE;
    else process.env.REPORTS_INCIDENT_SOURCE_MODE = previousMode;
    jest.restoreAllMocks();
  });
  function setup() {
    const fixture = createReportsServiceFixture({ summaryText: 'Existing server summary mechanism' });
    const reportSettings = { getEmails: jest.fn(async (_tenantId: string) => ['ops@example.com']) };
    const domain = new ReportsDomainService(reportSettings as never, fixture.service, {} as never);
    const prepare = () => domain.templateData({ ...request, browserSummary: { phase: 'prepare' } });
    const commit = (reportRunId: string, factIds: string[]) => domain.templateData({ ...request,
      browserSummary: { phase: 'commit', reportRunId, factIds } });
    return { fixture, domain, prepare, commit, reportSettings };
  }
  function browser(result: Awaited<ReturnType<ReportsDomainService['templateData']>>) {
    const summary = 'browserSummary' in result ? result.browserSummary : undefined;
    if (!summary) throw new Error('Expected browser summary response');
    return summary;
  }

  it('prepares/reuses one frozen report without server inference or saving a summary', async () => {
    const { fixture, prepare } = setup();
    const first = await prepare();
    expect(browser(first).finalized).toBe(false);
    expect(Object.keys(browser(first).catalogue).length).toBeGreaterThanOrEqual(2);
    expect(first.html).toContain(first.data.meta.reportId);
    expect(await prepare()).toEqual(first);
    expect(fixture.reportSummaryLlm.generateSummary).not.toHaveBeenCalled();
    expect(fixture.reportSnapshots.saveSummary).not.toHaveBeenCalled();
    expect(fixture.reportSnapshots.freeze).toHaveBeenCalledTimes(1);
    expect(fixture.cameraStatusRead).toHaveBeenCalledTimes(1);
  });

  it('commits only server-owned sentences and caveat, then reuses the same saved summary in ordinary generation', async () => {
    const { fixture, domain, prepare, commit } = setup();
    const prepared = await prepare();
    const meta = browser(prepared);
    const ids = Object.keys(meta.catalogue).slice(0, 2).reverse();
    const row = await fixture.reportSnapshots.readRun(request.tenantId, meta.reportRunId);
    const expected = selectReportSummary(row!.snapshot.summaryInput as GenerateSummaryInput, ids);
    const selected = await commit(meta.reportRunId, ids);
    expect(selected.data.summary.text).toBe(expected);
    expect(browser(selected).finalized).toBe(true);
    expect(fixture.reportSummaryLlm.generateSummary).not.toHaveBeenCalled();
    expect(fixture.reportSnapshots.saveSummary).toHaveBeenCalledTimes(1);
    expect((await domain.templateData(request)).data.summary.text).toBe(expected);
    expect((await domain.summary(request)).display.text).toBe(expected);
    const context = selected.data.meta.runContext!;
    expect((await fixture.service.buildTemplateData(request.windowMs, request.site, request.tenantId, request, context))
      .summary.text).toBe(expected);
    expect(fixture.reportSnapshots.freeze).toHaveBeenCalledTimes(1);
  });

  it.each(['unknown', 'duplicate', 'too few', 'too many'])('uses the unchanged server fallback for %s IDs', async variant => {
    const { fixture, prepare, commit } = setup();
    const prepared = await prepare();
    const { reportRunId, catalogue } = browser(prepared);
    const ids = Object.keys(catalogue).slice(0, 2);
    const invalid = variant === 'unknown' ? [ids[0], 'C-stale'] : variant === 'duplicate' ? [ids[0], ids[0]]
      : variant === 'too few' ? [ids[0]] : [...ids, ...ids, ids[0]];
    const result = await commit(reportRunId, invalid);
    expect(result.data.summary.text).toBe('Existing server summary mechanism');
    expect(fixture.reportSummaryLlm.generateSummary).toHaveBeenCalledTimes(1);
    expect(fixture.reportSnapshots.saveSummary).toHaveBeenCalledTimes(1);
  });

  it('keeps unsupported/failed-browser ordinary GET behavior on the prepared facts', async () => {
    const { fixture, domain, prepare } = setup();
    const prepared = await prepare();
    const ordinary = await domain.templateData(request);
    expect(ordinary.data.meta.reportId).toBe(browser(prepared).reportRunId);
    expect(ordinary.data.summary.text).toBe('Existing server summary mechanism');
    expect(browser(await prepare()).finalized).toBe(true);
    expect(fixture.reportSummaryLlm.generateSummary).toHaveBeenCalledTimes(1);
    expect(fixture.reportSnapshots.freeze).toHaveBeenCalledTimes(1);
  });

  it('passes the persisted selection to the existing PDF renderer and email path', async () => {
    const { fixture, domain, prepare, commit, reportSettings } = setup();
    const meta = browser(await prepare());
    const selected = await commit(meta.reportRunId, Object.keys(meta.catalogue).slice(0, 2).reverse());
    const seam = fixture.service as unknown as {
      storage: { isEnabled: () => boolean };
      renderBrandedPdf: (...args: unknown[]) => Promise<{ pdfBuffer: Buffer; filename: string }>;
      storePdf: (...args: unknown[]) => Promise<string>;
      sendEmail: (...args: unknown[]) => Promise<unknown[]>;
    };
    seam.storage = { isEnabled: () => false };
    const render = jest.spyOn(seam, 'renderBrandedPdf').mockResolvedValue({ pdfBuffer: Buffer.from('%PDF-fixture'), filename: 'frozen.pdf' });
    jest.spyOn(seam, 'storePdf').mockResolvedValue('https://test.invalid/frozen.pdf');
    const send = jest.spyOn(seam, 'sendEmail').mockResolvedValue([]);
    await domain.run({ ...request, email: true, recipients: ['ops@example.com'] });
    expect(reportSettings.getEmails).toHaveBeenCalledWith(request.tenantId);
    const frozen = expect.objectContaining({ summary: expect.objectContaining({ text: selected.data.summary.text }),
      meta: expect.objectContaining({ reportId: meta.reportRunId }) });
    expect(render.mock.calls[0][0]).toEqual(frozen);
    expect(send.mock.calls[0][0]).toEqual(frozen);
    expect(send.mock.calls[0][4]).toEqual(['ops@example.com']);
    expect(fixture.reportSnapshots.saveSummary).toHaveBeenCalledTimes(1);
  });

  it('retains deterministic frozen fallback when the existing server generator has no summary', async () => {
    const { fixture, prepare, commit } = setup();
    const prepared = await prepare();
    const meta = browser(prepared);
    fixture.reportSummaryLlm.generateSummary.mockResolvedValueOnce(null);
    expect((await commit(meta.reportRunId, ['unknown-1', 'unknown-2'])).data.summary.text).toBe(prepared.data.summary.text);
    expect(fixture.reportSnapshots.saveSummary).toHaveBeenCalledTimes(1);
  });

  it.each(['site', 'window', 'locale', 'timezone', 'key', 'tenant', 'run', 'missing'])(
    'rejects a %s mismatch without summary writes or new snapshots', async variant => {
      const { fixture, domain, prepare } = setup();
      const prepared = await prepare();
      const meta = browser(prepared);
      const input = { ...request, browserSummary: { phase: 'commit' as const, reportRunId: meta.reportRunId,
        factIds: Object.keys(meta.catalogue).slice(0, 2) } };
      if (variant === 'site') input.site = 'site-b';
      if (variant === 'window') input.windowMs = 60_000;
      if (variant === 'locale') input.locale = 'ar';
      if (variant === 'timezone') input.timezone = 'Asia/Kolkata';
      if (variant === 'key') input.idempotencyKey = 'another-browser-key';
      if (variant === 'tenant') input.tenantId = 'tenant-2';
      if (variant === 'run') input.browserSummary.reportRunId = 'another-run';
      if (variant === 'missing') fixture.reportSnapshots.read.mockResolvedValueOnce(null);
      await expect(domain.templateData(input)).rejects.toThrow();
      expect(fixture.reportSummaryLlm.generateSummary).not.toHaveBeenCalled();
      expect(fixture.reportSnapshots.saveSummary).not.toHaveBeenCalled();
      expect(fixture.reportSnapshots.freeze).toHaveBeenCalledTimes(1);
    },
  );

  it('reauthorizes frozen cameras against the current owner inventory before accepting a selection', async () => {
    const { fixture, prepare, commit } = setup();
    const meta = browser(await prepare());
    const owner = fixture.service as unknown as { resolveAuthoritativeCameras: (site: string, tenant: string) => Promise<unknown> };
    jest.spyOn(owner, 'resolveAuthoritativeCameras').mockResolvedValue({ keys: new Map() });
    await expect(commit(meta.reportRunId, Object.keys(meta.catalogue).slice(0, 2))).rejects.toThrow('unavailable');
    expect(fixture.reportSnapshots.saveSummary).not.toHaveBeenCalled();
  });

  it('preserves the first winner across concurrent selections and later different commits', async () => {
    const { fixture, prepare, commit } = setup();
    const meta = browser(await prepare());
    const ids = Object.keys(meta.catalogue).slice(0, 2);
    const [first, second] = await Promise.all([commit(meta.reportRunId, ids), commit(meta.reportRunId, [...ids].reverse())]);
    expect(first.data.summary.text).toBe(second.data.summary.text);
    const writes = fixture.reportSnapshots.saveSummary.mock.calls.length;
    expect((await commit(meta.reportRunId, [...ids].reverse())).data.summary.text).toBe(first.data.summary.text);
    expect(fixture.reportSnapshots.saveSummary).toHaveBeenCalledTimes(writes);
    expect(fixture.reportSummaryLlm.generateSummary).not.toHaveBeenCalled();
  });

  it('requires a valid internal token and retry key before exposing a catalogue', async () => {
    const { fixture, domain } = setup();
    await expect(domain.templateData({ ...request, internalToken: 'wrong', browserSummary: { phase: 'prepare' } })).rejects.toThrow();
    await expect(domain.templateData({ ...request, idempotencyKey: undefined, browserSummary: { phase: 'prepare' } })).rejects.toThrow('retry key');
    expect(fixture.reportSnapshots.freeze).not.toHaveBeenCalled();
  });

  it('bounds the catalogue without accepting IDs excluded from the browser response', () => {
    const input: GenerateSummaryInput = { locale: 'en', localeTag: 'en-US', facts: {
      siteName: 'Site A', window: { from: '', to: '' }, kpis: {}, alerts: { total: 0, byType: [] }, anomalies: [],
    }, catalogue: Object.fromEntries(
      Array.from({ length: 80 }, (_, i) => [`C-${i}`, 'x'.repeat(1000)])), caveat: 'Checked caveat.' };
    const catalogue = boundedBrowserSummaryCatalogue(input.catalogue);
    expect(Object.keys(boundedBrowserSummaryCatalogue(Object.fromEntries(
      Array.from({ length: 80 }, (_, i) => [`C-${i}`, 'short fact']))))).toHaveLength(64);
    expect(Object.keys(catalogue).length).toBeLessThanOrEqual(64);
    expect(JSON.stringify(catalogue).length).toBeLessThanOrEqual(32_000);
    expect(selectReportSummary({ ...input, catalogue }, ['C-0', 'C-79'])).toBeNull();
    expect(selectReportSummary({ ...input, catalogue }, ['C-0', 'C-1'])).toBe(`${catalogue['C-0']} ${catalogue['C-1']} Checked caveat.`);
  });
});
