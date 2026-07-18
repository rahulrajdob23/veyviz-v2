export type SanitizedError = {
  name: string;
  message: string;
  code?: string;
};

const MAX_MESSAGE_LENGTH = 512;
const MAX_CODE_LENGTH = 64;

function redactText(value: string): string {
  return value
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, '$1[REDACTED]@')
    .replace(/(\bBearer\s+)[^\s,;]+/gi, '$1[REDACTED]')
    .replace(/\beyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\b/g, '[REDACTED]')
    .replace(/([?&](?:access_?token|api_?key|password|secret|token)=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(
      /(\b(?:access_?token|api_?key|authorization|internal_?token|password|secret|token)\b["']?\s*[:=]\s*["']?)[^"',;\s}]+/gi,
      '$1[REDACTED]',
    );
}

function sanitizeText(value: string, maxLength: number): string {
  const redacted = redactText(value.trim());
  if (!redacted) {
    return 'Runtime registry request failed';
  }
  return redacted.length <= maxLength ? redacted : `${redacted.slice(0, maxLength)}...`;
}

function readStringField(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function readErrorRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : undefined;
}

export function sanitizeError(error: unknown): SanitizedError {
  if (typeof error === 'string') {
    return {
      name: 'Error',
      message: sanitizeText(error, MAX_MESSAGE_LENGTH),
    };
  }

  if (!error || typeof error !== 'object') {
    return {
      name: 'Error',
      message: 'Runtime registry request failed',
    };
  }

  const record = error as Record<string, unknown>;
  const nested = readErrorRecord(record.error);
  const name = sanitizeText(
    readStringField(record, 'name') ?? readStringField(nested ?? {}, 'name') ?? 'Error',
    MAX_CODE_LENGTH,
  );
  const rawMessage =
    readStringField(record, 'message') ??
    readStringField(record, 'error') ??
    readStringField(nested ?? {}, 'message') ??
    'Runtime registry request failed';
  const rawCode = record.code ?? record.statusCode ?? nested?.code ?? nested?.statusCode;
  const code =
    typeof rawCode === 'string' || typeof rawCode === 'number'
      ? sanitizeText(String(rawCode), MAX_CODE_LENGTH)
      : undefined;

  return {
    name,
    message: sanitizeText(rawMessage, MAX_MESSAGE_LENGTH),
    ...(code ? { code } : {}),
  };
}
