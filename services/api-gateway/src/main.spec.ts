import express from 'express';
import request from 'supertest';
import { createSdpBodyParser } from './common/sdp-body-parser';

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
});
