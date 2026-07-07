import { X509Certificate } from 'node:crypto';

type HeaderValue = string | string[] | undefined;

export type ServiceClientMtlsIdentity = {
  verified: boolean;
  fingerprint?: string;
  fingerprintSource?: 'header' | 'der' | 'pem';
  clientId?: string;
  tenantId?: string;
  subject?: string;
  certificatePem?: string;
};

export function resolveServiceClientMtlsIdentity(
  headers: Record<string, HeaderValue>,
): ServiceClientMtlsIdentity {
  const verified = isVerified(readHeader(headers['x-client-cert-verified']));
  let fingerprint = normalizeFingerprint(
    readHeader(headers['x-client-cert-fingerprint']),
  );
  const certificateDerBase64 = normalizeCertificateDerBase64Header(
    readHeader(headers['x-client-cert-der-base64']),
  );
  const certificatePem = normalizeCertificatePemHeader(
    readHeader(headers['x-client-cert-pem']),
  );
  const forwardedUriSans = readHeader(headers['x-client-cert-uri-sans']);
  const headerSubject = readHeader(headers['x-client-cert-subject']);
  let subject = headerSubject;
  let clientId: string | undefined;
  let tenantId: string | undefined;
  const fallbackTenantId = readHeader(headers['x-client-cert-tenant']);
  let parsedCertificate = false;
  let fingerprintSource: ServiceClientMtlsIdentity['fingerprintSource'] =
    fingerprint ? 'header' : undefined;

  if (certificateDerBase64) {
    try {
      const certificate = new X509Certificate(
        certificateDerBase64.includes('BEGIN CERTIFICATE')
          ? certificateDerBase64
          : Buffer.from(certificateDerBase64, 'base64'),
      );
      parsedCertificate = true;
      subject = subject || certificate.subject || undefined;
      fingerprint = normalizeFingerprint(certificate.fingerprint256);
      fingerprintSource = fingerprint ? 'der' : fingerprintSource;
      const subjectClientId = parseSubjectCommonName(certificate.subject);
      const sanIdentity = parseSanIdentity(certificate.subjectAltName);
      if (sanIdentity?.tenantId) {
        tenantId = sanIdentity.tenantId;
      }
      if (sanIdentity?.clientId) {
        clientId = sanIdentity.clientId;
      } else if (!clientId && subjectClientId) {
        clientId = subjectClientId;
      }
    } catch {
      // Ignore malformed DER and fall back to PEM/headers.
    }
  }

  if (certificatePem) {
    try {
      const certificate = new X509Certificate(certificatePem);
      parsedCertificate = true;
      subject = subject || certificate.subject || undefined;
      fingerprint = normalizeFingerprint(certificate.fingerprint256);
      fingerprintSource = fingerprint ? 'pem' : fingerprintSource;
      const subjectClientId = parseSubjectCommonName(certificate.subject);
      const sanIdentity = parseSanIdentity(certificate.subjectAltName);
      if (sanIdentity?.tenantId) {
        tenantId = sanIdentity.tenantId;
      }
      if (sanIdentity?.clientId) {
        clientId = sanIdentity.clientId;
      } else if (!clientId && subjectClientId) {
        clientId = subjectClientId;
      }
    } catch {
      // Ignore malformed PEM and fall back to forwarded subject headers.
    }
  }

  const forwardedSanIdentity = parseSanIdentity(forwardedUriSans);
  if (!tenantId && forwardedSanIdentity?.tenantId) {
    tenantId = forwardedSanIdentity.tenantId;
  }
  if (!clientId && forwardedSanIdentity?.clientId) {
    clientId = forwardedSanIdentity.clientId;
  }

  if (!tenantId && !parsedCertificate) {
    tenantId = fallbackTenantId;
  }
  if (!clientId && subject) {
    clientId = parseSubjectCommonName(subject);
  }

  return {
    verified,
    fingerprint,
    fingerprintSource,
    clientId,
    tenantId,
    subject,
    certificatePem,
  };
}

function readHeader(value: HeaderValue): string | undefined {
  if (Array.isArray(value)) {
    return value[0]?.trim() || undefined;
  }
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed || undefined;
}

function isVerified(value: string | undefined): boolean {
  const normalized = value?.trim().toUpperCase();
  return (
    normalized === 'SUCCESS' || normalized === 'TRUE' || normalized === '1'
  );
}

function normalizeCertificateDerBase64Header(
  value: string | undefined,
): string | undefined {
  if (!value) {
    return undefined;
  }
  const trimmed = decodeHeaderValue(value.trim());
  if (trimmed.includes('BEGIN CERTIFICATE')) {
    return trimmed;
  }
  const rfc9440ByteSequence = trimmed.match(/^:([A-Za-z0-9+/=\r\n]+):$/);
  const normalized = (rfc9440ByteSequence?.[1] ?? trimmed).replace(/\s+/g, '');
  return normalized || undefined;
}

function normalizeCertificatePemHeader(
  value: string | undefined,
): string | undefined {
  if (!value) {
    return undefined;
  }
  return decodeHeaderValue(value.trim()) || undefined;
}

function normalizeFingerprint(value: string | undefined): string | undefined {
  if (!value) {
    return undefined;
  }
  const compact = decodeHeaderValue(value).replace(/:/g, '').trim();
  if (!compact) {
    return undefined;
  }
  if (/^[0-9a-f]{64}$/i.test(compact)) {
    return compact.toLowerCase();
  }
  const base64 = compact.replace(/-/g, '+').replace(/_/g, '/');
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    const decoded = Buffer.from(base64, 'base64');
    if (decoded.length === 32) {
      return decoded.toString('hex');
    }
  }
  return compact.toLowerCase();
}

function decodeHeaderValue(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function parseSubjectCommonName(
  subject: string | undefined,
): string | undefined {
  if (!subject) {
    return undefined;
  }
  const match = subject.match(/(?:^|[,/\n])\s*CN\s*=\s*([^,\n/]+)/i);
  const value = match?.[1]?.trim();
  return value || undefined;
}

function parseSanIdentity(subjectAltName: string | undefined) {
  if (!subjectAltName) {
    return undefined;
  }
  for (const candidate of expandSanCandidates(subjectAltName)) {
    const match = candidate.match(
      /(?:URI:)?urn:veyviz:service-client:([^,\s:]+):([^,\s]+)/i,
    );
    const tenantId = match?.[1]?.trim();
    const clientId = match?.[2]?.trim();
    if (tenantId && clientId) {
      return { tenantId, clientId };
    }
  }
  return undefined;
}

function expandSanCandidates(value: string): string[] {
  const candidates = new Set<string>();
  const add = (candidate: string | undefined) => {
    const trimmed = candidate?.trim();
    if (trimmed) candidates.add(trimmed);
  };

  add(value);
  for (const entry of value.split(',')) {
    const trimmed = entry.trim();
    const decodedHeader = decodeHeaderValue(trimmed);
    add(trimmed);
    add(decodedHeader);
    const rfc9440ByteSequence = decodedHeader.match(/^:([A-Za-z0-9+/=_-]+):$/);
    const encoded = rfc9440ByteSequence?.[1] ?? decodedHeader;
    if (!/^[A-Za-z0-9+/=_-]+$/.test(encoded)) {
      continue;
    }
    try {
      const decoded = Buffer.from(
        encoded.replace(/-/g, '+').replace(/_/g, '/'),
        'base64',
      ).toString('utf8');
      if (decoded.includes('urn:veyviz:service-client:')) {
        add(decoded);
      }
    } catch {
      // Ignore non-Base64 SAN values; direct URI parsing above still applies.
    }
  }
  return [...candidates];
}
