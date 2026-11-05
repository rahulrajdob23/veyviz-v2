class MediaReadinessError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, message: string, code: string) {
    super(message);
    this.name = 'MediaReadinessError';
    this.status = status;
    this.code = code;
  }
}

type MediaMtxPathListResponse = {
  pageCount?: unknown;
  itemCount?: unknown;
  items?: Array<{
    name?: unknown;
    ready?: unknown;
    tracks?: unknown;
  }>;
};

export type LiveReadinessData = {
  readyPaths: string[];
  detailsByPath: Record<
    string,
    {
      tracks: string[];
      codec: string | null;
      browserPlayable: boolean;
    }
  >;
  controlUnavailable: boolean;
};

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

export class MediaReadinessService {
  private readonly fetcher: Fetcher;
  private readonly apiBases: string[];
  private readonly timeoutMs: number;

  constructor(fetcher: Fetcher = fetch, options: { apiBase?: string; timeoutMs?: number } = {}) {
    this.fetcher = fetcher;
    this.apiBases = resolveApiBases(options.apiBase ?? process.env.MEDIA_MTX_CONTROL_API_BASE);
    this.timeoutMs = Math.min(3_000, positiveInt(
      options.timeoutMs ?? process.env.MEDIA_MTX_CONTROL_TIMEOUT_MS,
      3_000,
    ));
  }

  async readiness(requestedPaths: unknown, source: 'request' | 'validated-inventory' = 'request'): Promise<LiveReadinessData> {
    // Inventory contains at most 1,000 authorized rows and derives three candidates per camera.
    const requested = parseRequestedPaths(requestedPaths, source === 'validated-inventory' ? 3000 : 1000);
    let payloads: MediaMtxPathListResponse[];
    try {
      payloads = await this.fetchPathList(requested);
    } catch (error) {
      if (error instanceof MediaReadinessError && error.status === 503) {
        return { readyPaths: [], detailsByPath: {}, controlUnavailable: true };
      }
      throw error;
    }
    const requestedSet = requested ? new Set(requested) : null;
    const detailsByPath: LiveReadinessData['detailsByPath'] = {};

    for (const item of payloads.flatMap((payload) => payload.items ?? [])) {
      if (item?.ready !== true) continue;
      const path = normalizePath(item.name);
      if (!path || (requestedSet && !requestedSet.has(path))) continue;

      const tracks = Array.isArray(item.tracks)
        ? item.tracks
            .map((track) => (typeof track === 'string' ? track.trim() : ''))
            .filter(Boolean)
        : [];
      const codec = normalizeCodec(tracks[0]);
      detailsByPath[path] = {
        tracks,
        codec,
        browserPlayable: codec !== null && isBrowserPlayable(codec),
      };
    }

    return {
      readyPaths: Object.keys(detailsByPath),
      detailsByPath,
      controlUnavailable: false,
    };
  }

  private async fetchPathList(requested: string[] | null): Promise<MediaMtxPathListResponse[]> {
    const deadline = Date.now() + this.timeoutMs;
    const payloads: MediaMtxPathListResponse[] = [];
    const remaining = requested ? new Set(requested) : null;
    const seenPaths = new Set<string>();
    for (let page = 0; page < 20; page += 1) {
      let payload: MediaMtxPathListResponse | undefined;
      for (const base of this.apiBases) {
        const remainingMs = deadline - Date.now();
        if (remainingMs <= 0) break;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), remainingMs);
        try {
          const response = await this.fetcher(`${base}/v3/paths/list?page=${page}&itemsPerPage=500`, {
            cache: 'no-store', redirect: 'error', signal: controller.signal,
          });
          if (!response.ok || !response.body) continue;
          const reader = response.body.getReader();
          const chunks: Uint8Array[] = [];
          let size = 0;
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > 2_000_000) { await reader.cancel(); throw new Error('body too large'); }
            chunks.push(value);
          }
          const bytes = new Uint8Array(size);
          let offset = 0;
          for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
          const candidate = JSON.parse(new TextDecoder().decode(bytes)) as MediaMtxPathListResponse;
          if (!Array.isArray(candidate.items) || !Number.isSafeInteger(candidate.pageCount) ||
              (candidate.pageCount as number) < 0 || !Number.isSafeInteger(candidate.itemCount) ||
              (candidate.itemCount as number) < 0 || candidate.items.length > 500 ||
              (candidate.pageCount === 0 && candidate.itemCount !== 0)) throw new Error('invalid page');
          payload = candidate;
          break;
        } catch {
          // A failed or malformed page is unknown, not an empty inventory.
        } finally {
          clearTimeout(timeout);
        }
      }
      if (!payload) break;
      if (payloads.length && (payload.pageCount !== payloads[0].pageCount ||
          payload.itemCount !== payloads[0].itemCount)) break;
      const names = payload.items!.map((item) => normalizePath(item?.name));
      if (names.some((name) => !name || seenPaths.has(name)) ||
          new Set(names).size !== names.length) break;
      for (const name of names) seenPaths.add(name);
      if (seenPaths.size > (payload.itemCount as number)) break;
      payloads.push(payload);
      for (const name of names) remaining?.delete(name);
      if (remaining && remaining.size === 0) return payloads;
      if (page + 1 >= (payload.pageCount as number)) {
        // A successful but truncated or inconsistent scan cannot establish absence.
        if (seenPaths.size !== payload.itemCount) break;
        return payloads;
      }
    }
    throw new MediaReadinessError(503, 'MediaMTX control API unavailable', 'mediamtx_control_unavailable');
  }

}

function parseRequestedPaths(value: unknown, limit: number): string[] {
  if (!Array.isArray(value) || value.length > limit) {
    throw new MediaReadinessError(400, 'paths are invalid', 'paths_invalid');
  }
  const paths = value.map(normalizePath);
  if (paths.some((path) => !path)) {
    throw new MediaReadinessError(400, 'paths are invalid', 'paths_invalid');
  }
  return [...new Set(paths)];
}

function normalizePath(value: unknown): string {
  return typeof value === 'string' ? value.trim().replace(/^\/+/, '').replace(/\/+$/, '') : '';
}

function normalizeCodec(track: string | undefined): string | null {
  const normalized = track?.trim().toLowerCase();
  if (!normalized) return null;
  if (normalized === 'h265' || normalized === 'hevc') return 'h265';
  return normalized;
}

function isBrowserPlayable(codec: string): boolean {
  return ['h264', 'vp8', 'vp9', 'av1'].includes(codec);
}

function resolveApiBases(value: string | undefined): string[] {
  const configured = (value?.trim() || 'http://mediamtx:9997').replace(/\/$/, '');
  const bases = [configured];
  try {
    const url = new URL(configured);
    if (url.protocol === 'http:') {
      url.protocol = 'https:';
      bases.push(url.toString().replace(/\/$/, ''));
    }
  } catch {
    // The fetch failures are translated to the owner availability error.
  }
  return [...new Set(bases)];
}

function positiveInt(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}
