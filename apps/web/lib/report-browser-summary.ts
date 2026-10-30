import type { ReportData } from '@veyviz/shared';
import { isReportFactCatalogue, parseReportFactSelection } from './report-browser-quality';

export type BrowserReportStatus = 'idle' | 'loading' | 'selecting' | 'ready' | 'fallback';
export type BrowserReportRequest = {
  idempotencyKey: string;
  windowMs?: number;
  site?: string;
  timezone?: string;
};
export type BrowserReportPreview = { data: ReportData; html: string };
type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export function supportsBrowserReportAi() {
  return typeof window !== 'undefined' && window.isSecureContext && typeof Worker !== 'undefined' &&
    Boolean((navigator as Navigator & { gpu?: unknown }).gpu);
}

export async function selectBrowserReportFacts(
  catalogue: Record<string, string>, signal: AbortSignal,
  onStatus: (status: BrowserReportStatus) => void,
): Promise<string | null> {
  const { createReportSummaryWorker } = await import('./report-browser-worker-client');
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new DOMException('Aborted', 'AbortError')); return; }
    const worker = createReportSummaryWorker();
    let finished = false;
    let timer: ReturnType<typeof setTimeout>;
    const finish = (text: string | null, aborted = false) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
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
      const message = event.data as { type?: string; text?: unknown } | null;
      if (message?.type === 'selecting') {
        clearTimeout(timer);
        timer = setTimeout(() => finish(null), 45_000);
        onStatus('selecting');
      } else if (message?.type === 'result') {
        finish(typeof message.text === 'string' ? message.text : null);
      } else if (message?.type === 'fallback') finish(null);
    };
    onStatus('loading');
    worker.postMessage({ catalogue });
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
      reportRunId?: string; catalogue?: unknown; finalized?: boolean;
    } };
    if (deviceSignal.aborted) throw new DOMException('Aborted', 'AbortError');
    const summary = preview.browserSummary;
    if (!summary || typeof summary.reportRunId !== 'string' || !preview.data?.meta ||
      typeof preview.html !== 'string' || !preview.html) throw new Error('invalid preview');
    if (summary.finalized) { onStatus('ready'); return preview; }
    if (!isReportFactCatalogue(summary.catalogue)) throw new Error('insufficient facts');
    const text = await (input.infer ?? selectBrowserReportFacts)(summary.catalogue, deviceSignal, onStatus);
    if (deviceSignal.aborted) throw new DOMException('Aborted', 'AbortError');
    const factIds = text === null ? null : parseReportFactSelection(text, summary.catalogue);
    if (!factIds) throw new Error('invalid selection');
    const committed = await post({ phase: 'commit', reportRunId: summary.reportRunId, factIds });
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
