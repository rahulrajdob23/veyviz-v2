import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { ForbiddenException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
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
    const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1cAAAAASUVORK5CYII=', 'base64');
    const imageRead = jest.fn().mockResolvedValue({ data: { frameId: 'frame-http', mimeType: 'image/png', imageBase64: image.toString('base64') } });
    const module = await Test.createTestingModule({
      controllers: [CameraCalibrationFramesController],
      providers: [
        {
          provide: CameraCalibrationFramesService,
          useValue: { image: imageRead },
        },
      ],
    }).compile();
    const app: INestApplication = module.createNestApplication();
    // This adapter control injects the authenticated tenant at the guard boundary;
    // authentication itself remains covered by the existing protected-route tests.
    app.use((req: Request & { user?: { tenantId: string } }, _res: Response, next: NextFunction) => {
      req.user = { tenantId: 'tenant-http' };
      next();
    });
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
      expect(response.body.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      expect(createHash('sha256').update(response.body).digest('hex')).toBe('0a97501e18a664a7d7ee7a1aeea061759a8833e1dbe6b6259d4b7c7746a4506c');
      expect(imageRead).toHaveBeenCalledWith('tenant-http', 'camera-http', 'frame-http');
      imageRead.mockRejectedValueOnce(new ForbiddenException('Frame scope denied'));
      const denied = await request(app.getHttpServer()).get('/api/topology/cameras/camera-foreign/calibration-frame/image?frameId=frame-foreign').expect(403);
      expect(denied.headers['content-type']).toContain('application/json');
      expect(denied.headers['x-calibration-frame-id']).toBeUndefined();
      expect(imageRead).toHaveBeenLastCalledWith('tenant-http', 'camera-foreign', 'frame-foreign');
    } finally {
      await app.close();
    }
  });
});
