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
    this.timeoutMs = positiveInt(
      options.timeoutMs ?? process.env.MEDIA_MTX_CONTROL_TIMEOUT_MS,
      3_000,
    );
  }

  async readiness(requestedPaths: unknown): Promise<LiveReadinessData> {
    const requested = parseRequestedPaths(requestedPaths);
    let payload: MediaMtxPathListResponse;
    try {
      payload = await this.fetchPathList();
    } catch (error) {
      if (error instanceof MediaReadinessError && error.status === 503) {
        return { readyPaths: [], detailsByPath: {}, controlUnavailable: true };
      }
      throw error;
    }
    const requestedSet = requested ? new Set(requested) : null;
    const detailsByPath: LiveReadinessData['detailsByPath'] = {};

    for (const item of Array.isArray(payload.items) ? payload.items : []) {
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

  private async fetchPathList(): Promise<MediaMtxPathListResponse> {
    const failures: string[] = [];
    for (const base of this.apiBases) {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
        try {
          const response = await this.fetcher(`${base}/v3/paths/list`, {
            cache: 'no-store',
            redirect: 'error',
            signal: controller.signal,
          });
          if (response.ok) {
            return (await response.json()) as MediaMtxPathListResponse;
          }
          failures.push(`${base} -> HTTP ${response.status}`);
        } catch (error) {
          failures.push(`${base} -> ${error instanceof Error ? error.message : String(error)}`);
        } finally {
          clearTimeout(timeout);
        }
      }
    }

    throw new MediaReadinessError(
      503,
      'MediaMTX control API unavailable',
      'mediamtx_control_unavailable',
    );
  }
}

function parseRequestedPaths(value: unknown): string[] | null {
  if (value === undefined) return null;
  if (!Array.isArray(value) || value.length > 1000) {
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
