import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verifyProviderDeliveryCallbackV1 } from './provider-delivery-callback-v1';

describe('provider delivery callback v1 verifier', () => {
  const now = Date.parse('2026-07-22T10:00:00.000Z');
  let directory: string;
  let secretFile: string;
  const secret = 'test-only-provider-callback-secret-32-bytes-minimum';

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'veyviz-callback-'));
    secretFile = join(directory, 'callback.key');
    writeFileSync(secretFile, secret);
  });

  afterEach(() => rmSync(directory, { recursive: true, force: true }));

  it('is default-off even when a signed body is supplied', () => {
    expect(() =>
      verifyProviderDeliveryCallbackV1(
        {
          rawBody: '{}',
          timestamp: '1784714400',
          signature: `v1=${'0'.repeat(64)}`,
        },
        'ALERTS',
        {},
        now,
      ),
    ).toThrow('not configured');
  });

  it('authenticates a current, strict callback body and derives the server-owned key id', () => {
    const timestamp = String(Math.trunc(now / 1000));
    const rawBody = JSON.stringify({
      tenantId: 'tenant-a',
      providerMessageId: 'provider-message-1',
      state: 'delivered',
      occurredAt: '2026-07-22T10:00:00.000Z',
    });
    const signature = createHmac('sha256', secret)
      .update(`v1.${timestamp}.${rawBody}`)
      .digest('hex');

    expect(
      verifyProviderDeliveryCallbackV1(
        { rawBody, timestamp, signature: `v1=${signature}` },
        'ALERTS',
        {
          ALERTS_DELIVERY_CALLBACK_V1_ENABLED: 'true',
          ALERTS_DELIVERY_CALLBACK_V1_SECRET_FILE: secretFile,
          ALERTS_DELIVERY_CALLBACK_V1_KEY_ID: 'provider-key-2026-07',
        },
        now,
      ),
    ).toEqual({
      tenantId: 'tenant-a',
      providerMessageId: 'provider-message-1',
      state: 'delivered',
      occurredAt: new Date('2026-07-22T10:00:00.000Z'),
      callbackKeyId: 'provider-key-2026-07',
    });
  });

  it('rejects invalid signatures and replayed timestamps', () => {
    const env = {
      ALERTS_DELIVERY_CALLBACK_V1_ENABLED: 'true',
      ALERTS_DELIVERY_CALLBACK_V1_SECRET_FILE: secretFile,
      ALERTS_DELIVERY_CALLBACK_V1_KEY_ID: 'provider-key-2026-07',
    };
    expect(() =>
      verifyProviderDeliveryCallbackV1(
        {
          rawBody: '{}',
          timestamp: String(Math.trunc(now / 1000)),
          signature: `v1=${'0'.repeat(64)}`,
        },
        'ALERTS',
        env,
        now,
      ),
    ).toThrow('signature is invalid');
    expect(() =>
      verifyProviderDeliveryCallbackV1(
        {
          rawBody: '{}',
          timestamp: String(Math.trunc(now / 1000) - 1000),
          signature: `v1=${'0'.repeat(64)}`,
        },
        'ALERTS',
        env,
        now,
      ),
    ).toThrow('outside the replay window');
  });
});
