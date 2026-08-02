import { createHash } from 'node:crypto';

export function alertLogHash(value: string | undefined) {
  if (!value) return 'none';
  return createHash('sha256').update(value).digest('hex').slice(0, 16);
}

export function summarizeRedisEndpoint(value: string | undefined) {
  if (!value) return 'redisEndpoint=missing';
  try {
    const url = new URL(value);
    return `redisEndpoint=scheme:${url.protocol.replace(':', '')};host:${url.hostname || 'unknown'};db:${url.pathname.replace('/', '') || '0'};auth:${url.username || url.password ? 'present' : 'absent'}`;
  } catch {
    return `redisEndpoint=invalid;hash:${alertLogHash(value)}`;
  }
}

export function summarizeRecipients(
  channel: 'email' | 'whatsapp',
  recipients: readonly string[],
) {
  return `${channel}Recipients=count:${recipients.length};hashes:${recipients
    .map((recipient) => alertLogHash(recipient))
    .join(',')}`;
}

export function summarizeRecipient(
  channel: 'email' | 'whatsapp',
  recipient: string | undefined,
) {
  return `${channel}Recipient=hash:${alertLogHash(recipient)}`;
}

export function summarizeSnapshotUrl(value: string | undefined) {
  if (!value) return 'snapshot=absent';
  try {
    const url = new URL(value);
    return `snapshot=present;scheme:${url.protocol.replace(':', '')};host:${url.hostname.toLowerCase()};pathHash:${alertLogHash(url.pathname)}`;
  } catch {
    return `snapshot=invalid;hash:${alertLogHash(value)}`;
  }
}

/**
 * `catch` hands back `unknown`, and not everything thrown is an `Error`: a
 * string, a plain object, or `null` all reach here. The `(error as Error)` cast
 * this replaces reads `undefined` off the first two — logging "failed:
 * undefined" — and throws a second TypeError on `null`, inside the handler that
 * was meant to contain the first failure.
 */
export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function sanitizeLogError(error: unknown) {
  const name = error instanceof Error ? error.name : typeof error;
  return `errorType=${name || 'unknown'}`;
}
