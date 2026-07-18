import { ForbiddenException } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';

export type InternalMessage = { internalToken?: string };

export function requireInternalServiceToken(payload: InternalMessage, serviceLabel: string) {
  const expectedToken = readInternalToken(serviceLabel);
  const providedToken = payload.internalToken?.trim() ?? '';
  const expectedDigest = createHash('sha256').update(expectedToken).digest();
  const providedDigest = createHash('sha256').update(providedToken).digest();
  if (!providedToken || !timingSafeEqual(providedDigest, expectedDigest)) {
    throw new ForbiddenException(`invalid internal token for ${serviceLabel}`);
  }
}

function readInternalToken(serviceLabel: string) {
  const tokenFile = process.env.REDIS_PUBLISHER_LIFECYCLE_INTERNAL_SERVICE_TOKEN_FILE?.trim();
  const token = tokenFile
    ? readFileSync(tokenFile, 'utf8').trim()
    : process.env.REDIS_PUBLISHER_LIFECYCLE_INTERNAL_SERVICE_TOKEN?.trim();
  if (!token)
    throw new Error(
      `REDIS_PUBLISHER_LIFECYCLE_INTERNAL_SERVICE_TOKEN is required for ${serviceLabel}.`,
    );
  return token;
}
