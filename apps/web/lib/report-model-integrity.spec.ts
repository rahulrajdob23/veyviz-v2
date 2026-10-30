import { createHash, webcrypto } from 'node:crypto';
import { readVerifiedReportAsset } from './report-model-integrity';
import { REPORT_MODEL_PINS, REPORT_RUNTIME_PINS } from './report-model-pins';

const bytes = new TextEncoder().encode('trusted-public-asset');
const pin = { size: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') };
const url = 'https://public.example/pinned-asset';
const signal = new AbortController().signal;
beforeAll(() => {
  if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, 'crypto', { configurable: true, value: webcrypto });
});
const cacheMock = (value?: string) => ({ match: jest.fn(async () => value === undefined ? undefined : new Response(value)),
  delete: jest.fn(async () => true), put: jest.fn(async (_url: string, response: Response) => { await response.arrayBuffer(); }) });

it('hashes cached bytes before use, evicts poison and refuses network replacement within that run', async () => {
  const cache = cacheMock('x'.repeat(bytes.length)); const fetcher = jest.fn();
  await expect(readVerifiedReportAsset(url, pin, signal, fetcher, cache as unknown as Cache)).rejects.toThrow('checksum mismatch');
  expect(cache.delete).toHaveBeenCalledWith(url);
  expect(fetcher).not.toHaveBeenCalled();
  expect(cache.put).not.toHaveBeenCalled();
});

it('rejects same-length tampering by checksum, including an executable runtime factory', async () => {
  const factory = new TextEncoder().encode('export default 1;');
  const expected = { size: factory.length, sha256: createHash('sha256').update(factory).digest('hex') };
  const fetcher = jest.fn(async () => new Response('export default 2;'));
  const cache = cacheMock();
  await expect(readVerifiedReportAsset(url, expected, signal, fetcher, cache as unknown as Cache)).rejects.toThrow('checksum mismatch');
  expect(cache.put).not.toHaveBeenCalled();
});

it('checks complete length and digest before caching/transferring successful network data', async () => {
  const cache = cacheMock();
  const fetcher = jest.fn(async () => new Response(bytes));
  const result = await readVerifiedReportAsset(url, pin, signal, fetcher, cache as unknown as Cache);
  expect(new Uint8Array(result.bytes)).toEqual(bytes);
  expect(cache.put).toHaveBeenCalledTimes(1);
  expect(fetcher).toHaveBeenCalledWith(url, { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', signal });
});

it('pins every permitted executable runtime and quantized model shard without downloading weights', () => {
  for (const files of [...Object.values(REPORT_MODEL_PINS), REPORT_RUNTIME_PINS]) {
    for (const asset of Object.values(files)) {
      expect(asset.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(asset.size).toBeGreaterThan(0);
    }
  }
  expect(REPORT_RUNTIME_PINS['ort-wasm-simd-threaded.jsep.wasm'].size).toBe(28352885);
  expect(REPORT_MODEL_PINS.lfm3['onnx/model_q4f16.onnx_data'].sha256).toBe('7a83bb217011b85cdab7f0d42806f32b86dc4365201fd5a68bffa5b41f40cce7');
});
