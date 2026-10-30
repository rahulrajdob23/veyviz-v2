import { REPORT_MODELS, REPORT_RUNTIME_BASE, reportModelAssetUrl, startReportModelAssetBroker } from './report-model-assets';

const asset = `https://huggingface.co/${REPORT_MODELS.lfm3.repo}/resolve/${REPORT_MODELS.lfm3.revision}/config.json`;
const sessionId = '12345678-1234-1234-1234-123456789abc';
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
