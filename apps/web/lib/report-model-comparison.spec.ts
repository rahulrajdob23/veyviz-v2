import { createHash, webcrypto } from 'node:crypto';
import { compareReportModels } from './report-model-comparison';
import type { BrowserReportInferenceOptions } from './report-browser-summary';
import type { ReportModelId } from './report-model-assets';
import type { ReportModelContext } from './report-model-context';

const catalogue = { A: 'Verified incident', B: 'Camera tampered for 20 minutes' };
const snapshotHash = 'a'.repeat(64);
const modelContext: ReportModelContext = {
  schemaVersion: 'report.model-context.v1',
  scope: { tenantId: 'tenant-a', siteId: 'site-a', cameraIds: ['camera-a'], from: 1000, to: 2000 },
  timezone: 'Asia/Kolkata', generatedAt: '2026-10-30T00:00:00Z',
  facts: Object.fromEntries(Object.keys(catalogue).map(id => [id, { sourceId: 'alerts', unit: 'count', timeBasis: 'report_window', status: 'available' }])),
  coverage: [{ id: 'alerts', status: 'available', capturedAt: '2026-10-30T00:00:00Z', timeBasis: 'report_window' }],
};
const prepared = { data: { meta: { reportId: 'run-a' } }, browserSummary: { reportRunId: 'run-a', snapshotHash, catalogue, modelContext } };
const response = (value: unknown) => ({ ok: true, json: async () => value }) as Response;
const receipt = (modelId: ReportModelId) => ({ modelId, processedFactIds: Object.keys(catalogue), batchCount: 1,
  inputTokens: 100, maxContextTokens: 2048, loadMs: 100, inferenceMs: 50, warmInferenceMs: 40, totalMs: 190,
  isolation: 'csp-native-fetch-blocked' as const });
function variant(kind: 'fallback' | 'model', modelId: ReportModelId) {
  const bytes = Buffer.from(`%PDF-1.7\n${kind}`);
  return { kind, ...(kind === 'model' ? { modelId } : {}), data: prepared.data, html: `<html>${kind}</html>`,
    pdfBase64: bytes.toString('base64'), filename: `${kind}.pdf`, sha256: createHash('sha256').update(bytes).digest('hex') };
}
function setup() {
  const fetcher = jest.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string).browserSummary;
    return response(body.phase === 'prepare' ? prepared : { comparison: { snapshotHash,
      variants: [variant('fallback', body.modelId), variant('model', body.modelId)] } });
  });
  const infer = jest.fn(async (_facts: Record<string, string>, _signal: AbortSignal, _status: unknown, options?: BrowserReportInferenceOptions) => {
    options!.onReceipt!(receipt(options!.modelId!));
    return '{"factIds":["B","A"]}';
  });
  return { request: { idempotencyKey: 'frozen-request', site: 'site-a', windowMs: 60_000, timezone: 'Asia/Kolkata' },
    fetcher, infer, signal: new AbortController().signal, supported: () => true, onStatus: jest.fn(), onResult: jest.fn() };
}
beforeAll(() => {
  if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, 'crypto', { configurable: true, value: webcrypto });
});

it('prepares once and binds both real inference receipts/PDF requests to the identical frozen snapshot', async () => {
  const input = setup();
  const result = await compareReportModels(input);
  expect(result.results.map(row => row.outcome)).toEqual(['complete', 'complete']);
  const bodies = input.fetcher.mock.calls.map(([, init]) => JSON.parse(init.body as string));
  expect(bodies).toEqual([
    { ...input.request, browserSummary: { phase: 'prepare' } },
    ...(['lfm3', 'qwen3.5-2b'] as const).map(modelId => ({ ...input.request, browserSummary: {
      phase: 'compare', reportRunId: 'run-a', snapshotHash, modelId, factIds: ['B', 'A'], processedFactIds: ['A', 'B'],
    } })),
  ]);
  expect(input.infer.mock.calls.every(call => call[0] === catalogue && call[3]?.benchmark === true && call[3]?.modelContext === modelContext)).toBe(true);
});

it('never creates a model PDF from partial coverage, fabricated prose or a missing warm pass', async () => {
  const input = setup();
  input.infer.mockImplementation(async (_facts, _signal, _status, options) => {
    options!.onReceipt!({ ...receipt(options!.modelId!), processedFactIds: ['A'] });
    return '{"factIds":["A"]}';
  });
  expect((await compareReportModels(input)).results.every(row => row.outcome === 'unavailable')).toBe(true);
  expect(input.fetcher).toHaveBeenCalledTimes(1);
});

it('rejects PDFs from another snapshot or with a modified payload', async () => {
  const input = setup();
  input.fetcher.mockImplementation(async (_url, init) => {
    const body = JSON.parse(init.body as string).browserSummary;
    if (body.phase === 'prepare') return response(prepared);
    return response({ comparison: { snapshotHash, variants: [variant('fallback', body.modelId),
      { ...variant('model', body.modelId), sha256: 'b'.repeat(64) }] } });
  });
  expect((await compareReportModels(input)).results.map(row => row.outcome)).toEqual(['unavailable', 'unavailable']);
});

it('does not run a second model or print late results after cancellation', async () => {
  const input = setup(); const controller = new AbortController();
  input.infer.mockImplementation(async () => { controller.abort(); return '{"factIds":["A"]}'; });
  await expect(compareReportModels({ ...input, signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
  expect(input.infer).toHaveBeenCalledTimes(1);
  expect(input.fetcher).toHaveBeenCalledTimes(1);
  expect(input.onResult).not.toHaveBeenCalled();
});
