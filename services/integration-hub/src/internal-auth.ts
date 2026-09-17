import { ForbiddenException } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'crypto';
import { readFileSync } from 'node:fs';

export type InternalMessage = {
  internalToken?: string;
};

export function requireInternalServiceToken(
  payload: InternalMessage,
  serviceLabel = 'billing service',
) {
  const expectedToken = getInternalServiceToken(serviceLabel);
  const providedToken =
    typeof payload?.internalToken === 'string' ? payload.internalToken.trim() : '';
  const expectedDigest = createHash('sha256').update(expectedToken, 'utf8').digest();
  const providedDigest = createHash('sha256').update(providedToken, 'utf8').digest();

  if (!providedToken || !timingSafeEqual(providedDigest, expectedDigest)) {
    throw new ForbiddenException(`invalid internal token for ${serviceLabel}`);
  }
}

function getInternalServiceToken(serviceLabel: string) {
  const filePath = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
  if (filePath) {
    const fileToken = readFileSync(filePath, 'utf8').trim();
    if (!fileToken) {
      throw new Error(`INTERNAL_SERVICE_TOKEN_FILE is empty for ${serviceLabel}.`);
    }
    return fileToken;
  }

  const token = process.env.INTERNAL_SERVICE_TOKEN?.trim();
  if (!token) {
    throw new Error(`INTERNAL_SERVICE_TOKEN is required for ${serviceLabel}.`);
  }
  return token;
}
