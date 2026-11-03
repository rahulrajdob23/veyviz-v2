import { UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

export function requireDeviceIdentityInternalToken(payload: { internalToken?: string } | null) {
  requireToken(payload, readInternalToken());
}

export function requireMeasurementPlanControlToken(payload: { internalToken?: string } | null) {
  requireToken(payload, readInternalToken('MEASUREMENT_PLAN_CONTROL_TOKEN_FILE', 'MEASUREMENT_PLAN_CONTROL_TOKEN', 'measurement plan control'));
}

function requireToken(payload: { internalToken?: string } | null, expected: string | undefined) {
  const supplied = typeof payload?.internalToken === 'string' ? payload.internalToken.trim() : '';
  if (!expected || !supplied || !safeEqual(expected, supplied)) {
    throw new UnauthorizedException('invalid internal service token');
  }
}

function readInternalToken(fileKey = 'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE',
  valueKey = 'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN', label = 'device-identity') {
  const filePath = process.env[fileKey]?.trim();
  if (filePath) {
    if (!existsSync(filePath)) {
      throw new Error(
        `${fileKey} does not exist for ${label}.`,
      );
    }
    const fromFile = readFileSync(filePath, 'utf8').trim();
    if (!fromFile) {
      throw new Error(`${fileKey} is empty for ${label}.`);
    }
    return fromFile;
  }
  const inline = process.env[valueKey]?.trim();
  if (!inline) {
    throw new Error(`${valueKey} is required for ${label}.`);
  }
  return inline;
}

function safeEqual(left: string, right: string) {
  const leftBytes = Buffer.from(left);
  const rightBytes = Buffer.from(right);
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}
