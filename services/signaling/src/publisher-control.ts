import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomUUID,
} from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { exportJWK, importPKCS8, SignJWT, type JWK } from 'jose';

export type PublishStreamGrant = {
  tenantId: string;
  deviceId: string;
  agentId: string;
  cameraId: string;
  variant: 'sd' | 'hd_hevc' | 'hd_ai' | 'hd_source';
  path: string;
};

type PublisherControlOptions = {
  fetch?: typeof fetch;
  now?: () => number;
  privateKeyPem?: string;
};

export class PublisherControlError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, message: string, code: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export class PublisherControlService {
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly privateKeyPem: string;
  private readonly privateKeyPromise;
  private readonly jwksPromise;

  constructor(options: PublisherControlOptions = {}) {
    this.fetchImpl = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
    this.privateKeyPem = normalizePrivateKeyPem(options.privateKeyPem ?? resolvePrivateKeyPem());
    this.privateKeyPromise = importPKCS8(this.privateKeyPem, 'RS256');
    this.jwksPromise = this.buildJwks();
  }

  async issueTickets(input: { tenantId?: unknown; deviceId?: unknown; streams?: unknown }) {
    const tenantId = requiredPart(input.tenantId, 'tenantId');
    const deviceId = requiredPart(input.deviceId, 'deviceId');
    if (!Array.isArray(input.streams) || input.streams.length === 0) {
      throw new PublisherControlError(400, 'streams is required', 'streams_required');
    }
    return {
      deviceId,
      streams: await Promise.all(
        input.streams.map((value) => this.issueTicket(tenantId, deviceId, record(value))),
      ),
    };
  }

  async kickPublishers(input: { tenantId?: unknown; deviceId?: unknown; paths?: unknown }) {
    const tenantId = requiredPart(input.tenantId, 'tenantId');
    requiredPart(input.deviceId, 'deviceId');
    const paths = Array.isArray(input.paths)
      ? [...new Set(input.paths.map((value) => normalizePath(value)).filter(Boolean))]
      : [];
    if (paths.some((path) => !path.startsWith(`tenants/${tenantId}/agents/`))) {
      throw new PublisherControlError(
        403,
        'publisher teardown path does not match authenticated tenant',
        'publisher_teardown_tenant_mismatch',
      );
    }
    if (!paths.length) return { ok: true, kickedPublishers: 0, paths: [] as string[] };
    const list = await this.mediaMtx('/v3/rtspsessions/list', { method: 'GET' });
    const payload = (await list.json()) as {
      items?: Array<{ id?: string; state?: string; path?: string }>;
    };
    let kickedPublishers = 0;
    for (const session of Array.isArray(payload.items) ? payload.items : []) {
      const id = optional(session.id);
      const path = normalizePath(session.path);
      if (!id || !paths.includes(path) || optional(session.state).toLowerCase() !== 'publish')
        continue;
      try {
        await this.mediaMtx(`/v3/rtspsessions/kick/${encodeURIComponent(id)}`, { method: 'POST' });
        kickedPublishers += 1;
      } catch {
        // A lifecycle mutation remains successful when a stale publisher cannot be disconnected.
      }
    }
    return { ok: true, kickedPublishers, paths };
  }

  private async issueTicket(tenantId: string, deviceId: string, row: Record<string, unknown>) {
    const agentId = requiredPart(row.agentId, 'agentId');
    const cameraId = requiredPart(row.cameraId, 'cameraId');
    const variant = publishVariant(row.variant);
    const path = normalizePath(row.path);
    const expectedPath = `tenants/${tenantId}/agents/${agentId}/${cameraId}/${variant}`;
    if (
      optional(row.tenantId) !== tenantId ||
      optional(row.deviceId) !== deviceId ||
      path !== expectedPath
    ) {
      throw new PublisherControlError(
        403,
        'publish grant path does not match authenticated tenant and device',
        'publish_grant_mismatch',
      );
    }
    const now = Math.floor(this.now() / 1000);
    const ttlSec = clamp(process.env.RTSP_PUBLISH_JWT_TTL_SEC, 21_600, 300, 86_400);
    const expires = now + ttlSec;
    const token = await new SignJWT({
      tenant: tenantId,
      deviceId,
      agentId,
      cameraId,
      variant,
      mediamtx_permissions: [{ action: 'publish', path }],
    })
      .setProtectedHeader({ alg: 'RS256', kid: (await this.jwksPromise).keys[0]?.kid, typ: 'JWT' })
      .setIssuer(process.env.RTSP_PUBLISH_JWT_ISSUER?.trim() || 'veyviz-hub')
      .setSubject(deviceId)
      .setJti(randomUUID())
      .setIssuedAt(now)
      .setExpirationTime(expires)
      .sign(await this.privateKeyPromise);
    const base = (
      process.env.RTSP_PUBLISH_PUBLIC_BASE ||
      process.env.RTSP_PUBLISH_BASE ||
      'rtsp://127.0.0.1:8554'
    ).replace(/\/$/, '');
    return {
      agentId,
      cameraId,
      variant,
      path,
      publishUrl: `${base}/${path}`,
      rtspTransport: 'tcp' as const,
      token,
      expiresAt: new Date(expires * 1000).toISOString(),
      refreshAt: new Date(
        Math.max(now + 5, expires - Math.min(30, Math.floor(ttlSec / 3))) * 1000,
      ).toISOString(),
    };
  }

  private async mediaMtx(path: string, init: RequestInit) {
    for (const base of mediaMtxBases()) {
      try {
        const response = await this.fetchImpl(`${base}${path}`, {
          ...init,
          cache: 'no-store',
          signal: AbortSignal.timeout(
            clamp(process.env.MEDIA_MTX_CONTROL_TIMEOUT_MS, 3_000, 500, 10_000),
          ),
        });
        if (response.ok) return response;
      } catch {
        // Try the next in-cluster endpoint.
      }
    }
    throw new PublisherControlError(
      503,
      'MediaMTX control API unavailable',
      'mediamtx_unavailable',
    );
  }

  private async buildJwks() {
    const jwk = (await exportJWK(createPublicKey(this.privateKeyPem))) as JWK;
    jwk.use = 'sig';
    jwk.alg = 'RS256';
    jwk.kid = createHash('sha256').update(JSON.stringify(jwk)).digest('hex').slice(0, 16);
    return { keys: [jwk] };
  }
}

function resolvePrivateKeyPem() {
  const file = process.env.RTSP_PUBLISH_JWT_PRIVATE_KEY_FILE?.trim();
  if (file && existsSync(file)) return readFileSync(file, 'utf8').trim();
  const value =
    process.env.RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM?.trim() ||
    process.env.RTSP_PUBLISH_JWT_PRIVATE_KEY?.trim();
  if (value) return value.replace(/\\n/g, '\n');
  if ((process.env.NODE_ENV || '').trim().toLowerCase() === 'production') {
    throw new Error('RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM is required in production');
  }
  return generateKeyPairSync('rsa', { modulusLength: 2048 })
    .privateKey.export({ format: 'pem', type: 'pkcs8' })
    .toString();
}

function normalizePrivateKeyPem(value: string) {
  return createPrivateKey(value)
    .export({ format: 'pem', type: 'pkcs8' })
    .toString();
}

function mediaMtxBases() {
  const configured = (process.env.MEDIA_MTX_CONTROL_API_BASE || 'https://mediamtx:9997')
    .trim()
    .replace(/\/$/, '');
  return [...new Set([configured, 'https://mediamtx:9997'])];
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function optional(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}
function requiredPart(value: unknown, field: string) {
  const normalized = optional(value);
  if (!/^[A-Za-z0-9._:-]{1,160}$/.test(normalized)) {
    throw new PublisherControlError(400, `${field} is invalid`, `${field}_invalid`);
  }
  return normalized;
}
function normalizePath(value: unknown) {
  return optional(value).replace(/^\/+/, '').replace(/\/+$/, '');
}
function publishVariant(value: unknown): PublishStreamGrant['variant'] {
  if (value === 'sd' || value === 'hd_hevc' || value === 'hd_ai' || value === 'hd_source')
    return value;
  throw new PublisherControlError(400, 'variant is invalid', 'variant_invalid');
}
function clamp(value: unknown, fallback: number, minimum: number, maximum: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed)
    ? Math.max(minimum, Math.min(maximum, Math.floor(parsed)))
    : fallback;
}
