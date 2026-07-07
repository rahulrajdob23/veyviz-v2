declare function require(moduleName: string): {
  createHash: (algorithm: string) => {
    update: (data: string) => { digest: (encoding: 'hex') => string };
  };
};

const { createHash } = require('crypto');

export const DELIVERY_JOB_STATUSES = [
  'queued',
  'sending',
  'sent',
  'failed',
  'retry_scheduled',
  'retry_dead',
] as const;

export type DeliveryJobStatus = (typeof DELIVERY_JOB_STATUSES)[number];

export const DELIVERY_ATTEMPT_STATUSES = DELIVERY_JOB_STATUSES;

export type DeliveryAttemptStatus = (typeof DELIVERY_ATTEMPT_STATUSES)[number];

export const DELIVERY_RETRY_MUTATION_STATUSES = [
  'failed',
  'retry_scheduled',
  'retry_dead',
] as const;

export const DELIVERY_RESEND_STATUSES = [
  'failed',
  'retry_scheduled',
  'retry_dead',
  'queued',
] as const;

export const DELIVERY_CHANNELS = ['email', 'whatsapp'] as const;

export type DeliveryChannel = (typeof DELIVERY_CHANNELS)[number];

export const DELIVERY_PROVIDERS = ['smtp', 'twilio'] as const;

export type DeliveryProvider = (typeof DELIVERY_PROVIDERS)[number];

export const DELIVERY_SOURCE_DOMAINS = ['alerts', 'reports'] as const;

export type DeliverySourceDomain = (typeof DELIVERY_SOURCE_DOMAINS)[number];

export type DeliveryAttachmentPayload = {
  filename: string;
  contentBase64?: string;
  contentType?: string;
};

export type DeliveryMessagePayload = {
  from?: string;
  to?: string;
  subject?: string;
  text?: string;
  html?: string;
  body?: string;
  mediaUrl?: string[];
  attachments?: DeliveryAttachmentPayload[];
};

export type DeliveryProviderSendResult = {
  providerMessageId?: string;
};

export interface DeliveryProviderAdapter<
  TPayload extends Record<string, unknown> = DeliveryMessagePayload,
> {
  channel: DeliveryChannel;
  provider: DeliveryProvider;
  send(payload: TPayload): Promise<DeliveryProviderSendResult>;
}

export class DeliveryProviderError extends Error {
  readonly retryable: boolean;

  constructor(message: string, options: { retryable?: boolean } = {}) {
    super(message);
    this.name = 'DeliveryProviderError';
    this.retryable = options.retryable ?? true;
  }
}

export function normalizeDeliveryRecipient(recipient: string) {
  return recipient.replace(/\s+/g, '').trim().toLowerCase();
}

export function hashDeliveryRecipient(recipient: string) {
  return `sha256:${createHash('sha256')
    .update(normalizeDeliveryRecipient(recipient))
    .digest('hex')}`;
}

export function maskDeliveryRecipient(recipient: string) {
  const normalized = normalizeDeliveryRecipient(recipient);
  if (!normalized) return '';
  const whatsappPrefix = 'whatsapp:';
  const withoutWhatsapp = normalized.startsWith(whatsappPrefix)
    ? normalized.slice(whatsappPrefix.length)
    : normalized;
  if (withoutWhatsapp.includes('@')) {
    const [local, domain] = withoutWhatsapp.split('@');
    const first = local.slice(0, 1) || '*';
    const last = local.length > 1 ? local.slice(-1) : '*';
    return `${first}***${last}@${domain}`;
  }
  const digits = withoutWhatsapp.replace(/[^\d+]/g, '');
  const first = digits.slice(0, 2) || '**';
  const last = digits.slice(-4) || '****';
  return `${normalized.startsWith(whatsappPrefix) ? whatsappPrefix : ''}${first}***${last}`;
}

export function buildDeliveryIdempotencyKey(input: {
  tenantId: string;
  sourceDomain: DeliverySourceDomain;
  sourceId: string;
  channel: DeliveryChannel;
  recipient: string;
}) {
  return [
    input.tenantId.trim(),
    input.sourceDomain,
    input.sourceId.trim(),
    input.channel,
    normalizeDeliveryRecipient(input.recipient),
  ].join(':');
}

export function buildDeliveryAttemptRecord(input: {
  job: {
    _id?: unknown;
    tenantId: string;
    sourceDomain: DeliverySourceDomain;
    sourceId: string;
    recipientHash: string;
    recipientMasked: string;
    channel: DeliveryChannel;
    provider: DeliveryProvider;
    idempotencyKey: string;
  };
  attemptNumber: number;
  status: DeliveryAttemptStatus;
  now: Date;
  providerMessageId?: string;
  retryAfter?: Date;
  failureReason?: string;
}) {
  return {
    tenantId: input.job.tenantId,
    deliveryJobId: String(input.job._id),
    attemptNumber: input.attemptNumber,
    sourceDomain: input.job.sourceDomain,
    sourceId: input.job.sourceId,
    recipientHash: input.job.recipientHash,
    recipientMasked: input.job.recipientMasked,
    channel: input.job.channel,
    provider: input.job.provider,
    status: input.status,
    providerMessageId: input.providerMessageId,
    retryAfter: input.retryAfter,
    failureReason: input.failureReason,
    attemptCount: input.attemptNumber,
    idempotencyKey: input.job.idempotencyKey,
    attemptedAt: input.now,
    createdAt: input.now,
    updatedAt: input.now,
  };
}

export function deliveryRetryAfter(attemptCount: number, now = new Date()) {
  const boundedAttempt = Math.max(1, attemptCount);
  const seconds = Math.min(30 * 2 ** (boundedAttempt - 1), 15 * 60);
  return new Date(now.getTime() + seconds * 1000);
}

export function deliveryFailureReason(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? 'delivery failed');
  const normalized = message.replace(/\s+/g, ' ').trim() || 'delivery failed';
  return normalized.slice(0, 500);
}

export function isRetryableDeliveryError(error: unknown) {
  if (error instanceof DeliveryProviderError) {
    return error.retryable;
  }
  return true;
}
