import { ForbiddenException } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

export function requireInternalServiceToken(providedToken: string): void {
  const expected = readInternalServiceToken();
  const provided = providedToken.trim();
  const expectedDigest = createHash('sha256').update(expected).digest();
  const providedDigest = createHash('sha256').update(provided).digest();
  if (!provided || !timingSafeEqual(expectedDigest, providedDigest)) {
    throw new ForbiddenException('invalid internal token for mobile-experience service');
  }
}

export function readInternalServiceToken(): string {
  const direct = process.env.INTERNAL_SERVICE_TOKEN?.trim();
  if (direct) return direct;
  const filePath = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
  if (!filePath || !existsSync(filePath)) {
    throw new Error('INTERNAL_SERVICE_TOKEN or INTERNAL_SERVICE_TOKEN_FILE is required');
  }
  const value = readFileSync(filePath, 'utf8').trim();
  if (!value) throw new Error('INTERNAL_SERVICE_TOKEN_FILE is empty');
  return value;
}
