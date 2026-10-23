import { createHmac } from 'node:crypto';
import { MetaDeliveryCallbackController } from './meta-delivery-callback.controller';

it('requires the internal caller and verifies the signature before any outbox mutation', async () => {
  const previous = { ...process.env };
  Object.assign(process.env, {
    INTERNAL_SERVICE_TOKEN: 'test-internal-token',
    META_WEBHOOK_ENABLED: 'true',
    META_APP_SECRET: 'test-app-secret',
    META_PHONE_NUMBER_ID: '12345',
  });
  delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  delete process.env.META_APP_SECRET_FILE;
  delete process.env.META_PHONE_NUMBER_ID_FILE;
  try {
    const outbox = {
      recordMetaProviderCallbacks: jest.fn(async () => ({ applied: true })),
    };
    const controller = new MetaDeliveryCallbackController(outbox as never);
    const body = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: '12345' },
                statuses: [
                  {
                    id: 'wamid-1',
                    recipient_id: '919876543210',
                    status: 'read',
                    timestamp: String(Math.floor(Date.now() / 1000)),
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    const payload = {
      internalToken: 'test-internal-token',
      rawBodyBase64: Buffer.from(body).toString('base64'),
      signature: `sha256=${createHmac('sha256', 'test-app-secret').update(body).digest('hex')}`,
    };
    await expect(
      controller.ingest({ ...payload, internalToken: 'wrong' }),
    ).rejects.toThrow('internal token');
    await expect(
      controller.ingest({ ...payload, signature: `sha256=${'0'.repeat(64)}` }),
    ).rejects.toThrow('signature');
    expect(outbox.recordMetaProviderCallbacks).not.toHaveBeenCalled();
    await expect(controller.ingest(payload)).resolves.toEqual({ accepted: 1 });
    expect(outbox.recordMetaProviderCallbacks).toHaveBeenCalledWith(
      [expect.objectContaining({ providerMessageId: 'wamid-1', state: 'read' })],
    );
    const batch = JSON.parse(body);
    batch.entry[0].changes[0].value.statuses.push({
      ...batch.entry[0].changes[0].value.statuses[0], id: 'wamid-2',
    });
    const signed = (value: unknown) => {
      const raw = JSON.stringify(value);
      return { internalToken: 'test-internal-token', rawBodyBase64: Buffer.from(raw).toString('base64'),
        signature: 'sha256=' + createHmac('sha256', 'test-app-secret').update(raw).digest('hex') };
    };
    await expect(controller.ingest(signed(batch))).resolves.toEqual({ accepted: 2 });
    expect(outbox.recordMetaProviderCallbacks).toHaveBeenLastCalledWith([
      expect.objectContaining({ providerMessageId: 'wamid-1', state: 'read' }),
      expect.objectContaining({ providerMessageId: 'wamid-2', state: 'read' }),
    ]);
    batch.entry[0].changes[0].value.statuses = [];
    await expect(controller.ingest(signed(batch))).resolves.toEqual({ accepted: 0 });
    expect(outbox.recordMetaProviderCallbacks).toHaveBeenLastCalledWith([]);
  } finally {
    process.env = previous;
  }
});
