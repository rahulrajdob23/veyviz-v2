import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { CameraCalibrationFramesService } from './camera-calibration-frames.service';
import { CameraCalibrationFramesController } from './camera-calibration-frames.controller';

describe('CameraCalibrationFramesController', () => {
  it('returns calibration frame image bytes with image headers only', async () => {
    const imageBase64 = Buffer.from('png-bytes').toString('base64');
    const frames = {
      image: jest.fn().mockResolvedValue({
        data: {
          frameId: 'frame-1',
          mimeType: 'image/png',
          sizeBytes: 9,
          imageBase64,
        },
      }),
    };
    const response = {
      setHeader: jest.fn(),
      send: jest.fn(),
    };
    const controller = new CameraCalibrationFramesController(frames as any);

    const result = await controller.image(
      'agent-1-camera-1',
      'frame-1',
      'tenant-a',
      response as any,
    );

    expect(frames.image).toHaveBeenCalledWith(
      'tenant-a',
      'agent-1-camera-1',
      'frame-1',
    );
    expect(response.setHeader).toHaveBeenCalledWith(
      'content-type',
      'image/png',
    );
    expect(response.setHeader).toHaveBeenCalledWith('content-length', '9');
    expect(response.setHeader).toHaveBeenCalledWith(
      'cache-control',
      'no-store',
    );
    expect(response.setHeader).toHaveBeenCalledWith(
      'x-calibration-frame-id',
      'frame-1',
    );
    expect(response.send).toHaveBeenCalledWith(Buffer.from('png-bytes'));
    expect(result).toBeUndefined();
  });

  it('serves raw image bytes through the HTTP adapter', async () => {
    const image = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0xff, 0x0a]);
    const module = await Test.createTestingModule({
      controllers: [CameraCalibrationFramesController],
      providers: [
        {
          provide: CameraCalibrationFramesService,
          useValue: {
            image: jest.fn().mockResolvedValue({
              data: {
                frameId: 'frame-http',
                mimeType: 'image/png',
                imageBase64: image.toString('base64'),
              },
            }),
          },
        },
      ],
    }).compile();
    const app: INestApplication = module.createNestApplication();
    await app.init();
    try {
      const response = await request(app.getHttpServer())
        .get(
          '/api/topology/cameras/camera-http/calibration-frame/image?frameId=frame-http',
        )
        .buffer(true)
        .parse(
          (
            stream: request.Response,
            done: (error: Error | null, data: Buffer) => void,
          ) => {
            const chunks: Buffer[] = [];
            stream.on('data', (chunk: Buffer) => chunks.push(chunk));
            stream.on('end', () => done(null, Buffer.concat(chunks)));
            stream.on('error', done);
          },
        )
        .expect(200);
      expect(response.headers['content-type']).toBe('image/png');
      expect(response.headers['content-length']).toBe(String(image.length));
      expect(response.headers['x-calibration-frame-id']).toBe('frame-http');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual(image);
    } finally {
      await app.close();
    }
  });
});
