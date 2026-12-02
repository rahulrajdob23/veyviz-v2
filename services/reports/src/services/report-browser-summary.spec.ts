import { createHash } from 'node:crypto';
import { ReportsDomainService } from '../domains/reports/reports.service';
import { createReportsServiceFixture, FIXED_NOW } from './__fixtures__/reports-service.fixture';
import { boundedBrowserSummaryCatalogue, interpretReportSummary, selectReportSummary, type GenerateSummaryInput } from './report-summary-llm.service';
import { REPORT_RELATION_ACTIONS, type ReportReasoningContext } from '@veyviz/shared/dist/domain/report-interpretation';
import { buildReportEvidencePackage } from './report-evidence-package';

describe('REPORT-WEBGPU-001 frozen browser summary bridge', () => {
  const previousToken = process.env.INTERNAL_SERVICE_TOKEN;
  const previousMode = process.env.REPORTS_INCIDENT_SOURCE_MODE;
  const request = { internalToken: 'browser-summary-token', tenantId: 'tenant-1', site: 'site-a',
    windowMs: 3_600_000, timezone: 'UTC', locale: 'en', idempotencyKey: 'browser-summary-001',
    generationScope: { tenantId: 'tenant-1', principalId: 'test-operator',
      allowedCameraIds: ['cam-a-1', 'cam-b-1'], tenantWideAuthority: true } };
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
  function browser(result: Awaited<ReturnType<ReportsDomainService['templateData']>>) {
    const summary = 'browserSummary' in result ? result.browserSummary : undefined;
    if (!summary) throw new Error('Expected browser summary response');
    return summary;
  }
  function receipt(meta: ReturnType<typeof browser>, factIds = Object.keys(meta.catalogue).slice(0, 2)) {
    const context = meta.modelContext && 'reasoning' in meta.modelContext ? meta.modelContext.reasoning as ReportReasoningContext : undefined;
    const unit = context?.units.find(row => row.evidenceFactIds.some(id => factIds.includes(id))) ?? context?.units[0];
    const relation = unit?.allowedRelations[0];
    const interpretation = context && unit && relation ? { schemaVersion: 'report.interpretation.v1' as const,
      snapshotHash: context.snapshotHash, insights: [{ unitId: unit.id, relation, action: REPORT_RELATION_ACTIONS[relation],
        evidenceFactIds: unit.evidenceFactIds, limitationFactIds: unit.limitationFactIds }] } : undefined;
    return { reportRunId: meta.reportRunId, factIds: unit ? unit.evidenceFactIds.slice(0, 16) : factIds, modelId: 'lfm3' as const,
      processedFactIds: Object.keys(meta.catalogue), snapshotHash: meta.snapshotHash!, ...(interpretation ? { interpretation } : {}) };
  }
  function setup() {
    const fixture = createReportsServiceFixture({ summaryText: 'Existing server summary mechanism' });
    const reportSettings = { getEmails: jest.fn(async (_tenantId: string) => ['ops@example.com']) };
    const domain = new ReportsDomainService(reportSettings as never, fixture.service, {} as never);
    async function template(payload: Parameters<ReportsDomainService['templateData']>[0] = request) {
      const result = await domain.templateData(payload);
      if (!result.data) throw new Error('Expected report template data');
      return { ...result, data: result.data };
    }
    const prepare = () => template({ ...request, browserSummary: { phase: 'prepare' } });
    const commit = (meta: ReturnType<typeof browser>, factIds = Object.keys(meta.catalogue).slice(0, 2),
      overrides: Partial<ReturnType<typeof receipt>> = {}) => template({ ...request,
      browserSummary: { phase: 'commit', ...receipt(meta, factIds), ...overrides } });
    return { fixture, domain, template, prepare, commit, reportSettings };
  }
  async function legacySnapshot(fixture: ReturnType<typeof createReportsServiceFixture>, reportRunId: string) {
    const row = await fixture.reportSnapshots.readRun(request.tenantId, reportRunId);
    delete row!.snapshot.summaryInput.coverage;
    delete row!.snapshot.template.reportCoverage;
    delete row!.snapshot.template.reportPresentationVersion;
    delete row!.snapshot.template.modelContext;
    return row!;
  }

  it('prepares/reuses one plain-v1 freeze with the complete coverage catalogue and no inference or summary write', async () => {
    const { fixture, prepare } = setup();
    const first = await prepare();
    const meta = browser(first);
    expect(meta.finalized).toBe(false);
    expect(Object.keys(meta.catalogue).length).toBeGreaterThanOrEqual(2);
    expect(first.data).toMatchObject({ reportPresentationVersion: 'plain-v1',
      reportCoverage: { schemaVersion: 'report.coverage.v1', snapshotHash: meta.snapshotHash } });
    expect(meta.coverage?.expectedFactIds).toEqual(Object.keys(meta.catalogue).sort());
    expect(meta.snapshotHash).toMatch(/^[a-f0-9]{64}$/);
    const row = await fixture.reportSnapshots.readRun(request.tenantId, meta.reportRunId);
    const {reportCoverage: _coverage, modelContext: _modelContext, ...frozenBase} = row!.snapshot.template;
    expect(buildReportEvidencePackage(frozenBase).coverage.snapshotHash).toBe(meta.snapshotHash);
    expect(first.html).toContain(first.data.meta.reportId);
    expect(await prepare()).toEqual(first);
    expect(fixture.reportSummaryLlm.generateSummary).not.toHaveBeenCalled();
    expect(fixture.reportSnapshots.saveSummary).not.toHaveBeenCalled();
    expect(fixture.reportSnapshots.freeze).toHaveBeenCalledTimes(1);
    expect(fixture.cameraStatusRead).toHaveBeenCalledTimes(1);
  });

  it('commits a complete bound model receipt and reuses its immutable selection for ordinary generation', async () => {
    const { fixture, domain, template, prepare, commit } = setup();
    const meta = browser(await prepare());
    const ids = Object.keys(meta.catalogue).slice(0, 2).reverse();
    const row = await fixture.reportSnapshots.readRun(request.tenantId, meta.reportRunId);
    const input = row!.snapshot.summaryInput as GenerateSummaryInput;
    const payload = receipt(meta, ids);
    const expected = interpretReportSummary(input, row!.snapshot.template.reportBusinessAnalysis, payload.interpretation, payload.factIds);
    const selected = await commit(meta, ids);
    expect(selected.data.summary.text).toBe(expected);
    expect(browser(selected).finalized).toBe(true);
    expect((await template()).data.summary.text).toBe(expected);
    expect((await domain.summary(request)).display.text).toBe(expected);
    expect((await fixture.service.buildTemplateData(request.windowMs, request.site, request.tenantId, request,
      selected.data.meta.runContext!, undefined, undefined, request.generationScope)).summary.text).toBe(expected);
    expect(fixture.reportSummaryLlm.generateSummary).not.toHaveBeenCalled();
    expect(fixture.reportSnapshots.saveSummary).toHaveBeenCalledTimes(1);
    expect(fixture.reportSnapshots.freeze).toHaveBeenCalledTimes(1);
  });

  it('rejects ranking-only output for a new business freeze, and rejects ungrounded model prose before PDF rendering', async () => {
    const { fixture, prepare, commit } = setup();
    const meta = browser(await prepare());
    await expect(commit(meta, undefined, { interpretation: undefined })).rejects.toThrow('not supported');
    const payload = receipt(meta);
    Object.assign(payload.interpretation!.insights[0], { text: 'Watch a recording at https://untrusted.invalid' });
    await expect(commit(meta, undefined, { interpretation: payload.interpretation })).rejects.toThrow();
    expect(fixture.reportSnapshots.saveSummary).not.toHaveBeenCalled();
  });

  it.each(['missing model', 'missing processed', 'missing hash', 'wrong hash', 'partial processed',
    'unknown processed', 'duplicate processed', 'unknown selection', 'duplicate selection', 'empty selection', 'oversized selection'])(
    'rejects a new-freeze %s receipt without summary writes or server fallback', async variant => {
      const { fixture, prepare, commit } = setup();
      const meta = browser(await prepare());
      const valid = receipt(meta);
      const overrides: Partial<typeof valid> = {};
      if (variant === 'missing model') overrides.modelId = undefined;
      if (variant === 'missing processed') overrides.processedFactIds = undefined;
      if (variant === 'missing hash') overrides.snapshotHash = undefined;
      if (variant === 'wrong hash') overrides.snapshotHash = '0'.repeat(64);
      if (variant === 'partial processed') overrides.processedFactIds = valid.processedFactIds.slice(1);
      if (variant === 'unknown processed') overrides.processedFactIds = [...valid.processedFactIds, 'C-stale'];
      if (variant === 'duplicate processed') overrides.processedFactIds = [...valid.processedFactIds, valid.processedFactIds[0]];
      if (variant === 'unknown selection') overrides.factIds = ['C-stale'];
      if (variant === 'duplicate selection') overrides.factIds = [valid.factIds[0], valid.factIds[0]];
      if (variant === 'empty selection') overrides.factIds = [];
      if (variant === 'oversized selection') overrides.factIds = Array.from({ length: 17 }, (_, index) => `C-${index}`);
      await expect(commit(meta, valid.factIds, overrides)).rejects.toThrow();
      expect(fixture.reportSummaryLlm.generateSummary).not.toHaveBeenCalled();
      expect(fixture.reportSnapshots.saveSummary).not.toHaveBeenCalled();
      expect(fixture.reportSnapshots.freeze).toHaveBeenCalledTimes(1);
    },
  );

  it('keeps failed/unsupported-browser fallback exactly as frozen without calling the server provider', async () => {
    const { fixture, template, prepare } = setup();
    const prepared = await prepare();
    const ordinary = await template();
    expect(ordinary.data.meta.reportId).toBe(browser(prepared).reportRunId);
    expect(ordinary.data.summary.text).toBe(prepared.data.summary.text);
    expect(browser(await prepare()).finalized).toBe(true);
    expect(fixture.reportSummaryLlm.generateSummary).not.toHaveBeenCalled();
    expect(fixture.reportSnapshots.saveSummary).toHaveBeenCalledTimes(1);
    expect(fixture.reportSnapshots.freeze).toHaveBeenCalledTimes(1);
  });

  it('passes the saved selection to the existing PDF renderer and email path', async () => {
    const { fixture, domain, prepare, commit, reportSettings } = setup();
    const meta = browser(await prepare());
    const selected = await commit(meta, Object.keys(meta.catalogue).slice(0, 2).reverse());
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

  it.each([false, true])('exports fallback/model PDFs from one freeze without changing the winner (saved=%s)', async finalized => {
    const { fixture, domain, prepare, commit } = setup();
    const prepared = await prepare();
    const meta = browser(prepared);
    if (finalized) await commit(meta, Object.keys(meta.catalogue).slice(0, 2).reverse());
    const before = structuredClone(await fixture.reportSnapshots.readRun(request.tenantId, meta.reportRunId));
    const writes = fixture.reportSnapshots.saveSummary.mock.calls.length;
    const factReaders = [fixture.cameraStatusRead, fixture.cameraGatewayRead, fixture.operatorFactsSend,
      fixture.incidentFactsSend, fixture.incidentProjection.readFacts];
    const ownerReads = factReaders.map(read => read.mock.calls.length);
    const seam = fixture.service as unknown as {
      renderBrandedPdf: (...args: unknown[]) => Promise<{ pdfBuffer: Buffer; filename: string }>;
    };
    const pdfs = [Buffer.from('%PDF-fallback-fixture'), Buffer.from('%PDF-model-fixture')];
    const render = jest.spyOn(seam, 'renderBrandedPdf')
      .mockResolvedValueOnce({ pdfBuffer: pdfs[0], filename: 'unused-fallback.pdf' })
      .mockResolvedValueOnce({ pdfBuffer: pdfs[1], filename: 'unused-model.pdf' });
    (Date.now as jest.Mock).mockReturnValue(FIXED_NOW + 1_000);
    const compared = await domain.templateData({ ...request,
      browserSummary: { phase: 'compare', ...receipt(meta, Object.keys(meta.catalogue).slice(-1)) } });
    if (!('comparison' in compared) || !compared.comparison) throw new Error('Expected comparison export');
    expect(compared.comparison.snapshotHash).toBe(meta.snapshotHash);
    expect(compared.comparison.variants.map(variant => variant.kind)).toEqual(['fallback', 'model']);
    expect(render).toHaveBeenCalledTimes(2);
    for (const [index, variant] of compared.comparison.variants.entries()) {
      expect(variant.pdfBase64).toBe(pdfs[index].toString('base64'));
      expect(variant.sha256).toBe(createHash('sha256').update(pdfs[index]).digest('hex'));
      expect(variant.data).toEqual(render.mock.calls[index][0]);
      expect(render.mock.calls[index][1]).toEqual(prepared.data.meta.runContext);
      expect(render.mock.calls[index][2]).toEqual(prepared.data.meta.runContext);
      expect(variant.data.meta).toEqual(prepared.data.meta);
      expect(variant.data.reportCoverage?.snapshotHash).toBe(meta.snapshotHash);
      expect(variant.html).toContain(meta.reportRunId);
      expect(variant.filename).toBe(`${meta.reportRunId}-${index ? 'lfm3' : 'fallback'}.pdf`);
      expect({ ...variant.data, summary: prepared.data.summary }).toEqual(prepared.data);
    }
    expect(compared.comparison.variants[0].data.summary.text).toBe(prepared.data.summary.text);
    expect(compared.comparison.variants[1]).toMatchObject({ modelId: 'lfm3' });
    expect(fixture.reportSnapshots.saveSummary).toHaveBeenCalledTimes(writes);
    expect(await fixture.reportSnapshots.readRun(request.tenantId, meta.reportRunId)).toEqual(before);
    expect(fixture.reportSnapshots.freeze).toHaveBeenCalledTimes(1);
    factReaders.forEach((read, index) => expect(read).toHaveBeenCalledTimes(ownerReads[index]));
    expect(fixture.reportSummaryLlm.generateSummary).not.toHaveBeenCalled();
  });

  it('rejects incomplete comparison evidence before rendering or saving', async () => {
    const { fixture, domain, prepare } = setup();
    const meta = browser(await prepare());
    const seam = fixture.service as unknown as { renderBrandedPdf: (...args: unknown[]) => Promise<unknown> };
    const render = jest.spyOn(seam, 'renderBrandedPdf');
    await expect(domain.templateData({ ...request, browserSummary: { phase: 'compare', ...receipt(meta),
      processedFactIds: Object.keys(meta.catalogue).slice(1) } })).rejects.toThrow();
    expect(render).not.toHaveBeenCalled();
    expect(fixture.reportSnapshots.saveSummary).not.toHaveBeenCalled();
    expect(fixture.reportSummaryLlm.generateSummary).not.toHaveBeenCalled();
  });

  it.each(['site', 'window', 'locale', 'timezone', 'key', 'tenant', 'run', 'missing'])(
    'rejects a %s mismatch without summary writes or new snapshots', async variant => {
      const { fixture, domain, prepare } = setup();
      const meta = browser(await prepare());
      const input = { ...request, browserSummary: { phase: 'commit' as const, ...receipt(meta) } };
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

  it('reauthorizes frozen cameras before accepting a selection', async () => {
    const { fixture, prepare, commit } = setup();
    const meta = browser(await prepare());
    const owner = fixture.service as unknown as { resolveAuthoritativeCameras: (site: string, tenant: string) => Promise<unknown> };
    jest.spyOn(owner, 'resolveAuthoritativeCameras').mockResolvedValue({ keys: new Map() });
    await expect(commit(meta)).rejects.toThrow('unavailable');
    expect(fixture.reportSnapshots.saveSummary).not.toHaveBeenCalled();
  });

  it('preserves the first winner across concurrent receipts and later different commits', async () => {
    const { fixture, prepare, commit } = setup();
    const meta = browser(await prepare());
    const ids = Object.keys(meta.catalogue).slice(0, 2);
    const [first, second] = await Promise.all([commit(meta, ids), commit(meta, [...ids].reverse())]);
    expect(first.data.summary.text).toBe(second.data.summary.text);
    const writes = fixture.reportSnapshots.saveSummary.mock.calls.length;
    expect((await commit(meta, [...ids].reverse())).data.summary.text).toBe(first.data.summary.text);
    expect(fixture.reportSnapshots.saveSummary).toHaveBeenCalledTimes(writes);
    expect(fixture.reportSummaryLlm.generateSummary).not.toHaveBeenCalled();
  });

  it.each(['unknown', 'duplicate', 'too few', 'too many'])('preserves legacy server fallback for %s IDs', async variant => {
    const { fixture, template, prepare } = setup();
    const meta = browser(await prepare());
    await legacySnapshot(fixture, meta.reportRunId);
    const ids = Object.keys(boundedBrowserSummaryCatalogue(meta.catalogue)).slice(0, 2);
    const invalid = variant === 'unknown' ? [ids[0], 'C-stale'] : variant === 'duplicate' ? [ids[0], ids[0]]
      : variant === 'too few' ? [ids[0]] : [...ids, ...ids, ids[0]];
    const result = await template({ ...request,
      browserSummary: { phase: 'commit', reportRunId: meta.reportRunId, factIds: invalid } });
    expect(result.data.summary.text).toBe('Existing server summary mechanism');
    expect(fixture.reportSummaryLlm.generateSummary).toHaveBeenCalledTimes(1);
    expect(fixture.reportSnapshots.saveSummary).toHaveBeenCalledTimes(1);
  });

  it('preserves saved legacy summaries and legacy frozen fallback when inference has no result', async () => {
    const { fixture, template, prepare } = setup();
    const prepared = await prepare();
    const meta = browser(prepared);
    const row = await legacySnapshot(fixture, meta.reportRunId);
    fixture.reportSummaryLlm.generateSummary.mockResolvedValueOnce(null);
    const fallback = await template({ ...request,
      browserSummary: { phase: 'commit', reportRunId: meta.reportRunId, factIds: ['unknown-1', 'unknown-2'] } });
    expect(fallback.data.summary.text).toBe(prepared.data.summary.text);
    row.summary = 'Previously saved legacy summary';
    expect((await template()).data.summary.text).toBe(row.summary);
    expect(fixture.reportSnapshots.saveSummary).toHaveBeenCalledTimes(1);
  });

  it('requires the internal token and retry key before exposing a catalogue', async () => {
    const { fixture, domain } = setup();
    await expect(domain.templateData({ ...request, internalToken: 'wrong', browserSummary: { phase: 'prepare' } })).rejects.toThrow();
    await expect(domain.templateData({ ...request, idempotencyKey: undefined, browserSummary: { phase: 'prepare' } })).rejects.toThrow('retry key');
    expect(fixture.reportSnapshots.freeze).not.toHaveBeenCalled();
  });

  it('retains bounded catalogue behavior for old snapshots', () => {
    const input: GenerateSummaryInput = { locale: 'en', localeTag: 'en-US', facts: {
      siteName: 'Site A', window: { from: '', to: '' }, kpis: {}, alerts: { total: 0, byType: [] }, anomalies: [],
    }, catalogue: Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`C-${i}`, 'x'.repeat(1000)])), caveat: 'Checked caveat.' };
    const catalogue = boundedBrowserSummaryCatalogue(input.catalogue);
    expect(Object.keys(boundedBrowserSummaryCatalogue(Object.fromEntries(
      Array.from({ length: 80 }, (_, i) => [`C-${i}`, 'short fact']))))).toHaveLength(64);
    expect(Object.keys(catalogue).length).toBeLessThanOrEqual(64);
    expect(JSON.stringify(catalogue).length).toBeLessThanOrEqual(32_000);
    expect(selectReportSummary({ ...input, catalogue }, ['C-0', 'C-79'])).toBeNull();
    expect(selectReportSummary({ ...input, catalogue }, ['C-0', 'C-1'])).toBe(`${catalogue['C-0']} ${catalogue['C-1']} Checked caveat.`);
  });
});
