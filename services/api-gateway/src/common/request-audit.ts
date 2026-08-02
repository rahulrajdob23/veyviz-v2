import { randomUUID } from 'crypto';
import { isIP } from 'node:net';

type HeaderValue = string | string[] | undefined;

export type RequestAuditCarrier = {
  headers?: Record<string, unknown>;
  id?: string;
  ip?: string;
  method?: string;
  originalUrl?: string;
  socket?: { remoteAddress?: string };
  url?: string;
};

export type RequestAuditMetadata = {
  method?: string;
  path: string;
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

export function getRequestPath(req: RequestAuditCarrier): string {
  const rawPath = req.originalUrl ?? req.url ?? '';
  const path = rawPath.split('?')[0]?.trim();
  return path || '/';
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
  return {
    method: req.method?.trim().toUpperCase() || undefined,
    path: getRequestPath(req),
    requestId: getOrCreateRequestId(req),
    sourceIp: resolveRequestSourceIp(req, 'audit'),
    userAgent: headerValue(req.headers?.['user-agent'] as HeaderValue),
  };
}
