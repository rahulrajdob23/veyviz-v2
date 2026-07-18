import { ForbiddenException } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';

export function requireInternalServiceToken(payload: { internalToken?: string }) {
  const expected = process.env.IAM_INTERNAL_SERVICE_TOKEN?.trim() ?? '';
  const provided = payload?.internalToken?.trim() ?? '';
  const expectedDigest = createHash('sha256').update(expected).digest();
  const providedDigest = createHash('sha256').update(provided).digest();
  if (!expected || !provided || !timingSafeEqual(expectedDigest, providedDigest)) {
    throw new ForbiddenException('invalid internal token for iam service');
  }
}
