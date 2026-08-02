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
    expect(Buffer.isBuffer(result)).toBe(true);
    expect(result.toString('utf8')).toBe('png-bytes');
    expect(JSON.stringify(result)).not.toContain(imageBase64);
  });
});
