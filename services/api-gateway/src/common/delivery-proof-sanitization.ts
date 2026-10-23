// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  maskDeliveryRecipient,
  sanitizeDeliveryProofText,
} from '@veyviz/shared/dist/domain/delivery-outbox';

const DELIVERY_PROOF_TEXT_FIELDS = [
  'sourceDomain',
  'channel',
  'provider',
  'status',
  'state',
  'providerAcceptanceState',
  'lastProviderStatus',
] as const;

const DELIVERY_PROOF_ID_FIELDS = ['id', 'tenantId', 'sourceId', 'providerMessageId'] as const;

const DELIVERY_PROOF_NUMBER_FIELDS = [
  'attemptCount',
  'maxAttempts',
  'attemptNumber',
] as const;

const DELIVERY_PROOF_TIMESTAMP_FIELDS = [
  'retryAfter',
  'lastAttemptAt',
  'attemptedAt',
  'acceptedAt',
  'submittedAt',
  'deliveredAt',
  'readAt',
  'failedAt',
  'createdAt',
  'updatedAt',
  'expiresAt',
] as const;

export function sanitizeDeliveryProofResponse(response: unknown) {
  const data = Array.isArray(response)
    ? response
    : response && typeof response === 'object'
      ? (response as { data?: unknown }).data
      : undefined;

  return {
    data: Array.isArray(data)
      ? data
          .filter(
            (item): item is Record<string, unknown> =>
              Boolean(item) && typeof item === 'object' && !Array.isArray(item),
          )
          .map(sanitizeDeliveryProof)
      : [],
  };
}

function sanitizeDeliveryProof(record: Record<string, unknown>) {
  const result: Record<string, unknown> = {};

  for (const field of DELIVERY_PROOF_ID_FIELDS) {
    const value = safeIdentifier(record[field]);
    if (value) result[field] = value;
  }

  for (const field of DELIVERY_PROOF_TEXT_FIELDS) {
    const value = safeText(record[field]);
    if (value) result[field] = value;
  }

  for (const field of DELIVERY_PROOF_NUMBER_FIELDS) {
    const value = record[field];
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      result[field] = value;
    }
  }

  for (const field of DELIVERY_PROOF_TIMESTAMP_FIELDS) {
    const value = safeTimestamp(record[field]);
    if (value !== undefined) result[field] = value;
  }

  const recipientHash = safeRecipientHash(record.recipientHash);
  if (recipientHash) result.recipientHash = recipientHash;

  const recipientMasked = safeMaskedRecipient(record.recipientMasked);
  if (recipientMasked) result.recipientMasked = recipientMasked;

  const failureReason = safeText(record.failureReason);
  if (failureReason) result.failureReason = failureReason.slice(0, 500);

  if (typeof record.dryRun === 'boolean') result.dryRun = record.dryRun;
  const callback = record.callbackEvidence;
  if (callback && typeof callback === 'object' && !Array.isArray(callback)) {
    const evidence = callback as Record<string, unknown>;
    if (
      evidence.authenticatedCallback === true &&
      (evidence.state === 'delivered' || evidence.state === 'read')
    ) {
      result.callbackEvidence = {
        authenticatedCallback: true,
        state: evidence.state,
        ...(safeTimestamp(evidence.occurredAt) !== undefined
          ? { occurredAt: safeTimestamp(evidence.occurredAt) }
          : {}),
      };
    }
  }

  return result;
}

function safeIdentifier(value: unknown) {
  // Identity fields must stay exact; free-text phone redaction corrupts UUIDs and Mongo IDs.
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(value)
    ? value
    : undefined;
}

function safeRecipientHash(value: unknown) {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim().toLowerCase();
  return /^sha256:[a-f0-9]{64}$/.test(normalized) ? normalized : undefined;
}

function safeMaskedRecipient(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const masked = maskDeliveryRecipient(value.trim());
  return sanitizeDeliveryProofText(masked).slice(0, 160) || undefined;
}

function safeTimestamp(value: unknown) {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim();
  if (!normalized || !Number.isFinite(Date.parse(normalized))) return undefined;
  return normalized;
}

function safeText(value: unknown) {
  if (typeof value !== 'string') return undefined;
  const withoutSignedUrls = value.replace(
    /https?:\/\/[^\s"'<>]*[?&](?:X-Goog-[^=&#\s]+|GoogleAccessId|Signature|Expires)=[^\s"'<>]*/gi,
    '[redacted-signed-url]',
  );
  const sanitized = sanitizeDeliveryProofText(withoutSignedUrls)
    .replace(
      /\b(?:mongodb(?:\+srv)?|rediss?|postgres(?:ql)?):\/\/[^\s"'<>]+/gi,
      '[redacted-connection-uri]',
    )
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted-secret]')
    .replace(
      /\b(api[-_ ]?key|token|password|secret|authorization)\b\s*["'=:\s]+[^\s,"'}]+/gi,
      '$1=[redacted-secret]',
    )
    .replace(/(\[redacted-secret\])["']/g, '$1')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[redacted-email]')
    .replace(/\s+/g, ' ')
    .trim();
  return sanitized || undefined;
}
