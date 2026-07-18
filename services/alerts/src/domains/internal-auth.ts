import { ForbiddenException } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'crypto';
import { readFileSync } from 'node:fs';

export type InternalMessage = {
  tenantId?: string;
  internalToken?: string;
  subscriberToken?: string;
};

export function requireInternalServiceToken(
  payload: InternalMessage,
  serviceLabel = 'alerts service',
) {
  const expectedToken = getInternalServiceToken(serviceLabel);
  const providedToken = normalizeToken(
    typeof payload?.internalToken === 'string' ? payload.internalToken : '',
  );

  const expectedDigest = hashToken(expectedToken);
  const providedDigest = hashToken(providedToken);

  if (!providedToken || !timingSafeEqual(providedDigest, expectedDigest)) {
    throw new ForbiddenException(`invalid internal token for ${serviceLabel}`);
  }
}

export function requireMobileNotificationSubscriber(payload: InternalMessage) {
  // Claim/ack is a distinct subscriber surface, not a capability granted by
  // the shared service token used for ordinary owner RPC.
  const expected = getSubscriberToken();
  const provided = normalizeToken(
    typeof payload?.subscriberToken === 'string' ? payload.subscriberToken : '',
  );
  if (!provided || !timingSafeEqual(hashToken(provided), hashToken(expected))) {
    throw new ForbiddenException(
      'alert notification subscriber is not authorized',
    );
  }
}

function normalizeToken(value: string): string {
  return value.trim();
}

function hashToken(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

function getInternalServiceToken(serviceLabel: string): string {
  const filePath = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
  if (filePath) {
    const fileToken = readFileSync(filePath, 'utf8').trim();
    if (!fileToken) {
      throw new Error(
        `INTERNAL_SERVICE_TOKEN_FILE is empty for ${serviceLabel}.`,
      );
    }
    return fileToken;
  }

  const canonical = process.env.INTERNAL_SERVICE_TOKEN?.trim();
  if (!canonical) {
    throw new Error(`INTERNAL_SERVICE_TOKEN is required for ${serviceLabel}.`);
  }
  return canonical;
}

function getSubscriberToken(): string {
  const filePath =
    process.env.MOBILE_NOTIFICATION_SUBSCRIBER_TOKEN_FILE?.trim();
  if (filePath) {
    const value = readFileSync(filePath, 'utf8').trim();
    if (value) return value;
  }
  const value = process.env.MOBILE_NOTIFICATION_SUBSCRIBER_TOKEN?.trim();
  if (!value)
    throw new Error(
      'MOBILE_NOTIFICATION_SUBSCRIBER_TOKEN is required when alert consumer is enabled',
    );
  return value;
}
