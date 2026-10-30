import { webcrypto } from 'node:crypto';
import { REPORT_MODELS, REPORT_RUNTIME_BASE, reportModelAssetUrl, reportModelMetadataResponse,
  reportModelRemotePathTemplate, startReportModelAssetBroker } from './report-model-assets';

const asset = `https://huggingface.co/${REPORT_MODELS.lfm3.repo}/resolve/${REPORT_MODELS.lfm3.revision}/config.json`;
const sessionId = '12345678-1234-1234-1234-123456789abc';
beforeAll(() => {
  if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, 'crypto', { configurable: true, value: webcrypto });
});
function portMock() {
  return { onmessage: null as null | ((event: MessageEvent) => void), start: jest.fn(), close: jest.fn(), postMessage: jest.fn() };
}

it.each([
  'https://example.com/config.json', 'https://staging.veyviz.com/web-api/reports/summary',
  `${asset}?report=secret`, `${asset}#secret`, asset.replace('https://', 'https://user:password@'),
  asset.replace(REPORT_MODELS.lfm3.revision, 'main'), `${REPORT_RUNTIME_BASE}unknown.mjs`,
  asset.replace('/config.json', '/../../private.json'),
])('denies worker-controlled destinations and unpinned paths: %s', url => {
  expect(reportModelAssetUrl(url, 'lfm3')).toBeNull();
});

it('allows only the selected immutable model and pinned runtime assets', () => {
  expect(reportModelAssetUrl(asset, 'lfm3')).toBe(asset);
  expect(reportModelAssetUrl(asset, 'qwen3.5-2b')).toBeNull();
  expect(reportModelAssetUrl(`${REPORT_RUNTIME_BASE}ort-wasm-simd-threaded.jsep.wasm`, 'lfm3')).toBeTruthy();
});

it('rejects credentials, bodies, custom headers, replayed IDs and wrong run channels before fetch', async () => {
  const port = portMock(); const controller = new AbortController();
  const fetcher = jest.fn().mockResolvedValue(new Response('{}', { status: 200 }));
  const stop = startReportModelAssetBroker(port as unknown as MessagePort, 'lfm3', sessionId, controller.signal, fetcher);
  const message = { type: 'asset', sessionId, requestId: 1, url: asset };
  for (const extra of [{ body: 'report facts' }, { headers: { Authorization: 'secret' } }, { credentials: 'include' }, { sessionId: 'other-run' }]) {
    await port.onmessage!({ data: { ...message, ...extra } } as MessageEvent);
  }
  expect(fetcher).not.toHaveBeenCalled();
  await port.onmessage!({ data: message } as MessageEvent);
  expect(fetcher).toHaveBeenCalledWith(asset, { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', signal: controller.signal });
  // Correct destination alone is insufficient: '{}' does not match the pinned config bytes.
  expect(port.postMessage).toHaveBeenLastCalledWith({ type: 'denied', sessionId, requestId: 1 });
  await port.onmessage!({ data: message } as MessageEvent);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(port.postMessage).toHaveBeenLastCalledWith({ type: 'denied', sessionId, requestId: 1 });
  stop();
});

it('revokes the broker immediately on cancellation', () => {
  const port = portMock(); const controller = new AbortController();
  startReportModelAssetBroker(port as unknown as MessagePort, 'lfm3', sessionId, controller.signal, jest.fn());
  controller.abort();
  expect(port.onmessage).toBeNull();
  expect(port.close).toHaveBeenCalledTimes(1);
});

it.each(['lfm3', 'qwen3.5-2b'] as const)('keeps revisionless HF tokenizer metadata discovery pinned for %s', modelId => {
  const model = REPORT_MODELS[modelId];
  // Actual 4.3.2 get_tokenizer_files calls get_file_metadata(..., {}) with no revision.
  const remote = `https://huggingface.co/${reportModelRemotePathTemplate(modelId)}`
    .replace('{model}', model.repo).replace('{revision}', 'main') + 'tokenizer_config.json';
  expect(remote).toContain(`/resolve/${model.revision}/`);
  const metadata = reportModelMetadataResponse(remote, { method: 'GET', cache: 'no-store', headers: new Headers({ Range: 'bytes=0-0' }) }, modelId);
  expect(metadata?.status).toBe(200);
  expect(metadata?.body).toBeNull();
  expect(metadata?.headers.get('Content-Length')).toBe(modelId === 'lfm3' ? '14262' : '10069');
  expect(metadata?.headers.get('ETag')).toMatch(/^"sha256:[a-f0-9]{64}"$/);
});

it('answers only exact pinned metadata checks and denies unpinned/foreign/header/body variants', () => {
  expect(reportModelMetadataResponse(asset.replace('config.json', 'added_tokens.json'),
    { method: 'GET', headers: { Range: 'bytes=0-0' } }, 'lfm3')?.status).toBe(404);
  for (const raw of [asset.replace(REPORT_MODELS.lfm3.revision, 'main'), `${asset}?data=private`, 'https://example.com/config.json']) {
    expect(reportModelMetadataResponse(raw, { method: 'GET', headers: { Range: 'bytes=0-0' } }, 'lfm3')).toBeNull();
  }
  for (const init of [{ method: 'HEAD', headers: { Range: 'bytes=0-0' } },
    { method: 'GET', headers: { Range: 'bytes=1-10' } },
    { method: 'GET', headers: { Range: 'bytes=0-0', Authorization: 'secret' } },
    { method: 'GET', headers: { Range: 'bytes=0-0' }, credentials: 'include' },
    { method: 'GET', headers: { Range: 'bytes=0-0' }, body: '' }] as RequestInit[]) {
    expect(reportModelMetadataResponse(asset, init, 'lfm3')).toBeNull();
  }
});

it('transfers a complete verified public file through the real broker after metadata discovery', async () => {
  const url = asset.replace('config.json', 'special_tokens_map.json');
  // Exact 92-byte public file at the immutable LFM revision; its SHA is pinned in the manifest.
  const fixture = Buffer.from('ewogICJib3NfdG9rZW4iOiAiPHxzdGFydG9mdGV4dHw+IiwKICAiZW9zX3Rva2VuIjogIjx8aW1fZW5kfD4iLAogICJwYWRfdG9rZW4iOiAiPHxwYWR8PiIKfQo=', 'base64');
  const port = portMock(); const controller = new AbortController();
  const fetcher = jest.fn(async () => new Response(fixture));
  const stop = startReportModelAssetBroker(port as unknown as MessagePort, 'lfm3', sessionId, controller.signal, fetcher);
  try {
    const metadata = reportModelMetadataResponse(url, { method: 'GET', headers: { Range: 'bytes=0-0' } }, 'lfm3');
    expect(metadata?.headers.get('Content-Length')).toBe('92');
    expect(fetcher).not.toHaveBeenCalled();
    await port.onmessage!({ data: { type: 'asset', sessionId, requestId: 1, url } } as MessageEvent);
    expect(fetcher).toHaveBeenCalledWith(url, { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', signal: controller.signal });
    const [message, transfer] = port.postMessage.mock.calls.at(-1)!;
    expect(message.type).toBe('asset-result'); expect(message.status).toBe(200);
    expect(Buffer.from(message.bytes)).toEqual(fixture);
    expect(transfer).toEqual([message.bytes]);
  } finally { stop(); }
});
