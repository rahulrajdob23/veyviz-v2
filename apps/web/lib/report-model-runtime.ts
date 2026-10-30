import { REPORT_RUNTIME_BASE } from './report-model-assets';

/** ORT accepts wasmBinary + a Blob factory; neither requires a native network request. */
export async function loadReportModelRuntime(fetchAsset: (url: string) => Promise<Response>) {
  const [wasm, factory] = await Promise.all([
    fetchAsset(`${REPORT_RUNTIME_BASE}ort-wasm-simd-threaded.jsep.wasm`),
    fetchAsset(`${REPORT_RUNTIME_BASE}ort-wasm-simd-threaded.jsep.mjs`),
  ]);
  if (!wasm.ok || !factory.ok) throw new Error('Runtime unavailable');
  const [wasmBinary, source] = await Promise.all([wasm.arrayBuffer(), factory.text()]);
  const magic = new Uint8Array(wasmBinary, 0, Math.min(4, wasmBinary.byteLength));
  if (magic.length !== 4 || magic[0] !== 0 || magic[1] !== 97 || magic[2] !== 115 || magic[3] !== 109 ||
    wasmBinary.byteLength > 100_000_000 || !source || source.length > 4_000_000) throw new Error('Invalid runtime');
  const mjs = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  return { wasmBinary, wasmPaths: { mjs, wasm: `${REPORT_RUNTIME_BASE}ort-wasm-simd-threaded.jsep.wasm` },
    dispose: () => URL.revokeObjectURL(mjs) };
}
