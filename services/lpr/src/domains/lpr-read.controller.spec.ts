import 'reflect-metadata';
import { Module, NotFoundException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import { firstValueFrom, timeout } from 'rxjs';
import { LprReadService } from './lpr-read.service';
import { LprReadController } from './lpr-read.controller';

const transportGetVisit = jest.fn();
const transportService = {
  getLprVisitSession: transportGetVisit,
};

@Module({
  controllers: [LprReadController],
  providers: [{ provide: LprReadService, useValue: transportService }],
})
class LprReadRpcTestModule {}

describe('LprReadController', () => {
  const originalInternalToken = process.env.INTERNAL_SERVICE_TOKEN;

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
  });

  afterEach(() => {
    if (originalInternalToken === undefined) {
      delete process.env.INTERNAL_SERVICE_TOKEN;
      return;
    }
    process.env.INTERNAL_SERVICE_TOKEN = originalInternalToken;
  });

  function makeController() {
    const service = {
      getLnprEvents: jest.fn().mockResolvedValue({ data: [] }),
      getLnprStats: jest.fn().mockResolvedValue({ totalDetections: 0 }),
      getLprVisitSessions: jest.fn().mockResolvedValue({ data: [] }),
      getLprVisitSession: jest.fn().mockResolvedValue({ id: 'session-1' }),
      getLprVisitSummary: jest.fn().mockResolvedValue({ totalVisits: 0 }),
    };
    return {
      controller: new LprReadController(service as never),
      service,
    };
  }

  it('declares the native read command contract switched from analytics compatibility', () => {
    expect(LprReadController.nativeReadCommands).toEqual([
      'lpr.lnpr_events',
      'lpr.lnpr_stats',
      'lpr.visit_sessions',
      'lpr.visit_session',
      'lpr.visit_summary',
      'lpr.vehicle_policies.list',
      'lpr.purposes.list',
    ]);
  });

  it('forwards native visit-session reads to the LPR query service with tenant scope', async () => {
    const { controller, service } = makeController();

    await controller.lprVisitSessions({
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      agentId: 'floor-a',
      plateText: 'MH12',
      from: '2026-04-13T00:00:00.000Z',
      to: '2026-04-13T23:59:59.999Z',
      page: '1',
      limit: '20',
      allowedCameraIds: ['cam-1'],
      internalToken: 'test-internal-token',
    });

    expect(service.getLprVisitSessions).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      agentId: 'floor-a',
      plateText: 'MH12',
      from: '2026-04-13T00:00:00.000Z',
      to: '2026-04-13T23:59:59.999Z',
      page: '1',
      limit: '20',
      allowedCameraIds: ['cam-1'],
      internalToken: 'test-internal-token',
    });
  });

  it('preserves visit not-found status across the actual TCP handler boundary', async () => {
    const app = await NestFactory.create(LprReadRpcTestModule, { logger: false });
    const port = 37101;
    app.connectMicroservice({
      transport: Transport.TCP,
      options: { host: '127.0.0.1', port },
    });
    const client = ClientProxyFactory.create({
      transport: Transport.TCP,
      options: { host: '127.0.0.1', port },
    });
    const payload = {
      tenantId: 'tenant-a',
      id: 'outside-scope-visit',
      allowedCameraIds: ['assigned-camera'],
      internalToken: 'test-internal-token',
    };

    try {
      await app.startAllMicroservices();
      transportGetVisit.mockRejectedValueOnce(
        new NotFoundException('LPR visit session "outside-scope-visit" not found'),
      );
      await expect(
        firstValueFrom(
          client.send({ cmd: 'lpr.visit_session' }, payload).pipe(timeout(2000)),
        ),
      ).rejects.toMatchObject({
        status: 404,
        statusCode: 404,
        message: 'LPR visit session "outside-scope-visit" not found',
      });

      transportGetVisit.mockRejectedValueOnce(new Error('private database failure'));
      await expect(
        firstValueFrom(
          client.send({ cmd: 'lpr.visit_session' }, payload).pipe(timeout(2000)),
        ),
      ).rejects.toEqual({ status: 'error', message: 'Internal server error' });
    } finally {
      await Promise.resolve(client.close());
      await app.close();
    }
  });
});
