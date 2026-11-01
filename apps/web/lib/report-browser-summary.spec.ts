import { populateBrowserReport, selectBrowserReportFacts } from './report-browser-summary';
import { createReportSummaryWorker } from './report-browser-worker-client';
import { MessageChannel as NodeMessageChannel } from 'node:worker_threads';
import type { ReportModelContext } from './report-model-context';

beforeAll(() => {
  if (typeof MessageChannel === 'undefined') Object.defineProperty(globalThis, 'MessageChannel', { configurable: true, value: NodeMessageChannel });
});

jest.mock('./report-browser-worker-client', () => ({ createReportSummaryWorker: jest.fn() }));
const catalogue = { 'C-001': '3 cameras offline.', 'C-002': '12 incidents.' };
const preview = { data: { meta: { reportId: 'report-a' }, summary: { text: 'frozen facts' } }, html: '<html>facts</html>' };
const response = (data: unknown, ok = true) => ({ ok, json: async () => data }) as Response;
const prepared = { ...preview, browserSummary: { reportRunId: 'report-a', catalogue, finalized: false } };
const request = { site: 'site-a', windowMs: 60_000, idempotencyKey: 'run-key-123', timezone: 'Asia/Kolkata' };

function setup() {
  const controller = new AbortController();
  return { request, fetcher: jest.fn().mockResolvedValueOnce(response(prepared)).mockResolvedValueOnce(response(preview)),
    signal: controller.signal, controller, onStatus: jest.fn(), supported: () => true,
    infer: jest.fn<Promise<string | null>, []>(async () => '{"factIds":["C-002","C-001"]}') };
}

it('does not prepare or download a model without WebGPU, including WASM-only browsers', async () => {
  const input = setup(); input.supported = () => false;
  expect(await populateBrowserReport(input)).toBeNull();
  expect(input.fetcher).not.toHaveBeenCalled();
  expect(input.infer).not.toHaveBeenCalled();
  expect(input.onStatus).toHaveBeenLastCalledWith('fallback');
});

it('commits only IDs against the exact prepared run and keeps request scope unchanged', async () => {
  const input = setup();
  expect(await populateBrowserReport(input)).toEqual(preview);
  expect(input.fetcher.mock.calls.map(([, init]) => JSON.parse(init.body))).toEqual([
    { ...request, browserSummary: { phase: 'prepare' } },
    { ...request, browserSummary: { phase: 'commit', reportRunId: 'report-a', factIds: ['C-002', 'C-001'] } },
  ]);
});

it('commits the actual model JSON fence without accepting model-authored prose', async () => {
  const input = setup();
  input.infer = jest.fn(async () => '```json\n{\n  "factIds": ["C-001", "C-002"]\n}\n```');
  expect(await populateBrowserReport(input)).toEqual(preview);
  expect(JSON.parse(input.fetcher.mock.calls[1][1].body)).toEqual({
    ...request, browserSummary: { phase: 'commit', reportRunId: 'report-a', factIds: ['C-001', 'C-002'] },
  });
});

it('does not start standard generation after the preparation request times out', async () => {
  const input = setup();
  input.fetcher.mockReset().mockResolvedValueOnce({ ok: false, status: 504 } as Response);
  const standardGeneration = jest.fn();
  const workflow = populateBrowserReport(input).then(result => result ?? standardGeneration());
  await expect(workflow).rejects.toThrow('prepare failed');
  expect(input.fetcher).toHaveBeenCalledTimes(1);
  expect(input.infer).not.toHaveBeenCalled();
  expect(standardGeneration).not.toHaveBeenCalled();
  expect(input.onStatus).not.toHaveBeenCalledWith('fallback');
});

it('does not start standard generation after a preparation network failure', async () => {
  const input = setup(); const failure = new TypeError('Network unavailable');
  input.fetcher.mockReset().mockRejectedValueOnce(failure);
  const standardGeneration = jest.fn();
  const workflow = populateBrowserReport(input).then(result => result ?? standardGeneration());
  await expect(workflow).rejects.toBe(failure);
  expect(input.fetcher).toHaveBeenCalledTimes(1);
  expect(input.infer).not.toHaveBeenCalled();
  expect(standardGeneration).not.toHaveBeenCalled();
});

it('keeps standard generation available when the user skips during preparation', async () => {
  const input = setup(); const skip = new AbortController();
  input.fetcher.mockReset().mockImplementationOnce(async () => {
    skip.abort();
    throw new DOMException('Aborted', 'AbortError');
  });
  expect(await populateBrowserReport({ ...input, skipSignal: skip.signal })).toBeNull();
  expect(input.fetcher).toHaveBeenCalledTimes(1);
  expect(input.infer).not.toHaveBeenCalled();
  expect(input.onStatus).toHaveBeenLastCalledWith('fallback');
});

it('keeps standard generation after a device failure following successful preparation', async () => {
  const input = setup();
  input.infer = jest.fn<Promise<string | null>, []>(async () => { throw new Error('Device unavailable'); });
  expect(await populateBrowserReport(input)).toBeNull();
  expect(input.fetcher).toHaveBeenCalledTimes(1);
  expect(input.onStatus).toHaveBeenLastCalledWith('fallback');
});

it.each(['bad JSON', '{"factIds":["C-001","C-999"]}', null])('falls back without committing poor output: %s', async text => {
  const input = setup(); input.infer = jest.fn(async () => text);
  expect(await populateBrowserReport(input)).toBeNull();
  expect(input.fetcher).toHaveBeenCalledTimes(1);
});

it('uses the persisted winner without re-running inference', async () => {
  const input = setup(); input.fetcher.mockReset().mockResolvedValueOnce(response({
    ...prepared, browserSummary: { ...prepared.browserSummary, finalized: true },
  }));
  expect(await populateBrowserReport(input)).toMatchObject(preview);
  expect(input.infer).not.toHaveBeenCalled();
});

it('stops before committing after logout, site change or cancellation', async () => {
  const input = setup();
  input.infer = jest.fn(async () => { input.controller.abort(); return '{"factIds":["C-001","C-002"]}'; });
  await expect(populateBrowserReport(input)).rejects.toMatchObject({ name: 'AbortError' });
  expect(input.fetcher).toHaveBeenCalledTimes(1);
});

it('allows standard generation immediately when the user skips device AI', async () => {
  const input = setup(); const skip = new AbortController();
  input.infer = jest.fn(async () => { skip.abort(); return null; });
  expect(await populateBrowserReport({ ...input, skipSignal: skip.signal })).toBeNull();
  expect(input.fetcher).toHaveBeenCalledTimes(1);
  expect(input.onStatus).toHaveBeenLastCalledWith('fallback');
});

it('falls back when the owner rejects the commit or returns a different report', async () => {
  for (const commit of [response({}, false), response({ ...preview, data: { meta: { reportId: 'other' } } })]) {
    const input = setup(); input.fetcher.mockReset().mockResolvedValueOnce(response(prepared)).mockResolvedValueOnce(commit);
    expect(await populateBrowserReport(input)).toBeNull();
  }
});

describe('GPU worker lifecycle', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  const mockWorker = () => {
    const worker = { terminate: jest.fn(), postMessage: jest.fn(), onmessage: null as null | ((event: unknown) => void),
      onerror: null as null | (() => void), onmessageerror: null as null | (() => void) };
    jest.mocked(createReportSummaryWorker).mockReturnValue(worker as unknown as Worker);
    return worker;
  };
  it('terminates and falls back on GPU/device errors', async () => {
    const worker = mockWorker(); const status = jest.fn();
    const result = selectBrowserReportFacts(catalogue, new AbortController().signal, status);
    await Promise.resolve(); await Promise.resolve();
    worker.onerror?.();
    expect(await result).toBeNull();
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });
  it('terminates stalled downloads and bounds inference time', async () => {
    const worker = mockWorker();
    const result = selectBrowserReportFacts(catalogue, new AbortController().signal, jest.fn());
    await Promise.resolve(); await Promise.resolve();
    worker.onmessage?.({ data: { type: 'selecting', sessionId: worker.postMessage.mock.calls[0][0].sessionId } });
    jest.advanceTimersByTime(45_000);
    expect(await result).toBeNull();
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });
  it('allows a bounded analysis pass to outlast the old ranking deadline, then releases the worker', async () => {
    const worker = mockWorker();
    const facts = { 'B-coverage': 'Coverage is incomplete' };
    const modelContext: ReportModelContext = { schemaVersion: 'report.model-context.v1',
      scope: { tenantId: 'tenant-a', siteId: 'site-a', cameraIds: [], from: 0, to: 1 }, timezone: 'UTC', generatedAt: '2026-10-30T08:00:00Z',
      facts: { 'B-coverage': { sourceId: 'business', unit: 'coverage', timeBasis: 'report_window', status: 'partial' } }, coverage: [],
      reasoning: { schemaVersion: 'report.reasoning.v1', snapshotHash: 'a'.repeat(64), locale: 'en', syntheticTestData: false, globalFactIds: [],
        units: [{ id: 'B-coverage', subject: 'Coverage', allowedRelations: ['coverage_limits_conclusion'], evidenceFactIds: ['B-coverage'], limitationFactIds: [] }] } };
    const result = selectBrowserReportFacts(facts, new AbortController().signal, jest.fn(), { modelContext });
    await Promise.resolve(); await Promise.resolve();
    worker.onmessage?.({ data: { type: 'selecting', sessionId: worker.postMessage.mock.calls[0][0].sessionId } });
    jest.advanceTimersByTime(45_000);
    expect(worker.terminate).not.toHaveBeenCalled();
    jest.advanceTimersByTime(75_000);
    expect(await result).toBeNull();
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });
  it('allows the observed first download duration but still terminates a stalled load', async () => {
    const worker = mockWorker();
    const result = selectBrowserReportFacts(catalogue, new AbortController().signal, jest.fn());
    await Promise.resolve(); await Promise.resolve();
    jest.advanceTimersByTime(318_360);
    expect(worker.terminate).not.toHaveBeenCalled();
    jest.advanceTimersByTime(600_000 - 318_360);
    expect(await result).toBeNull();
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });
  it('rejects incomplete coverage and ignores messages from another inference run', async () => {
    const worker = mockWorker();
    const receipt = jest.fn();
    const result = selectBrowserReportFacts(catalogue, new AbortController().signal, jest.fn(), { onReceipt: receipt });
    await Promise.resolve(); await Promise.resolve();
    const sessionId = worker.postMessage.mock.calls[0][0].sessionId;
    worker.onmessage?.({ data: { type: 'result', sessionId: 'other-run', text: '{"factIds":["C-001"]}' } });
    expect(worker.terminate).not.toHaveBeenCalled();
    worker.onmessage?.({ data: { type: 'result', sessionId, text: '{"factIds":["C-001"]}', receipt: {
      modelId: 'lfm3', processedFactIds: ['C-001'], batchCount: 1, inputTokens: 100, maxContextTokens: 2048,
      loadMs: 10, inferenceMs: 10, totalMs: 20, isolation: 'csp-native-fetch-blocked',
    } } });
    expect(await result).toBeNull();
    expect(receipt).not.toHaveBeenCalled();
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });
  it('aborts the worker and revokes its asset channel without accepting late output', async () => {
    const worker = mockWorker(); const controller = new AbortController();
    const result = selectBrowserReportFacts(catalogue, controller.signal, jest.fn());
    await Promise.resolve(); await Promise.resolve();
    controller.abort();
    await expect(result).rejects.toMatchObject({ name: 'AbortError' });
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });
});
