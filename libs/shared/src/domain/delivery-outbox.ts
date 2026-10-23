// This module is reachable from the browser through the `@veyviz/shared` barrel,
// so it must stay free of Node built-ins. Recipient hashing needs `crypto` and
// lives in ./delivery-outbox-hash, which the barrel deliberately does not export.
declare const process:
  | {
      env?: Record<string, string | undefined>;
    }
  | undefined;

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

export const DELIVERY_CHANNELS = ['email', 'whatsapp', 'push'] as const;

export type DeliveryChannel = (typeof DELIVERY_CHANNELS)[number];

export const DELIVERY_PROVIDERS = ['smtp', 'twilio', 'aisensy', 'expo'] as const;

export type DeliveryProvider = (typeof DELIVERY_PROVIDERS)[number];

export const CUSTOMER_DELIVERY_STATES = [
  'test_only',
  'queued',
  'sending',
  'submitted',
  'delivered',
  'read',
  'retrying',
  'failed',
  'unknown',
] as const;

export type CustomerDeliveryState = (typeof CUSTOMER_DELIVERY_STATES)[number];

export type DeliveryProofStateInput = {
  status?: string;
  deliveryState?: string;
  dryRun?: boolean;
  providerMessageId?: string;
  providerAcceptanceState?: string;
  providerDeliveredAt?: Date | string;
  providerReadAt?: Date | string;
  providerCallbackAuthenticated?: boolean;
  providerCallbackState?: string;
};

/** Maps owner persistence to customer truth. Provider submission is never delivery. */
export function toCustomerDeliveryState(job: DeliveryProofStateInput): CustomerDeliveryState {
  if (job.dryRun || job.providerMessageId?.startsWith('aisensy-dry-run:')) return 'test_only';
  const status = job.status?.trim().toLowerCase();
  const persisted = job.deliveryState?.trim().toLowerCase();
  const callbackState = job.providerCallbackState?.trim().toLowerCase();
  const authenticatedCallback = job.providerCallbackAuthenticated === true;

  if (authenticatedCallback && callbackState === 'read' && Boolean(job.providerReadAt))
    return 'read';
  if (authenticatedCallback && callbackState === 'delivered' && Boolean(job.providerDeliveredAt))
    return 'delivered';
  if (job.providerAcceptanceState === 'indeterminate') return 'unknown';
  if (status === 'queued') return 'queued';
  if (status === 'sending') return 'sending';
  if (status === 'retry_scheduled') return 'retrying';
  if (status === 'retry_dead' || status === 'failed' || persisted === 'failed') return 'failed';
  if (
    status === 'sent' ||
    persisted === 'submitted' ||
    persisted === 'accepted' ||
    job.providerAcceptanceState?.trim().toLowerCase() === 'accepted'
  )
    return 'submitted';
  return 'unknown';
}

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

export type DeliveryProviderStatus =
  | 'accepted'
  | 'timeout'
  | 'auth_failed'
  | 'rate_limited'
  | 'provider_error'
  | 'failed';

export interface DeliveryProviderAdapter<
  TPayload extends Record<string, unknown> = DeliveryMessagePayload,
> {
  channel: DeliveryChannel;
  provider: DeliveryProvider;
  send(payload: TPayload): Promise<DeliveryProviderSendResult>;
}

export class DeliveryProviderError extends Error {
  readonly retryable: boolean;
  readonly acceptanceIndeterminate: boolean;

  constructor(message: string, options: { retryable?: boolean; acceptanceIndeterminate?: boolean } = {}) {
    super(message);
    this.name = 'DeliveryProviderError';
    this.retryable = options.retryable ?? true;
    this.acceptanceIndeterminate = options.acceptanceIndeterminate ?? false;
  }
}

export function normalizeDeliveryRecipient(recipient: string) {
  return recipient.replace(/\s+/g, '').trim().toLowerCase();
}

export function maskDeliveryRecipient(recipient: string) {
  const normalized = normalizeDeliveryRecipient(recipient);
  if (!normalized) return '';
  if (/^(?:expo|exponent)pushtoken\[[a-z0-9_-]+\]$/i.test(normalized)) {
    return `${normalized.slice(0, normalized.indexOf('[') + 1)}***${normalized.slice(-5)}`;
  }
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
  lastProviderStatus?: DeliveryProviderStatus;
  expiresAt?: Date;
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
    lastProviderStatus: input.lastProviderStatus,
    attemptCount: input.attemptNumber,
    idempotencyKey: input.job.idempotencyKey,
    attemptedAt: input.now,
    expiresAt: input.expiresAt,
    createdAt: input.now,
    updatedAt: input.now,
  };
}

export function deliveryRetentionDays() {
  const parsed = Number(process?.env?.NOTIFICATION_DELIVERY_RETENTION_DAYS ?? '180');
  if (!Number.isFinite(parsed) || parsed <= 0) return 180;
  return Math.floor(parsed);
}

export function deliveryExpiresAt(now = new Date(), retentionDays = deliveryRetentionDays()) {
  return new Date(now.getTime() + retentionDays * 24 * 60 * 60 * 1000);
}

export function deliveryRetryAfter(attemptCount: number, now = new Date()) {
  const boundedAttempt = Math.max(1, attemptCount);
  const seconds = Math.min(30 * 2 ** (boundedAttempt - 1), 15 * 60);
  return new Date(now.getTime() + seconds * 1000);
}

export function deliveryFailureReason(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? 'delivery failed');
  const normalized = message.replace(/\s+/g, ' ').trim() || 'delivery failed';
  return sanitizeDeliveryProofText(normalized).slice(0, 500);
}

export function isRetryableDeliveryError(error: unknown) {
  if (error instanceof DeliveryProviderError) {
    return error.retryable;
  }
  return true;
}

export function classifyDeliveryProviderStatus(error: unknown): DeliveryProviderStatus {
  const message = error instanceof Error ? error.message : String(error ?? '');
  const normalized = message.toLowerCase();
  if (
    normalized.includes('timeout') ||
    normalized.includes('timed out') ||
    normalized.includes('temporary outage')
  ) {
    return 'timeout';
  }
  if (
    normalized.includes('401') ||
    normalized.includes('403') ||
    normalized.includes('auth') ||
    normalized.includes('unauthorized') ||
    normalized.includes('forbidden')
  ) {
    return 'auth_failed';
  }
  if (normalized.includes('429') || normalized.includes('rate')) return 'rate_limited';
  if (
    normalized.includes('provider') ||
    normalized.includes('twilio') ||
    normalized.includes('aisensy')
  ) {
    return 'provider_error';
  }
  return 'failed';
}

export function sanitizeDeliveryProofText(value: unknown) {
  return String(value ?? '')
    .replace(/xsmtpsib-[A-Za-z0-9_-]+/g, '[redacted-secret]')
    .replace(/apiKey["'=:\s]+[A-Za-z0-9._-]+/gi, 'apiKey=[redacted-secret]')
    .replace(/X-Goog-[A-Za-z-]+=[^&\s]+/gi, '[redacted-signed-url]')
    .replace(/([?&](?:Signature|GoogleAccessId|Expires)=)([^&\s]+)/gi, '$1[redacted-signed-url]')
    .replace(/\+?\d[\d\s().-]{6,}\d/g, '[redacted-phone]')
    .replace(/\s+/g, ' ')
    .trim();
}

export function summarizeDeliveryPayload(payload: unknown) {
  const record =
    payload && typeof payload === 'object' && !Array.isArray(payload)
      ? (payload as Record<string, unknown>)
      : {};
  const attachments = Array.isArray(record.attachments) ? record.attachments : [];
  const mediaUrl = Array.isArray(record.mediaUrl) ? record.mediaUrl : [];
  const media =
    record.media && typeof record.media === 'object'
      ? (record.media as Record<string, unknown>)
      : undefined;
  const values = JSON.stringify(record);
  const hasSignedUrl = /X-Goog-Signature|X-Goog-Credential|GoogleAccessId|Signature=/i.test(values);
  const summary: Record<string, unknown> = {
    hasSubject: typeof record.subject === 'string' && record.subject.trim().length > 0,
    hasText: typeof record.text === 'string' && record.text.trim().length > 0,
    hasHtml: typeof record.html === 'string' && record.html.trim().length > 0,
    hasBody: typeof record.body === 'string' && record.body.trim().length > 0,
    attachmentCount: attachments.length,
    mediaUrlCount: mediaUrl.length,
    hasMedia: Boolean(media),
    hasSignedUrl,
    hasNotificationId:
      record.data !== null &&
      typeof record.data === 'object' &&
      typeof (record.data as Record<string, unknown>).notificationId === 'string',
  };
  if (typeof record.campaignName === 'string') {
    summary.campaignName = sanitizeDeliveryProofText(record.campaignName).slice(0, 120);
  }
  const presentation = record.presentation && typeof record.presentation === 'object'
    ? record.presentation as Record<string, unknown> : undefined;
  if (presentation) {
    const template = presentation.template && typeof presentation.template === 'object'
      ? presentation.template as Record<string, unknown> : undefined;
    summary.presentationVersion = presentation.version;
    summary.locale = presentation.locale;
    summary.testReplay = presentation.testReplay === true;
    summary.templateVersion = template?.version;
    summary.hasIncidentLinkTemplate = Boolean(template &&
      ((Array.isArray(template.parameters) && typeof presentation.alertUrl === 'string' &&
        template.parameters.includes(presentation.alertUrl)) || template.urlButtonIndex !== undefined));
    if (typeof presentation.templateUnavailableReason === 'string') {
      summary.templateUnavailableReason = sanitizeDeliveryProofText(presentation.templateUnavailableReason).slice(0, 160);
    }
  }
  const reportArtifact =
    record.reportArtifact && typeof record.reportArtifact === 'object'
      ? (record.reportArtifact as Record<string, unknown>)
      : undefined;
  if (reportArtifact) {
    summary.reportArtifact = {
      filename:
        typeof reportArtifact.filename === 'string'
          ? sanitizeDeliveryProofText(reportArtifact.filename).slice(0, 160)
          : undefined,
      contentType:
        typeof reportArtifact.contentType === 'string'
          ? sanitizeDeliveryProofText(reportArtifact.contentType).slice(0, 80)
          : undefined,
      hasUrl: typeof reportArtifact.url === 'string',
    };
  }
  return summary;
}
