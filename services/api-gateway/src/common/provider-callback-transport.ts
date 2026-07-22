import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import type { Request } from 'express';

export const PROVIDER_CALLBACK_MAX_BYTES = 64 * 1024;
export const PROVIDER_CALLBACK_TIMESTAMP_HEADER = 'x-veyviz-callback-timestamp';
export const PROVIDER_CALLBACK_SIGNATURE_HEADER = 'x-veyviz-callback-signature';

export type ProviderCallbackEnvelope = {
  rawBody: string;
  timestamp: string;
  signature: string;
};

export function readProviderCallbackEnvelope(
  request: Pick<Request, 'body' | 'headers'>,
): ProviderCallbackEnvelope {
  if (!Buffer.isBuffer(request.body)) {
    throw new BadRequestException(
      'provider callback requires an application/json body',
    );
  }
  if (request.body.length === 0) {
    throw new BadRequestException('provider callback body is required');
  }
  if (request.body.length > PROVIDER_CALLBACK_MAX_BYTES) {
    throw new PayloadTooLargeException('provider callback body exceeds 64 KiB');
  }

  return {
    rawBody: request.body.toString('utf8'),
    timestamp: requireSingleHeader(
      request.headers[PROVIDER_CALLBACK_TIMESTAMP_HEADER],
      PROVIDER_CALLBACK_TIMESTAMP_HEADER,
    ),
    signature: requireSingleHeader(
      request.headers[PROVIDER_CALLBACK_SIGNATURE_HEADER],
      PROVIDER_CALLBACK_SIGNATURE_HEADER,
    ),
  };
}

function requireSingleHeader(
  value: string | string[] | undefined,
  name: string,
): string {
  if (Array.isArray(value)) {
    throw new BadRequestException(`${name} must occur exactly once`);
  }
  const normalized = value?.trim();
  if (!normalized || normalized.length > 512) {
    throw new BadRequestException(`${name} is required`);
  }
  return normalized;
}
