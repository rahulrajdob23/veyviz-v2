import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';

export type ProviderDeliveryCallbackV1 = {
  tenantId: string;
  providerMessageId: string;
  state: 'delivered' | 'read';
  occurredAt: Date;
  callbackKeyId: string;
};

export function verifyProviderDeliveryCallbackV1(
  input: { rawBody?: unknown; signature?: unknown; timestamp?: unknown },
  envPrefix: 'ALERTS' | 'REPORTS',
  env: NodeJS.ProcessEnv = process.env,
  now = Date.now(),
): ProviderDeliveryCallbackV1 {
  if (
    env[`${envPrefix}_DELIVERY_CALLBACK_V1_ENABLED`]?.trim().toLowerCase() !==
    'true'
  ) {
    throw new ServiceUnavailableException(
      'provider delivery callbacks are not configured',
    );
  }
  const secretFile =
    env[`${envPrefix}_DELIVERY_CALLBACK_V1_SECRET_FILE`]?.trim();
  const callbackKeyId = env[`${envPrefix}_DELIVERY_CALLBACK_V1_KEY_ID`]?.trim();
  if (!secretFile || !callbackKeyId) {
    throw new ServiceUnavailableException(
      'provider delivery callback verification is incomplete',
    );
  }
  let secret = '';
  try {
    secret = readFileSync(secretFile, 'utf8').trim();
  } catch {
    throw new ServiceUnavailableException(
      'provider delivery callback secret is unavailable',
    );
  }
  if (Buffer.byteLength(secret, 'utf8') < 32) {
    throw new ServiceUnavailableException(
      'provider delivery callback secret is invalid',
    );
  }
  const rawBody = typeof input.rawBody === 'string' ? input.rawBody : '';
  if (!rawBody || Buffer.byteLength(rawBody, 'utf8') > 64 * 1024) {
    throw new BadRequestException('provider callback body is invalid');
  }
  const timestamp =
    typeof input.timestamp === 'string' ? input.timestamp.trim() : '';
  if (!/^\d{10}$/.test(timestamp)) {
    throw new BadRequestException('provider callback timestamp is invalid');
  }
  const maxSkewSeconds = boundedSkew(
    env[`${envPrefix}_DELIVERY_CALLBACK_V1_MAX_SKEW_SECONDS`],
  );
  if (Math.abs(Math.trunc(now / 1000) - Number(timestamp)) > maxSkewSeconds) {
    throw new ForbiddenException(
      'provider callback timestamp is outside the replay window',
    );
  }
  const signature =
    typeof input.signature === 'string' ? input.signature.trim() : '';
  const match = /^v1=([a-f0-9]{64})$/i.exec(signature);
  if (!match)
    throw new ForbiddenException('provider callback signature is invalid');
  const expected = createHmac('sha256', secret)
    .update(`v1.${timestamp}.${rawBody}`)
    .digest();
  const supplied = Buffer.from(match[1], 'hex');
  if (
    supplied.length !== expected.length ||
    !timingSafeEqual(supplied, expected)
  ) {
    throw new ForbiddenException('provider callback signature is invalid');
  }
  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(rawBody) as unknown;
    body =
      parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
  } catch {
    throw new BadRequestException('provider callback body is not valid JSON');
  }
  const allowed = new Set([
    'tenantId',
    'providerMessageId',
    'state',
    'occurredAt',
  ]);
  if (Object.keys(body).some((key) => !allowed.has(key))) {
    throw new BadRequestException(
      'provider callback body contains unsupported fields',
    );
  }
  const tenantId = requiredText(body.tenantId, 'tenantId', 200);
  const providerMessageId = requiredText(
    body.providerMessageId,
    'providerMessageId',
    512,
  );
  const state = body.state;
  if (state !== 'delivered' && state !== 'read') {
    throw new BadRequestException('state must be delivered or read');
  }
  const occurredAt = new Date(requiredText(body.occurredAt, 'occurredAt', 80));
  if (!Number.isFinite(occurredAt.getTime())) {
    throw new BadRequestException('occurredAt must be a valid timestamp');
  }
  return { tenantId, providerMessageId, state, occurredAt, callbackKeyId };
}

function requiredText(value: unknown, field: string, max: number) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > max)
    throw new BadRequestException(`${field} is required`);
  return text;
}

function boundedSkew(value: string | undefined) {
  const parsed = Number(value ?? 300);
  return Number.isFinite(parsed)
    ? Math.max(30, Math.min(900, Math.trunc(parsed)))
    : 300;
}
