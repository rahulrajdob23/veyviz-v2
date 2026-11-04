import { ForbiddenException } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'crypto';
import { readFileSync } from 'node:fs';

export type InternalMessage = {
  tenantId?: string;
  internalToken?: string;
  requestId?: string;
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

export function requireDeviceIdentityServiceToken(payload: InternalMessage) {
  const expectedToken = getScopedInternalServiceToken(
    'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN',
    'device identity service',
  );
  const providedToken = normalizeToken(
    typeof payload?.internalToken === 'string' ? payload.internalToken : '',
  );
  if (!providedToken || !timingSafeEqual(hashToken(providedToken), hashToken(expectedToken))) {
    throw new ForbiddenException('invalid internal token for device identity service');
  }
}

function normalizeToken(value: string): string {
  return value.trim();
}

function hashToken(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

export function getInternalServiceToken(serviceLabel: string): string {
  const filePath = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
  if (filePath) {
    const fileToken = readFileSync(filePath, 'utf8').trim();
    if (!fileToken) {
      throw new Error(`INTERNAL_SERVICE_TOKEN_FILE is empty for ${serviceLabel}.`);
    }
    return fileToken;
  }

  const canonical = process.env.INTERNAL_SERVICE_TOKEN?.trim();
  if (!canonical) {
    throw new Error(`INTERNAL_SERVICE_TOKEN is required for ${serviceLabel}.`);
  }
  return canonical;
}

function getScopedInternalServiceToken(envName: string, serviceLabel: string): string {
  const filePath = process.env[`${envName}_FILE`]?.trim();
  if (filePath) {
    const fileToken = readFileSync(filePath, 'utf8').trim();
    if (!fileToken) throw new Error(`${envName}_FILE is empty for ${serviceLabel}.`);
    return fileToken;
  }
  const token = process.env[envName]?.trim();
  if (!token) throw new Error(`${envName} is required for ${serviceLabel}.`);
  return token;
}
