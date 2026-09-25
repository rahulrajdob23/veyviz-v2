import { MediaController } from './media.controller';

describe('MediaController', () => {
  it('streams LPR snapshots through the tenant-scoped Product media service', async () => {
    const stream = { pipe: jest.fn() };
    const mediaService = {
      streamLprVisitSnapshot: jest.fn().mockResolvedValue({
        statusCode: 200,
        contentType: 'image/jpeg',
        contentDisposition: 'inline; filename=snapshot.jpg',
        headers: {},
        contentLength: 3,
        stream,
      }),
    };
    const controller = new MediaController(mediaService as never);
    const res = {
      status: jest.fn().mockReturnThis(),
      setHeader: jest.fn(),
    };

    await controller.streamLprVisitSnapshot(
      'visit-1',
      'exit',
      'tenant-a',
      {
        user: { id: 'operator-1' } as never,
        ip: '127.0.0.1',
        headers: {},
      } as never,
      res as never,
    );

    expect(mediaService.streamLprVisitSnapshot).toHaveBeenCalledWith({
      visitId: 'visit-1',
      kind: 'exit',
      tenantId: 'tenant-a',
      user: { id: 'operator-1' },
      sourceIp: '127.0.0.1',
    });
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect(res.setHeader).toHaveBeenCalledWith(
      'Content-Disposition',
      'inline; filename=snapshot.jpg',
    );
    expect(stream.pipe).toHaveBeenCalledWith(res);
  });

  it('rejects unsupported snapshot kinds instead of selecting entry evidence', async () => {
    const mediaService = { streamLprVisitSnapshot: jest.fn() };
    const controller = new MediaController(mediaService as never);
    await expect(
      controller.streamLprVisitSnapshot(
        'visit-1',
        'pass',
        'tenant-a',
        {} as never,
        {} as never,
      ),
    ).rejects.toThrow('kind must be entry or exit');
    expect(mediaService.streamLprVisitSnapshot).not.toHaveBeenCalled();
  });
});
