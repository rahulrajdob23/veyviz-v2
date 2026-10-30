import { loadReportModelRuntime } from './report-model-runtime';
import { REPORT_RUNTIME_BASE } from './report-model-assets';

it('supplies ORT with broker-fetched bytes and a local Blob factory, with explicit disposal', async () => {
  const createDescriptor = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
  const revokeDescriptor = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
  const revoke = jest.fn();
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: jest.fn(() => 'blob:runtime') });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revoke });
  try {
    const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
    const fetchAsset = jest.fn(async (url: string) => new Response(url.endsWith('.wasm') ? bytes : 'export default function(){}'));
    const runtime = await loadReportModelRuntime(fetchAsset);
    expect(fetchAsset.mock.calls.map(([url]) => url)).toEqual([
      `${REPORT_RUNTIME_BASE}ort-wasm-simd-threaded.jsep.wasm`, `${REPORT_RUNTIME_BASE}ort-wasm-simd-threaded.jsep.mjs`,
    ]);
    expect(new Uint8Array(runtime.wasmBinary)).toEqual(bytes);
    expect(runtime.wasmPaths.mjs).toBe('blob:runtime');
    runtime.dispose();
    expect(revoke).toHaveBeenCalledWith('blob:runtime');
  } finally {
    if (createDescriptor) Object.defineProperty(URL, 'createObjectURL', createDescriptor);
    else delete (URL as Partial<typeof URL>).createObjectURL;
    if (revokeDescriptor) Object.defineProperty(URL, 'revokeObjectURL', revokeDescriptor);
    else delete (URL as Partial<typeof URL>).revokeObjectURL;
  }
});

it('fails before model initialization when broker runtime bytes are denied or invalid', async () => {
  await expect(loadReportModelRuntime(async () => new Response('denied', { status: 403 }))).rejects.toThrow('Runtime unavailable');
  await expect(loadReportModelRuntime(async () => new Response('not a wasm binary'))).rejects.toThrow('Invalid runtime');
});
