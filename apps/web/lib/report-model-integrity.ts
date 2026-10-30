import type { ReportAssetPin } from './report-model-pins';

async function verifiedBytes(response: Response, pin: ReportAssetPin, signal: AbortSignal) {
  if (!response.ok || !response.body || signal.aborted || !Number.isSafeInteger(pin.size) || pin.size < 1 || pin.size > 2_147_483_648) throw new Error('Public asset unavailable');
  const bytes = new Uint8Array(pin.size);
  const reader = response.body.getReader();
  let offset = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (signal.aborted) throw new Error('Asset cancelled');
      if (done) break;
      if (offset + value.byteLength > pin.size) throw new Error('Asset size mismatch');
      bytes.set(value, offset);
      offset += value.byteLength;
    }
    if (offset !== pin.size) throw new Error('Asset size mismatch');
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const hash = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
    if (hash !== pin.sha256 || signal.aborted) throw new Error('Asset checksum mismatch');
    return bytes.buffer;
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}

/** Cached bytes are untrusted too; mismatches are evicted and this run fails closed. */
export async function readVerifiedReportAsset(url: string, pin: ReportAssetPin, signal: AbortSignal,
  fetcher: typeof fetch, cache?: Cache) {
  const cached = await cache?.match(url);
  if (cached) {
    try { return { bytes: await verifiedBytes(cached, pin, signal), contentType: cached.headers.get('Content-Type') }; }
    catch (error) { await cache!.delete(url).catch(() => undefined); throw error; }
  }
  const response = await fetcher(url, { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', signal });
  const bytes = await verifiedBytes(response, pin, signal);
  const contentType = response.headers.get('Content-Type') ?? 'application/octet-stream';
  if (cache && !signal.aborted) {
    // Stream the already verified buffer into disk cache without Response copying
    // a gigabyte BufferSource. A quota failure need not discard verified weights.
    const stream = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new Uint8Array(bytes)); controller.close(); } });
    await cache.put(url, new Response(stream, { headers: { 'Content-Type': contentType } })).catch(() => undefined);
  }
  if (signal.aborted) throw new Error('Asset cancelled');
  return { bytes, contentType };
}
