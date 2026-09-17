import { randomUUID } from 'crypto';
import { isIP } from 'node:net';

type HeaderValue = string | string[] | undefined;

export type RequestAuditCarrier = {
  headers?: Record<string, unknown>;
  id?: string;
  ip?: string;
  method?: string;
  originalUrl?: string;
  /**
   * Express `req.path`. Typed `unknown` on purpose: a non-Express adapter may not provide it at
   * all, and every reader has to face that rather than assume a string. See
   * {@link readRequestPath}.
   */
  path?: unknown;
  socket?: { remoteAddress?: string };
  url?: string;
};

export type RequestAuditMetadata = {
  method?: string;
  /** The **routed** path — which route was actually reached. See {@link readRequestPath}. */
  path: string;
  /**
   * The raw request-line target, present **only when it disagrees with `path`**.
   *
   * In practice that means an absolute-form request line
   * (`GET http://host/api/... HTTP/1.1`, RFC 9112 §3.2.2). No legitimate client sends one to this
   * gateway — it is the proxy form — so its presence is itself the finding, and throwing it away
   * would erase the only trace that a caller probed for the classifier bug this field exists
   * because of. Kept separate from `path` so nothing that means "which route was accessed" can
   * ever be handed the attacker-chosen string.
   *
   * **This widens the audit record.** Undefined on every ordinary request, so no record written
   * today changes shape.
   */
  requestTarget?: string;
  requestId: string;
  sourceIp?: string;
  userAgent?: string;
};

export type RequestSourceIpMode = 'audit' | 'auth';

function headerValue(value: HeaderValue): string | undefined {
  if (Array.isArray(value)) {
    const first = value[0]?.trim();
    return first || undefined;
  }
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

function normalizeIp(value?: string): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('::ffff:')) {
    return trimmed.slice(7);
  }
  return trimmed;
}

function firstHeaderIp(value: HeaderValue): string | undefined {
  const raw = headerValue(value);
  if (!raw) return undefined;
  return normalizeIp(raw.split(',')[0]);
}

function firstNonEmptyString(
  ...values: Array<string | undefined>
): string | undefined {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) return trimmed;
  }
  return undefined;
}

function shouldTrustForwardedHeaders(directIp?: string): boolean {
  if (!directIp) {
    return false;
  }

  const trustedCidrsRaw = process.env.API_TRUSTED_PROXY_CIDRS?.trim();
  if (!trustedCidrsRaw) {
    return false;
  }

  const trustedCidrs = trustedCidrsRaw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  return trustedCidrs.some((entry) => ipMatchesCidrOrAddress(directIp, entry));
}

function ipMatchesCidrOrAddress(ip: string, entry: string): boolean {
  if (!entry.includes('/')) {
    return normalizeIp(entry) === ip;
  }

  const [network, bitsRaw] = entry.split('/');
  const normalizedNetwork = normalizeIp(network);
  const bits = Number(bitsRaw);
  if (!normalizedNetwork || !Number.isInteger(bits)) {
    return false;
  }

  if (isIP(ip) === 4 && isIP(normalizedNetwork) === 4) {
    return ipv4InCidr(ip, normalizedNetwork, bits);
  }
  if (isIP(ip) === 6 && isIP(normalizedNetwork) === 6) {
    return ipv6InCidr(ip, normalizedNetwork, bits);
  }
  return false;
}

function ipv4InCidr(ip: string, network: string, bits: number): boolean {
  if (bits < 0 || bits > 32) return false;
  const ipInt = ipv4ToInt(ip);
  const networkInt = ipv4ToInt(network);
  if (ipInt === undefined || networkInt === undefined) return false;
  const mask = bits === 0 ? 0 : ~((1 << (32 - bits)) - 1) >>> 0;
  return (ipInt & mask) === (networkInt & mask);
}

function ipv4ToInt(ip: string): number | undefined {
  const octets = ip.split('.').map((segment) => Number(segment));
  if (
    octets.length !== 4 ||
    octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)
  ) {
    return undefined;
  }
  return (
    ((octets[0] << 24) >>> 0) + (octets[1] << 16) + (octets[2] << 8) + octets[3]
  );
}

function ipv6InCidr(ip: string, network: string, bits: number): boolean {
  if (bits < 0 || bits > 128) return false;
  const ipBytes = ipv6ToBytes(ip);
  const networkBytes = ipv6ToBytes(network);
  if (!ipBytes || !networkBytes) return false;

  const fullBytes = Math.floor(bits / 8);
  const remainderBits = bits % 8;
  for (let index = 0; index < fullBytes; index += 1) {
    if (ipBytes[index] !== networkBytes[index]) {
      return false;
    }
  }
  if (remainderBits === 0) {
    return true;
  }
  const mask = (0xff << (8 - remainderBits)) & 0xff;
  return (ipBytes[fullBytes] & mask) === (networkBytes[fullBytes] & mask);
}

function ipv6ToBytes(ip: string): Uint8Array | undefined {
  const segments = expandIpv6(ip);
  if (!segments) return undefined;
  const bytes = new Uint8Array(16);
  segments.forEach((segment, index) => {
    bytes[index * 2] = (segment >> 8) & 0xff;
    bytes[index * 2 + 1] = segment & 0xff;
  });
  return bytes;
}

function expandIpv6(ip: string): number[] | undefined {
  if (isIP(ip) !== 6) return undefined;
  const [head, tail] = ip.split('::');
  const headParts = head ? head.split(':').filter(Boolean) : [];
  const tailParts = tail ? tail.split(':').filter(Boolean) : [];

  let tailSegments = tailParts;
  if (tailParts.length > 0 && tailParts[tailParts.length - 1]?.includes('.')) {
    const ipv4Tail = expandIpv4EmbeddedIpv6(
      tailParts[tailParts.length - 1] as string,
    );
    if (!ipv4Tail) return undefined;
    tailSegments = [...tailParts.slice(0, -1), ...ipv4Tail];
  }
  if (headParts.length > 0 && headParts[headParts.length - 1]?.includes('.')) {
    const ipv4Head = expandIpv4EmbeddedIpv6(
      headParts[headParts.length - 1] as string,
    );
    if (!ipv4Head) return undefined;
    headParts.splice(headParts.length - 1, 1, ...ipv4Head);
  }

  const missingSegments = 8 - (headParts.length + tailSegments.length);
  if (missingSegments < 0) return undefined;

  const expanded = [
    ...headParts,
    ...Array(missingSegments).fill('0'),
    ...tailSegments,
  ];
  if (expanded.length !== 8) return undefined;

  const numbers = expanded.map((segment) => Number.parseInt(segment, 16));
  if (
    numbers.some(
      (segment) => Number.isNaN(segment) || segment < 0 || segment > 0xffff,
    )
  ) {
    return undefined;
  }
  return numbers;
}

function expandIpv4EmbeddedIpv6(ipv4: string): string[] | undefined {
  const value = ipv4ToInt(ipv4);
  if (value === undefined) return undefined;
  return [
    ((value >>> 16) & 0xffff).toString(16),
    (value & 0xffff).toString(16),
  ];
}

export function resolveRequestSourceIp(
  req: RequestAuditCarrier,
  mode: RequestSourceIpMode = 'audit',
): string | undefined {
  const directIp = normalizeIp(
    firstNonEmptyString(req.ip, req.socket?.remoteAddress),
  );
  const forwardedFor = firstHeaderIp(
    req.headers?.['x-forwarded-for'] as HeaderValue,
  );
  const realIp = firstHeaderIp(req.headers?.['x-real-ip'] as HeaderValue);

  if (mode === 'auth') {
    if (!directIp) {
      return forwardedFor ?? realIp;
    }
    if (shouldTrustForwardedHeaders(directIp)) {
      return forwardedFor ?? realIp ?? directIp;
    }
    return directIp;
  }

  if (shouldTrustForwardedHeaders(directIp)) {
    return forwardedFor ?? realIp ?? directIp;
  }

  return directIp ?? realIp ?? forwardedFor;
}

export function getOrCreateRequestId(req: RequestAuditCarrier): string {
  if (req.id?.trim()) {
    return req.id.trim();
  }

  const headerRequestId = headerValue(
    req.headers?.['x-request-id'] as HeaderValue,
  );
  const requestId = headerRequestId || randomUUID();
  req.id = requestId;
  return requestId;
}

/**
 * The routed pathname, case preserved — or `undefined` when it cannot be determined.
 *
 * **Only `req.path`. Never `req.originalUrl`, never `req.url`.** HTTP/1.1 permits an absolute-form
 * request line (`GET http://host/api/platform/tenants HTTP/1.1`, RFC 9112 §3.2.2 — mandatory for
 * proxies, and any client may send one). Node puts that whole URI into `req.url` and Express
 * copies it to `req.originalUrl`, but Express *routes* on the parsed pathname. So the request
 * reaches the controller while anything classifying on `originalUrl` or `url` sees a string
 * starting `http://` and concludes it is not that route. Measured against a real socket in
 * `platform-realm.absolute-form.spec.ts`: normal form 403, absolute form **200 OK**.
 *
 * `req.path` is `parseurl(req).pathname`, which resolves the absolute form back to
 * `/api/platform/tenants`, so it is the only one of the three that agrees with the router.
 */
function routedPath(req: { path?: unknown }): string | undefined {
  if (typeof req?.path !== 'string') {
    return undefined;
  }
  // `req.path` carries no query string, but a non-Express adapter could disagree, and stripping
  // one costs nothing.
  return req.path.split('?')[0]?.trim() || undefined;
}

/**
 * The routed pathname, lowercased for classification — or `undefined`, which callers **must**
 * treat as "I could not classify this request", never as a pass. See {@link routedPath} for why
 * this is the only safe source.
 *
 * This is the single definition. Every path classifier in the gateway routes through it so there
 * is exactly one place left that can get the absolute-form question wrong; it lives here rather
 * than in a guard because `common/` is the only directory `auth/`, `api/` and `common/` can all
 * import from without a cycle, and this module was already the one every one of them imported for
 * `getRequestAuditMetadata`.
 */
export function readRequestPath(req: { path?: unknown }): string | undefined {
  return routedPath(req)?.toLowerCase();
}

/** The request-line target with any query string removed — the attacker-controlled string. */
function rawRequestTarget(req: RequestAuditCarrier): string | undefined {
  return (req.originalUrl ?? req.url ?? '').split('?')[0]?.trim() || undefined;
}

/**
 * The path an audit record should attribute the request to: the **routed** one.
 *
 * Falls back to the raw request-line target only when there is no routed path at all (a
 * non-Express carrier). That fallback cannot reintroduce the absolute-form bug, because a real
 * absolute-form request always has a routed path and it always wins.
 */
export function getRequestPath(req: RequestAuditCarrier): string {
  return routedPath(req) ?? rawRequestTarget(req) ?? '/';
}

/**
 * Provenance recorded against a one-time bootstrap enrolment (device CSR and
 * service-client CSR). Both controllers carried an identical private copy.
 *
 * NOTE, deliberately preserved rather than silently changed: unlike
 * `resolveRequestSourceIp` this trusts `x-forwarded-for` unconditionally, with
 * no `API_TRUSTED_PROXY_CIDRS` check. Moving it onto the trusted-proxy rules
 * would change the IP written into every enrolment audit record, so it is an
 * owner decision, not a refactor.
 */
export function readBootstrapEnrolmentContext(req: RequestAuditCarrier): {
  sourceIp?: string;
  userAgent?: string;
} {
  const forwardedFor = req.headers?.['x-forwarded-for'];
  const userAgent = req.headers?.['user-agent'];
  return {
    sourceIp:
      typeof forwardedFor === 'string'
        ? forwardedFor.split(',')[0]?.trim()
        : req.ip,
    userAgent: typeof userAgent === 'string' ? userAgent.trim() : undefined,
  };
}

export function getRequestAuditMetadata(
  req: RequestAuditCarrier,
): RequestAuditMetadata {
  const path = getRequestPath(req);
  const target = rawRequestTarget(req);
  return {
    method: req.method?.trim().toUpperCase() || undefined,
    path,
    ...(target && target !== path ? { requestTarget: target } : {}),
    requestId: getOrCreateRequestId(req),
    sourceIp: resolveRequestSourceIp(req, 'audit'),
    userAgent: headerValue(req.headers?.['user-agent'] as HeaderValue),
  };
}
