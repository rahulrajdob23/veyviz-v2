import type { ReportData } from '@veyviz/shared';
import { isReportFactCatalogue } from './report-browser-quality';
import { parseReportModelOutput } from './report-model-analysis';
import { startReportModelAssetBroker, type ReportModelId } from './report-model-assets';
import { validReportModelReceipt, type ReportModelReceipt } from './report-model-receipt';
import { validReportModelContext, type ReportModelContext } from './report-model-context';

export type BrowserReportStatus = 'idle' | 'loading' | 'selecting' | 'ready' | 'fallback';
export type BrowserReportRequest = {
  idempotencyKey: string;
  windowMs?: number;
  site?: string;
  timezone?: string;
};
export type BrowserReportPreview = { data: ReportData; html: string };
type Fetcher = (url: string, init: RequestInit) => Promise<Response>;
export type BrowserReportInferenceOptions = {
  modelId?: ReportModelId;
  benchmark?: boolean;
  modelContext?: ReportModelContext;
  onReceipt?: (receipt: ReportModelReceipt) => void;
};

export function supportsBrowserReportAi() {
  return typeof window !== 'undefined' && window.isSecureContext && typeof Worker !== 'undefined' &&
    Boolean((navigator as Navigator & { gpu?: unknown }).gpu);
}

export async function selectBrowserReportFacts(
  catalogue: Record<string, string>, signal: AbortSignal,
  onStatus: (status: BrowserReportStatus) => void,
  options: BrowserReportInferenceOptions = {},
): Promise<string | null> {
  const { createReportSummaryWorker } = await import('./report-browser-worker-client');
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new DOMException('Aborted', 'AbortError')); return; }
    if (typeof MessageChannel === 'undefined' || !isReportFactCatalogue(catalogue) ||
      (options.modelContext !== undefined && !validReportModelContext(options.modelContext, catalogue))) { resolve(null); return; }
    const worker = createReportSummaryWorker();
    const channel = new MessageChannel();
    const sessionId = crypto.randomUUID();
    const modelId = options.modelId ?? 'lfm3';
    const assets = new AbortController();
    const stopBroker = startReportModelAssetBroker(channel.port1, modelId, sessionId, assets.signal);
    let finished = false;
    let timer: ReturnType<typeof setTimeout>;
    const totalTimer = setTimeout(() => finish(null), 900_000);
    const finish = (text: string | null, aborted = false) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      clearTimeout(totalTimer);
      signal.removeEventListener('abort', abort);
      assets.abort();
      stopBroker();
      channel.port2.close();
      worker.terminate();
      if (aborted) reject(new DOMException('Aborted', 'AbortError'));
      else resolve(text);
    };
    const abort = () => finish(null, true);
    signal.addEventListener('abort', abort, { once: true });
    // Termination releases model memory and also stops a stalled download or GPU request.
    // The initial weight download can take over five minutes on a supported GPU device.
    timer = setTimeout(() => finish(null), 600_000);
    worker.onerror = () => finish(null);
    worker.onmessageerror = () => finish(null);
    worker.onmessage = (event: MessageEvent<unknown>) => {
      const message = event.data as { type?: string; sessionId?: string; text?: unknown; receipt?: unknown } | null;
      if (message?.sessionId !== sessionId) return;
      if (message?.type === 'selecting') {
        clearTimeout(timer);
        timer = setTimeout(() => finish(null), options.modelContext?.reasoning ? 120_000 : 45_000);
        onStatus('selecting');
      } else if (message?.type === 'result') {
        if (!validReportModelReceipt(message.receipt, catalogue, modelId) || typeof message.text !== 'string' ||
          !parseReportModelOutput(message.text, catalogue, options.modelContext)) { finish(null); return; }
        options.onReceipt?.(message.receipt);
        finish(message.text);
      } else if (message?.type === 'fallback') finish(null);
    };
    onStatus('loading');
    worker.postMessage({ catalogue, modelId, sessionId, port: channel.port2, benchmark: options.benchmark ?? false,
      modelContext: options.modelContext ?? null }, [channel.port2]);
  });
}

export async function populateBrowserReport(input: {
  request: BrowserReportRequest;
  fetcher: Fetcher;
  signal: AbortSignal;
  skipSignal?: AbortSignal;
  onStatus: (status: BrowserReportStatus) => void;
  supported?: () => boolean;
  infer?: typeof selectBrowserReportFacts;
}): Promise<BrowserReportPreview | null> {
  const { request, fetcher, signal, onStatus } = input;
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  if (!(input.supported ?? supportsBrowserReportAi)()) { onStatus('fallback'); return null; }
  const deviceController = new AbortController();
  const abortDevice = () => deviceController.abort();
  signal.addEventListener('abort', abortDevice, { once: true });
  input.skipSignal?.addEventListener('abort', abortDevice, { once: true });
  if (input.skipSignal?.aborted) deviceController.abort();
  const deviceSignal = deviceController.signal;
  const post = (browserSummary: unknown) => fetcher('/web-api/reports/template-data', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', signal: deviceSignal,
    body: JSON.stringify({ ...request, browserSummary }),
  });
  let preparationSucceeded = false;
  try {
    const prepared = await post({ phase: 'prepare' });
    if (!prepared.ok) throw new Error('prepare failed');
    preparationSucceeded = true;
    const preview = await prepared.json() as BrowserReportPreview & { browserSummary?: {
      reportRunId?: string; catalogue?: unknown; finalized?: boolean; snapshotHash?: string; modelContext?: unknown;
    } };
    if (deviceSignal.aborted) throw new DOMException('Aborted', 'AbortError');
    const summary = preview.browserSummary;
    if (!summary || typeof summary.reportRunId !== 'string' || !preview.data?.meta ||
      typeof preview.html !== 'string' || !preview.html) throw new Error('invalid preview');
    if (summary.finalized) { onStatus('idle'); return preview; }
    if (!isReportFactCatalogue(summary.catalogue)) throw new Error('insufficient facts');
    if (summary.snapshotHash && !validReportModelContext(summary.modelContext, summary.catalogue)) throw new Error('missing evidence provenance');
    let receipt: ReportModelReceipt | undefined;
    const text = await (input.infer ?? selectBrowserReportFacts)(summary.catalogue, deviceSignal, onStatus, {
      modelId: 'lfm3', onReceipt: value => { receipt = value; },
      ...(validReportModelContext(summary.modelContext, summary.catalogue) ? { modelContext: summary.modelContext } : {}),
    });
    if (deviceSignal.aborted) throw new DOMException('Aborted', 'AbortError');
    const output = text === null ? null : parseReportModelOutput(text, summary.catalogue,
      validReportModelContext(summary.modelContext, summary.catalogue) ? summary.modelContext : undefined);
    if (!output) throw new Error('invalid analysis');
    const { factIds } = output;
    if (summary.snapshotHash && (!/^[a-f0-9]{64}$/.test(summary.snapshotHash) ||
      !validReportModelReceipt(receipt, summary.catalogue, 'lfm3'))) throw new Error('incomplete model coverage');
    const committed = await post({ phase: 'commit', reportRunId: summary.reportRunId, factIds,
      ...('interpretation' in output ? { interpretation: output.interpretation } : {}),
      ...(summary.snapshotHash ? { snapshotHash: summary.snapshotHash, modelId: 'lfm3', processedFactIds: receipt!.processedFactIds } : {}),
    });
    if (!committed.ok) throw new Error('commit failed');
    const result = await committed.json() as BrowserReportPreview;
    if (deviceSignal.aborted) throw new DOMException('Aborted', 'AbortError');
    if (!result.data?.meta || typeof result.html !== 'string' || !result.html ||
      result.data.meta.reportId !== preview.data.meta.reportId) throw new Error('invalid committed report');
    onStatus('ready');
    return result;
  } catch (error) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    // A failed facts request cannot be repaired by silently starting another one.
    if (!preparationSucceeded && !input.skipSignal?.aborted) throw error;
    onStatus('fallback');
    return null;
  } finally {
    signal.removeEventListener('abort', abortDevice);
    input.skipSignal?.removeEventListener('abort', abortDevice);
  }
}
