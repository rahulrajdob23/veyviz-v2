import { analyseReportBatches, parseReportModelOutput } from './report-model-analysis';
import { buildReportReasoningContext } from '@veyviz/shared/dist/domain/report-interpretation';
import type { ReportModelContext } from './report-model-context';
import type { ReportBusinessAnalysis } from '@veyviz/shared/dist/domain/report-business';
import { populateBrowserReport, type BrowserReportInferenceOptions } from './report-browser-summary';

function fixture() {
  const catalogue = { 'B-coverage': 'Partial source coverage', 'B-test-data': 'Synthetic data', 'B-limit-0': 'No eligible baseline' };
  const business: ReportBusinessAnalysis = { schemaVersion: 'report.business.v1', purpose: 'Site operations', syntheticTestData: true,
    configurationAsOf: '2026-10-30T08:00:00Z', sections: [], incidents: [], actions: [], limitations: ['No eligible baseline'],
    continuity: { status: 'unavailable', statement: 'Unknown' } };
  const context: ReportModelContext = { schemaVersion: 'report.model-context.v1',
    scope: { tenantId: 'tenant-a', siteId: 'site-a', cameraIds: [], from: 0, to: 10 }, timezone: 'UTC', generatedAt: business.configurationAsOf,
    facts: Object.fromEntries(Object.keys(catalogue).map(id => [id, { sourceId: 'business', unit: 'coverage', timeBasis: 'report_window', status: 'partial' }])),
    coverage: [{ id: 'business', status: 'partial' }], reasoning: buildReportReasoningContext(business, catalogue, 'a'.repeat(64), 'en') };
  const generate = jest.fn(async (payload: unknown) => {
    const units = (payload as { units: NonNullable<ReportModelContext['reasoning']>['units'] }).units;
    return JSON.stringify({ insights: units.map(unit => ({ unitId: unit.id, relation: 'coverage_limits_conclusion',
      action: 'verify_source_coverage', evidenceFactIds: unit.evidenceFactIds, limitationFactIds: unit.limitationFactIds })) });
  });
  return { catalogue, context, generate };
}

it('supplies scope, synthetic label, all facts and caveats, then validates relationships rather than ranking sentences', async () => {
  const { catalogue, context, generate } = fixture();
  const result = await analyseReportBatches(catalogue, context, () => 400, generate);
  expect(result.processedFactIds).toEqual(Object.keys(catalogue));
  const payload = generate.mock.calls[0][0] as { facts: Record<string, unknown>; scope: unknown; syntheticTestData: boolean };
  expect(Object.keys(payload.facts).sort()).toEqual(Object.keys(catalogue).sort());
  expect(payload.scope).toBe(context.scope);
  expect(payload.syntheticTestData).toBe(true);
  expect(result.interpretation.insights[0].relation).toBe('coverage_limits_conclusion');
  expect(parseReportModelOutput(JSON.stringify({ factIds: result.factIds, interpretation: result.interpretation }), catalogue, context)).toBeTruthy();
  expect(parseReportModelOutput('{"factIds":["B-coverage"]}', catalogue, context)).toBeNull();
});

it('fails closed on an oversized atomic context before running the model', async () => {
  const { catalogue, context, generate } = fixture();
  await expect(analyseReportBatches(catalogue, context, () => 2049, generate)).rejects.toThrow('Atomic');
  expect(generate).not.toHaveBeenCalled();
});

it('accepts a JSON fence without accepting commentary outside the grounded result', async () => {
  const { catalogue, context, generate } = fixture();
  const original = generate.getMockImplementation()!;
  generate.mockImplementation(async data => '```json\n' + await original(data) + '\n```');
  await expect(analyseReportBatches(catalogue, context, () => 400, generate)).resolves.toHaveProperty('interpretation');
  generate.mockImplementation(async data => 'My unverified opinion: ' + await original(data));
  await expect(analyseReportBatches(catalogue, context, () => 400, generate)).rejects.toThrow();
});

it.each(['invented prose', 'missing evidence', 'empty answer', 'unknown insight'])(
  'rejects %s and leaves fallback to the existing report path', async variant => {
    const { catalogue, context, generate } = fixture();
    const original = generate.getMockImplementation()!;
    generate.mockImplementation(async payload => {
      const result = JSON.parse(await original(payload));
      if (variant === 'invented prose') result.insights[0].text = 'A fire is certain';
      if (variant === 'missing evidence') result.insights[0].evidenceFactIds = [];
      if (variant === 'empty answer') result.insights = [];
      if (variant === 'unknown insight') result.insights[0].unitId = 'other-tenant';
      return JSON.stringify(result);
    });
    await expect(analyseReportBatches(catalogue, context, () => 400, generate)).rejects.toThrow();
  });

it('keeps all unit evidence and global qualifications together across multiple model calls', async () => {
  const { catalogue, context, generate } = fixture();
  const facts = { ...catalogue, 'B-section-1': 'Area A', 'B-section-1-coverage': 'Gap A', 'B-section-2': 'Area B', 'B-section-2-coverage': 'Gap B' };
  context.facts = Object.fromEntries(Object.keys(facts).map(id => [id, context.facts['B-coverage']]));
  context.reasoning!.globalFactIds = Object.keys(catalogue);
  context.reasoning!.units = [1, 2].map(index => ({ id: `B-section-${index}`, subject: `Area ${index}`,
    allowedRelations: ['coverage_limits_conclusion'], evidenceFactIds: [`B-section-${index}`], limitationFactIds: [`B-section-${index}-coverage`] }));
  const result = await analyseReportBatches(facts, context, data => (data as { units: unknown[] }).units.length * 1400, generate);
  expect(generate).toHaveBeenCalledTimes(2);
  expect(result.processedFactIds).toEqual(Object.keys(facts));
  for (const [data] of generate.mock.calls) {
    const payload = data as { units: NonNullable<ReportModelContext['reasoning']>['units']; facts: Record<string, unknown> };
    expect(Object.keys(payload.facts)).toEqual(expect.arrayContaining([...Object.keys(catalogue),
      ...payload.units[0].evidenceFactIds, ...payload.units[0].limitationFactIds]));
  }
});

it('transports the validated interpretation through prepare and commit without rereading report owners', async () => {
  const { catalogue, context, generate } = fixture();
  const output = await analyseReportBatches(catalogue, context, () => 400, generate);
  const preview = { data: { meta: { reportId: 'report-a' } }, html: '<p>Frozen fallback</p>' };
  const response = (value: unknown) => ({ ok: true, json: async () => value }) as Response;
  const fetcher = jest.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string).browserSummary;
    return response(body.phase === 'prepare' ? { ...preview, browserSummary: { reportRunId: 'report-a', snapshotHash: context.reasoning!.snapshotHash,
      catalogue, modelContext: context } } : preview);
  });
  const infer = async (_facts: Record<string, string>, _signal: AbortSignal, _status: unknown, options?: BrowserReportInferenceOptions) => {
    options!.onReceipt!({ ...output, modelId: 'lfm3', loadMs: 1, inferenceMs: 1, totalMs: 2, isolation: 'csp-native-fetch-blocked' });
    return JSON.stringify({ factIds: output.factIds, interpretation: output.interpretation });
  };
  const result = await populateBrowserReport({ request: { idempotencyKey: 'freeze-a' }, fetcher, infer,
    signal: new AbortController().signal, supported: () => true, onStatus: jest.fn() });
  expect(result).toEqual(preview);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(JSON.parse(fetcher.mock.calls[1][1].body as string).browserSummary.interpretation).toEqual(output.interpretation);
});
