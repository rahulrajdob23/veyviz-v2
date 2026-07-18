class ViewerAuthorityError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, message: string, code: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export type MediaMtxWebRtcSession = {
  id: string;
  protocol: 'rtsp' | 'webrtc';
  path?: string;
  createdAt?: number;
};

type Options = {
  fetch?: typeof fetch;
  baseUrl?: string;
  timeoutMs?: number;
  retryDelaysMs?: number[];
  sleep?: (delayMs: number) => Promise<void>;
  pageSize?: number;
  maxPages?: number;
};

export class MediaMtxReaderControl {
  private readonly fetchImpl: typeof fetch;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly retryDelaysMs: number[];
  private readonly sleep: (delayMs: number) => Promise<void>;
  private readonly pageSize: number;
  private readonly maxPages: number;

  constructor(options: Options = {}) {
    this.fetchImpl = options.fetch ?? fetch;
    this.baseUrl = validBaseUrl(
      options.baseUrl ?? process.env.MEDIA_MTX_CONTROL_API_BASE ?? 'https://mediamtx:9997',
    );
    this.timeoutMs = bounded(options.timeoutMs ?? 1_000, 100, 5_000);
    this.retryDelaysMs = (options.retryDelaysMs ?? [100, 250, 500]).map((value) =>
      bounded(value, 0, 2_000),
    );
    this.sleep =
      options.sleep ?? ((delayMs) => new Promise((resolve) => setTimeout(resolve, delayMs)));
    this.pageSize = bounded(options.pageSize ?? 100, 1, 1_000);
    this.maxPages = bounded(options.maxPages ?? 1_000, 1, 10_000);
  }

  async getExact(
    mediaSessionId: string,
    protocol: 'rtsp' | 'webrtc' = 'webrtc',
  ): Promise<MediaMtxWebRtcSession | null> {
    const id = exactUuid(mediaSessionId);
    const response = await this.request(
      `/v3/${family(protocol)}/get/${encodeURIComponent(id)}`,
      'GET',
    );
    if (response.status === 404) return null;
    if (!response.ok) throw unavailable(response.status);
    return parseSession(await response.json(), protocol, id);
  }

  async terminateExact(
    mediaSessionId: string,
    protocol: 'rtsp' | 'webrtc' = 'webrtc',
  ): Promise<{ confirmedAbsent: true; attempts: number }> {
    const id = exactUuid(mediaSessionId);
    let attempts = 0;
    const delays = [0, ...this.retryDelaysMs];
    for (const delayMs of delays) {
      if (delayMs) await this.sleep(delayMs);
      attempts += 1;
      let kick: Response;
      try {
        kick = await this.request(`/v3/${family(protocol)}/kick/${encodeURIComponent(id)}`, 'POST');
      } catch {
        continue;
      }
      if (kick.status === 404) return { confirmedAbsent: true, attempts };
      if (kick.status === 401 || kick.status === 403) {
        throw new ViewerAuthorityError(
          503,
          'MediaMTX reader control authorization failed',
          'mediamtx_control_unauthorized',
        );
      }
      if (kick.ok) {
        try {
          const current = await this.getExact(id, protocol);
          if (!current) return { confirmedAbsent: true, attempts };
        } catch {
          // Retry within the bounded termination budget.
        }
      }
    }
    throw new ViewerAuthorityError(
      503,
      'MediaMTX reader termination could not be confirmed',
      'viewer_termination_unconfirmed',
    );
  }

  async listAll(): Promise<MediaMtxWebRtcSession[]> {
    const found = new Map<string, MediaMtxWebRtcSession>();
    for (const protocol of ['webrtc', 'rtsp'] as const) {
      const sessions = await this.listProtocol(protocol);
      for (const session of sessions) {
        found.set(`${protocol}:${session.id}`, session);
      }
    }
    return [...found.values()];
  }

  private async listProtocol(protocol: 'rtsp' | 'webrtc'): Promise<MediaMtxWebRtcSession[]> {
    const found = new Map<string, MediaMtxWebRtcSession>();
    for (let page = 0; page < this.maxPages; page += 1) {
      const response = await this.request(
        `/v3/${family(protocol)}/list?page=${page}&itemsPerPage=${this.pageSize}`,
        'GET',
      );
      if (!response.ok) throw unavailable(response.status);
      const payload = (await response.json()) as {
        items?: unknown[];
        pageCount?: unknown;
        itemCount?: unknown;
      };
      const rows = Array.isArray(payload.items) ? payload.items : [];
      for (const row of rows) {
        if (
          protocol === 'rtsp' &&
          row &&
          typeof row === 'object' &&
          !Array.isArray(row) &&
          String((row as Record<string, unknown>).state ?? '').toLowerCase() !== 'read'
        ) {
          continue;
        }
        const parsed = parseSession(row, protocol);
        found.set(parsed.id, parsed);
      }
      const pageCount = Number(payload.pageCount);
      if (Number.isInteger(pageCount) && pageCount >= 0 && page + 1 >= pageCount) break;
      const itemCount = Number(payload.itemCount);
      if (Number.isInteger(itemCount) && found.size >= itemCount) break;
      if (rows.length < this.pageSize) break;
      if (page + 1 === this.maxPages) {
        throw new ViewerAuthorityError(
          503,
          'MediaMTX reader pagination exceeded its safety bound',
          'mediamtx_pagination_exhausted',
        );
      }
    }
    return [...found.values()];
  }

  private async request(path: string, method: 'GET' | 'POST') {
    try {
      return await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        cache: 'no-store',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new ViewerAuthorityError(
        503,
        'MediaMTX reader control unavailable',
        'mediamtx_control_unavailable',
      );
    }
  }
}

export function exactUuid(value: unknown) {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(normalized)
  ) {
    throw new ViewerAuthorityError(
      400,
      'MediaMTX WebRTC session id is invalid',
      'viewer_session_id_invalid',
    );
  }
  return normalized;
}

function parseSession(
  value: unknown,
  protocol: 'rtsp' | 'webrtc',
  expectedId?: string,
): MediaMtxWebRtcSession {
  const row =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  if (!row) {
    throw new ViewerAuthorityError(
      503,
      'MediaMTX returned an invalid reader object',
      'mediamtx_reader_identity_invalid',
    );
  }
  let id: string;
  try {
    id = exactUuid(row.id);
  } catch {
    throw new ViewerAuthorityError(
      503,
      'MediaMTX returned an invalid reader identity',
      'mediamtx_reader_identity_invalid',
    );
  }
  if (expectedId && id !== expectedId) {
    throw new ViewerAuthorityError(
      503,
      'MediaMTX returned a mismatched reader identity',
      'mediamtx_reader_identity_mismatch',
    );
  }
  const path = typeof row.path === 'string' ? row.path.trim().replace(/^\/+|\/+$/g, '') : '';
  const createdRaw = row.createdAt ?? row.created;
  const createdAt =
    typeof createdRaw === 'number'
      ? createdRaw
      : typeof createdRaw === 'string'
        ? Date.parse(createdRaw)
        : Number.NaN;
  return {
    id,
    protocol,
    ...(path ? { path } : {}),
    ...(Number.isFinite(createdAt) ? { createdAt } : {}),
  };
}

function family(protocol: 'rtsp' | 'webrtc') {
  return protocol === 'rtsp' ? 'rtspsessions' : 'webrtcsessions';
}

function validBaseUrl(value: string) {
  const normalized = value.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error('MEDIA_MTX_CONTROL_API_BASE is invalid');
  }
  if (
    !['http:', 'https:'].includes(parsed.protocol) ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    (parsed.pathname !== '' && parsed.pathname !== '/')
  ) {
    throw new Error('MEDIA_MTX_CONTROL_API_BASE must be an HTTP(S) origin');
  }
  return normalized;
}

function unavailable(status: number) {
  return new ViewerAuthorityError(
    503,
    `MediaMTX reader control failed with status ${status}`,
    'mediamtx_control_unavailable',
  );
}

function bounded(value: number, minimum: number, maximum: number) {
  return Math.max(minimum, Math.min(maximum, Math.floor(value)));
}
