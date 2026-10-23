import { BadRequestException } from '@nestjs/common';
import {
  CameraCalibrationFramesService,
  MAX_CALIBRATION_FRAME_IMAGE_BYTES,
} from './camera-calibration-frames.service';

function query<T>(value: T) {
  return {
    session: jest.fn().mockReturnThis(),
    sort: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(value),
  };
}

const pngBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]).toString(
  'base64',
);

describe('CameraCalibrationFramesService', () => {
  const camera = {
    id: 'agent-1-cam-01',
    tenantId: 'tenant-a',
    agentId: 'agent-1',
    cameraId: 'cam-01',
    siteId: 'site-1',
    zoneId: 'zone-1',
    name: 'Entrance Camera',
  };

  it('creates immutable frame metadata without returning image bytes', async () => {
    const saved = {
      frameId: 'agent-1-cam-01:calibration-frame:frame-1',
      tenantId: 'tenant-a',
      siteId: 'site-1',
      agentId: 'agent-1',
      cameraId: 'cam-01',
      registryId: 'agent-1-cam-01',
      streamVariant: 'sd',
      width: 640,
      height: 360,
      rotationDegrees: 0,
      mirrored: false,
      capturedAt: new Date('2026-04-28T00:00:00.000Z'),
      frameHash: 'sha256:abc',
      mimeType: 'image/png',
      sizeBytes: 9,
      imageBase64: pngBase64,
      createdAt: new Date('2026-04-28T00:00:01.000Z'),
      createdBy: 'admin-user',
      source: 'hub-ui',
      status: 'active',
    };
    const cameraModel = { findOne: jest.fn().mockReturnValue(query(camera)) };
    const frameModel = {
      updateMany: jest.fn().mockReturnValue(query({ modifiedCount: 0 })),
      create: jest.fn().mockResolvedValue([saved]),
    };
    const service = new CameraCalibrationFramesService(frameModel as any, cameraModel as any, { assertActive: jest.fn().mockResolvedValue(undefined) } as never, { withTransaction: jest.fn((_label, operation) => operation(null)) } as never);

    const result = await service.create(
      'tenant-a',
      'agent-1-cam-01',
      {
        streamVariant: 'sd',
        width: 640,
        height: 360,
        rotationDegrees: 0,
        mirrored: false,
        capturedAt: '2026-04-28T00:00:00.000Z',
        mimeType: 'image/png',
        imageBase64: pngBase64,
      },
      { actorId: 'admin-user' },
    );

    expect(result.data).not.toHaveProperty('imageBase64');
    expect(result.data.mimeType).toBe('image/png');
    expect(frameModel.create).toHaveBeenCalledWith(
      [expect.objectContaining({
        mimeType: 'image/png',
        sizeBytes: 9,
        imageBase64: pngBase64,
      })],
      undefined,
    );
  });

  it('rejects unsupported mime types and mismatched image bytes', async () => {
    const cameraModel = { findOne: jest.fn().mockReturnValue(query(camera)) };
    const frameModel = {
      updateMany: jest.fn(),
      create: jest.fn(),
    };
    const service = new CameraCalibrationFramesService(frameModel as any, cameraModel as any, { assertActive: jest.fn().mockResolvedValue(undefined) } as never, { withTransaction: jest.fn((_label, operation) => operation(null)) } as never);

    await expect(
      service.create('tenant-a', 'agent-1-cam-01', {
        streamVariant: 'sd',
        width: 640,
        height: 360,
        rotationDegrees: 0,
        mirrored: false,
        mimeType: 'image/jpeg',
        imageBase64: pngBase64,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects oversized images', async () => {
    const cameraModel = { findOne: jest.fn().mockReturnValue(query(camera)) };
    const frameModel = {
      updateMany: jest.fn(),
      create: jest.fn(),
    };
    const service = new CameraCalibrationFramesService(frameModel as any, cameraModel as any, { assertActive: jest.fn().mockResolvedValue(undefined) } as never, { withTransaction: jest.fn((_label, operation) => operation(null)) } as never);
    const oversized = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(MAX_CALIBRATION_FRAME_IMAGE_BYTES),
    ]).toString('base64');

    await expect(
      service.create('tenant-a', 'agent-1-cam-01', {
        streamVariant: 'sd',
        width: 640,
        height: 360,
        rotationDegrees: 0,
        mirrored: false,
        mimeType: 'image/png',
        imageBase64: oversized,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('returns image bytes only through the image method', async () => {
    const row = {
      frameId: 'frame-1',
      tenantId: 'tenant-a',
      registryId: 'agent-1-cam-01',
      cameraId: 'cam-01',
      agentId: 'agent-1',
      siteId: 'site-1',
      status: 'active',
      mimeType: 'image/png',
      sizeBytes: 9,
      imageBase64: pngBase64,
    };
    const cameraModel = { findOne: jest.fn().mockReturnValue(query(camera)) };
    const frameModel = { findOne: jest.fn().mockReturnValue(query(row)) };
    const service = new CameraCalibrationFramesService(frameModel as any, cameraModel as any, { assertActive: jest.fn().mockResolvedValue(undefined) } as never, { withTransaction: jest.fn((_label, operation) => operation(null)) } as never);

    const result = await service.getImage('tenant-a', 'agent-1-cam-01', 'frame-1');

    expect(result.data).toEqual({
      frameId: 'frame-1',
      mimeType: 'image/png',
      sizeBytes: 9,
      imageBase64: pngBase64,
    });
  });
});
