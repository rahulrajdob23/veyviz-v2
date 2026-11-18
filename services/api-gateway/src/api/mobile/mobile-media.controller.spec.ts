import { MobileMediaController } from './mobile-media.controller';

describe('MobileMediaController', () => {
  const result = (pipe = jest.fn()) => ({
    statusCode: 206,
    contentType: 'video/mp4',
    contentLength: 4,
    contentDisposition: 'inline; filename="recording.mp4"',
    headers: { 'Accept-Ranges': 'bytes', 'Content-Range': 'bytes 0-3/4' },
    stream: { pipe },
  });

  it('streams a tenant-bound recording range through the mobile BFF', async () => {
    const streamPipe = jest.fn();
    const mediaService = {
      streamRecordingClip: jest.fn().mockResolvedValue(result(streamPipe)),
      streamRecordingThumbnail: jest.fn(),
      streamAlertMedia: jest.fn(),
    };
    const controller = new MobileMediaController(mediaService as never);
    const response = responseMock();
    const request = {
      user: { sub: 'user-1' },
      ip: '127.0.0.1',
      headers: { range: 'bytes=0-3' },
      socket: {},
    };

    await controller.recordingClip(
      'recording-1',
      'tenant-a',
      request as never,
      response.value as never,
    );

    expect(mediaService.streamRecordingClip).toHaveBeenCalledWith({
      recordingId: 'recording-1',
      tenantId: 'tenant-a',
      user: request.user,
      sourceIp: '127.0.0.1',
      rangeHeader: 'bytes=0-3',
    });
    expect(response.status).toHaveBeenCalledWith(206);
    expect(response.headers).toEqual(
      expect.arrayContaining([
        ['Cache-Control', 'no-store'],
        ['Accept-Ranges', 'bytes'],
      ]),
    );
    expect(streamPipe).toHaveBeenCalledWith(response.value);
  });

  it.each([
    [undefined, 'preview'],
    ['thumbnail', 'thumbnail'],
    ['anything-else', 'preview'],
  ])('protects mobile alert previews for variant %s', async (variant, kind) => {
    const mediaService = {
      streamRecordingClip: jest.fn(),
      streamRecordingThumbnail: jest.fn(),
      streamAlertMedia: jest.fn().mockResolvedValue(result()),
    };
    const controller = new MobileMediaController(mediaService as never);
    const response = responseMock();
    const request = { user: { sub: 'user-1' }, headers: {}, socket: {} };

    await controller.alertPreview(
      'alert-1',
      'tenant-a',
      request as never,
      response.value as never,
      variant,
    );

    expect(mediaService.streamAlertMedia).toHaveBeenCalledWith({
      alertId: 'alert-1',
      kind,
      tenantId: 'tenant-a',
      user: request.user,
      sourceIp: undefined,
      rangeHeader: undefined,
    });
  });

  it('defaults a plate snapshot to the entry capture and accepts only the exit alternative', async () => {
    const mediaService = {
      streamRecordingClip: jest.fn(),
      streamRecordingThumbnail: jest.fn(),
      streamAlertMedia: jest.fn(),
      streamLprVisitSnapshot: jest.fn().mockResolvedValue(result()),
    };
    const controller = new MobileMediaController(mediaService as never);
    const request = { user: { sub: 'user-1' }, headers: {}, socket: {} };

    for (const [kind, expected] of [
      [undefined, 'entry'],
      ['exit', 'exit'],
      ['anything-else', 'entry'],
    ] as const) {
      await controller.plateSnapshot(
        'visit-1',
        kind,
        'tenant-a',
        request as never,
        responseMock().value as never,
      );
      expect(mediaService.streamLprVisitSnapshot).toHaveBeenLastCalledWith({
        visitId: 'visit-1',
        kind: expected,
        tenantId: 'tenant-a',
        user: request.user,
        sourceIp: undefined,
      });
    }
  });
});

function responseMock() {
  const status = jest.fn();
  const headers: Array<[string, unknown]> = [];
  return {
    status,
    headers,
    value: {
      status,
      setHeader: (name: string, value: unknown) => headers.push([name, value]),
    },
  };
}
