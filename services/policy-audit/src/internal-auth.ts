import { ForbiddenException } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'crypto';
import { readFileSync } from 'node:fs';

export type InternalMessage = {
  tenantId?: string;
  internalToken?: string;
  requestId?: string;
};

export function requireInternalServiceToken(payload: InternalMessage) {
  const expectedToken = getInternalServiceToken();
  const providedToken = normalizeToken(
    typeof payload?.internalToken === 'string' ? payload.internalToken : '',
  );

  const expectedDigest = hashToken(expectedToken);
  const providedDigest = hashToken(providedToken);

  if (!providedToken || !timingSafeEqual(providedDigest, expectedDigest)) {
    throw new ForbiddenException('invalid internal token for policy-audit service');
  }
}

function normalizeToken(value: string): string {
  return value.trim();
}

function hashToken(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

function getInternalServiceToken(): string {
  const filePath = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
  if (filePath) {
    const fileToken = readFileSync(filePath, 'utf8').trim();
    if (!fileToken) {
      throw new Error('INTERNAL_SERVICE_TOKEN_FILE is empty for policy-audit service.');
    }
    return fileToken;
  }

  const canonical = process.env.INTERNAL_SERVICE_TOKEN?.trim();
  if (!canonical) {
    throw new Error('INTERNAL_SERVICE_TOKEN is required for policy-audit service.');
  }
  return canonical;
}
