import type { ReportData } from '@veyviz/shared';
import { isReportFactCatalogue } from './report-browser-quality';
import { parseReportModelOutput } from './report-model-analysis';
import { selectBrowserReportFacts, supportsBrowserReportAi, type BrowserReportRequest, type BrowserReportStatus } from './report-browser-summary';
import { type ReportModelId } from './report-model-assets';
import { validReportModelReceipt, type ReportModelReceipt } from './report-model-receipt';
import { validReportModelContext } from './report-model-context';

export type ReportComparisonVariant = {
  kind: 'fallback' | 'model'; modelId?: ReportModelId; data: ReportData; html: string;
  pdfBase64: string; filename: string; sha256: string;
};
export type ReportModelComparison = {
  modelId: ReportModelId; outcome: 'complete' | 'unavailable'; snapshotHash: string;
  receipt?: ReportModelReceipt; variants?: ReportComparisonVariant[]; factIds?: string[];
};

export function reportPdfBytes(base64: string) {
  if (typeof base64 !== 'string' || base64.length < 16 || base64.length > 70_000_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    throw new Error('Invalid PDF');
  }
  const binary = atob(base64);
  if (!binary.startsWith('%PDF-')) throw new Error('Invalid PDF');
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

async function validVariants(value: unknown, snapshotHash: string, modelId: ReportModelId, reportId: string): Promise<ReportComparisonVariant[]> {
  const comparison = value as { snapshotHash?: unknown; variants?: unknown } | undefined;
  if (comparison?.snapshotHash !== snapshotHash || !Array.isArray(comparison.variants) || comparison.variants.length !== 2) throw new Error('Snapshot mismatch');
  const variants = comparison.variants as ReportComparisonVariant[];
  if (variants.filter(row => row.kind === 'fallback').length !== 1 || variants.filter(row => row.kind === 'model').length !== 1) throw new Error('Invalid variants');
  for (const variant of variants) {
    if (variant.data?.meta?.reportId !== reportId || typeof variant.html !== 'string' || !variant.html ||
      (variant.kind === 'model' && variant.modelId !== modelId) ||
      typeof variant.filename !== 'string' || !/^[a-zA-Z0-9_.-]{1,180}\.pdf$/.test(variant.filename) || !/^[a-f0-9]{64}$/.test(variant.sha256)) throw new Error('Invalid variant');
    const bytes = reportPdfBytes(variant.pdfBase64);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const sha = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
    if (sha !== variant.sha256) throw new Error('PDF checksum mismatch');
  }
  return variants;
}

/** Exactly one owner read: every model/variant is authorized against this frozen run. */
export async function compareReportModels(input: {
  request: BrowserReportRequest;
  fetcher: (url: string, init: RequestInit) => Promise<Response>;
  signal: AbortSignal;
  onStatus: (status: BrowserReportStatus) => void;
  onResult: (result: ReportModelComparison) => void;
  supported?: () => boolean;
  infer?: typeof selectBrowserReportFacts;
}): Promise<{ snapshotHash: string; results: ReportModelComparison[] }> {
  if (input.signal.aborted) throw new DOMException('Aborted', 'AbortError');
  if (!(input.supported ?? supportsBrowserReportAi)()) throw new Error('WebGPU unavailable');
  const post = (browserSummary: unknown) => input.fetcher('/web-api/reports/template-data', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', signal: input.signal,
    body: JSON.stringify({ ...input.request, browserSummary }),
  });
  const response = await post({ phase: 'prepare' });
  if (!response.ok) throw new Error('Report preparation failed');
  const prepared = await response.json() as { data?: ReportData; browserSummary?: {
    reportRunId?: string; snapshotHash?: string; catalogue?: unknown; modelContext?: unknown;
  } };
  const summary = prepared.browserSummary;
  if (!summary || typeof summary.reportRunId !== 'string' || summary.reportRunId !== prepared.data?.meta?.reportId ||
    typeof summary.snapshotHash !== 'string' || !/^[a-f0-9]{64}$/.test(summary.snapshotHash) || !isReportFactCatalogue(summary.catalogue)) throw new Error('Frozen report unavailable');
  const { catalogue, snapshotHash, reportRunId, modelContext } = summary;
  if (!validReportModelContext(modelContext, catalogue)) throw new Error('Evidence provenance unavailable');
  const results: ReportModelComparison[] = [];
  for (const modelId of ['lfm3', 'qwen3.5-2b'] as const) {
    if (input.signal.aborted) throw new DOMException('Aborted', 'AbortError');
    let result: ReportModelComparison;
    try {
      let receipt: ReportModelReceipt | undefined;
      const text = await (input.infer ?? selectBrowserReportFacts)(catalogue, input.signal, input.onStatus,
        { modelId, benchmark: true, modelContext, onReceipt: value => { receipt = value; } });
      if (input.signal.aborted) throw new DOMException('Aborted', 'AbortError');
      const output = text === null ? null : parseReportModelOutput(text, catalogue, modelContext);
      if (!output || !validReportModelReceipt(receipt, catalogue, modelId) || receipt.warmInferenceMs === undefined) throw new Error('Model unavailable');
      const { factIds } = output;
      const compared = await post({ phase: 'compare', reportRunId, modelId, snapshotHash, factIds, processedFactIds: receipt.processedFactIds,
        ...('interpretation' in output ? { interpretation: output.interpretation } : {}) });
      if (!compared.ok) throw new Error('Comparison unavailable');
      const payload = await compared.json() as { comparison?: unknown };
      const variants = await validVariants(payload.comparison, snapshotHash, modelId, reportRunId);
      result = { modelId, outcome: 'complete', snapshotHash, receipt, variants, factIds };
    } catch {
      if (input.signal.aborted) throw new DOMException('Aborted', 'AbortError');
      result = { modelId, outcome: 'unavailable', snapshotHash };
    }
    results.push(result);
    input.onResult(result);
  }
  return { snapshotHash, results };
}
