import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as bodyParser from 'body-parser';
import express from 'express';
import request from 'supertest';
import { of } from 'rxjs';
import { createInternalTcpClient } from './common/internal-tcp-client';
import { createSdpBodyParser } from './common/sdp-body-parser';
import { PROVIDER_CALLBACK_MAX_BYTES } from './common/provider-callback-transport';
import { MetaWebhookController } from './api/alerts/meta-webhook.controller';

jest.mock('./common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(),
}));
describe('API Gateway request body parsing', () => {
  it('preserves application/sdp as exact raw bytes before JSON parsing', async () => {
    const offer = Buffer.from('v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n');
    const app = express();
    app.use(createSdpBodyParser());
    app.use(express.json());
    app.post('/whep', (req, res) => {
      res.json({
        isBuffer: Buffer.isBuffer(req.body),
        bodyHex: Buffer.isBuffer(req.body) ? req.body.toString('hex') : '',
      });
    });

    const response = await request(app)
      .post('/whep')
      .set('content-type', 'application/sdp')
      .send(offer);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      isBuffer: true,
      bodyHex: offer.toString('hex'),
    });
  });

  it('preserves Meta webhook bytes and signature through the Nest route', async () => {
    const send = jest.fn().mockReturnValue(of({ accepted: true }));
    (createInternalTcpClient as jest.Mock).mockReturnValue({
      send,
      close: jest.fn(),
    });
    const moduleRef = await Test.createTestingModule({
      controllers: [MetaWebhookController],
    }).compile();
    const app: INestApplication = moduleRef.createNestApplication();
    const body = Buffer.from(
      '{\r\n  "message": "caf\u00e9",\t"value": 1 \r\n}\n',
      'utf8',
    );
    const signature = `sha256=${'a'.repeat(64)}`;
    const originalInternalToken = process.env.INTERNAL_SERVICE_TOKEN;
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';

    app.use(
      ['/api/alerts/meta-webhook'],
      bodyParser.raw({
        type: 'application/json',
        limit: PROVIDER_CALLBACK_MAX_BYTES,
      }),
    );
    app.use(createSdpBodyParser());
    const bodyLimit = process.env.API_BODY_LIMIT ?? '20mb';
    app.use(bodyParser.json({ limit: bodyLimit }));
    app.use(bodyParser.urlencoded({ limit: bodyLimit, extended: true }));

    try {
      await app.init();
      await request(app.getHttpServer())
        .post('/api/alerts/meta-webhook')
        .set('content-type', 'application/json')
        .set('x-hub-signature-256', signature)
        .send(body.toString('utf8'))
        .expect(200);

      expect(send).toHaveBeenCalledWith(
        { cmd: 'alerts.meta-webhook.ingest' },
        expect.objectContaining({
          rawBodyBase64: body.toString('base64'),
          signature,
        }),
      );
    } finally {
      await app.close();
      if (originalInternalToken === undefined) {
        delete process.env.INTERNAL_SERVICE_TOKEN;
      } else {
        process.env.INTERNAL_SERVICE_TOKEN = originalInternalToken;
      }
    }
  });
});
