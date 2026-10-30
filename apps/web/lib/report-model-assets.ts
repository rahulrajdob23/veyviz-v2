import { REPORT_MODEL_PINS, REPORT_RUNTIME_PINS, type ReportAssetPin } from './report-model-pins';
import { readVerifiedReportAsset } from './report-model-integrity';
export type ReportModelId = 'lfm3' | 'qwen3.5-2b';

export const REPORT_MODELS = {
  lfm3: { label: 'LFM3 1.7B', repo: 'onnx-community/LFM3-1.7B-ONNX', revision: 'ab9fec4c681a25bec3b48b0b97a62fc2660a2985' },
  'qwen3.5-2b': { label: 'Qwen3.5 2B', repo: 'onnx-community/Qwen3.5-2B-ONNX-OPT', revision: 'ed446636739bf426e73c5a00714fd8e010d36c21' },
} as const;

export const REPORT_RUNTIME_VERSION = '1.31.0-dev.20260914-8d85527a0';
export const REPORT_RUNTIME_BASE = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${REPORT_RUNTIME_VERSION}/dist/`;
const RUNTIME_FILES = new Set(['ort-wasm-simd-threaded.jsep.wasm', 'ort-wasm-simd-threaded.jsep.mjs']);
const COMMON_FILES = ['config.json', 'generation_config.json', 'tokenizer.json', 'tokenizer_config.json',
  'special_tokens_map.json', 'added_tokens.json', 'chat_template.jinja', 'vocab.json', 'merges.txt',
  'processor_config.json', 'preprocessor_config.json'];

export function isReportModelId(value: unknown): value is ReportModelId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(REPORT_MODELS, value);
}

// Transformers 4.3.2 tokenizer metadata discovery drops its revision option.
export const reportModelRemotePathTemplate = (modelId: ReportModelId) => `{model}/resolve/${REPORT_MODELS[modelId].revision}/`;

function reportModelAssetPin(url: string, modelId: ReportModelId): ReportAssetPin | undefined {
  const model = REPORT_MODELS[modelId];
  const modelBase = `https://huggingface.co/${model.repo}/resolve/${model.revision}/`;
  return url.startsWith(REPORT_RUNTIME_BASE) ? REPORT_RUNTIME_PINS[url.slice(REPORT_RUNTIME_BASE.length)]
    : REPORT_MODEL_PINS[modelId][url.slice(modelBase.length)];
}

/** Library-only metadata: no Range request leaves the worker, and no file body is invented. */
export function reportModelMetadataResponse(raw: string | URL, init: RequestInit | undefined, modelId: ReportModelId): Response | null {
  const url = reportModelAssetUrl(String(raw), modelId);
  if (!url || init?.method !== 'GET' || (init.body !== undefined && init.body !== null) ||
    (init.credentials !== undefined && init.credentials !== 'omit')) return null;
  let headers: Headers;
  try { headers = new Headers(init.headers); } catch { return null; }
  if (Array.from(headers.keys()).length !== 1 || headers.get('Range') !== 'bytes=0-0') return null;
  const pin = reportModelAssetPin(url, modelId);
  if (!pin) return new Response(null, { status: 404 });
  return new Response(null, { status: 200, headers: {
    'Content-Length': String(pin.size), ETag: `"sha256:${pin.sha256}"`,
    'X-Veyviz-Asset-Metadata': 'pinned-manifest',
  } });
}

/** Exact public paths only: the broker never forwards worker-selected headers, queries or bodies. */
export function reportModelAssetUrl(raw: unknown, modelId: ReportModelId): string | null {
  if (typeof raw !== 'string' || raw.length > 512) return null;
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (url.username || url.password || url.search || url.hash || url.protocol !== 'https:') return null;
  if (raw.startsWith(REPORT_RUNTIME_BASE) && RUNTIME_FILES.has(raw.slice(REPORT_RUNTIME_BASE.length))) return url.href;
  const model = REPORT_MODELS[modelId];
  const base = `https://huggingface.co/${model.repo}/resolve/${model.revision}/`;
  if (!raw.startsWith(base)) return null;
  const file = raw.slice(base.length);
  const files = modelId === 'lfm3'
    ? ['onnx/model_q4f16.onnx', 'onnx/model_q4f16.onnx_data']
    : ['decoder_model_merged', 'embed_tokens', 'vision_encoder'].flatMap(name =>
      [`onnx/${name}_q4f16.onnx`, `onnx/${name}_q4f16.onnx_data`]);
  return [...COMMON_FILES, ...files].includes(file) ? url.href : null;
}

export type ReportAssetRequest = { type: 'asset'; sessionId: string; requestId: number; url: string };

export function startReportModelAssetBroker(port: MessagePort, modelId: ReportModelId,
  sessionId: string, signal: AbortSignal, fetcher: typeof fetch = fetch) {
  const active = new Set<number>();
  const seen = new Set<number>();
  let count = 0;
  const close = () => { port.onmessage = null; port.close(); };
  signal.addEventListener('abort', close, { once: true });
  port.onmessage = async ({ data }: MessageEvent<unknown>) => {
    const request = data as Partial<ReportAssetRequest> | null;
    const requestId = request?.requestId;
    const url = reportModelAssetUrl(request?.url, modelId);
    if (!request || Object.keys(request).sort().join(',') !== 'requestId,sessionId,type,url' ||
      request.type !== 'asset' || request.sessionId !== sessionId || !Number.isSafeInteger(requestId) ||
      requestId! < 1 || !url || count++ >= 128 || active.size >= 8 || seen.has(requestId!)) {
      port.postMessage({ type: 'denied', sessionId, requestId });
      return;
    }
    active.add(requestId!);
    seen.add(requestId!);
    try {
      const pin = reportModelAssetPin(url, modelId);
      // The pinned tree has no optional tokenizer file at this allowlisted path.
      if (!pin) { port.postMessage({ type: 'asset-result', sessionId, requestId, status: 404 }); return; }
      let cache: Cache | undefined;
      try { cache = await caches.open('transformers-cache'); } catch { /* Private browsing can disable the asset cache. */ }
      const { bytes, contentType } = await readVerifiedReportAsset(url, pin, signal, fetcher, cache);
      port.postMessage({ type: 'asset-result', sessionId, requestId, status: 200, bytes,
        contentType: contentType ?? 'application/octet-stream' }, [bytes]);
    } catch {
      if (!signal.aborted) port.postMessage({ type: 'denied', sessionId, requestId });
    } finally { active.delete(requestId!); }
  };
  port.start();
  return () => { signal.removeEventListener('abort', close); close(); };
}
