jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(),
}));
import { of } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { MetaWebhookController } from './meta-webhook.controller';

it('preserves exact bytes and signature for the owner and returns the challenge verbatim', async () => {
  process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
  const send = jest.fn().mockReturnValue(of({ challenge: '12345' }));
  (createInternalTcpClient as jest.Mock).mockReturnValue({
    send,
    close: jest.fn(),
  });
  const controller = new MetaWebhookController();
  await expect(
    controller.verify({
      'hub.mode': 'subscribe',
      'hub.verify_token': 'test-token',
      'hub.challenge': '12345',
    }),
  ).resolves.toBe('12345');
  const body = Buffer.from('{ "value": "é" }');
  await controller.ingest({
    body,
    headers: { 'x-hub-signature-256': `sha256=${'a'.repeat(64)}` },
  } as never);
  expect(send).toHaveBeenLastCalledWith(
    { cmd: 'alerts.meta-webhook.ingest' },
    expect.objectContaining({
      rawBodyBase64: body.toString('base64'),
      signature: `sha256=${'a'.repeat(64)}`,
    }),
  );
  expect(() =>
    controller.ingest({
      body: {},
      headers: { 'x-hub-signature-256': 'x' },
    } as never),
  ).toThrow('raw JSON');
  expect(() =>
    controller.ingest({
      body,
      headers: { 'x-hub-signature-256': ['x', 'y'] },
    } as never),
  ).toThrow('signature');
  controller.onModuleDestroy();
});
