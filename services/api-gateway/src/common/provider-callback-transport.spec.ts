import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import {
  PROVIDER_CALLBACK_MAX_BYTES,
  readProviderCallbackEnvelope,
} from './provider-callback-transport';

describe('provider callback transport', () => {
  it('preserves the exact raw JSON bytes and forwards signed headers', () => {
    const rawBody = Buffer.from('{ "state": "delivered" }', 'utf8');

    expect(
      readProviderCallbackEnvelope({
        body: rawBody,
        headers: {
          'x-veyviz-callback-timestamp': '1784714400',
          'x-veyviz-callback-signature': `v1=${'a'.repeat(64)}`,
        },
      }),
    ).toEqual({
      rawBody: '{ "state": "delivered" }',
      timestamp: '1784714400',
      signature: `v1=${'a'.repeat(64)}`,
    });
  });

  it('rejects parsed, empty, oversized, and unsigned requests', () => {
    const validHeaders = {
      'x-veyviz-callback-timestamp': '1784714400',
      'x-veyviz-callback-signature': `v1=${'a'.repeat(64)}`,
    };

    expect(() =>
      readProviderCallbackEnvelope({ body: {}, headers: validHeaders }),
    ).toThrow(BadRequestException);
    expect(() =>
      readProviderCallbackEnvelope({
        body: Buffer.alloc(0),
        headers: validHeaders,
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      readProviderCallbackEnvelope({
        body: Buffer.alloc(PROVIDER_CALLBACK_MAX_BYTES + 1),
        headers: validHeaders,
      }),
    ).toThrow(PayloadTooLargeException);
    expect(() =>
      readProviderCallbackEnvelope({
        body: Buffer.from('{}'),
        headers: {
          'x-veyviz-callback-timestamp': '1784714400',
        },
      }),
    ).toThrow(BadRequestException);
  });
});
