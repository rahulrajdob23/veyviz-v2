import { createHash } from 'crypto';

const HASHED_KEYS = [
  'token',
  'access_token',
  'id_token',
  'refresh_token',
  'authorization',
  'cookie',
  'secret',
  'client_secret',
  'api_key',
];

const REDACTED_KEYS = [
  'password',
  'passphrase',
  'ssn',
  'email',
  'phone',
  'first_name',
  'last_name',
  'full_name',
  'address',
  'dob',
  'plate_text',
  'platetext',
  'license_plate',
  'licenseplate',
  'plate_number',
  'platenumber',
  'vehicle_plate',
  'vehicleplate',
  'signed_url',
  'signedurl',
  'signed_read_url',
  'signedreadurl',
  'storage_ref',
  'storageref',
  'storage_object_ref',
  'storageobjectref',
  'storage_key',
  'storagekey',
  'object_key',
  'objectkey',
  'bucket',
  'gcs_key',
  'gcskey',
  's3_key',
  's3key',
  'media_url',
  'mediaurl',
  'playback_url',
  'playbackurl',
  'stream_url',
  'streamurl',
];

const MAX_DEPTH = 8;
const FORBIDDEN_OBJECT_KEYS = new Set([
  '__proto__',
  'prototype',
  'constructor',
]);
const EMBEDDED_BEARER_PATTERN = /\bBearer\s+[^\s"'`,;]+/gi;
const EMBEDDED_TOKEN_PATTERN =
  /\b(access_token|id_token|refresh_token|token|authorization|api_key)=([^\s"'`&;,]+)/gi;
const EMBEDDED_GCS_SIGNED_QUERY_PATTERN =
  /\b(X-Goog-[A-Za-z0-9_-]+|GoogleAccessId|Signature|Expires)=([^\s"'`&;,]+)/gi;
const EMBEDDED_PLATE_QUERY_PATTERN =
  /\b(plateText|licensePlate|plateNumber|vehiclePlate)=([^\s"'`&;,]+)/gi;
const EMBEDDED_PLATE_JSON_PATTERN =
  /"(plateText|licensePlate|plateNumber|vehiclePlate)"\s*:\s*"[^"]*"/gi;
const SECRET_WORD_PATTERN = /\b(password|passphrase|client_secret|secret)\b/i;
const PRIVATE_MEDIA_TRANSPORT_PATTERN =
  /\b(?:rtsp|rtmp):\/\/|mediamtx|gs:\/\/|s3:\/\/|storage\.googleapis\.com|s3[.-][a-z0-9-]+\.amazonaws\.com/i;

function normalizeKey(key: string): string {
  return key.trim().toLowerCase();
}

function isSensitiveMatch(key: string, keywords: string[]): boolean {
  const normalized = normalizeKey(key);
  return keywords.some(
    (keyword) =>
      normalized === keyword ||
      normalized.endsWith(`_${keyword}`) ||
      normalized.endsWith(`.${keyword}`) ||
      normalized.includes(keyword),
  );
}

function hashPreview(value: unknown): string {
  const raw =
    typeof value === 'string'
      ? value
      : value === undefined
        ? 'undefined'
        : JSON.stringify(value);
  const digest = createHash('sha256')
    .update(raw || '', 'utf8')
    .digest('hex');
  return `sha256:${digest.slice(0, 16)}`;
}

function redactScalarByKey(key: string, value: unknown): unknown {
  if (isSensitiveMatch(key, HASHED_KEYS)) {
    return hashPreview(value);
  }
  if (isSensitiveMatch(key, REDACTED_KEYS)) {
    return '[REDACTED]';
  }
  return value;
}

function redactSensitiveString(value: string): string {
  if (SECRET_WORD_PATTERN.test(value)) {
    return '[REDACTED]';
  }
  if (PRIVATE_MEDIA_TRANSPORT_PATTERN.test(value)) {
    return '[REDACTED]';
  }
  return value
    .replace(EMBEDDED_BEARER_PATTERN, 'Bearer [REDACTED]')
    .replace(EMBEDDED_TOKEN_PATTERN, '$1=[REDACTED]')
    .replace(EMBEDDED_GCS_SIGNED_QUERY_PATTERN, '$1=[REDACTED]')
    .replace(EMBEDDED_PLATE_QUERY_PATTERN, '$1=[REDACTED]')
    .replace(EMBEDDED_PLATE_JSON_PATTERN, '"$1":"[REDACTED]"');
}

function redactInternal(value: unknown, depth: number): unknown {
  if (depth > MAX_DEPTH) {
    return '[TRUNCATED]';
  }
  if (typeof value === 'string') {
    return redactSensitiveString(value);
  }
  if (Array.isArray(value)) {
    return value.map((entry) => redactInternal(entry, depth + 1));
  }
  if (!value || typeof value !== 'object') {
    return value;
  }

  const out = Object.create(null) as Record<string, unknown>;
  for (const [key, nested] of Object.entries(value)) {
    if (FORBIDDEN_OBJECT_KEYS.has(key)) {
      out[key] = '[REDACTED]';
      continue;
    }
    const direct = redactScalarByKey(key, nested);
    if (direct !== nested) {
      out[key] = direct;
      continue;
    }
    out[key] = redactInternal(nested, depth + 1);
  }
  return out;
}

export function redactAuditContext(
  context: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!context || typeof context !== 'object') {
    return undefined;
  }
  return redactInternal(context, 0) as Record<string, unknown>;
}
