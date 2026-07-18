import { UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

export function requireDeviceIdentityInternalToken(payload: { internalToken?: string } | null) {
  const expected = readInternalToken();
  const supplied = typeof payload?.internalToken === 'string' ? payload.internalToken.trim() : '';
  if (!expected || !supplied || !safeEqual(expected, supplied)) {
    throw new UnauthorizedException('invalid internal service token');
  }
}

function readInternalToken() {
  const filePath = process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE?.trim();
  if (filePath) {
    if (!existsSync(filePath)) {
      throw new Error(
        'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE does not exist for device-identity.',
      );
    }
    const fromFile = readFileSync(filePath, 'utf8').trim();
    if (!fromFile) {
      throw new Error('DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE is empty for device-identity.');
    }
    return fromFile;
  }
  const inline = process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN?.trim();
  if (!inline) {
    throw new Error('DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN is required for device-identity.');
  }
  return inline;
}

function safeEqual(left: string, right: string) {
  const leftBytes = Buffer.from(left);
  const rightBytes = Buffer.from(right);
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}
